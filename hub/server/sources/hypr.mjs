// @ts-check
import { once } from "node:events";
import { readdir, stat } from "node:fs/promises";
import net from "node:net";
import { delay } from "#shared/backoff.mjs";
import { sleep } from "#shared/retry.mjs";
import { lines, log } from "../util.mjs";

const EVENT = "activewindow>>";

/**
 * Finds Hyprland's instance directory: the session's own, or, when that one is gone (Hyprland restarted since the
 * session environment was set), the newest one.
 *
 * @param {string} runtime - $XDG_RUNTIME_DIR
 * @returns {Promise<string>}
 * @throws {Error} when there is no instance at all
 */
async function instanceDir(runtime) {
    const base = `${runtime}/hypr`;
    const sig = process.env.HYPRLAND_INSTANCE_SIGNATURE;
    if (sig && !sig.includes("/")) {
        const ok = await stat(`${base}/${sig}/.socket2.sock`).then(() => true, () => false);
        if (ok) return `${base}/${sig}`;
    }
    const dirs = await readdir(base, { withFileTypes: true });
    const stats = await Promise.all(
        dirs.filter((d) => d.isDirectory()).map(async (d) => ({ dir: `${base}/${d.name}`, ...await stat(`${base}/${d.name}`) })),
    );
    const newest = stats.toSorted((a, b) => b.mtimeMs - a.mtimeMs)[0];
    if (!newest) throw new Error(`no Hyprland instance in ${base}`);
    return newest.dir;
}

/**
 * Sends one request on Hyprland's command socket, such as `"j/activewindow"`, and returns the reply. Hyprland
 * replies, then closes the connection.
 *
 * @param {string} dir - the instance directory
 * @param {string} cmd
 * @param {AbortSignal} signal
 * @returns {Promise<string>}
 * @throws {RangeError} when the reply is longer than 64 KiB
 */
async function request(dir, cmd, signal) {
    using stack = new DisposableStack();
    const sock = stack.adopt(net.connect({ path: `${dir}/.socket.sock`, signal }), (s) => s.destroy());
    await once(sock, "connect", { signal });
    sock.setEncoding("utf8");
    sock.write(cmd);
    let out = "";
    for await (const chunk of sock) {
        out += chunk;
        if (out.length > 1 << 16) throw new RangeError(`${cmd}: reply too long`);
    }
    return out;
}

/**
 * Calls `onFocus` with the focused window's class (`null` when nothing is focused): once with the current window,
 * then on every change from the event socket. Each call is awaited before the next event is read, so a handler that
 * looks something up first can't reorder them. Reconnects with backoff if Hyprland goes away, and settles when
 * `signal` aborts.
 *
 * @param {string} runtime - $XDG_RUNTIME_DIR
 * @param {(cls: string | null) => void | Promise<void>} onFocus
 * @param {AbortSignal} signal
 */
export async function watchHyprland(runtime, onFocus, signal) {
    for (let attempt = 0; !signal.aborted; attempt++) {
        try {
            // `using`: the event socket is destroyed however this block is left (end of stream, error, abort)
            using stack = new DisposableStack();
            const dir = await instanceDir(runtime);
            const events = stack.adopt(net.connect({ path: `${dir}/.socket2.sock`, signal }), (s) => s.destroy());
            await once(events, "connect", { signal });
            // Subscribe first, then ask for the current window, so no change can slip in between
            const active = JSON.parse(await request(dir, "j/activewindow", signal));
            await onFocus(typeof active.class === "string" ? active.class : null);
            attempt = 0;
            for await (const line of lines(events, 1 << 16)) {
                if (!line.startsWith(EVENT)) continue;
                const rest = line.slice(EVENT.length); // "class,title"
                const comma = rest.indexOf(",");
                await onFocus((comma < 0 ? rest : rest.slice(0, comma)) || null);
            }
            log("hypr", "event socket closed");
        } catch (err) {
            if (signal.aborted) return;
            log("hypr", String(err));
        }
        await onFocus(null);
        await sleep(delay(attempt, { base: 1000, max: 30_000 }), signal).catch(() => {});
    }
}
