// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { MAX_LIST, openDb } from "../server/db.mjs";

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

test("range: one row per bound, empty rows are 0, intervals spanning a bound count toward both rows", () => {
    using db = openDb(":memory:");
    const D = 24 * H;
    const bounds = [0, D, 2 * D, 3 * D];
    db.insert(D - H, D + 2 * H, "kitty", null); // 1h on day 0, 2h on day 1
    db.insert(5 * D, 6 * D, "zed", null); // after the range
    const r = db.range(bounds);
    assert.deepEqual(r.buckets.map((d) => ({ ...d })), [
        { at: 0, secs: H },
        { at: D, secs: 2 * H },
        { at: 2 * D, secs: 0 },
    ]);
    assert.equal(r.from, 0);
    assert.equal(r.to, 3 * D);
    assert.equal(r.total, 3 * H);
    assert.deepEqual(r.apps.map((a) => a.name), ["kitty"]);
});

test("sites: domains only, in the lists, the total and the rows", () => {
    using db = openDb(":memory:");
    db.insert(0, H, "kitty", null);
    db.insert(H, 3 * H, "firefox", "github.com");
    db.insert(3 * H, 4 * H, "firefox", null); // a new tab page: browser time, but no site
    const s = db.sites([0, 2 * H, 4 * H]);
    assert.deepEqual(Object.keys(s).sort(), ["buckets", "domainCount", "domains", "from", "to", "total"]);
    assert.equal(s.total, 2 * H);
    assert.deepEqual(s.buckets.map((d) => d.secs), [H, H]);
    assert.deepEqual(s.domains.map((d) => ({ ...d })), [{ name: "github.com", secs: 2 * H }]);
});

test("lists stop at MAX_LIST entries, while the total and the counts cover them all", () => {
    using db = openDb(":memory:");
    for (let i = 0; i <= MAX_LIST; i++) db.insert(i * 10, i * 10 + 10, `app${i}`, `site${i}.com`);
    const r = db.range([0, 100_000]);
    assert.equal(r.apps.length, MAX_LIST);
    assert.equal(r.domains.length, MAX_LIST);
    assert.equal(r.total, (MAX_LIST + 1) * 10);
    assert.equal(r.appCount, MAX_LIST + 1);
    assert.equal(r.domainCount, MAX_LIST + 1);
    const s = db.sites([0, 100_000]);
    assert.equal(s.domains.length, MAX_LIST);
    assert.equal(s.total, (MAX_LIST + 1) * 10);
    assert.equal(s.domainCount, MAX_LIST + 1);
});

test("first is when the oldest interval began", () => {
    using db = openDb(":memory:");
    assert.equal(db.first(), null);
    db.insert(500, 600, "kitty", null);
    db.insert(200, 300, "zed", null);
    assert.equal(db.first(), 200);
});

test("rename moves an app's time to another name, merging with time already there", () => {
    using db = openDb(":memory:");
    db.insert(0, 100, "steam_app_1", null);
    db.insert(100, 150, "Game", null);
    db.insert(150, 200, "kitty", null);
    assert.deepEqual(db.apps(), ["Game", "kitty", "steam_app_1"]);
    db.rename("steam_app_1", "Game");
    assert.deepEqual(db.apps(), ["Game", "kitty"]);
    assert.deepEqual(db.usage(0, 200).apps.map((u) => [u.name, u.secs]), [["Game", 150], ["kitty", 50]]);
});
