# hub

A small Node server for the Quickshell bar. It tracks which app has focus and, in Firefox, which site, then shows
today and the last 7 days in the bar's popup. It is off by default: start and stop it from the bar's hub chevron
(right-click toggles, left-click opens the popup).

It uses no npm packages, has no build step and no TypeScript. It is plain JavaScript with JSDoc types, running on
Node's standard library alone. `jsconfig.json` gives the editor strict type checking.

```
shared/     the library: protocol, formatting, backoff. Used by the server, the extension and the shell
            (backoff/format/protocol.mjs are QML-safe: no async, no `catch {}`; retry.mjs is not)
server/     main.mjs, the socket servers, the tracker, and sources/hypr.mjs; SQLite log in ~/.local/state/hub/hub.db
extension/  Firefox add-on (MV3) that reports the active tab's domain over native messaging
bridge/     the native-messaging host: a one-line pipe from Firefox into the hub's socket
systemd/    hub.service: the sandbox. Linked (never enabled) by install.sh
test/       node:test
```

## How it talks

The hub has no TCP port. Everything goes through Unix sockets in `$XDG_RUNTIME_DIR/hub/`, a 0700 directory that
only this user can open:

- **`shell.sock`**: the shell gets a snapshot and then patches as newline-delimited JSON, and sends its idle state
  back. See `shared/protocol.mjs`.
- **`ext.sock`**: Firefox starts `bridge/hub-bridge` for the extension. Firefox's manifest in
  `~/.config/mozilla/native-messaging-hosts/hub.json` lists the only extension ID allowed to start it. The bridge
  pipes Firefox's length-prefixed frames into this socket. Only the domain leaves the browser, never paths or
  titles, and nothing from private windows.
- Hyprland's event socket reports focus changes. Nothing is polled.

## Security model

This repo is public and the hub runs all session long, so it is built to stay small and to give a bug nothing to
work with:

- **What it exposes**: two Unix sockets in a 0700 directory. With no TCP port, web pages and other users can't reach
  it. A WebSocket on localhost is reachable from any web page.
- **What it parses**: newline-delimited JSON capped at 4 KiB per line, and native-messaging frames whose length is
  checked before the body is buffered. Invalid UTF-8 is rejected, not repaired. Every message is rebuilt from an
  allow-list of fields (`decode` in `shared/protocol.mjs`). A peer that breaks the protocol is disconnected.
- **Supply chain**: no dependencies. Node comes from pacman.
- **Sandbox, layer 1**: `systemd/hub.service`. The kernel enforces it:
  - there is no network namespace;
  - only AF_UNIX sockets can be created;
  - `$HOME` is hidden except the hub's code (read-only) and its state;
  - seccomp filters system calls;
  - there are no capabilities and no exec;
  - memory is never both writable and executable.

  `systemd-analyze --user security hub.service` rates it 0.2 (SAFE).
- **Sandbox, layer 2**: Node's permission model (`--permission`), with one `--allow-fs-*` flag per path.
  `eval`/`new Function` are disabled and `__proto__` throws.
- **`--jitless`**: no JIT compiler, which is where most V8 exploits live. It is also what makes
  `MemoryDenyWriteExecute=` possible. It's also why the hub is plain JS: Node strips TypeScript with WebAssembly, and
  that needs the JIT.

## Setup

- `install.sh` links the unit and registers the native-messaging host.
- **Firefox**: for development, open `about:debugging`, choose _Load Temporary Add-on_, and pick
  `extension/manifest.json`. To install it permanently, sign it as unlisted with `web-ext sign --channel=unlisted`.

## Development

```
node --run test                                  # node:test, no dependencies
node --run dev                                   # foreground with --watch (stop the service first: same sockets)
journalctl --user -u hub -f
systemd-analyze --user security hub.service
sqlite3 ~/.local/state/hub/hub.db 'select * from intervals order by id desc limit 10'
```
