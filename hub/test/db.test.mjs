// @ts-check
// Days are local: these run in a zone with DST, whatever zone the machine is in. Node reads TZ again when it changes.
process.env.TZ = "Europe/Tallinn";
import assert from "node:assert/strict";
import { test } from "node:test";
import { dayBounds } from "#shared/format.mjs";
import { MAX_LIST, openDb } from "../server/db.mjs";

const H = 3600;
// Three local days in June, no DST change among them: their midnights, and the midnight after
const [D0, D1, D2, D3] = dayBounds(3, Date.UTC(2026, 5, 12, 12));

/**
 * A list as plain `[name, secs]` pairs, to compare.
 *
 * @param {{ name: string, secs: number }[]} list
 * @returns {[string, number][]}
 */
const pairs = (list) => list.map((u) => [u.name, u.secs]);

test("each app's and each domain's time adds up, most time first", () => {
    using db = openDb(":memory:");
    db.add(D0 + H, D0 + 3 * H, "kitty", null);
    db.add(D0 + 3 * H, D0 + 4 * H, "firefox", "github.com");
    db.add(D0 + 4 * H, D0 + 7 * H, "firefox", "youtube.com");
    db.add(D0 + 8 * H, D0 + 9 * H, "kitty", null); // the same app later that day: one total
    const r = db.range([D0, D1]);
    assert.deepEqual(pairs(r.apps), [["firefox", 4 * H], ["kitty", 3 * H]]);
    assert.deepEqual(pairs(r.domains), [["youtube.com", 3 * H], ["github.com", H]]);
    assert.equal(r.total, 7 * H);
    assert.equal(r.appCount, 2);
    assert.equal(r.domainCount, 2);
});

test("range: one row per bound, empty rows are 0, an interval across midnight counts toward both days", () => {
    using db = openDb(":memory:");
    db.add(D1 - H, D1 + 2 * H, "kitty", null); // 1h on day 0, 2h on day 1
    db.add(D3 + H, D3 + 2 * H, "zed", null); // after the range
    const r = db.range([D0, D1, D2, D3]);
    assert.deepEqual(r.buckets.map((b) => [b.at, b.secs]), [[D0, H], [D1, 2 * H], [D2, 0]]);
    assert.equal(r.from, D0);
    assert.equal(r.to, D3);
    assert.equal(r.total, 3 * H);
    assert.deepEqual(pairs(r.apps), [["kitty", 3 * H]]);
    // A range of one day takes only that day's part
    assert.deepEqual(pairs(db.range([D1, D2]).apps), [["kitty", 2 * H]]);
});

test("the day the clocks go back is 25 hours long, and an interval over it is split at its midnights", () => {
    using db = openDb(":memory:");
    // 2026-10-25 in Tallinn: 04:00 EEST becomes 03:00 EET
    const [a, b, c, d] = dayBounds(3, Date.UTC(2026, 9, 26, 12));
    assert.equal(c - b, 25 * H);
    db.add(b - H, c + H, "kitty", null);
    assert.deepEqual(db.range([a, b, c, d]).buckets.map((x) => x.secs), [H, 25 * H, H]);
});

test("sites: domains only, in the lists, the total and the rows", () => {
    using db = openDb(":memory:");
    db.add(D0, D0 + H, "kitty", null);
    db.add(D0 + H, D0 + 2 * H, "firefox", "github.com");
    db.add(D1, D1 + H, "firefox", "github.com");
    db.add(D1 + H, D1 + 2 * H, "firefox", null); // a new tab page: browser time, but no site
    const s = db.sites([D0, D1, D2]);
    assert.deepEqual(Object.keys(s).sort(), ["buckets", "domainCount", "domains", "from", "to", "total"]);
    assert.equal(s.total, 2 * H);
    assert.deepEqual(s.buckets.map((b) => b.secs), [H, H]);
    assert.deepEqual(pairs(s.domains), [["github.com", 2 * H]]);
    assert.equal(db.range([D0, D1, D2]).total, 4 * H); // the app side has all of it
});

test("lists stop at MAX_LIST entries, while the total and the counts cover them all", () => {
    using db = openDb(":memory:");
    for (let i = 0; i <= MAX_LIST; i++) db.add(D0 + i * 10, D0 + i * 10 + 10, `app${i}`, `site${i}.com`);
    const r = db.range([D0, D1]);
    assert.equal(r.apps.length, MAX_LIST);
    assert.equal(r.domains.length, MAX_LIST);
    assert.equal(r.total, (MAX_LIST + 1) * 10);
    assert.equal(r.appCount, MAX_LIST + 1);
    assert.equal(r.domainCount, MAX_LIST + 1);
    const s = db.sites([D0, D1]);
    assert.equal(s.domains.length, MAX_LIST);
    assert.equal(s.total, (MAX_LIST + 1) * 10);
    assert.equal(s.domainCount, MAX_LIST + 1);
});

test("an empty interval records nothing, not even its app", () => {
    using db = openDb(":memory:");
    db.add(D0 + H, D0 + H, "kitty", "github.com");
    const r = db.range([D0, D1]);
    assert.equal(r.appCount, 0);
    assert.equal(r.domainCount, 0);
    assert.equal(db.first(), null);
});

test("first is the oldest day with time, as its midnight", () => {
    using db = openDb(":memory:");
    assert.equal(db.first(), null);
    db.add(D2 + H, D2 + 2 * H, "kitty", null);
    db.add(D0 + 5 * H, D0 + 6 * H, "zed", null);
    assert.equal(db.first(), D0);
});
