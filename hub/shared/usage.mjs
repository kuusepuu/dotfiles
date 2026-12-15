// @ts-check
// Usage arithmetic shared by the clients (the shell and the extension's popup). QML-safe: no async, no `catch {`.
// The shell imports it as quickshell/lib/usage.mjs: that directory is a symlink to this one.
//
// The hub publishes closed intervals only. The open one grows between patches, so each client adds its live
// seconds itself, on its own clock.

/**
 * Time spent on one app or domain.
 *
 * @typedef {object} Usage
 * @property {string} name - an app's window class, or a domain
 * @property {number} secs
 */

/**
 * Adds the open interval's live seconds to a list of closed-interval usage: to `name`'s entry, or as a new entry.
 * Returns a new list, most time first, and leaves `list` as it was. Nothing is added while `name` is empty or
 * `secs` isn't positive.
 *
 * @param {Usage[] | null | undefined} list
 * @param {string | null | undefined} name - what the open interval is on
 * @param {number} secs - how long it has been open, within the list's range
 * @returns {Usage[]}
 */
export function withOpen(list, name, secs) {
    const out = (list ?? []).map((u) => ({ name: u.name, secs: u.secs }));
    if (name && secs > 0) {
        const u = out.find((x) => x.name === name);
        if (u) u.secs += secs;
        else out.push({ name, secs });
    }
    return out.sort((a, b) => b.secs - a.secs);
}

/**
 * The seconds in a list of usage, added up.
 *
 * @param {Usage[]} list
 * @returns {number}
 */
export function totalSecs(list) {
    return list.reduce((a, u) => a + u.secs, 0);
}

/**
 * One row of a range's breakdown: the time tracked from `at` until the next row starts.
 *
 * @typedef {object} Bucket
 * @property {number} at - the row's start, unix seconds
 * @property {number} secs
 */

/**
 * The part of the open interval that falls in `[from, to)`, up to `now`. Zero while nothing is open.
 *
 * @param {number | null | undefined} since - when the open interval began, unix seconds
 * @param {number} from - unix seconds
 * @param {number} to - unix seconds
 * @param {number} now - unix seconds
 * @returns {number} seconds
 */
export function openSecs(since, from, to, now) {
    if (since === null || since === undefined) return 0;
    return Math.max(0, Math.min(now, to) - Math.max(since, from));
}

/**
 * Adds the open interval to every breakdown row it overlaps, so one that began before midnight counts toward both
 * days. Returns new rows and leaves `buckets` as it was.
 *
 * @param {Bucket[] | null | undefined} buckets - ascending, as the hub sends them
 * @param {number} to - where the last row ends, unix seconds
 * @param {number | null | undefined} since - when the open interval began, unix seconds
 * @param {number} now - unix seconds
 * @returns {Bucket[]}
 */
export function bucketsWithOpen(buckets, to, since, now) {
    const list = buckets ?? [];
    return list.map((b, i) => ({
        at: b.at,
        secs: b.secs + openSecs(since, b.at, i + 1 < list.length ? list[i + 1].at : to, now),
    }));
}

/**
 * The entries whose name holds `query`, ignoring case and surrounding spaces. An empty query keeps everything.
 *
 * @param {Usage[]} list
 * @param {string} query
 * @returns {Usage[]}
 */
export function filterUsage(list, query) {
    const q = query.trim().toLowerCase();
    if (!q) return list;
    return list.filter((u) => u.name.toLowerCase().includes(q));
}
