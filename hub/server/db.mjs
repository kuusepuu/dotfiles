// @ts-check
import { DatabaseSync } from "node:sqlite";
import { dayBounds } from "#shared/format.mjs";
import { totalSecs } from "#shared/usage.mjs";

/** @typedef {import("#shared/usage.mjs").Usage} Usage */
/** @typedef {import("#shared/usage.mjs").Bucket} Bucket */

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
 * The focus history's operations, returned by {@link openDb}. Times are unix seconds. A range is given as `bounds`:
 * local midnights, ascending, one per row of its breakdown plus its end (see `periodBounds` in shared/format.mjs).
 *
 * @typedef {object} DbOps
 * @property {(start: number, end: number, app: string, domain: string | null) => void} add - records a closed
 *   interval: its seconds go to each local day it touches, for the app and, with one, for the domain. Releases the
 *   held interval in the same transaction. An empty interval records nothing, but still releases it.
 * @property {(start: number, end: number, app: string, domain: string | null) => void} hold - records how far the
 *   open interval has got. Should the hub die before it closes, the next {@link openDb} adds it as it stood.
 * @property {(bounds: number[]) => Range} range - usage over the days that `bounds` delimits, and each row's total
 * @property {(bounds: number[]) => Sites} sites - the same, counting browser time with a domain only
 * @property {() => number | null} first - the oldest day with time, as its local midnight; `null` while there is none
 */

/**
 * The focus history: its operations, and disposal, which closes the database.
 *
 * @typedef {DbOps & Disposable} Db
 */

/** The longest list a range holds. Its total and counts still cover everything, so "All" stays small on the wire. */
export const MAX_LIST = 500;

/**
 * Opens (or creates) the focus history: the seconds of focus per app per local day, and per site per day for
 * browser time with a domain. Every range the clients show is made of whole days, so this is the finest grain any
 * query needs, and a range reads one row per app or site per day, however often focus moved.
 *
 * An interval is added only when it closes; until then it is held in a table of its own that no query reads, and
 * added here if the hub died holding it (power loss, SIGKILL). node:sqlite runs SQLite in defensive mode with
 * extension loading off, and nothing here turns either back on.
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
        PRAGMA foreign_keys = ON;     -- Enforce REFERENCES: off by default, and set per connection
        -- Every app with time: a window class, or a Steam game's name
        CREATE TABLE IF NOT EXISTS apps (
            id   INTEGER PRIMARY KEY,
            name TEXT    NOT NULL UNIQUE
        );
        -- Every site with time: the domains of browser time
        CREATE TABLE IF NOT EXISTS sites (
            id   INTEGER PRIMARY KEY,
            name TEXT    NOT NULL UNIQUE
        );
        -- Seconds of focus per app per local day. The day (its local midnight) leads the key, so a range reads
        -- only its own days.
        CREATE TABLE IF NOT EXISTS app_days (
            day    INTEGER NOT NULL,
            app_id INTEGER NOT NULL REFERENCES apps (id),
            secs   INTEGER NOT NULL CHECK (secs > 0),
            PRIMARY KEY (day, app_id)
        ) WITHOUT ROWID;
        -- Seconds per site per local day: the browser time that had a domain
        CREATE TABLE IF NOT EXISTS site_days (
            day     INTEGER NOT NULL,
            site_id INTEGER NOT NULL REFERENCES sites (id),
            secs    INTEGER NOT NULL CHECK (secs > 0),
            PRIMARY KEY (day, site_id)
        ) WITHOUT ROWID;
        -- The open interval as of the last heartbeat: at most one row, gone whenever an interval closes
        CREATE TABLE IF NOT EXISTS held (
            id       INTEGER PRIMARY KEY CHECK (id = 1),
            start_at INTEGER NOT NULL,
            end_at   INTEGER NOT NULL,
            app      TEXT    NOT NULL,
            domain   TEXT
        );
    `);

    /**
     * Adds seconds to one name's days: an app's in `app_days`, or a site's in `site_days`. A new name is added to
     * `apps` or `sites` first.
     *
     * @param {"app" | "site"} kind
     * @returns {(name: string, days: [number, number][]) => void} takes the name, and `[day, secs]` pairs
     */
    const tally = (kind) => {
        const addName = db.prepare(`INSERT INTO ${kind}s (name) VALUES (?) ON CONFLICT (name) DO NOTHING`);
        const addDay = db.prepare(`
            INSERT INTO ${kind}_days (day, ${kind}_id, secs) VALUES (?, (SELECT id FROM ${kind}s WHERE name = ?), ?)
            ON CONFLICT DO UPDATE SET secs = secs + excluded.secs`);
        return (name, days) => {
            addName.run(name);
            for (const [day, secs] of days) addDay.run(day, name, secs);
        };
    };
    const tallyApp = tally("app");
    const tallySite = tally("site");

    const hold = db.prepare(`
        INSERT INTO held (id, start_at, end_at, app, domain) VALUES (1, ?, ?, ?, ?)
        ON CONFLICT (id) DO UPDATE SET start_at = excluded.start_at, end_at = excluded.end_at,
            app = excluded.app, domain = excluded.domain`);
    const held = db.prepare("SELECT start_at, end_at, app, domain FROM held");
    const release = db.prepare("DELETE FROM held");

    /**
     * A list query: each app's or each site's time in `[:from, :to)`, most first.
     *
     * @param {"app" | "site"} kind
     * @returns {import("node:sqlite").StatementSync}
     */
    const byName = (kind) => db.prepare(`
        SELECT name, SUM(secs) AS secs FROM ${kind}_days JOIN ${kind}s ON ${kind}s.id = ${kind}_id
        WHERE day >= :from AND day < :to
        GROUP BY ${kind}s.id ORDER BY secs DESC, name`);
    const byApp = byName("app");
    const bySite = byName("site");
    /**
     * A breakdown query: per-row totals in one pass. The row bounds come in as a JSON array, and json_each turns it
     * into a table of `[at, next)` ranges to join against. Rows with nothing tracked still get one (LEFT JOIN, 0).
     *
     * @param {"app_days" | "site_days"} table
     * @returns {import("node:sqlite").StatementSync}
     */
    const perRow = (table) => db.prepare(`
        WITH bounds(at, next) AS (
            SELECT value, LEAD(value) OVER (ORDER BY key) FROM json_each(:bounds)
        )
        SELECT at, COALESCE(SUM(secs), 0) AS secs
        FROM bounds LEFT JOIN ${table} ON day >= at AND day < next
        WHERE next IS NOT NULL
        GROUP BY at ORDER BY at`);
    const appRows = perRow("app_days");
    const siteRows = perRow("site_days");
    const oldest = db.prepare("SELECT MIN(day) AS at FROM app_days");

    /**
     * Records a closed interval and releases the held one, in one transaction. Without it a power loss between the
     * two would leave the interval both added and held, and the next start would add it again.
     *
     * @param {number} start - unix seconds
     * @param {number} end - unix seconds
     * @param {string} app
     * @param {string | null} domain
     */
    const add = (start, end, app, domain) => {
        db.exec("BEGIN");
        try {
            const days = splitDays(start, end);
            if (days.length > 0) {
                tallyApp(app, days);
                if (domain !== null) tallySite(domain, days);
            }
            release.run();
            db.exec("COMMIT");
        } catch (err) {
            db.exec("ROLLBACK");
            throw err;
        }
    };

    // The hub died with an interval open: add it as of its last heartbeat
    const left = /** @type {{ start_at: number, end_at: number, app: string, domain: string | null } | undefined} */ (
        held.get()
    );
    if (left) add(left.start_at, left.end_at, left.app, left.domain);

    /**
     * Each row's total, for the rows that `bounds` delimits.
     *
     * @param {import("node:sqlite").StatementSync} query - `appRows` or `siteRows`
     * @param {number[]} bounds - local midnights, ascending
     * @returns {Bucket[]}
     */
    const rows = (query, bounds) => /** @type {Bucket[]} */ (query.all({ bounds: JSON.stringify(bounds) }));

    return {
        add,
        hold(start, end, app, domain) {
            hold.run(start, end, app, domain);
        },
        range(bounds) {
            const from = bounds[0];
            const to = bounds[bounds.length - 1];
            const apps = /** @type {Usage[]} */ (byApp.all({ from, to }));
            const domains = /** @type {Usage[]} */ (bySite.all({ from, to }));
            return {
                from,
                to,
                total: totalSecs(apps),
                apps: apps.slice(0, MAX_LIST),
                domains: domains.slice(0, MAX_LIST),
                appCount: apps.length,
                domainCount: domains.length,
                buckets: rows(appRows, bounds),
            };
        },
        sites(bounds) {
            const from = bounds[0];
            const to = bounds[bounds.length - 1];
            const domains = /** @type {Usage[]} */ (bySite.all({ from, to }));
            return {
                from,
                to,
                total: totalSecs(domains),
                domains: domains.slice(0, MAX_LIST),
                domainCount: domains.length,
                buckets: rows(siteRows, bounds),
            };
        },
        first() {
            const row = /** @type {{ at: number | null } | undefined} */ (oldest.get());
            return row?.at ?? null;
        },
        [Symbol.dispose]() {
            db.close();
        },
    };
}

/**
 * Splits `[start, end)` at local midnights: one `[day, secs]` pair per day it touches, where `day` is that day's
 * midnight. The midnights come from `dayBounds`, as the ranges' bounds do, so the two always line up, DST days
 * (23 or 25 hours) included.
 *
 * @param {number} start - unix seconds
 * @param {number} end - unix seconds
 * @returns {[number, number][]} empty when `end` isn't after `start`
 */
function splitDays(start, end) {
    /** @type {[number, number][]} */
    const out = [];
    for (let at = start; at < end;) {
        const [day, next] = dayBounds(1, at * 1000);
        const stop = Math.min(end, next);
        out.push([day, stop - at]);
        at = stop;
    }
    return out;
}
