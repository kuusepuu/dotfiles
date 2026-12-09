// @ts-check
import { DatabaseSync } from "node:sqlite";
import { totalSecs } from "#shared/usage.mjs";

/** @typedef {import("#shared/usage.mjs").Usage} Usage */
/** @typedef {import("#shared/usage.mjs").Bucket} Bucket */

/**
 * Usage over a range of time.
 *
 * @typedef {object} Summary
 * @property {Usage[]} apps - most time first
 * @property {Usage[]} domains - most time first; only browser time with a known domain
 * @property {number} total - the sum of `apps`, in seconds
 */

/**
 * Usage over a calendar range, for the shell: the top of each list, and the breakdown.
 *
 * @typedef {object} Range
 * @property {number} from - the range's start, unix seconds
 * @property {number} to - its end, unix seconds
 * @property {number} total - all of the time in it, also what didn't make the lists
 * @property {Usage[]} apps - most time first, at most {@link MAX_LIST}
 * @property {Usage[]} domains - most time first, at most {@link MAX_LIST}
 * @property {number} appCount - how many apps have time in it, also those that didn't make the list
 * @property {number} domainCount - how many domains have time in it, also those that didn't make the list
 * @property {Bucket[]} buckets - one per row of the breakdown, empty rows included
 */

/**
 * The browser's share of a calendar range, for the extension: domains only.
 *
 * @typedef {object} Sites
 * @property {number} from - the range's start, unix seconds
 * @property {number} to - its end, unix seconds
 * @property {number} total - the time on any domain
 * @property {Usage[]} domains - most time first, at most {@link MAX_LIST}
 * @property {number} domainCount - how many domains have time in it, also those that didn't make the list
 * @property {Bucket[]} buckets - the time on any domain, per row
 */

/**
 * The focus history's operations, returned by {@link openDb}. Times are unix seconds.
 *
 * @typedef {object} DbOps
 * @property {(start: number, end: number, app: string, domain: string | null) => number} insert - writes a
 *   closed interval and returns its row id, for `extend`. Releases the held interval in the same transaction.
 * @property {(id: number, end: number) => void} extend - moves a written interval's end, when the same app and
 *   domain come back within the merge gap. Releases the held interval in the same transaction.
 * @property {(start: number, end: number, app: string, domain: string | null) => void} hold - records how far the
 *   open interval has got. Should the hub die before it closes, the next {@link openDb} writes it as it stood.
 * @property {() => void} release - forgets the held interval, for an open interval that closes without a write
 * @property {(from: number, to: number) => Summary} usage - usage in `[from, to)`, with intervals that cross either
 *   end clipped to it
 * @property {(bounds: number[]) => Range} range - usage over the rows that `bounds` delimits (see `periodBounds` in
 *   shared/format.mjs), and each row's total
 * @property {(bounds: number[]) => Sites} sites - the same, counting browser time with a domain only
 * @property {() => number | null} first - when the oldest interval began, or `null` while there is none
 * @property {() => string[]} apps - every app there is time for
 * @property {(from: string, to: string) => void} rename - moves all of an app's time to another name
 */

/**
 * The focus history: its operations, and disposal, which closes the database.
 *
 * @typedef {DbOps & Disposable} Db
 */

/** The longest list a range holds. Its total and counts still cover everything, so "All" stays small on the wire. */
export const MAX_LIST = 500;

/**
 * Opens (or creates) the focus history: one row per stretch of focus on one app, plus the domain for browsers.
 * Times are unix seconds, and rows are written only when an interval closes; until then, the open interval is held
 * in a table of its own that no query reads, and moved into the history here if the hub died holding it (power loss,
 * SIGKILL). node:sqlite runs SQLite in
 * defensive mode with extension loading off, and nothing here turns either back on.
 *
 * @param {string} path - a file path, or `":memory:"` in tests
 * @returns {Db}
 */
export function openDb(path) {
    const db = new DatabaseSync(path);
    db.exec(`
        PRAGMA journal_mode = WAL;    -- Concurrent reads/writes via append-only log
        PRAGMA synchronous = NORMAL;  -- Flush to disk on checkpoints, not every commit
        PRAGMA trusted_schema = OFF;  -- Block untrusted functions in triggers, views, and constraints
        CREATE TABLE IF NOT EXISTS intervals (
            id       INTEGER PRIMARY KEY,
            start_at INTEGER NOT NULL,
            end_at   INTEGER NOT NULL,
            app      TEXT    NOT NULL,
            domain   TEXT
        );
        CREATE INDEX IF NOT EXISTS intervals_end ON intervals (end_at);
        -- The open interval as of the last heartbeat: at most one row, gone whenever an interval closes
        CREATE TABLE IF NOT EXISTS held (
            id       INTEGER PRIMARY KEY CHECK (id = 1),
            start_at INTEGER NOT NULL,
            end_at   INTEGER NOT NULL,
            app      TEXT    NOT NULL,
            domain   TEXT
        );
        BEGIN;
        INSERT INTO intervals (start_at, end_at, app, domain)
            SELECT start_at, end_at, app, domain FROM held WHERE end_at > start_at;
        DELETE FROM held;
        COMMIT;
    `);

    const insert = db.prepare("INSERT INTO intervals (start_at, end_at, app, domain) VALUES (?, ?, ?, ?)");
    const extend = db.prepare("UPDATE intervals SET end_at = ? WHERE id = ?");
    const hold = db.prepare(`
        INSERT INTO held (id, start_at, end_at, app, domain) VALUES (1, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET start_at = excluded.start_at, end_at = excluded.end_at,
            app = excluded.app, domain = excluded.domain`);
    const release = db.prepare("DELETE FROM held");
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
    // Per-row totals in one pass: the row bounds come in as a JSON array and json_each turns it into a table
    // of [at, next) ranges to join against. Rows with nothing tracked still get one (LEFT JOIN, 0).
    const perRow = (where = "") => db.prepare(`
        WITH bounds(at, next) AS (
            SELECT value, LEAD(value) OVER (ORDER BY key) FROM json_each(:bounds)
        )
        SELECT at, COALESCE(SUM(${overlap("at", "next")}), 0) AS secs
        FROM bounds LEFT JOIN intervals ON end_at > at AND start_at < next ${where}
        WHERE next IS NOT NULL
        GROUP BY at ORDER BY at`);
    const byRow = perRow();
    const byRowSites = perRow("AND domain IS NOT NULL");
    const oldest = db.prepare("SELECT MIN(start_at) AS at FROM intervals");
    const allApps = db.prepare("SELECT DISTINCT app FROM intervals ORDER BY app");
    const rename = db.prepare("UPDATE intervals SET app = ? WHERE app = ?");

    /**
     * Runs `fn` and releases the held interval, in one transaction. Without it a power loss between the two would leave the
     * interval both written and held, and the next start would write it again.
     *
     * @template T
     * @param {() => T} fn
     * @returns {T}
     */
    const releasing = (fn) => {
        db.exec("BEGIN");
        try {
            const out = fn();
            release.run();
            db.exec("COMMIT");
            return out;
        } catch (err) {
            db.exec("ROLLBACK");
            throw err;
        }
    };

    /**
     * Usage in `[from, to)`, with intervals that cross either end clipped to it.
     *
     * @param {number} from - unix seconds
     * @param {number} to - unix seconds
     * @returns {Summary}
     */
    const usage = (from, to) => {
        const apps = /** @type {Usage[]} */ (byApp.all({ from, to }));
        const domains = /** @type {Usage[]} */ (byDomain.all({ from, to }));
        return { apps, domains, total: totalSecs(apps) };
    };

    /**
     * The rows that `bounds` delimits, each with its total.
     *
     * @param {import("node:sqlite").StatementSync} query - `byRow` or `byRowSites`
     * @param {number[]} bounds - unix seconds, ascending
     * @returns {Bucket[]}
     */
    const rows = (query, bounds) => /** @type {Bucket[]} */ (query.all({ bounds: JSON.stringify(bounds) }));

    return {
        insert(start, end, app, domain) {
            return releasing(() => Number(insert.run(start, end, app, domain).lastInsertRowid));
        },
        extend(id, end) {
            releasing(() => extend.run(end, id));
        },
        hold(start, end, app, domain) {
            hold.run(start, end, app, domain);
        },
        release() {
            release.run();
        },
        usage,
        range(bounds) {
            const from = bounds[0];
            const to = bounds[bounds.length - 1];
            const { apps, domains, total } = usage(from, to);
            const buckets = rows(byRow, bounds);
            return {
                from,
                to,
                total,
                apps: apps.slice(0, MAX_LIST),
                domains: domains.slice(0, MAX_LIST),
                appCount: apps.length,
                domainCount: domains.length,
                buckets,
            };
        },
        sites(bounds) {
            const from = bounds[0];
            const to = bounds[bounds.length - 1];
            const domains = /** @type {Usage[]} */ (byDomain.all({ from, to }));
            const buckets = rows(byRowSites, bounds);
            return {
                from,
                to,
                total: totalSecs(domains),
                domains: domains.slice(0, MAX_LIST),
                domainCount: domains.length,
                buckets,
            };
        },
        first() {
            const row = /** @type {{ at: number | null } | undefined} */ (oldest.get());
            return row?.at ?? null;
        },
        apps() {
            return allApps.all().map((row) => String(row.app));
        },
        rename(from, to) {
            rename.run(to, from);
        },
        [Symbol.dispose]() {
            db.close();
        },
    };
}
