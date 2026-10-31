// @ts-check
import { DatabaseSync } from "node:sqlite";

/** @typedef {{ name: string, secs: number }} Usage */
/** @typedef {{ apps: Usage[], domains: Usage[], total: number }} Summary */
/** @typedef {{ day: number, secs: number }} Day */

// Focus history as intervals: one row per stretch of focus on one app (+ domain for browsers).
// Times are unix seconds. Rows are written only when an interval closes.
// node:sqlite runs SQLite in defensive mode with extension loading off; nothing here turns either back on.
/** @param {string} path  a file path, or ":memory:" in tests */
export function openDb(path) {
    const db = new DatabaseSync(path);
    db.exec(`
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA trusted_schema = OFF;
        CREATE TABLE IF NOT EXISTS intervals (
            id       INTEGER PRIMARY KEY,
            start_at INTEGER NOT NULL,
            end_at   INTEGER NOT NULL,
            app      TEXT    NOT NULL,
            domain   TEXT
        );
        CREATE INDEX IF NOT EXISTS intervals_end ON intervals (end_at);
    `);

    const insert = db.prepare("INSERT INTO intervals (start_at, end_at, app, domain) VALUES (?, ?, ?, ?)");
    const extend = db.prepare("UPDATE intervals SET end_at = ? WHERE id = ?");
    // Intervals overlapping [from, to), clipped to it, so one that spans midnight counts toward both days.
    const overlap = (from = ":from", to = ":to") => `MIN(end_at, ${to}) - MAX(start_at, ${from})`;
    const byApp = db.prepare(`
        SELECT app AS name, SUM(${overlap()}) AS secs FROM intervals
        WHERE end_at > :from AND start_at < :to
        GROUP BY app ORDER BY secs DESC, name`);
    const byDomain = db.prepare(`
        SELECT domain AS name, SUM(${overlap()}) AS secs FROM intervals
        WHERE end_at > :from AND start_at < :to AND domain IS NOT NULL
        GROUP BY domain ORDER BY secs DESC, name`);
    // Per-day totals in one pass: the day bounds come in as a JSON array and json_each turns it into a table
    // of [day, next) ranges to join against. Days with nothing tracked still get a row (LEFT JOIN, 0).
    const byDay = db.prepare(`
        WITH bounds(day, next) AS (
            SELECT value, LEAD(value) OVER (ORDER BY key) FROM json_each(:bounds)
        )
        SELECT day, COALESCE(SUM(${overlap("day", "next")}), 0) AS secs
        FROM bounds LEFT JOIN intervals ON end_at > day AND start_at < next
        WHERE next IS NOT NULL
        GROUP BY day ORDER BY day`);

    /** @param {number} from @param {number} to @returns {Summary} */
    const usage = (from, to) => {
        const apps = /** @type {Usage[]} */ (byApp.all({ from, to }));
        const domains = /** @type {Usage[]} */ (byDomain.all({ from, to }));
        return { apps, domains, total: apps.reduce((a, u) => a + u.secs, 0) };
    };

    return {
        /** @param {number} start @param {number} end @param {string} app @param {string | null} domain */
        insert(start, end, app, domain) {
            return Number(insert.run(start, end, app, domain).lastInsertRowid);
        },
        /** @param {number} id @param {number} end */
        extend(id, end) {
            extend.run(end, id);
        },
        usage,
        /**
         * @param {number[]} bounds  n + 1 ascending day starts for n days (see dayBounds in shared/format.mjs)
         * @param {number} to  usage is counted up to here (now), not to the end of the last day
         * @returns {Summary & { from: number, days: Day[] }}
         */
        week(bounds, to) {
            const days = /** @type {Day[]} */ (byDay.all({ bounds: JSON.stringify(bounds) }));
            return { from: bounds[0], days, ...usage(bounds[0], to) };
        },
        [Symbol.dispose]() {
            db.close();
        },
    };
}

/** @typedef {ReturnType<typeof openDb>} Db */
