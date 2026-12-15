// @ts-check
import { once } from "node:events";
import { rm } from "node:fs/promises";
import net from "node:net";
import { decode, EXTENSION_KEYS, rangeKey, SHELL_KEYS } from "#shared/protocol.mjs";
import { frame, frames, lines, log } from "./util.mjs";

/** @typedef {import("./state.mjs").State} State */
/** @typedef {import("./state.mjs").Subscription} Subscription */

const MAX_BACKLOG = 1 << 20; // bytes queued to a client that stopped reading before it is dropped

// How a connection ends with nothing wrong, so nothing to log: the peer went away with data unsent or unread
// (ECONNRESET, EPIPE: the shell killed at logout), or the hub closed it itself (a premature close, and ECANCELED for
// a write still pending: the hub stopping, or `push` dropping a client, which logs why).
const ENDED = new Set(["ECONNRESET", "EPIPE", "ERR_STREAM_PREMATURE_CLOSE", "ECANCELED"]);

// Both peers reach the hub only through Unix sockets in $XDG_RUNTIME_DIR/hub (mode 0700, this user only).
// There is no TCP listener at all: web pages and other users have nothing to connect to.

/**
 * Listens on a Unix socket and runs `handle` for each connection, at most `max` at a time. The connection is
 * destroyed when `handle` returns or throws, so a peer that breaks the protocol is just cut off, and logged.
 *
 * @param {string} name - the client, for the log
 * @param {string} path
 * @param {number} max - connections over this are closed right after they are accepted
 * @param {(sock: net.Socket) => Promise<void>} handle
 * @returns {Promise<AsyncDisposable>} closes the server and every connection, then removes the socket file
 */
async function listen(name, path, max, handle) {
    await rm(path, { force: true }); // stale socket from a crash or a dev run
    /** @type {Set<net.Socket>} */
    const conns = new Set();
    const server = net.createServer((sock) => {
        conns.add(sock);
        sock.on("error", () => {}); // resets surface through the iterator in `handle`; nothing else to do
        handle(sock)
            .catch((err) => {
                if (!ENDED.has(err.code)) log("conn", `${name}: ${err.message}`);
            })
            .finally(() => {
                conns.delete(sock);
                sock.destroy();
            });
    });
    server.maxConnections = max; // Node closes anything over this right after accept
    server.listen(path);
    await once(server, "listening");
    return {
        async [Symbol.asyncDispose]() {
            const closed = once(server, "close");
            server.close();
            for (const sock of conns) sock.destroy();
            await closed;
            await rm(path, { force: true });
        },
    };
}

/**
 * Writes to a client, or drops it once it has stopped reading: a client that falls {@link MAX_BACKLOG} bytes behind
 * is disconnected instead of having patches buffered for it forever.
 *
 * @param {string} name - the client, for the log
 * @param {net.Socket} sock
 * @param {string | Buffer} data
 */
function push(name, sock, data) {
    // Dropped already: the patches set in the same tick as the one that dropped it still come here
    if (sock.destroyed) return;
    if (sock.writableLength > MAX_BACKLOG) {
        log("conn", `${name}: over ${MAX_BACKLOG} bytes unread, dropped`);
        sock.destroy();
    } else sock.write(data);
}

/**
 * The keys a client gets while its popup shows `range`: its base keys, plus the range's.
 *
 * @param {"shell" | "extension"} client
 * @param {string | null} range - `null` while no popup is open
 * @returns {string[]}
 */
function viewKeys(client, range) {
    const base = client === "shell" ? SHELL_KEYS : EXTENSION_KEYS;
    if (range === null) return base;
    const key = rangeKey(client, range);
    return base.includes(key) ? base : [...base, key];
}

/**
 * What the shell reports, as {@link serveShell} hands it on.
 *
 * @typedef {object} ShellHandlers
 * @property {(app: string | null) => void | Promise<void>} focus - the focused window's class, `null` when nothing
 *   has focus. Awaited before the shell's next message is read, so a lookup in it can't reorder them.
 * @property {(idle: boolean, since?: number) => void} idle - whether the user is idle, and since when
 * @property {(n: number) => void} count - how many shells are connected, whenever that changes
 */

/**
 * Serves the shell over newline-delimited JSON: it gets the state (a snapshot, then patches) and sends the focused
 * window, idle changes and the range its popup shows.
 *
 * @param {string} path
 * @param {State} state
 * @param {ShellHandlers} on
 * @returns {Promise<AsyncDisposable>}
 */
export async function serveShell(path, state, on) {
    let count = 0;
    return listen("shell", path, 8, async (sock) => {
        on.count(++count);
        try {
            using sub = state.subscribe((line) => push("shell", sock, line), SHELL_KEYS);
            for await (const line of lines(sock, 4096)) {
                const m = decode(line, ["focus", "idle", "view"]);
                if (m?.t === "focus") await on.focus(m.app);
                else if (m?.t === "idle") on.idle(m.idle, m.since);
                else if (m?.t === "view") sub.setKeys(viewKeys("shell", m.range));
            }
        } finally {
            on.count(--count);
        }
    });
}

/**
 * Serves the Firefox extension, which reaches this socket through hub/bridge/hub-bridge (one bridge process per
 * port): native-messaging frames both ways. The background page reports tabs. The popup sends `watch` and then
 * gets the browser's state keys, {@link EXTENSION_KEYS}: a snapshot, then patches; `view` adds the range it shows.
 *
 * @param {string} path
 * @param {State} state
 * @param {(domain: string | null, playing: boolean) => void} onTab
 * @returns {Promise<AsyncDisposable>}
 */
export async function serveExtension(path, state, onTab) {
    /** @type {net.Socket | null} the connection that reported the tab the hub has now */
    let reporter = null;
    // The background page (one per Firefox that has the add-on) and a popup or two
    return listen("extension", path, 4, async (sock) => {
        using stack = new DisposableStack();
        /** @type {Subscription | undefined} */
        let sub;
        /** @type {string | null} */
        let domain = null;
        try {
            for await (const text of frames(sock, 4096)) {
                // The extension never sends anything malformed, nor a view before it watches: drop the connection
                const m = decode(text, ["tab", "watch", "view"]);
                if (!m || (m.t === "view" && !sub)) throw new Error("malformed message");
                if (m.t === "tab") {
                    reporter = sock;
                    domain = m.domain;
                    onTab(m.domain, m.playing);
                } else if (m.t === "watch") {
                    sub ??= stack.use(state.subscribe((line) => pushFrame(sock, line), EXTENSION_KEYS));
                } else {
                    sub?.setKeys(viewKeys("extension", m.range));
                }
            }
        } finally {
            // The domain stays: its time is only credited while the shell says the browser has focus. Nothing plays
            // in a browser that's gone, though. If another Firefox has reported since, its report stands.
            if (reporter === sock) {
                reporter = null;
                onTab(domain, false);
            }
        }
    });
}

/**
 * Sends one state line to the extension as a native-messaging frame. It runs inside `State.set`, so it must not
 * throw: a message too big to frame drops this client instead.
 *
 * @param {net.Socket} sock
 * @param {string} line - NDJSON, newline included
 */
function pushFrame(sock, line) {
    let data;
    try {
        data = frame(line.slice(0, -1));
    } catch (err) {
        log("conn", `extension: ${/** @type {Error} */ (err).message}`);
        sock.destroy();
        return;
    }
    push("extension", sock, data);
}
