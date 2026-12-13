// @ts-check
// The hub as hub.service starts it: the unit's own command line from systemd/hub.service.in (env -i, /usr/bin/node,
// the permission flags with their paths), in scratch folders, driven over its sockets and through the real bridge.
// systemd's own layer isn't here: that takes the session's service manager. The live hub is never touched.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { encode, EXT_SOCKET, SHELL_SOCKET } from "#shared/protocol.mjs";
import { frame, frames, lines } from "../server/util.mjs";

const HUB = realpathSync(join(import.meta.dirname, "..")); // the real path, as install.sh fills it in
const UNIT = readFileSync(join(HUB, "systemd/hub.service.in"), "utf8").replace(/\\\n\s*/g, " ");
/** ExecStart=, word by word, with its placeholders */
const EXEC = /** @type {string} */ (/^ExecStart=(.*)$/m.exec(UNIT)?.[1]).trim().split(/\s+/);
/** Node's flags: the words between node and main.mjs */
const FLAGS = EXEC.slice(EXEC.findIndex((w) => w.endsWith("/node")) + 1, -1);
const SCRIPTS = JSON.parse(readFileSync(join(HUB, "package.json"), "utf8")).scripts;
const TIMEOUT = { timeout: 10_000 }; // a hang fails the test instead of stalling the run

/** @typedef {{ home: string, run: string, state: string }} Dirs the unit's %h, %t and %S */

/**
 * Scratch folders for one hub, with what systemd and Steam would have put there. Removed when disposed.
 *
 * @returns {Promise<Dirs & AsyncDisposable>}
 */
async function scratch() {
    const root = await mkdtemp(join(tmpdir(), "hub-it-"));
    const dirs = { home: `${root}/home`, run: `${root}/run`, state: `${root}/state` };
    // RuntimeDirectory= and StateDirectory= exist before the hub starts, and must: Node takes an allowed path that
    // doesn't exist yet for a file, so the hub could make the folder but not its socket or database in it
    await mkdir(`${dirs.run}/hub`, { recursive: true, mode: 0o700 });
    await mkdir(`${dirs.state}/hub`, { recursive: true, mode: 0o700 });
    const steam = `${dirs.home}/.local/share/Steam/steamapps`;
    await mkdir(steam, { recursive: true });
    await writeFile(`${steam}/appmanifest_42.acf`, `"AppState"\n{\n\t"appid"\t\t"42"\n\t"name"\t\t"Probe Game"\n}\n`);
    return { ...dirs, [Symbol.asyncDispose]: () => rm(root, { recursive: true, force: true }) };
}

/**
 * A running hub, killed when disposed if it is still running.
 *
 * @typedef {object} Hub
 * @property {() => string} output - everything it has printed so far
 * @property {() => Promise<{ code: number | null, ms: number }>} stop - SIGTERM, as `systemctl stop` sends: its exit
 *   code, and how long it took
 */

/**
 * Starts the hub with the unit's ExecStart, its placeholders filled in with `dirs`.
 *
 * @param {Dirs} dirs
 * @returns {Promise<Hub & AsyncDisposable>} once the hub is up and listening
 * @throws {Error} with what it printed, when it exits before that
 */
async function startHub(dirs) {
    const words = EXEC.map((w) =>
        w.replaceAll("@HUB@", HUB).replaceAll("%h", dirs.home).replaceAll("%t", dirs.run).replaceAll("%S", dirs.state)
    );
    assert.ok(!words.some((w) => /%|@HUB@/.test(w)), `a placeholder this test doesn't fill in: ${words.join(" ")}`);
    const proc = spawn(words[0], words.slice(1), { stdio: ["ignore", "pipe", "pipe"] });
    const exited = once(proc, "exit");
    let output = "";
    const { promise: up, resolve, reject } = Promise.withResolvers();
    for (const stream of [proc.stdout, proc.stderr]) {
        stream.on("data", (b) => {
            output += b;
            if (output.includes("[hub] up:")) resolve(undefined);
        });
    }
    exited.then(() => reject(new Error(`the hub exited before it was up:\n${output}`)));
    await up;
    return {
        output: () => output,
        async stop() {
            const start = performance.now();
            proc.kill("SIGTERM");
            const [code] = await exited;
            return { code, ms: performance.now() - start };
        },
        async [Symbol.asyncDispose]() {
            if (proc.exitCode === null && proc.signalCode === null) proc.kill("SIGKILL");
            await exited;
        },
    };
}

/**
 * One of the hub's peers, as a test sees it.
 *
 * @typedef {object} Peer
 * @property {any[]} got - every message it has been sent, parsed
 * @property {(m: object) => void} send
 * @property {(pred: (m: any) => boolean) => Promise<any>} until - the first message `pred` accepts, once it is there
 */

/**
 * Collects the messages a peer gets into `got`, as they come.
 *
 * @param {AsyncIterable<string>} source - the messages, as JSON text
 * @param {(m: object) => void} send
 * @returns {Peer}
 */
function peer(source, send) {
    /** @type {any[]} */
    const got = [];
    (async () => {
        for await (const text of source) got.push(JSON.parse(text));
    })().catch(() => {}); // the connection ends with the test
    return {
        got,
        send,
        async until(pred) {
            for (let m; !(m = got.find(pred));) await wait(10);
            return got.find(pred);
        },
    };
}

/**
 * Connects to the hub as the shell does: NDJSON over shell.sock.
 *
 * @param {Dirs} dirs
 * @returns {Promise<Peer & Disposable>}
 */
async function shell(dirs) {
    const sock = net.connect(`${dirs.run}/hub/${SHELL_SOCKET}`);
    await once(sock, "connect");
    sock.on("error", () => {});
    return { ...peer(lines(sock), (m) => sock.write(encode(m))), [Symbol.dispose]: () => sock.destroy() };
}

/**
 * Starts the native-messaging host as Firefox does, for one port: frames in on its stdin, out on its stdout.
 *
 * @param {Dirs} dirs
 * @returns {Peer & Disposable & { exited: Promise<number | null>, end: () => Promise<number | null> }} `exited`
 *   resolves with its exit code; `end` closes its stdin, as Firefox does when the port closes, then waits for it
 */
function bridge(dirs) {
    const proc = spawn(join(HUB, "bridge/hub-bridge"), [], { env: { XDG_RUNTIME_DIR: dirs.run }, stdio: "pipe" });
    proc.stdin.on("error", () => {}); // a bridge that has exited takes no more frames: that's for the test to see
    proc.stderr.resume(); // nc's complaint when the hub is off
    const exited = once(proc, "exit").then(([code]) => code);
    return {
        ...peer(frames(proc.stdout, 1 << 20), (m) => proc.stdin.write(frame(JSON.stringify(m)))),
        exited,
        end: () => (proc.stdin.end(), exited),
        [Symbol.dispose]: () => proc.kill(),
    };
}

test("dev and test run with the unit's Node flags: dev with all but its paths, test with all but permissions", () => {
    assert.ok(FLAGS.includes("--permission") && FLAGS.includes("--jitless"), `ExecStart not understood: ${FLAGS}`);
    const dev = SCRIPTS.dev.split(/\s+/);
    for (const f of FLAGS.filter((f) => !f.startsWith("--allow-fs-"))) assert.ok(dev.includes(f), `dev lacks ${f}`);
    const tests = SCRIPTS.test.split(/\s+/);
    for (const f of FLAGS.filter((f) => f !== "--permission" && !f.startsWith("--allow-"))) {
        assert.ok(tests.includes(f), `test lacks ${f}`);
    }
});

test("under the unit's flags, a Steam game is recorded by its name", TIMEOUT, async () => {
    await using dirs = await scratch();
    await using _hub = await startHub(dirs);
    using sh = await shell(dirs);
    sh.send({ t: "focus", app: "steam_app_42" });
    const current = await sh.until((m) => m.key === "current" && m.value);
    assert.equal(current.value.app, "Probe Game"); // read from appmanifest_42.acf, which only the flags let it
});

test("a stop writes the open interval, leaves no sockets and logs nothing; the next start has it", TIMEOUT, async () => {
    await using dirs = await scratch();
    {
        await using hub = await startHub(dirs);
        using sh = await shell(dirs);
        sh.send({ t: "focus", app: "kitty" });
        await sh.until((m) => m.key === "current" && m.value?.app === "kitty");
        await wait(1100); // the hub counts whole seconds, by the real clock

        const { code, ms } = await hub.stop(); // with the shell still connected, as the bar is
        assert.equal(code, 0);
        // main.mjs exits by force a second after it stops, in case something still holds the process open
        assert.ok(ms < 1000, `took ${ms} ms: something kept it running`);
        assert.ok(!existsSync(`${dirs.run}/hub/${SHELL_SOCKET}`) && !existsSync(`${dirs.run}/hub/${EXT_SOCKET}`));
        assert.doesNotMatch(hub.output(), /\[conn\]/);
    }
    await using _hub = await startHub(dirs);
    using sh = await shell(dirs);
    sh.send({ t: "view", range: "all" }); // not today's: the run may have crossed midnight
    const all = await sh.until((m) => m.key === "range:all");
    assert.ok(all.value.apps.find((/** @type {any} */ a) => a.name === "kitty")?.secs >= 1);
});

test("Firefox through the real bridge: framed both ways, and when its port closes, its tab stops playing", TIMEOUT,
    async () => {
        await using dirs = await scratch();
        await using hub = await startHub(dirs);
        using sh = await shell(dirs);
        sh.send({ t: "focus", app: "firefox" });
        await sh.until((m) => m.key === "current" && m.value?.app === "firefox");

        using ff = bridge(dirs);
        ff.send({ t: "watch" });
        assert.deepEqual(await ff.until((m) => m.t === "snapshot"), { t: "snapshot", state: { site: null } });
        ff.send({ t: "tab", domain: "example.com", playing: true });
        assert.equal((await ff.until((m) => m.key === "site" && m.value)).value.domain, "example.com");

        // Idle, but the tab is making sound: the interval stays open
        sh.send({ t: "idle", idle: true, since: Date.now() });
        await wait(200);
        const closed = (/** @type {any} */ m) => m.key === "current" && m.value === null;
        assert.ok(!sh.got.some(closed));

        // The port closes: the bridge passes that on and exits, and with nothing playing, idleness closes it
        assert.equal(await ff.end(), 0);
        await sh.until(closed);
        assert.doesNotMatch(hub.output(), /\[conn\]/);
    });

test("with the hub off, the bridge exits at once with an error, so the add-on tries again later", TIMEOUT, async () => {
    await using dirs = await scratch();
    using ff = bridge(dirs);
    assert.notEqual(await ff.exited, 0);
});
