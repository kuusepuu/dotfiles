# hub

A small Node server for the Quickshell bar. It tracks which app has focus and, in Firefox, which site, then shows
the time per app and per site in the bar's popup: for today, this week, month or year, or everything, with a
breakdown by day or month and a search box. The Firefox extension's toolbar popup shows the same for sites alone.
It is off by default: start and stop it from the bar's hub chevron (right-click toggles, left-click opens the popup).

It uses no npm packages, has no build step and no TypeScript. It is plain JavaScript with JSDoc types, running on
Node's standard library alone, and on the browser's own web components. `jsconfig.json` (server, shared, tests) and
`extension/jsconfig.json` (browser) give the editor strict type checking.

```
shared/        the library: protocol, formatting, usage, backoff. Used by the server, the extension and the shell
               (all of it QML-safe: no async, no `catch {}`)
server/        main.mjs, the socket servers, the tracker, db.mjs (see Storage), and sources/steam.mjs
manifest.json  the Firefox add-on (MV3). Its root is hub/ itself so that it can load shared/: Firefox won't load
               add-on files through a symlink that leads out of the add-on's folder
extension/     the add-on's code: background.js reports the active tab's domain over native messaging;
               popup/ shows the time per site, built from components/ (<hub-duration>, <hub-usage-list>,
               <hub-tabs>)
bridge/        the native-messaging host: a one-line pipe between Firefox and the hub's socket
systemd/       hub.service.in: the sandbox. install.sh fills in this folder's path and installs it (never enabled)
install.sh     installs the unit and registers the native-messaging host (the dotfiles' setup-shell.sh runs it)
test/          node:test; hub.test.mjs starts the hub as hub.service does and drives it through the real bridge
```

## How it talks

The hub has no TCP port. Everything goes through Unix sockets in `$XDG_RUNTIME_DIR/hub/`, a 0700 directory that
only this user can open:

- **`shell.sock`**: the shell gets a snapshot and then patches as newline-delimited JSON. It sends back the focused
  window's class, its idle state, and `view` with the range its popup shows. See `shared/protocol.mjs`.
- **`ext.sock`**: Firefox starts `bridge/hub-bridge` for each port the extension opens. Firefox's manifest in
  `~/.mozilla/native-messaging-hosts/hub.json` lists the only extension ID allowed to start it. The bridge
  pipes Firefox's length-prefixed frames to and from this socket.
  - The background page sends the active tab's domain, and whether the tab is making sound. Nothing else leaves
    the browser, never paths or titles, and nothing from private windows. Idleness doesn't cut a browser whose
    active tab plays: someone watching a video touches nothing.
  - The popup sends `watch` and gets a snapshot, then patches, of the browser's keys alone (`site`, and
    `sites:<range>` once it sends `view`). Only domains go back into the browser: no app names, no per-app time.
- Ranges are calendar periods: day, week (from Monday), month, year, and all. The hub computes a range only while a
  popup shows it, and recomputes it as intervals close, so a closed popup costs nothing.
- A range's app and site lists hold at most 500 entries each, most time first, to keep its payloads small
  (`MAX_LIST` in `server/db.mjs`; change it as needed). Its total and its counts still cover everything, but search
  only finds what made the list.
- The shell reports focus changes (Quickshell's `ToplevelManager.activeToplevel`), so the hub needs no Hyprland
  socket (see Security model). While no shell is connected, nothing has focus. Nothing is polled.
- Steam games are recorded by name. Proton gives each game's window the class `steam_app_<id>`, and Steam's
  `appmanifest_<id>.acf` in its default library names the app. A game in another library keeps its class.

## Storage

`~/.local/state/hub/hub.db` (SQLite) holds the seconds of focus per app and per site, per local day: `app_days`
and `site_days`, with the names in `apps` and `sites`. Every range the popups show is made of whole days, so that is
the finest grain any query needs. A range reads one row per app or site per day, however often focus moved, and the
time of day isn't kept.

An interval is added when it closes, split at local midnights. Until then it is held in `held`, which only the next
start reads, so a power loss costs at most one heartbeat (30 s) of it.

## Security model

This repo is public and the hub runs all session long, so it is built to stay small and to give a bug nothing to
work with:

- **What it exposes**: two Unix sockets in a 0700 directory. With no TCP port, web pages and other users can't reach
  it. A WebSocket on localhost is reachable from any web page.
- **What it can reach**: its own two sockets, its database and Steam's app manifests. Nothing it can connect to runs
  commands. That is why focus comes from the shell: Hyprland's command socket runs whatever it is sent (`dispatch
  hl.dsp.exec_cmd(…)`), outside any sandbox, and a read-only mount doesn't stop a `connect()`. When the hub still
  read Hyprland's events itself, code running inside its sandbox could use that socket to get out. `/run` is hidden
  for the same reason: system daemons keep their sockets there, and libvirt's and Docker's give root to their group.
  The sandbox can't drop the user's groups (it only shows them as 65534) and the kernel still honors them, so while
  `/run` was visible, a user in either group could have been made root from inside the hub.
- **What it parses**: newline-delimited JSON capped at 4 KiB per line, and native-messaging frames whose length is
  checked before the body is buffered. Invalid UTF-8 is rejected, not repaired. Every message is rebuilt from an
  allow-list of fields (`decode`/`validate` in `shared/protocol.mjs`; the popup checks what the hub sends it the
  same way). A peer that breaks the protocol is disconnected.
- **The extension**: `tabs`, `nativeMessaging` and `alarms` only. No content scripts and no host permissions, so it
  never touches a page. It can't be allowed in private windows (`"incognito": "not_allowed"`). Its pages' CSP is
  `default-src 'none'; script-src 'self'; style-src 'self'`: no inline or remote code, and no network requests at
  all, so the popup, which holds the site history, couldn't send it anywhere even through a bug. It shows names as
  text (`textContent`), never as markup.
- **Supply chain**: no dependencies. Node comes from pacman.
- **Sandbox, layer 1**: `systemd/hub.service.in`. The kernel enforces it:
  - there is no network namespace;
  - only AF_UNIX sockets can be created;
  - `$HOME` is hidden except the hub's code (read-only), its state, and Steam's library folder (read-only, minus the
    games, the Proton prefixes and the caches);
  - `/run` is empty except the hub's own socket folder, so no system daemon's socket is in reach;
  - seccomp filters system calls;
  - there are no capabilities and no exec;
  - memory is never both writable and executable;
  - Node starts with `HOME`, `RUNTIME_DIRECTORY` and `STATE_DIRECTORY` and nothing else (`env -i`). Nothing in the
    session's environment can change how it starts (`NODE_OPTIONS`, `LD_PRELOAD`, `OPENSSL_CONF`, …).

  `systemd-analyze --user security hub.service` rates it 0.4 (SAFE). The one thing it marks is the missing
  `IPAddressDeny=`, which a user unit can't apply (systemd warns and goes on without it); with no network namespace
  there is no IP to deny. The score can't tell what a reachable socket does either: it gave the same score while
  Hyprland's command socket was reachable, and again while Docker's and libvirt's were.
- **Sandbox, layer 2**: Node's permission model (`--permission`), with one `--allow-fs-*` flag per path. In
  Steam's folder, only `appmanifest_*` files can be read. It follows symlinks, so a link named like a manifest
  would be read wherever it points; layer 1 is what hides everything such a link could point to.
  `eval`/`new Function` are disabled and `__proto__` throws.
- **`--jitless`**: no JIT compiler, which is where most V8 exploits live. It is also what makes
  `MemoryDenyWriteExecute=` possible. It's also why the hub is plain JS: Node strips TypeScript with WebAssembly, and
  that needs the JIT.

## Setup

- `install.sh` writes the unit to `~/.config/systemd/user/hub.service` with this folder's real path filled in
  (`@HUB@`), and registers the native-messaging host. It is safe to run again; rerun it after editing
  `systemd/hub.service.in`. The folder's path can't hold spaces or `%`, which systemd would split or expand.
  `../setup-shell.sh` sets up the shell and the hub together, and runs this (see
  [`docs/shell.md`](../docs/shell.md)).
- **Firefox**: for development, open `about:debugging`, choose _Load Temporary Add-on_, and pick `manifest.json`.
  To install it permanently, sign it as unlisted (`web-ext sign --channel=unlisted`). The package needs only
  `manifest.json`, `extension/` and `shared/`.

## Development

```
node --run test                                  # node:test, no dependencies, with the service's runtime flags
node --run dev                                   # in the foreground (stop the service first: same sockets)
journalctl --user -u hub -f
systemd-analyze --user security hub.service
sqlite3 ~/.local/state/hub/hub.db "select date(day, 'unixepoch', 'localtime'), name, secs from app_days
    join apps on apps.id = app_id order by day desc, secs desc limit 10"
```

`node --run dev` runs the hub with the service's Node flags (`--permission` and the rest; systemd's layer isn't
there), so anything the service would refuse fails here too. It listens on the real sockets, so the shell and the
add-on connect to it, but its database is a scratch one in `$XDG_RUNTIME_DIR/dev-hub`: empty at first, gone at
logout, and the real one is never touched. To develop against real data, copy it in first:
`sqlite3 ~/.local/state/hub/hub.db ".backup $XDG_RUNTIME_DIR/dev-hub/hub.db"`.

The tests run with the service's runtime flags too (`--jitless`, `--disable-proto=throw` and the rest, but not
`--permission`): those change what code may do, so code that passes without them could fail in the hub.
`test/hub.test.mjs` runs the service's own command line, permissions and all, in scratch folders, and fails when the
dev or test script falls behind the flags in `systemd/hub.service.in`.

- There is no `--watch`: it needs `--allow-child-process`, which the hub would then have too.
- The folder isn't `hub-dev`: Node 26 refuses access to an allowed folder (`…/hub`) itself when another allowed path
  starts with the same name (`…/hub-dev`). It only refuses more than it should, but it breaks the start.
