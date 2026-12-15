// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketsWithOpen, filterUsage, openSecs, totalSecs, withOpen } from "#shared/usage.mjs";

const closed = [
    { name: "a.com", secs: 100 },
    { name: "b.com", secs: 50 },
];

test("withOpen adds the live seconds to an entry that is already there, and re-sorts", () => {
    assert.deepEqual(withOpen(closed, "b.com", 70), [
        { name: "b.com", secs: 120 },
        { name: "a.com", secs: 100 },
    ]);
});

test("withOpen appends what the open interval is on when it has no closed time yet", () => {
    assert.deepEqual(withOpen(closed, "c.com", 75), [
        { name: "a.com", secs: 100 },
        { name: "c.com", secs: 75 },
        { name: "b.com", secs: 50 },
    ]);
});

test("withOpen adds nothing without a name or a positive number of seconds", () => {
    for (const [name, secs] of /** @type {const} */ ([[null, 10], ["", 10], [undefined, 10], ["a.com", 0], ["a.com", -5]])) {
        assert.deepEqual(withOpen(closed, name, secs), closed);
    }
    assert.deepEqual(withOpen(null, "a.com", 5), [{ name: "a.com", secs: 5 }]);
});

test("withOpen leaves its input alone", () => {
    const before = structuredClone(closed);
    withOpen(closed, "a.com", 1000);
    assert.deepEqual(closed, before);
});

test("totalSecs adds up a list", () => {
    assert.equal(totalSecs(closed), 150);
    assert.equal(totalSecs([]), 0);
});

test("openSecs is the open interval's part of a range, up to now", () => {
    assert.equal(openSecs(100, 0, 1000, 160), 60); // inside
    assert.equal(openSecs(100, 130, 1000, 160), 30); // began before the range: from the range's start
    assert.equal(openSecs(100, 0, 120, 160), 20); // the range ended before now
    assert.equal(openSecs(500, 0, 120, 600), 0); // began after the range
    assert.equal(openSecs(null, 0, 1000, 160), 0);
    assert.equal(openSecs(undefined, 0, 1000, 160), 0);
});

test("bucketsWithOpen splits the open interval over the rows it spans, and leaves its input alone", () => {
    const rows = [{ at: 0, secs: 5 }, { at: 100, secs: 0 }, { at: 200, secs: 0 }];
    const before = structuredClone(rows);
    assert.deepEqual(bucketsWithOpen(rows, 300, 80, 150), [{ at: 0, secs: 25 }, { at: 100, secs: 50 }, { at: 200, secs: 0 }]);
    assert.deepEqual(bucketsWithOpen(rows, 300, null, 150), rows);
    assert.deepEqual(rows, before);
    assert.deepEqual(bucketsWithOpen(null, 300, 80, 150), []);
});

test("filterUsage keeps the names that hold the query, ignoring case and spaces", () => {
    const list = [{ name: "github.com", secs: 3 }, { name: "GitLab.com", secs: 2 }, { name: "youtube.com", secs: 1 }];
    assert.deepEqual(filterUsage(list, " GIT ").map((u) => u.name), ["github.com", "GitLab.com"]);
    assert.equal(filterUsage(list, "  "), list);
    assert.deepEqual(filterUsage(list, "zzz"), []);
});
