// @ts-check
import { once } from "node:events";
import { rm } from "node:fs/promises";
import net from "node:net";
import { decode } from "#shared/protocol.mjs";
import { frames, lines, log } from "./util.mjs";

/** @typedef {import("./state.mjs").State} State */

const MAX_BACKLOG = 1 << 20; // bytes queued to a shell that stopped reading before it is dropped

// Both peers reach the hub only through Unix sockets in $XDG_RUNTIME_DIR/hub (mode 0700, this user only).
// There is no TCP listener at all: web pages and other users have nothing to connect to.

/**
 * Listens on a Unix socket and runs `handle` for each connection, at most `max` at a time.
 * The connection is destroyed when `handle` returns or throws, so a peer that breaks the protocol is just cut off.
 * @param {string} path
 * @param {number} max
 * @param {(sock: net.Socket) => Promise<void>} handle
 * @returns {Promise<AsyncDisposable>}
 */
async function listen(path, max, handle) {
    await rm(path, { force: true }); // stale socket from a crash or a dev run
    /** @type {Set<net.Socket>} */
    const conns = new Set();
    const server = net.createServer((sock) => {
        conns.add(sock);
        sock.on("error", () => {}); // resets surface through the iterator in `handle`; nothing else to do
        handle(sock)
            .catch((err) => log("conn", `${path}: ${err.message}`))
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
 * The shell: newline-delimited JSON. Gets the state (snapshot, then patches), sends idle changes.
 * @param {string} path
 * @param {State} state
 * @param {(idle: boolean, since?: number) => void} onIdle
 * @param {(n: number) => void} onCount  how many shells are connected
 */
export async function serveShell(path, state, onIdle, onCount) {
    let count = 0;
    return listen(path, 8, async (sock) => {
        onCount(++count);
        const unsubscribe = state.subscribe((line) => {
            // A shell that stops reading gets dropped instead of buffering patches forever
            if (sock.writableLength > MAX_BACKLOG) sock.destroy();
            else sock.write(line);
        });
        try {
            for await (const line of lines(sock, 4096)) {
                const m = decode(line, ["idle"]);
                if (m) onIdle(m.idle, m.since);
            }
        } finally {
            unsubscribe();
            onCount(--count);
        }
    });
}

/**
 * The Firefox extension, through hub/bridge/hub-bridge: native-messaging frames, receive only.
 * @param {string} path
 * @param {(domain: string | null) => void} onTab
 */
export async function serveExtension(path, onTab) {
    return listen(path, 2, async (sock) => {
        for await (const frame of frames(sock, 4096)) {
            const m = decode(frame, ["tab"]);
            if (!m) throw new Error("malformed message"); // the extension never sends one: drop the connection
            onTab(m.domain);
        }
        // Disconnecting keeps the last domain: MV3 unloads idle background pages, and the time is only
        // credited while Hyprland says the browser has focus anyway.
    });
}
