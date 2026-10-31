// @ts-check
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
import { openDb } from "../server/db.mjs";
import { State } from "../server/state.mjs";
import { Tracker } from "../server/tracker.mjs";

const T0 = Date.UTC(2026, 9, 31, 10); // a fixed "now"; mocked timers move it

// mock.timers.tick() sets Date to the end of the tick before running the timers in it, so one long tick looks
// like a suspend to the heartbeat. Real time moves in steps; so does this.
/** @param {number} ms */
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
    assert.equal(t.seen.today.total, 90);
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
    t.tracker.setTab("youtube.com"); // Firefox isn't focused: nothing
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
