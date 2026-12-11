// @ts-check
import { upgradeProperty } from "./upgrade.js";

/** @typedef {import("../../shared/usage.mjs").Usage} Usage */
/** @typedef {import("./duration.js").HubDuration} HubDuration */

/**
 * One row of the list: time spent on something, and how to show it.
 *
 * @typedef {object} Row
 * @property {string} name - shown as text, never parsed as markup
 * @property {number} secs
 * @property {boolean} [dim] - a row still to come: dimmed, with "–" for its time
 * @property {boolean} [current] - the row for now: highlighted, and what `scrollToCurrent()` brings into view
 */

// One stylesheet, adopted by the shadow root of every list on the page. The host is the scroll container: it is
// --hub-rows rows tall at most. A row is a line (1lh) plus, unless compact, the bar under it.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
    :host {
        --row: calc(1lh + 7px);
        --gap: var(--hub-gap, 8px);
        display: block;
        max-height: calc(var(--hub-rows, 1000) * (var(--row) + var(--gap)) - var(--gap));
        overflow-y: auto;
        overscroll-behavior: contain;
        scrollbar-width: thin;
        scrollbar-color: var(--hub-muted, GrayText) transparent;
        scrollbar-gutter: stable;
    }
    :host([hidden]) { display: none; }
    :host([compact]) { --row: 1lh; --gap: var(--hub-gap, 3px); }
    ol { list-style: none; margin: 0; padding: 0 6px 0 0; display: grid; gap: var(--gap); }
    li { display: grid; grid-template-columns: minmax(0, 1fr) auto; column-gap: 8px; row-gap: 3px; }
    .name { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .time { color: var(--hub-muted, GrayText); font-variant-numeric: tabular-nums; }
    .track { grid-column: 1 / -1; height: 4px; border-radius: 2px; background: var(--hub-track, transparent); }
    .bar { display: block; height: 100%; min-width: 2px; border-radius: inherit; background: var(--hub-accent, Highlight); }
    :host([compact]) li { grid-template-columns: var(--hub-label-width, 5em) minmax(0, 1fr) var(--hub-time-width, 4.5em); align-items: center; }
    :host([compact]) .track { grid-column: auto; order: 1; }
    :host([compact]) .time { order: 2; text-align: end; }
    li.dim { opacity: 0.5; }
    li.dim .bar, li.zero .bar { display: none; }
    li.current .name, li.current .time { color: var(--hub-accent, Highlight); font-weight: 600; }
    .empty { margin: 0; color: var(--hub-muted, GrayText); }
    :host(:state(empty)) ol, :host(:not(:state(empty))) .empty { display: none; }
`);

/**
 * A list of time spent: one row per entry with its name, its time, and a bar for its share of the top entry's (or
 * of `max`). Plain, each row is the name and time over the bar; `compact`, all three share one line, for a
 * breakdown by day or month. The list shows every entry it is given and scrolls past `--hub-rows` rows.
 *
 * @prop {Row[]} items - the entries, in the order shown; only a property, since a list doesn't fit an attribute
 * @prop {number} max - the seconds of a full bar. Defaults to 0: the top entry's.
 * @attr {boolean} compact - one line per row: name, bar, time
 * @slot empty - shown while there are no entries. Defaults to "Nothing yet".
 * @csspart list - the `<ol>`
 * @csspart row - each entry's `<li>`
 * @csspart name - an entry's name
 * @csspart time - an entry's time, a `<hub-duration>`
 * @csspart bar - an entry's bar
 * @csspart empty - what wraps the `empty` slot
 * @cssprop --hub-accent - the bars, and the current row. Defaults to the system's Highlight color.
 * @cssprop --hub-muted - the times, the empty text and the scroll bar. Defaults to GrayText.
 * @cssprop --hub-track - behind each bar. Defaults to transparent.
 * @cssprop --hub-gap - the space between rows. Defaults to 8px, compact 3px.
 * @cssprop --hub-rows - how many rows show before the list scrolls. Defaults to all of them.
 * @cssprop --hub-label-width - compact: the names' column. Defaults to 5em.
 * @cssprop --hub-time-width - compact: the times' column. Defaults to 4.5em.
 * @cssstate empty - there are no entries to show
 */
export class HubUsageList extends HTMLElement {
    #internals = this.attachInternals();
    /** @type {Row[]} */
    #items = [];
    #max = 0;
    /** @type {HTMLOListElement} */
    #list;

    constructor() {
        super();
        const shadow = this.attachShadow({ mode: "open" });
        shadow.adoptedStyleSheets = [sheet];
        // Fixed markup only: every entry is built with createElement and textContent
        shadow.innerHTML = `<ol part="list"></ol><p class="empty" part="empty"><slot name="empty">Nothing yet</slot></p>`;
        this.#list = /** @type {HTMLOListElement} */ (shadow.querySelector("ol"));
        this.#internals.states.add("empty");
    }

    /**
     * The entries, in the order shown.
     *
     * @returns {Row[]}
     */
    get items() {
        return this.#items;
    }

    /** @param {Row[]} value */
    set items(value) {
        this.#items = Array.isArray(value) ? value : [];
        this.#render();
    }

    /**
     * The seconds of a full bar; 0 for the top entry's.
     *
     * @returns {number}
     */
    get max() {
        return this.#max;
    }

    /** @param {number} value */
    set max(value) {
        this.#max = Number.isFinite(value) && value > 0 ? value : 0;
        this.#render();
    }

    /** In the page: take over values set before the upgrade, and render. */
    connectedCallback() {
        upgradeProperty(this, "items");
        upgradeProperty(this, "max");
        this.#render();
    }

    /** Scrolls the list, and only the list, as little as it takes to show the current row. */
    scrollToCurrent() {
        const row = this.#list.querySelector("li.current");
        if (!row) return;
        const r = row.getBoundingClientRect();
        const box = this.getBoundingClientRect();
        if (r.top < box.top) this.scrollTop -= box.top - r.top;
        else if (r.bottom > box.bottom) this.scrollTop += r.bottom - box.bottom;
    }

    /** Rebuilds the rows, and the `empty` state. */
    #render() {
        const items = this.#items;
        const top = this.#max || Math.max(1, ...items.map((u) => u.secs));
        this.#list.replaceChildren(...items.map((u) => row(u, top)));
        if (items.length) this.#internals.states.delete("empty");
        else this.#internals.states.add("empty");
    }
}

/**
 * One entry's row.
 *
 * @param {Row} u
 * @param {number} top - the seconds of a full bar
 * @returns {HTMLLIElement}
 */
function row(u, top) {
    const li = document.createElement("li");
    li.setAttribute("part", "row");
    li.classList.toggle("dim", Boolean(u.dim));
    li.classList.toggle("current", Boolean(u.current));
    li.classList.toggle("zero", u.secs < 1);

    const name = document.createElement("span");
    name.className = "name";
    name.setAttribute("part", "name");
    name.textContent = u.name;
    name.title = u.name; // the whole name, where it is cut short

    /** @type {HTMLElement} */
    let time;
    if (u.dim || u.secs < 1) {
        time = document.createElement("span");
        time.textContent = "–";
    } else {
        const d = /** @type {HubDuration} */ (document.createElement("hub-duration"));
        d.seconds = u.secs;
        time = d;
    }
    time.className = "time";
    time.setAttribute("part", "time");

    const track = document.createElement("span");
    track.className = "track";
    track.setAttribute("aria-hidden", "true"); // the time beside it says the same, in words
    const bar = document.createElement("span");
    bar.className = "bar";
    bar.setAttribute("part", "bar");
    bar.style.width = `${Math.min(1, u.secs / top) * 100}%`;
    track.append(bar);

    li.append(name, time, track);
    return li;
}
