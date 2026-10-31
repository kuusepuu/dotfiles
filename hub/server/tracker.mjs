// @ts-check
import { dayBounds, dayStart } from "#shared/format.mjs";

/** @typedef {import("./db.mjs").Db} Db */
/** @typedef {import("./state.mjs").State} State */
/** @typedef {{ app: string, domain: string | null, start: number }} Open  start: unix ms */

const HEARTBEAT = 30_000;
const SUSPEND_GAP = 90_000; // timers don't fire while suspended, so a late heartbeat means we slept
const MERGE_GAP = 2; // s: focus blips (popups, layer surfaces) shorter than this don't split an interval
const MAX_NAME = 256; // window classes are chosen by whichever client opened the window
const WEEK = 7;

// Merges three event streams (focused window, active browser tab, idle) into one interval log.
// Browser time is credited to a domain only while the browser itself is the focused window.
export class Tracker {
    #db;
    #state;
    #browsers;
    /** @type {string | null} */
    #app = null;
    /** @type {string | null} */
    #domain = null;
    #idle = false;
    /** @type {Open | null} */
    #open = null;
    /** @type {{ id: number, app: string, domain: string | null, end: number } | null} last written row */
    #last = null;
    #beat = Date.now();
    /** @type {ReturnType<typeof setInterval>} */
    #heartbeat;
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    #midnight;

    /** @param {Db} db @param {State} state @param {Set<string>} browsers  window classes split by tab domain */
    constructor(db, state, browsers) {
        this.#db = db;
        this.#state = state;
        this.#browsers = browsers;
        this.#publishTotals();
        this.#heartbeat = setInterval(() => this.#onHeartbeat(), HEARTBEAT);
        this.#scheduleMidnight();
    }

    /** @param {string | null} app */
    setFocus(app) {
        this.#app = app ? app.slice(0, MAX_NAME) : null;
        this.#update();
    }

    /** @param {string | null} domain  validated by protocol.decode */
    setTab(domain) {
        this.#domain = domain;
        this.#update();
    }

    /**
     * @param {boolean} idle
     * @param {number} [sinceMs]  when the idle period actually began (the shell only notices after its timeout)
     */
    setIdle(idle, sinceMs) {
        if (idle === this.#idle) return;
        this.#idle = idle;
        // The peer's timestamp can only move the cut back within the open interval, never past now
        const at = idle && sinceMs !== undefined ? Math.min(sinceMs, Date.now()) : undefined;
        this.#update(at);
    }

    /** Writes the open interval and stops the timers. */
    [Symbol.dispose]() {
        clearInterval(this.#heartbeat);
        clearTimeout(this.#midnight);
        this.#close(Date.now());
    }

    #update(closeAt = Date.now()) {
        const app = this.#idle ? null : this.#app;
        const domain = app && this.#browsers.has(app) ? this.#domain : null;
        const open = this.#open;
        if (open && open.app === app && open.domain === domain) return;
        this.#close(closeAt);
        this.#open = app ? { app, domain, start: Date.now() } : null;
        this.#publishCurrent();
    }

    /** @param {number} at  unix ms; clamped to the interval's start */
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
        }
        this.#publishTotals();
    }

    // Close the open interval at `at` and reopen the same one now (suspend gaps)
    /** @param {number} at */
    #split(at) {
        const open = this.#open;
        if (!open) return;
        this.#close(at);
        this.#open = { ...open, start: Date.now() };
        this.#publishCurrent();
    }

    #onHeartbeat() {
        const now = Date.now();
        if (now - this.#beat > SUSPEND_GAP) this.#split(this.#beat);
        this.#beat = now;
    }

    #scheduleMidnight() {
        const next = dayBounds(1)[1] * 1000; // the coming midnight, DST-safe
        this.#midnight = setTimeout(() => {
            this.#publishTotals();
            this.#scheduleMidnight();
        }, next - Date.now() + 1000);
    }

    #publishTotals() {
        const now = Math.floor(Date.now() / 1000);
        const from = dayStart();
        this.#state.set("today", { day: from, ...this.#db.usage(from, now) });
        this.#state.set("week", this.#db.week(dayBounds(WEEK), now));
    }

    #publishCurrent() {
        const o = this.#open;
        this.#state.set("current", o && { app: o.app, domain: o.domain, since: Math.floor(o.start / 1000) });
    }
}
