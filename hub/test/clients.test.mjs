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
import { lines } from "../server/util.mjs";

const dir = await mkdtemp(`${tmpdir()}/hub-test-`);
after(() => rm(dir, { recursive: true, force: true }));

/** @param {string} path */
async function connect(path) {
    const sock = net.connect(path);
    await once(sock, "connect");
    return sock;
}

/** @param {unknown} msg */
function frame(msg) {
    const body = Buffer.from(JSON.stringify(msg));
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    return Buffer.concat([head, body]);
}

test("shell: snapshot on connect, patches after, idle messages in, count tracked", async () => {
    const state = new State({ today: null });
    /** @type {[boolean, number | undefined][]} */
    const idles = [];
    /** @type {number[]} */
    const counts = [];
    await using _server = await serveShell(`${dir}/shell.sock`, state, (i, s) => idles.push([i, s]), (n) => counts.push(n));

    const sock = await connect(`${dir}/shell.sock`);
    const it = lines(sock);
    assert.deepEqual(JSON.parse((await it.next()).value ?? ""), { t: "snapshot", state: { today: null } });
    state.set("today", { total: 1 });
    assert.deepEqual(JSON.parse((await it.next()).value ?? ""), { t: "patch", key: "today", value: { total: 1 } });

    sock.write("garbage\n" + encode({ t: "patch", key: "today", value: 2 }) + encode({ t: "idle", idle: true, since: 5 }));
    await wait(50);
    assert.deepEqual(idles, [[true, 5]]); // garbage and the shell-may-not-send type are ignored
    sock.destroy();
    await wait(50);
    assert.deepEqual(counts, [1, 0]);
});

test("extension: frames in, anything malformed or oversize cuts the connection", async () => {
    /** @type {(string | null)[]} */
    const tabs = [];
    await using _server = await serveExtension(`${dir}/ext.sock`, (d) => tabs.push(d));

    const good = await connect(`${dir}/ext.sock`);
    good.write(Buffer.concat([frame({ t: "tab", domain: "github.com" }), frame({ t: "tab", domain: null })]));
    await wait(50);
    assert.deepEqual(tabs, ["github.com", null]);

    for (const bad of [frame({ t: "idle", idle: true }), frame({ t: "tab", domain: "<b>" }), Buffer.from([0, 0, 1, 0])]) {
        const sock = await connect(`${dir}/ext.sock`);
        sock.on("error", () => {});
        sock.write(bad);
        await once(sock, "close");
    }
    assert.deepEqual(tabs, ["github.com", null]);
    good.destroy();
});

test("extension: at most two connections at a time", async () => {
    await using _server = await serveExtension(`${dir}/ext2.sock`, () => {});
    const socks = await Promise.all([1, 2, 3].map(() => connect(`${dir}/ext2.sock`)));
    const third = socks[2];
    await once(third, "close");
    assert.ok(!socks[0].destroyed && !socks[1].destroyed);
    for (const s of socks) s.destroy();
});
