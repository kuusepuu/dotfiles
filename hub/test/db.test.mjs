// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { openDb } from "../server/db.mjs";

const H = 3600;

test("usage clips intervals to the range and groups by app and domain", () => {
    using db = openDb(":memory:");
    db.insert(0, 2 * H, "kitty", null);
    db.insert(2 * H, 3 * H, "firefox", "github.com");
    db.insert(3 * H, 5 * H, "firefox", "youtube.com");
    const u = db.usage(H, 4 * H);
    assert.deepEqual(u.apps.map((a) => ({ ...a })), [{ name: "firefox", secs: 2 * H }, { name: "kitty", secs: H }]);
    assert.deepEqual(u.domains.map((a) => ({ ...a })), [
        { name: "github.com", secs: H },
        { name: "youtube.com", secs: H },
    ]);
    assert.equal(u.total, 3 * H);
});

test("extend moves an interval's end", () => {
    using db = openDb(":memory:");
    const id = db.insert(0, 10, "kitty", null);
    db.extend(id, 20);
    assert.equal(db.usage(0, 100).total, 20);
});

test("week: one row per day, empty days are 0, midnight-spanning intervals count toward both days", () => {
    using db = openDb(":memory:");
    const D = 24 * H;
    const bounds = [0, D, 2 * D, 3 * D];
    db.insert(D - H, D + 2 * H, "kitty", null); // 1h on day 0, 2h on day 1
    const w = db.week(bounds, 3 * D);
    assert.deepEqual(w.days.map((d) => ({ ...d })), [
        { day: 0, secs: H },
        { day: D, secs: 2 * H },
        { day: 2 * D, secs: 0 },
    ]);
    assert.equal(w.from, 0);
    assert.equal(w.total, 3 * H);
});
