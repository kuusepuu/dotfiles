pragma Singleton
import QtQuick
import Quickshell
import Quickshell.Io
import Quickshell.Wayland
import qs.config
import "../lib/backoff.mjs" as Backoff
import "../lib/format.mjs" as Format
import "../lib/protocol.mjs" as Protocol

// Client for the hub server (~/dotfiles/hub): starts/stops its systemd user unit and mirrors its state.
// The unit is never enabled, so the hub is off after every boot. "On" means the socket is connected.
Singleton {
    id: root

    // off · starting · on · stopping · error
    property string status: "off"
    readonly property bool on: status === "on"
    property string error: ""

    // Mirrored server state (see hub/shared/protocol.mjs)
    property var today: null                // closed intervals only: { day, total, apps, domains }
    property var week: null                 // closed intervals only: { from, total, days, apps, domains }
    property var current: null              // the open interval: { app, domain, since }

    // The open interval grows between patches; a once-a-minute clock is enough for minute precision
    property real now: Date.now() / 1000
    readonly property real liveSecs: on && current ? Math.max(0, now - Math.max(current.since, Format.dayStart())) : 0
    readonly property real todayTotal: (today?.total ?? 0) + liveSecs
    readonly property var apps: merge(today?.apps, current?.app)
    readonly property var domains: merge(today?.domains, current?.domain)
    // The open interval counts toward the week from wherever it started inside it
    readonly property real weekLiveSecs: on && current && week ? Math.max(0, now - Math.max(current.since, week.from)) : 0
    readonly property real weekTotal: (week?.total ?? 0) + weekLiveSecs
    readonly property var weekApps: merge(week?.apps, current?.app, weekLiveSecs)
    readonly property var weekDomains: merge(week?.domains, current?.domain, weekLiveSecs)
    // Oldest first, today last; the open interval's share of today goes to today
    readonly property var weekDays: (week?.days ?? []).map((d, i, all) => ({
                name: Format.weekday(d.day),
                secs: d.secs + (i === all.length - 1 ? liveSecs : 0)
            }))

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

    // A closed-interval list plus the open interval's `live` seconds for `name`, sorted
    function merge(list, name, live = liveSecs) {
        const out = (list ?? []).map(u => ({ name: u.name, secs: u.secs }));
        if (name && live > 0) {
            const u = out.find(x => x.name === name);
            if (u) u.secs += live;
            else out.push({ name, secs: live });
        }
        return out.sort((a, b) => b.secs - a.secs);
    }

    function _receive(line) {
        const m = Protocol.decode(line, ["snapshot", "patch"]);
        if (!m) return;
        if (m.t === "snapshot") {
            for (const k of ["today", "week", "current"]) _apply(k, m.state[k]);
        } else {
            _apply(m.key, m.value);
        }
        now = Date.now() / 1000;
    }

    function _apply(key, value) {
        if (key === "today") today = value;
        else if (key === "week") week = value;
        else if (key === "current") current = value;
    }

    function _clear() {
        today = week = current = null;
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

    function _sendIdle() {
        if (!socket.connected) return;
        const msg = { t: "idle", idle: idle.isIdle };
        if (idle.isIdle) msg.since = Date.now() - idle.timeout * 1000;
        socket.write(Protocol.encode(msg));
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
                root._sendIdle();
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
                    root.error = "systemctl couldn't start hub.service (is it linked?)";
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

    // Idle time isn't activity. Inhibitors (e.g. fullscreen video) count as active.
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
