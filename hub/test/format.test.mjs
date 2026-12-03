// @ts-check
// Calendar ranges, in a zone with DST, whatever zone the machine is in. Node reads TZ again when it changes.
process.env.TZ = "Europe/Tallinn";

import assert from "node:assert/strict";
import { test } from "node:test";
import { bucketLabel, formatDuration, periodBounds, rangeTitle } from "#shared/format.mjs";

/**
 * A local time as unix ms.
 *
 * @param {number} y
 * @param {number} m - 1–12
 * @param {number} d
 * @param {number} [h=12]
 * @returns {number}
 */
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();

/**
 * Unix seconds as a local `YYYY-MM-DD HH:mm`.
 *
 * @param {number} secs
 * @returns {string}
 */
const local = (secs) => {
    const d = new Date(secs * 1000);
    const p = (/** @type {number} */ n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
};

test("day is today, midnight to midnight", () => {
    assert.deepEqual(periodBounds("day", at(2026, 12, 2)).map(local), ["2026-12-02 00:00", "2026-12-03 00:00"]);
});

test("week runs Monday to Sunday, from any day of it", () => {
    // Monday 30 Nov 2026, the Tuesday after, and late on the Sunday
    for (const now of [at(2026, 11, 30), at(2026, 12, 1), at(2026, 12, 6, 23)]) {
        const b = periodBounds("week", now);
        assert.equal(b.length, 8);
        assert.equal(local(b[0]), "2026-11-30 00:00");
        assert.equal(local(b[7]), "2026-12-07 00:00");
    }
});

test("a week with a DST change has a 23-hour day, and every bound is a local midnight", () => {
    const b = periodBounds("week", at(2026, 3, 25)); // clocks go forward on Sunday 29 March 2026
    assert.equal(b[7] - b[6], 23 * 3600);
    for (const s of b) assert.match(local(s), / 00:00$/);
});

test("month has one row per day of the month, leap years included", () => {
    assert.equal(periodBounds("month", at(2026, 12, 2)).length - 1, 31);
    assert.equal(periodBounds("month", at(2027, 2, 10)).length - 1, 28);
    assert.equal(periodBounds("month", at(2028, 2, 29)).length - 1, 29);
    const b = periodBounds("month", at(2026, 11, 30));
    assert.equal(local(b[0]), "2026-11-01 00:00");
    assert.equal(local(b[b.length - 1]), "2026-12-01 00:00");
});

test("year has its 12 months", () => {
    const b = periodBounds("year", at(2026, 12, 2));
    assert.equal(b.length, 13);
    assert.equal(local(b[0]), "2026-01-01 00:00");
    assert.equal(local(b[3]), "2026-04-01 00:00");
    assert.equal(local(b[12]), "2027-01-01 00:00");
});

test("all runs month by month from the first tracked month to the current one", () => {
    const first = at(2025, 10, 26, 9) / 1000;
    const b = periodBounds("all", at(2026, 12, 2), first);
    assert.equal(b.length - 1, 15); // Oct 2025 … Dec 2026
    assert.equal(local(b[0]), "2025-10-01 00:00");
    assert.equal(local(b[b.length - 1]), "2027-01-01 00:00");
    // Nothing tracked yet, or a first time in the future (a clock that jumped back): just this month
    for (const f of [null, at(2027, 5, 1) / 1000]) {
        assert.deepEqual(periodBounds("all", at(2026, 12, 2), f).map(local), ["2026-12-01 00:00", "2027-01-01 00:00"]);
    }
});

test("an unknown range throws", () => {
    assert.throws(() => periodBounds("decade"), RangeError);
});

test("row labels and headings", () => {
    const s = at(2026, 12, 2) / 1000; // a Wednesday
    assert.equal(bucketLabel("week", s), "We");
    assert.equal(bucketLabel("month", s), "02 We");
    assert.equal(bucketLabel("year", s), "Dec");
    assert.equal(bucketLabel("all", s), "Dec 2026");
    assert.deepEqual(["day", "week", "month", "year", "all"].map((r) => rangeTitle(r, s)),
        ["Today", "This week", "December", "2026", "Since Dec 2026"]);
});

test("formatDuration", () => {
    assert.deepEqual([42, 300, 7500].map(formatDuration), ["<1m", "5m", "2h 05m"]);
});
