// @ts-check
// Formatting and calendar helpers shared by the server and the shell. QML-safe: no async, no `catch {`.

/** @param {number} bytesPerSec */
export function formatRate(bytesPerSec) {
    const b = bytesPerSec;
    if (b < 1024 * 1024) return Math.round(b / 1024) + " KB/s";
    if (b < 1024 * 1024 * 1024) return (b / 1048576).toFixed(1) + " MB/s";
    return (b / 1073741824).toFixed(1) + " GB/s";
}

// 42 → "<1m", 300 → "5m", 7500 → "2h 05m"
/** @param {number} secs */
export function formatDuration(secs) {
    const m = Math.floor(secs / 60);
    if (m < 1) return "<1m";
    if (m < 60) return m + "m";
    return Math.floor(m / 60) + "h " + String(m % 60).padStart(2, "0") + "m";
}

// "https://www.youtube.com/watch?v=…" → "youtube.com"; non-web pages → null
/** @param {string} url @returns {string | null} */
export function domainOf(url) {
    try {
        const u = new URL(url);
        if (u.protocol !== "http:" && u.protocol !== "https:") return null;
        return u.hostname.replace(/^www\./, "") || null;
    } catch (_e) {
        return null;
    }
}

// Unix seconds of the most recent local midnight
/** @returns {number} */
export function dayStart(nowMs = Date.now()) {
    const d = new Date(nowMs);
    d.setHours(0, 0, 0, 0);
    return Math.floor(d.getTime() / 1000);
}

// The local midnights of the last `n` days including today, oldest first, plus the coming midnight:
// n + 1 bounds for n days. Built with setDate, not "- 86400", because DST days are 23 or 25 hours long.
/** @param {number} n @returns {number[]} */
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

// Unix seconds → "Mo"
/** @param {number} secs */
export function weekday(secs) {
    return WEEKDAYS[new Date(secs * 1000).getDay()];
}
