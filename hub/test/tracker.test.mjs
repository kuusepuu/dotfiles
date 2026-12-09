// @ts-check
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { beforeEach, mock, test } from "node:test";
import { RANGES } from "#shared/protocol.mjs";
import { openDb } from "../server/db.mjs";
import { State } from "../server/state.mjs";
import { Tracker } from "../server/tracker.mjs";

const T0 = Date.UTC(2026, 9, 31, 10); // a fixed "now"; mocked timers move it

/**
 * Moves the mocked clock forward in 10 s steps. `mock.timers.tick()` sets Date to the end of the tick before running
 * the timers in it, so one long tick looks like a suspend to the heartbeat. Real time moves in steps; so does this.
 *
 * @param {number} ms
 */
function advance(ms) {
    for (; ms > 0; ms -= 10_000) mock.timers.tick(Math.min(ms, 10_000));
}

beforeEach(() => {
    mock.timers.reset();
    mock.timers.enable({ apis: ["Date", "setTimeout", "setInterval"], now: T0 });
});

function setup() {
    const db = openDb(":memory:");
    const state = new State({});
    /** @type {Record<string, any>} */
    const seen = {};
    state.subscribe((line) => {
        const m = JSON.parse(line);
        if (m.t === "patch") seen[m.key] = m.value;
    });
    const tracker = new Tracker(db, state, new Set(["firefox"]));
    return {
        db,
        tracker,
        seen,
        apps: () => Object.fromEntries(db.usage(0, 2 ** 31).apps.map((a) => [a.name, a.secs])),
        domains: () => Object.fromEntries(db.usage(0, 2 ** 31).domains.map((a) => [a.name, a.secs])),
        [Symbol.dispose]() {
            tracker[Symbol.dispose]();
            db[Symbol.dispose]();
        },
    };
}

test("focus changes become intervals; the open one is published as current", () => {
    using t = setup();
    t.tracker.setFocus("kitty");
    assert.equal(t.seen.current.app, "kitty");
    advance(60_000);
    t.tracker.setFocus("zed");
    advance(30_000);
    t.tracker.setFocus(null);
    assert.deepEqual(t.apps(), { kitty: 60, zed: 30 });
    assert.equal(t.seen.current, null);
    assert.equal(t.seen["range:day"].total, 90);
});

test("a blip shorter than the merge gap doesn't split an interval", () => {
    using t = setup();
    t.tracker.setFocus("kitty");
    advance(20_000);
    t.tracker.setFocus(null);
    advance(1_000);
    t.tracker.setFocus("kitty");
    advance(20_000);
    t.tracker.setFocus(null);
    assert.equal(t.db.usage(0, 2 ** 31).apps.length, 1);
    assert.deepEqual(t.apps(), { kitty: 41 });
});

test("domains are credited only while the browser has focus", () => {
    using t = setup();
    t.tracker.setTab("youtube.com", false); // Firefox isn't focused: nothing
    t.tracker.setFocus("zed");
    advance(10_000);
    t.tracker.setFocus("firefox");
    advance(10_000);
    t.tracker.setFocus("zed");
    advance(10_000);
    t.tracker.setFocus(null);
    assert.deepEqual(t.domains(), { "youtube.com": 10 });
});

test("idle cuts the interval back to when idleness began, but never into the future", () => {
    using t = setup();
    t.tracker.setFocus("kitty");
    advance(600_000);
    t.tracker.setIdle(true, Date.now() - 300_000);
    assert.deepEqual(t.apps(), { kitty: 300 });
    t.tracker.setIdle(false);
    advance(10_000);
    t.tracker.setIdle(true, Date.now() + 3_600_000); // a lying peer
    assert.equal(t.apps().kitty, 310);
});

test("idle doesn't cut a browser whose active tab is playing; the cut comes when it stops", () => {
    using t = setup();
    t.tracker.setFocus("firefox");
    t.tracker.setTab("twitch.tv", true);
    advance(600_000);
    t.tracker.setIdle(true, Date.now() - 300_000);
    assert.equal(t.seen.current.domain, "twitch.tv"); // still open
    assert.deepEqual(t.domains(), {});
    advance(60_000);
    t.tracker.setTab("twitch.tv", false); // the stream ends: idle from now
    assert.equal(t.seen.current, null);
    assert.deepEqual(t.domains(), { "twitch.tv": 660 });
    t.tracker.setTab("twitch.tv", true); // the next one autoplays
    advance(10_000);
    t.tracker.setIdle(false);
    t.tracker.setFocus(null);
    assert.deepEqual(t.domains(), { "twitch.tv": 670 });
});

test("idle dated back to the last input is cut no earlier than when the tab stopped playing", () => {
    using t = setup();
    t.tracker.setFocus("firefox");
    t.tracker.setTab("youtube.com", true); // the last input: a clip starts
    advance(480_000);
    t.tracker.setTab("youtube.com", false); // it ends before the idle timeout
    advance(120_000);
    t.tracker.setIdle(true, Date.now() - 600_000);
    assert.equal(t.seen.current, null);
    assert.deepEqual(t.domains(), { "youtube.com": 480 });
});

test("sound from a browser that has lost focus doesn't hold back the idle cut", () => {
    using t = setup();
    t.tracker.setFocus("firefox");
    t.tracker.setTab("youtube.com", true);
    advance(60_000);
    t.tracker.setFocus("kitty"); // the last input; the clip plays on in the background
    advance(480_000);
    t.tracker.setTab("youtube.com", false);
    advance(120_000);
    t.tracker.setIdle(true, Date.now() - 600_000);
    assert.deepEqual(t.apps(), { firefox: 60 });
});

test("a tab playing in the browser doesn't keep another app from going idle", () => {
    using t = setup();
    t.tracker.setTab("music.youtube.com", true);
    t.tracker.setFocus("kitty");
    advance(600_000);
    t.tracker.setIdle(true, Date.now() - 300_000);
    assert.equal(t.seen.current, null);
    assert.deepEqual(t.apps(), { kitty: 300 });
});

test("a heartbeat that arrives late (suspend) splits the gap out", () => {
    using t = setup();
    t.tracker.setFocus("kitty");
    mock.timers.tick(30_000); // heartbeat on time
    // Suspended: the clock jumps 1h without timers firing, then the next heartbeat runs
    mock.timers.setTime(Date.now() + 3_600_000 - 30_000);
    mock.timers.tick(30_000);
    t.tracker.setFocus(null);
    assert.deepEqual(t.apps(), { kitty: 30 }); // cut at the last on-time beat; the hour asleep is not counted
});

test("window classes are length-capped", () => {
    using t = setup();
    t.tracker.setFocus("x".repeat(10_000));
    assert.equal(t.seen.current.app.length, 256);
});

test("the extension's keys hold domains only: sites for the totals, site while the open interval has one", () => {
    using t = setup();
    t.tracker.setTab("github.com", false);
    t.tracker.setFocus("firefox");
    assert.deepEqual(t.seen.site, { domain: "github.com", since: T0 / 1000 });
    advance(60_000);
    t.tracker.setFocus("kitty");
    assert.equal(t.seen.site, null); // the open interval is kitty's, which has no domain
    const day = t.seen["sites:day"];
    assert.deepEqual(day, {
        range: "day",
        from: t.seen["range:day"].from,
        to: t.seen["range:day"].to,
        total: 60,
        domains: [{ name: "github.com", secs: 60 }],
        domainCount: 1,
        buckets: [{ at: t.seen["range:day"].from, secs: 60 }],
    });
    assert.deepEqual(t.seen["sites:week"].domains, [{ name: "github.com", secs: 60 }]);
    for (const r of RANGES) {
        const json = JSON.stringify(t.seen[`sites:${r}`]);
        assert.ok(!json.includes("kitty") && !json.includes("firefox") && !json.includes("apps"), r);
    }
});

test("ranges are calendar periods: the week starts on Monday, the month has all its days", () => {
    using t = setup();
    t.tracker.setFocus("kitty");
    advance(60_000);
    t.tracker.setFocus(null);
    const week = t.seen["range:week"];
    assert.equal(new Date(week.from * 1000).getDay(), 1);
    assert.equal(week.buckets.length, 7);
    assert.equal(week.total, 60);
    assert.equal(t.seen["range:month"].buckets.length, 31); // October 2026
    assert.equal(t.seen["range:year"].buckets.length, 12);
    assert.equal(t.seen["range:all"].buckets.length, 1); // everything began this month
    assert.equal(t.seen["range:all"].total, 60);
});

test("a range is computed only while someone gets its key, and brought up to date when someone starts to", () => {
    using db = openDb(":memory:");
    /** @type {Tracker} */
    let tracker; // the hook needs it before it exists, as in main.mjs
    const state = new State({ current: null }, { refresh: (key) => tracker.publish(key) });
    tracker = new Tracker(db, state, new Set());
    using _tracker = tracker;
    /** @type {any[]} */
    const got = [];
    using sub = state.subscribe((l) => got.push(JSON.parse(l)), ["range:day", "current"]);
    assert.equal(got[0].state["range:day"].total, 0); // computed for the snapshot

    tracker.setFocus("kitty");
    advance(60_000);
    tracker.setFocus(null);
    assert.ok(!state.watched("range:month"));
    assert.ok(got.every((m) => m.t === "snapshot" || m.key === "range:day" || m.key === "current"));

    sub.setKeys(["range:day", "current", "range:month"]);
    const month = got[got.length - 1];
    assert.equal(month.key, "range:month");
    assert.equal(month.value.total, 60); // not a stale value: computed as it was asked for
});

/**
 * A database file in a directory of its own, removed when disposed.
 *
 * @returns {Promise<AsyncDisposable & { path: string }>}
 */
async function dbFile() {
    const dir = await mkdtemp(`${tmpdir()}/hub-tracker-`);
    return { path: `${dir}/hub.db`, [Symbol.asyncDispose]: () => rm(dir, { recursive: true, force: true }) };
}

/**
 * Each app's seconds in a database file, read the way the next start would open it.
 *
 * @param {string} path
 * @returns {Record<string, number>}
 */
function appsIn(path) {
    using db = openDb(path);
    return Object.fromEntries(db.usage(0, 2 ** 31).apps.map((a) => [a.name, a.secs]));
}

test("a hub that dies with an interval open loses at most one heartbeat of it", async () => {
    await using file = await dbFile();
    {
        using db = openDb(file.path);
        new Tracker(db, new State({}), new Set()).setFocus("kitty");
        advance(100_000); // heartbeats at 30, 60 and 90 s
        // Leaving the block closes the database without disposing the tracker, as a power loss would
    }
    assert.deepEqual(appsIn(file.path), { kitty: 90 });
    assert.deepEqual(appsIn(file.path), { kitty: 90 }); // written once, not again at every start
});

test("an interval that closes is not held: the next start doesn't write it again", async () => {
    await using file = await dbFile();
    {
        using db = openDb(file.path);
        using tracker = new Tracker(db, new State({}), new Set());
        tracker.setFocus("kitty");
        advance(100_000);
        tracker.setIdle(true, T0 + 40_000); // cut back to before the last heartbeat
        tracker.setFocus("zed");
        advance(10_000);
        tracker.setFocus(null);
    }
    assert.deepEqual(appsIn(file.path), { kitty: 40 });
});
