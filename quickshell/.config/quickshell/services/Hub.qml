pragma Singleton
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.config
import "../lib/backoff.mjs" as Backoff
import "../lib/protocol.mjs" as Protocol
import "../lib/usage.mjs" as Usage

// Client for the hub server (hub/ in the dotfiles): starts/stops its systemd user unit and mirrors its state.
// The unit is never enabled, so the hub is off after every boot. "On" means the socket is connected.
Singleton {
    id: root

    // off · starting · on · stopping · error
    property string status: "off"
    readonly property bool on: status === "on"
    property string error: ""

    // Mirrored server state (see hub/shared/protocol.mjs), closed intervals only
    property var ranges: ({})               // "range:<r>" → { range, from, to, total, apps, domains, appCount, domainCount, buckets }
    property var current: null              // the open interval: { app, domain, since }
    // The range the popup shows, "" while it is closed. The hub sends range:day always, the rest only while viewed.
    property string viewing: ""

    // The open interval grows between patches; a once-a-minute clock is enough for minute precision
    property real now: Date.now() / 1000
    readonly property var day: live(ranges["range:day"] ?? null)
    readonly property real todayTotal: day?.total ?? 0

    // The focused window's class, "" while nothing has focus. The hub hears of focus from here and has no Hyprland
    // socket of its own: Hyprland's command socket runs any command it is sent, and the hub is sandboxed.
    readonly property string focused: ToplevelManager.activeToplevel?.appId ?? ""
    onFocusedChanged: _sendFocus()

    property int _attempts: 0

    function start() {
        if (status === "on" || status === "starting") return;
        status = "starting";
        error = "";
        _attempts = 0;
        ctl.exec(["systemctl", "--user", "start", "hub.service"]);
    }

    function stop() {
        status = "stopping";
        retry.stop();
        socket.connected = false;
        ctl.exec(["systemctl", "--user", "stop", "hub.service"]);
    }

    function restart() {
        status = "starting";
        error = "";
        _attempts = 0;
        retry.stop();
        socket.connected = false;
        ctl.exec(["systemctl", "--user", "restart", "hub.service"]);
    }

    function toggle() {
        if (on || status === "starting") stop();
        else start();
    }

    // Shows a range in the popup: the hub starts sending it. null when the popup closes.
    function view(range) {
        viewing = range ?? "";
        _sendView();
    }

    // A range's closed totals with the open interval added, on this side's clock (shared with the extension)
    function live(data) {
        if (!data) return null;
        const since = on && current ? current.since : null;
        const secs = Usage.openSecs(since, data.from, data.to, now);
        const apps = Usage.withOpen(data.apps, current?.app, secs);
        const domains = Usage.withOpen(data.domains, current?.domain, secs);
        return {
            range: data.range,
            from: data.from,
            to: data.to,
            total: data.total + secs,
            apps: apps,
            domains: domains,
            // The lists stop at the hub's MAX_LIST, the counts don't; plus the open one, if it's new
            appCount: data.appCount + apps.length - data.apps.length,
            domainCount: data.domainCount + domains.length - data.domains.length,
            buckets: Usage.bucketsWithOpen(data.buckets, data.to, since, now),
        };
    }

    function _receive(line) {
        const m = Protocol.decode(line, ["snapshot", "patch"]);
        if (!m) return;
        if (m.t === "snapshot") {
            const next = {};
            for (const k of Object.keys(m.state)) if (k.startsWith("range:")) next[k] = m.state[k];
            ranges = next;
            current = m.state.current ?? null;
        } else if (m.key.startsWith("range:")) {
            const next = Object.assign({}, ranges);
            next[m.key] = m.value;
            ranges = next;              // a new object, so bindings see the change
        } else if (m.key === "current") {
            current = m.value;
        }
        now = Date.now() / 1000;
    }

    function _clear() {
        ranges = {};
        current = null;
    }

    function _retry() {
        if (_attempts >= 8) {
            status = "error";
            error = "The hub isn't responding (journalctl --user -u hub).";
            return;
        }
        retry.interval = Math.max(100, Backoff.delay(_attempts++, { base: 300, max: 5000 }));
        retry.restart();
    }

    function _sendFocus() {
        if (!socket.connected) return;
        socket.write(Protocol.encode({ t: "focus", app: focused || null }));
        socket.flush();
    }

    function _sendIdle() {
        if (!socket.connected) return;
        const msg = { t: "idle", idle: idle.isIdle };
        if (idle.isIdle) msg.since = Date.now() - idle.timeout * 1000;
        socket.write(Protocol.encode(msg));
        socket.flush();
    }

    function _sendView() {
        if (!socket.connected) return;
        socket.write(Protocol.encode({ t: "view", range: viewing || null }));
        socket.flush();
    }

    Socket {
        id: socket
        path: `${Quickshell.env("XDG_RUNTIME_DIR")}/${Protocol.SOCKET_DIR}/${Protocol.SHELL_SOCKET}`
        parser: SplitParser {
            onRead: line => root._receive(line)
        }
        onConnectionStateChanged: {
            if (connected) {
                root.status = "on";
                root._attempts = 0;
                root._sendFocus();
                root._sendIdle();
                if (root.viewing) root._sendView();     // a popup that stayed open through a restart
            } else {
                root._clear();
                // Lost while running: systemd restarts it on failure, so keep trying for a bit
                if (root.status === "on") {
                    root.status = "starting";
                    root._retry();
                }
            }
        }
        onError: if (root.status === "starting") root._retry()
    }

    Timer {
        id: retry
        onTriggered: socket.connected = true
    }

    Process {
        id: ctl
        onExited: code => {
            if (root.status === "stopping") {
                root.status = "off";
            } else if (root.status === "starting") {
                if (code === 0) {
                    root._retry();
                } else {
                    root.status = "error";
                    root.error = "systemctl couldn't start hub.service (is it installed? run setup-shell.sh)";
                }
            }
        }
    }

    Timer {
        interval: 60000
        running: root.on
        repeat: true
        onTriggered: root.now = Date.now() / 1000
    }

    // Idle time isn't activity. Wayland idle inhibitors (mpv, games) count as active. Firefox's wake lock goes to
    // hypridle over D-Bus instead, so the hub hears of a playing tab from the extension.
    IdleMonitor {
        id: idle
        enabled: root.on
        timeout: Config.hubIdleTimeout
        respectInhibitors: true
        onIsIdleChanged: root._sendIdle()
    }

    // After a shell reload the hub may already be running: pick it up silently
    Component.onCompleted: socket.connected = true
}
