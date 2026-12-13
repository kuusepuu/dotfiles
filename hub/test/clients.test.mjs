// @ts-check
// The two socket servers, end to end over real Unix sockets.
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import net from "node:net";
import { tmpdir } from "node:os";
import { after, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { encode } from "#shared/protocol.mjs";
import { serveExtension, serveShell } from "../server/clients.mjs";
import { State } from "../server/state.mjs";
import { frames, lines } from "../server/util.mjs";

const dir = await mkdtemp(`${tmpdir()}/hub-test-`);
after(() => rm(dir, { recursive: true, force: true }));

/**
 * Connects to a Unix socket.
 *
 * @param {string} path
 * @returns {Promise<net.Socket>}
 */
async function connect(path) {
    const sock = net.connect(path);
    await once(sock, "connect");
    return sock;
}

/**
 * One native-messaging frame holding `msg` as JSON, built by hand (little-endian, as on this machine).
 *
 * @param {unknown} msg
 * @returns {Buffer}
 */
function frame(msg) {
    const body = Buffer.from(JSON.stringify(msg));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    return Buffer.concat([head, body]);
}

/**
 * The next message from an async iterator of JSON text, parsed.
 *
 * @param {AsyncIterator<string>} it
 * @returns {Promise<any>}
 */
const next = async (it) => JSON.parse((await it.next()).value ?? "");

test("shell: snapshot on connect, patches after, idle messages in, count tracked", async () => {
    const state = new State({ "range:day": null, current: null, "sites:day": null });
    /** @type {[boolean, number | undefined][]} */
    const idles = [];
    /** @type {number[]} */
    const counts = [];
    await using _server = await serveShell(`${dir}/shell.sock`, state, {
        focus: () => {},
        idle: (i, s) => idles.push([i, s]),
        count: (n) => counts.push(n),
    });

    const sock = await connect(`${dir}/shell.sock`);
    const it = lines(sock);
    // The extension's keys aren't sent
    assert.deepEqual(await next(it), { t: "snapshot", state: { "range:day": null, current: null } });
    state.set("sites:day", { total: 0 });
    state.set("range:day", { total: 1 });
    assert.deepEqual(await next(it), { t: "patch", key: "range:day", value: { total: 1 } });

    sock.write("garbage\n" + encode({ t: "patch", key: "range:day", value: 2 }) + encode({ t: "idle", idle: true, since: 5 }));
    await wait(50);
    assert.deepEqual(idles, [[true, 5]]); // garbage and the shell-may-not-send type are ignored
    sock.destroy();
    await wait(50);
    assert.deepEqual(counts, [1, 0]);
});

test("shell: focus is handed on in order, each one awaited before the next message is read", async () => {
    const state = new State({ "range:day": null, current: null });
    /** @type {(string | null)[]} */
    const seen = [];
    await using _server = await serveShell(`${dir}/shell5.sock`, state, {
        // The first lookup is the slowest: were they not awaited in turn, "kitty" would land after "firefox"
        focus: async (app) => {
            await wait(app === "kitty" ? 40 : 0);
            seen.push(app);
        },
        idle: (idle) => seen.push(`idle:${idle}`),
        count: () => {},
    });
    const sock = await connect(`${dir}/shell5.sock`);
    sock.write(encode({ t: "focus", app: "kitty" }) + encode({ t: "focus", app: "firefox" })
        + encode({ t: "focus", app: "" }) + encode({ t: "idle", idle: true }) + encode({ t: "focus", app: null }));
    await wait(120);
    assert.deepEqual(seen, ["kitty", "firefox", "idle:true", null]); // "" isn't a class: dropped
    sock.destroy();
});

test("shell: view adds the range's key while the popup shows it, and null takes it away", async () => {
    const state = new State({ "range:day": 1, current: null, "range:month": { total: 30 }, "sites:month": 0 });
    await using _server = await serveShell(`${dir}/shell4.sock`, state, { focus: () => {}, idle: () => {}, count: () => {} });
    const sock = await connect(`${dir}/shell4.sock`);
    const it = lines(sock);
    await next(it); // snapshot

    sock.write(encode({ t: "view", range: "month" }));
    assert.deepEqual(await next(it), { t: "patch", key: "range:month", value: { total: 30 } });
    sock.write(encode({ t: "view", range: "day" })); // today is always there: nothing new to send
    sock.write(encode({ t: "view", range: null }));
    await wait(50);
    state.set("range:month", { total: 31 }); // no longer sent
    state.set("current", { app: "kitty" });
    assert.deepEqual(await next(it), { t: "patch", key: "current", value: { app: "kitty" } });
    sock.destroy();
});

test("the log has a client that breaks the protocol or stops reading, not one that just goes away", async (t) => {
    const logs = t.mock.method(console, "log", () => {});
    const state = new State({ "range:day": null, current: null });
    /** @type {net.Socket[]} */
    const socks = [];
    {
        await using _server = await serveShell(`${dir}/shell6.sock`, state, { focus: () => {}, idle: () => {}, count: () => {} });
        const client = async () => {
            const sock = await connect(`${dir}/shell6.sock`);
            sock.on("error", () => {});
            socks.push(sock);
            return sock;
        };

        const leaves = await client();
        leaves.resume().end();
        await once(leaves, "close");

        const rambles = await client();
        rambles.resume().write("x".repeat(5000)); // no newline
        await once(rambles, "close");

        // Once the socket buffers are full, the hub queues patches for it, up to 1 MiB
        (await client()).pause();
        for (let i = 0; i < 40; i++) state.set("range:day", "x".repeat(100_000) + i);
        state.set("range:day", null);
        await wait(50);

        (await client()).resume(); // still connected as the hub stops
        await wait(50);
    }
    await wait(50);
    for (const s of socks) s.destroy();
    assert.deepEqual(logs.mock.calls.map((c) => c.arguments.join(" ")), [
        "[conn] shell: line longer than 4096",
        `[conn] shell: over ${1 << 20} bytes unread, dropped`,
    ]);
});

test("extension: frames in, anything malformed or oversize cuts the connection", async () => {
    /** @type {[string | null, boolean][]} */
    const tabs = [];
    await using _server = await serveExtension(`${dir}/ext.sock`, new State({}), (d, p) => tabs.push([d, p]));

    const good = await connect(`${dir}/ext.sock`);
    good.write(Buffer.concat([
        frame({ t: "tab", domain: "github.com", playing: true }),
        frame({ t: "tab", domain: null, playing: false }),
    ]));
    await wait(50);
    assert.deepEqual(tabs, [["github.com", true], [null, false]]);

    for (const bad of [frame({ t: "idle", idle: true }), frame({ t: "tab", domain: "<b>", playing: false }), Buffer.from([0, 0, 1, 0])]) {
        const sock = await connect(`${dir}/ext.sock`);
        sock.on("error", () => {});
        sock.write(bad);
        await once(sock, "close");
    }
    assert.deepEqual(tabs, [["github.com", true], [null, false]]);
    good.destroy();
});

test("extension: when the Firefox that reported last goes away, its tab stops playing", async () => {
    /** @type {[string | null, boolean][]} */
    const tabs = [];
    await using _server = await serveExtension(`${dir}/ext6.sock`, new State({}), (d, p) => tabs.push([d, p]));

    // A popup that only watches has reported nothing to take back
    const popup = await connect(`${dir}/ext6.sock`);
    popup.write(frame({ t: "watch" }));
    await wait(50);
    popup.destroy();

    const one = await connect(`${dir}/ext6.sock`);
    one.write(frame({ t: "tab", domain: "music.youtube.com", playing: true }));
    await wait(50);
    const two = await connect(`${dir}/ext6.sock`);
    two.write(frame({ t: "tab", domain: "twitch.tv", playing: true }));
    await wait(50);
    one.destroy(); // overtaken: the other Firefox's report stands
    await wait(50);
    two.destroy();
    await wait(50);
    assert.deepEqual(tabs, [["music.youtube.com", true], ["twitch.tv", true], ["twitch.tv", false]]);
});

test("extension: watch gets only the browser's keys, framed; tab still works on the same connection", async () => {
    const state = new State({ "range:day": { total: 9 }, "sites:week": { total: 4 }, site: null });
    /** @type {(string | null)[]} */
    const tabs = [];
    await using _server = await serveExtension(`${dir}/ext3.sock`, state, (d) => tabs.push(d));

    // The background page never sends watch, and is never sent anything
    const quiet = await connect(`${dir}/ext3.sock`);
    /** @type {unknown[]} */
    const heard = [];
    quiet.on("data", (b) => heard.push(b));

    const sock = await connect(`${dir}/ext3.sock`);
    const it = frames(sock, 1 << 20);
    sock.write(frame({ t: "watch" }));
    assert.deepEqual(await next(it), { t: "snapshot", state: { site: null } });
    state.set("range:day", { total: 10 }); // the shell's key: not sent
    state.set("site", { domain: "github.com", since: 5 });
    assert.deepEqual(await next(it), { t: "patch", key: "site", value: { domain: "github.com", since: 5 } });

    // A second watch doesn't subscribe twice: the next frame is the next patch, not another snapshot
    sock.write(Buffer.concat([frame({ t: "watch" }), frame({ t: "tab", domain: "example.com", playing: false })]));
    await wait(50);
    assert.deepEqual(tabs, ["example.com"]);
    state.set("site", null);
    assert.deepEqual(await next(it), { t: "patch", key: "site", value: null });

    // The range the popup shows: the browser's version of it, never the shell's
    sock.write(frame({ t: "view", range: "week" }));
    assert.deepEqual(await next(it), { t: "patch", key: "sites:week", value: { total: 4 } });
    sock.write(frame({ t: "view", range: "day" }));
    state.set("range:day", { total: 11 });
    state.set("sites:day", { total: 5 });
    assert.deepEqual(await next(it), { t: "patch", key: "sites:day", value: { total: 5 } });

    assert.equal(heard.length, 0);
    quiet.destroy();
    sock.destroy();
});

test("extension: a view before watch cuts the connection", async () => {
    await using _server = await serveExtension(`${dir}/ext5.sock`, new State({}), () => {});
    const sock = await connect(`${dir}/ext5.sock`);
    sock.write(frame({ t: "view", range: "week" }));
    await once(sock, "close");
});

test("extension: at most four connections at a time", async () => {
    await using _server = await serveExtension(`${dir}/ext2.sock`, new State({}), () => {});
    const socks = await Promise.all([1, 2, 3, 4, 5].map(() => connect(`${dir}/ext2.sock`)));
    await once(socks[4], "close");
    assert.ok(socks.slice(0, 4).every((s) => !s.destroyed));
    for (const s of socks) s.destroy();
});
