// @ts-check
// Formatting and calendar helpers shared by the server, the extension and the shell. QML-safe: no async, no `catch {`.
// The shell imports it as quickshell/lib/format.mjs: that directory is a symlink to this one.

/**
 * Formats seconds into a compact duration string (`42` -> `"<1m"`, `300` -> `"5m"`, `7500` -> `"2h 05m"`).
 *
 * @param {number} secs
 * @returns {string}
 */
export function formatDuration(secs) {
    const m = Math.floor(secs / 60);
    if (m < 1) return "<1m";
    if (m < 60) return m + "m";
    return Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
}

/**
 * The site of a web page's URL, without a leading `www.` (`"https://www.youtube.com/watch?v=…"` ->
 * `"youtube.com"`). Anything that isn't an http(s) URL, such as `about:` pages and files, gives `null`.
 *
 * @param {string} url
 * @returns {string | null}
 */
export function domainOf(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        return u.hostname.replace(/^www\./, "") || null;
    } catch (_e) {
        return null;
    }
}

/**
 * The most recent local midnight.
 *
 * @param {number} [nowMs=Date.now()] - unix ms
 * @returns {number} unix seconds
 */
export function dayStart(nowMs = Date.now()) {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    return Math.floor(d.getTime() / 1000);
}

/**
 * The local midnights of the last `n` days including today, oldest first, plus the coming midnight: `n + 1`
 * bounds for `n` days. Built with `setDate`, not `- 86400`, because DST days are 23 or 25 hours long.
 *
 * @param {number} n - how many days
 * @param {number} [nowMs=Date.now()] - unix ms
 * @returns {number[]} unix seconds, ascending
 */
export function dayBounds(n, nowMs = Date.now()) {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - (n - 1));
    const out = [];
    for (let i = 0; i <= n; i++) {
        out.push(Math.floor(d.getTime() / 1000));
        d.setDate(d.getDate() + 1);
    }
    return out;
}

const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/**
 * The two-letter local weekday of a moment (`"Mo"`).
 *
 * @param {number} secs - unix seconds
 * @returns {string}
 */
export function weekday(secs) {
    return WEEKDAYS[new Date(secs * 1000).getDay()];
}

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October",
    "November", "December"];

/**
 * The bounds of a calendar range in local time, split into the rows of its breakdown: one bound per row start, plus
 * the period's end. Day is one row; week is Monday to Sunday; month is its days; year is its 12 months; all is every
 * month from the first tracked one to the current one. The whole period is covered, rows still to come included.
 * Built with `setDate`/`setMonth`, never by adding seconds, because DST days are 23 or 25 hours long.
 *
 * @param {string} range - `"day"`, `"week"`, `"month"`, `"year"` or `"all"`
 * @param {number} [nowMs=Date.now()] - unix ms
 * @param {number | null} [firstSec] - for `"all"`: when tracking began, unix seconds; this month when left out
 * @returns {number[]} unix seconds, ascending
 * @throws {RangeError} for any other range
 */
export function periodBounds(range, nowMs = Date.now(), firstSec = null) {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    let rows = 1;
    let months = false;
    if (range === "day") {
        rows = 1;
    } else if (range === "week") {
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // back to Monday
        rows = 7;
    } else if (range === "month") {
        d.setDate(1);
        rows = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate(); // day 0 of the next month: the last
    } else if (range === "year") {
        d.setMonth(0, 1);
        rows = 12;
        months = true;
    } else if (range === "all") {
        const now = new Date(d.getTime());
        if (firstSec !== null && firstSec * 1000 < nowMs) d.setTime(firstSec * 1000);
        d.setHours(0, 0, 0, 0);
        d.setDate(1);
        rows = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth() + 1;
        months = true;
    } else {
        throw new RangeError(`unknown range: ${range}`);
    }
    const out = [];
    for (let i = 0; i <= rows; i++) {
        out.push(Math.floor(d.getTime() / 1000));
        if (months) d.setMonth(d.getMonth() + 1);
        else d.setDate(d.getDate() + 1);
    }
    return out;
}

/**
 * The label of one row of a range's breakdown, from the row's start: week `"Mo"`, day and month `"02 Tu"`,
 * year `"Nov"`, all `"Nov 2026"`.
 *
 * @param {string} range
 * @param {number} secs - the row's start, unix seconds
 * @returns {string}
 */
export function bucketLabel(range, secs) {
    const d = new Date(secs * 1000);
    const month = MONTHS[d.getMonth()].slice(0, 3);
    if (range === "week") return WEEKDAYS[d.getDay()];
    if (range === "year") return month;
    if (range === "all") return month + " " + d.getFullYear();
    return String(d.getDate()).padStart(2, "0") + " " + WEEKDAYS[d.getDay()];
}

/**
 * A range's heading, from its start: `"Today"`, `"This week"`, `"December"`, `"2026"`, `"Since Oct 2026"`.
 *
 * @param {string} range
 * @param {number} from - the range's start, unix seconds
 * @returns {string}
 */
export function rangeTitle(range, from) {
    const d = new Date(from * 1000);
    if (range === "day") return "Today";
    if (range === "week") return "This week";
    if (range === "month") return MONTHS[d.getMonth()];
    if (range === "year") return String(d.getFullYear());
    return "Since " + MONTHS[d.getMonth()].slice(0, 3) + " " + d.getFullYear();
}
