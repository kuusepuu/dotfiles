// @ts-check
import { formatDuration } from "../../shared/format.mjs";
import { upgradeProperty } from "./upgrade.js";

const TICK = 30_000; // ms; durations are shown to the minute

/**
 * A duration, shown compactly (`"2h 05m"`). With `since`, it is still running: it shows `seconds` plus the time
 * since that moment, and counts up on its own while it is in the page. Until it has a `seconds` or a `since`, it
 * keeps its own content, so the page's fallback text stays.
 *
 * It renders as its own text, with no shadow root: there is nothing inside it to keep apart from the page.
 *
 * @attr {number} seconds - the time already counted. Defaults to 0.
 * @attr {number} since - unix seconds when the running part began; without it, the duration is fixed
 * @prop {number} seconds - reflects the `seconds` attribute
 * @prop {number | null} since - reflects the `since` attribute; `null` removes it
 */
export class HubDuration extends HTMLElement {
    static observedAttributes = ["seconds", "since"];

    /** @type {ReturnType<typeof setInterval> | undefined} */
    #timer;

    /**
     * The time already counted, in seconds.
     *
     * @returns {number}
     */
    get seconds() {
        return Number(this.getAttribute("seconds")) || 0;
    }

    /** @param {number} value */
    set seconds(value) {
        this.setAttribute("seconds", String(value));
    }

    /**
     * When the running part began, in unix seconds, or `null` for a fixed duration.
     *
     * @returns {number | null}
     */
    get since() {
        const v = this.getAttribute("since");
        return v === null || !Number.isFinite(Number(v)) ? null : Number(v);
    }

    /** @param {number | null} value */
    set since(value) {
        if (value === null) this.removeAttribute("since");
        else this.setAttribute("since", String(value));
    }

    /** In the page: take over values set before the upgrade, render, and start counting if running. */
    connectedCallback() {
        upgradeProperty(this, "seconds");
        upgradeProperty(this, "since");
        this.#render();
        this.#syncTimer();
    }

    /** Out of the page: stop counting, so a removed element holds no timer. */
    disconnectedCallback() {
        this.#stopTimer();
    }

    /** `seconds` or `since` changed, from markup or through a property. */
    attributeChangedCallback() {
        this.#render();
        if (this.isConnected) this.#syncTimer();
    }

    /** Runs the timer while there is a running part, and only then. */
    #syncTimer() {
        if (this.since !== null) this.#timer ??= setInterval(() => this.#render(), TICK);
        else this.#stopTimer();
    }

    #stopTimer() {
        clearInterval(this.#timer);
        this.#timer = undefined;
    }

    /** Shows the duration as text, or leaves the fallback content while there is nothing to show. */
    #render() {
        if (!this.hasAttribute("seconds") && !this.hasAttribute("since")) return; // keep the fallback content
        const since = this.since;
        const running = since === null ? 0 : Math.max(0, Date.now() / 1000 - since);
        this.textContent = formatDuration(this.seconds + running);
    }
}
