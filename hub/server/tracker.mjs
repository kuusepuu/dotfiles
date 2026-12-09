// @ts-check
import { dayBounds, periodBounds } from "#shared/format.mjs";
import { RANGES, rangeKey } from "#shared/protocol.mjs";

/** @typedef {import("./db.mjs").Db} Db */
/** @typedef {import("./state.mjs").State} State */

/**
 * The interval being tracked right now.
 *
 * @typedef {object} Open
 * @property {string} app - the focused window's class, or for a Steam game its name
 * @property {string | null} domain - the active tab's domain, while a browser has focus
 * @property {number} start - unix ms
 */

/**
 * The last interval written to the database, which the next one may extend.
 *
 * @typedef {object} Written
 * @property {number} id - its row
 * @property {string} app
 * @property {string | null} domain
 * @property {number} end - unix seconds
 */

const HEARTBEAT = 30_000; // also how much of the open interval a power loss can cost
const SUSPEND_GAP = 90_000; // timers don't fire while suspended, so a late heartbeat means we slept
const MERGE_GAP = 2; // s: focus blips (popups, layer surfaces) shorter than this don't split an interval
const MAX_NAME = 256; // window classes are chosen by whichever client opened the window
const RANGE_KEYS = RANGES.flatMap((r) => [rangeKey("shell", r), rangeKey("extension", r)]);

/**
 * Merges three event streams (focused window, active browser tab, idle) into one interval log, and publishes the
 * totals and the open interval to the state. Browser time is credited to a domain only while the browser itself is
 * the focused window. Idleness doesn't cut it while that tab is making sound: someone watching a video touches
 * nothing, and the browser's wake lock goes to the idle daemon over D-Bus, where the shell can't see it. For the
 * same reason, idleness that the shell dates back to the last input is never cut earlier than when the sound stopped.
 *
 * A range's totals are computed only while some client gets its key (see `State#watched`), and by {@link publish}
 * when one starts to: a popup that shows "All" costs nothing while it is closed.
 */
export class Tracker {
    #db;
    #state;
    #browsers;
    /** @type {string | null} */
    #app = null;
    /** @type {string | null} */
    #domain = null;
    #playing = false;
    /** unix ms when the focused browser's active tab last made sound; 0 if it never has */
    #heard = 0;
    #idle = false;
    /** @type {Open | null} */
    #open = null;
    /** @type {Written | null} */
    #last = null;
    #beat = Date.now();
    /** @type {ReturnType<typeof setInterval>} */
    #heartbeat;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    #midnight;

    /**
     * @param {Db} db
     * @param {State} state
     * @param {Set<string>} browsers - window classes whose time is split by tab domain
     */
    constructor(db, state, browsers) {
        this.#db = db;
        this.#state = state;
        this.#browsers = browsers;
        this.#heartbeat = setInterval(() => this.#onHeartbeat(), HEARTBEAT);
        this.#scheduleMidnight();
    }

    /**
     * Reports the focused window.
     *
     * @param {string | null} app - its class, or for a Steam game its name; `null` when nothing has focus
     */
    setFocus(app) {
        if (this.#hearing()) this.#heard = Date.now(); // the sound stops counting as the browser loses focus
        this.#app = app ? app.slice(0, MAX_NAME) : null;
        this.#update();
    }

    /**
     * Reports the browser's active tab.
     *
     * @param {string | null} domain - already validated by `decode` in shared/protocol.mjs; `null` for non-web
     *   and private tabs
     * @param {boolean} playing - whether it is making sound
     */
    setTab(domain, playing) {
        if (this.#hearing()) this.#heard = Date.now(); // the sound stopped, or moved to another tab
        this.#domain = domain;
        this.#playing = playing;
        this.#update();
    }

    /**
     * Reports whether the user is idle. Idle time is nobody's: the open interval closes, unless it is a browser tab
     * that is making sound.
     *
     * @param {boolean} idle
     * @param {number} [sinceMs] - unix ms when the idle period actually began (the shell only notices after its
     *   timeout)
     */
    setIdle(idle, sinceMs) {
        if (idle === this.#idle) return;
        this.#idle = idle;
        // The shell's timestamp is the last input, but sound counts as activity too: the cut goes back no further
        // than when the sound stopped. It never goes past now, and `#close` keeps it within the open interval.
        const at = idle && sinceMs !== undefined ? Math.min(Math.max(sinceMs, this.#heard), Date.now()) : undefined;
        this.#update(at);
    }

    /**
     * Whether the focused window is a browser whose active tab is making sound, which counts as activity.
     *
     * @returns {boolean}
     */
    #hearing() {
        return this.#playing && this.#app !== null && this.#browsers.has(this.#app);
    }

    /** Writes the open interval and stops the timers. */
    [Symbol.dispose]() {
        clearInterval(this.#heartbeat);
        clearTimeout(this.#midnight);
        this.#close(Date.now());
    }

    /**
     * Closes the open interval if the app or domain changed, and opens the next one.
     *
     * @param {number} [closeAt=Date.now()] - unix ms
     */
    #update(closeAt = Date.now()) {
        const browser = this.#app !== null && this.#browsers.has(this.#app);
        const app = this.#idle && !(browser && this.#playing) ? null : this.#app;
        const domain = browser && app ? this.#domain : null;
        const open = this.#open;
        if (open && open.app === app && open.domain === domain) return;
        this.#close(closeAt);
        this.#open = app ? { app, domain, start: Date.now() } : null;
        this.#publishCurrent();
    }

    /**
     * Writes the open interval, extending the last row instead when it is the same app and domain coming back
     * within {@link MERGE_GAP}.
     *
     * @param {number} at - unix ms; clamped to the interval's start
     */
    #close(at) {
        const open = this.#open;
        if (!open) return;
        this.#open = null;
        const start = Math.floor(open.start / 1000);
        const end = Math.floor(Math.max(at, open.start) / 1000);
        const last = this.#last;
        if (last && last.app === open.app && last.domain === open.domain && start - last.end <= MERGE_GAP) {
            this.#db.extend(last.id, end);
            last.end = end;
        } else if (end > start) {
            const id = this.#db.insert(start, end, open.app, open.domain);
            this.#last = { id, app: open.app, domain: open.domain, end };
        } else {
            this.#db.release(); // insert and extend release it themselves
        }
        this.#publishWatched();
    }

    /**
     * Closes the open interval at `at` and reopens the same one now, leaving a gap (a suspend) uncounted.
     *
     * @param {number} at - unix ms
     */
    #split(at) {
        const open = this.#open;
        if (!open) return;
        this.#close(at);
        this.#open = { ...open, start: Date.now() };
        this.#publishCurrent();
    }

    /**
     * Splits the open interval when the last heartbeat is so long ago that the machine must have slept, and holds it
     * otherwise, so that a power loss costs at most one heartbeat of it.
     */
    #onHeartbeat() {
        const now = Date.now();
        const open = this.#open;
        if (now - this.#beat > SUSPEND_GAP) this.#split(this.#beat);
        else if (open) this.#db.hold(Math.floor(open.start / 1000), Math.floor(now / 1000), open.app, open.domain);
        this.#beat = now;
    }

    /** Republishes the totals just after every local midnight, when a day (and maybe a week, month, year) begins. */
    #scheduleMidnight() {
        const next = dayBounds(1)[1] * 1000; // the coming midnight, DST-safe
        this.#midnight = setTimeout(() => {
            this.#publishWatched();
            this.#scheduleMidnight();
        }, next - Date.now() + 1000);
    }

    /**
     * Computes one range key's totals, closed intervals only, and sets it: `range:<r>` for the shell, with
     * everything, or `sites:<r>` for the extension, with domains alone. Other keys are published as they change, so
     * they are left alone.
     *
     * @param {string} key
     */
    publish(key) {
        if (!RANGE_KEYS.includes(key)) return;
        const [kind, range] = key.split(":");
        const first = range === "all" ? this.#db.first() : null;
        const bounds = periodBounds(range, Date.now(), first);
        const value = kind === "range" ? this.#db.range(bounds) : this.#db.sites(bounds);
        this.#state.set(key, { range, ...value });
    }

    /** Publishes every range key that some client gets. */
    #publishWatched() {
        for (const key of RANGE_KEYS) if (this.#state.watched(key)) this.publish(key);
    }

    /** Publishes the open interval: whole for the shell, and for the extension only while it has a domain. */
    #publishCurrent() {
        const o = this.#open;
        const since = o && Math.floor(o.start / 1000);
        this.#state.set("current", o && { app: o.app, domain: o.domain, since });
        this.#state.set("site", o?.domain ? { domain: o.domain, since } : null);
    }
}
