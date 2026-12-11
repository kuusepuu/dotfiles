// @ts-check
// The toolbar popup: the browser's share of the hub's data, live while the popup is open.
//
// It opens a port of its own to the hub (Firefox starts a bridge for it) and sends `watch`, then `view` with the
// range it shows. The hub answers with a snapshot of the extension's keys, then a patch whenever one changes:
// domains only, never app names. The hub sends closed intervals, so the popup adds the open one itself, on its own
// clock, as the shell does.
import "../components/define.js";
import { bucketLabel, rangeTitle } from "../../shared/format.mjs";
import { validate } from "../../shared/protocol.mjs";
import { bucketsWithOpen, filterUsage, openSecs, withOpen } from "../../shared/usage.mjs";
import { browser } from "../webext.js";

/** @typedef {import("../components/duration.js").HubDuration} HubDuration */
/** @typedef {import("../components/tabs.js").HubTabs} HubTabs */
/** @typedef {import("../components/usage-list.js").HubUsageList} HubUsageList */
/** @typedef {import("../../shared/usage.mjs").Usage} Usage */
/** @typedef {import("../../shared/usage.mjs").Bucket} Bucket */

/**
 * The browser's totals over a calendar range, closed intervals only (see shared/protocol.mjs).
 *
 * @typedef {object} Sites
 * @property {string} range
 * @property {number} from - the range's start, unix seconds
 * @property {number} to - its end, unix seconds
 * @property {number} total - the time on any domain
 * @property {Usage[]} domains - most time first, the top of the list only
 * @property {number} domainCount - how many domains have time in the range, also those past the list
 * @property {Bucket[]} buckets - the breakdown's rows, the whole period
 */

/**
 * The open interval, while the browser has focus on a web page.
 *
 * @typedef {object} Site
 * @property {string} domain
 * @property {number} since - unix seconds
 */

const HOST = "hub";
const TICK = 30_000; // ms: how often the lists take in the open interval's time

/**
 * The element with this id in popup.html.
 *
 * @param {string} id
 * @returns {HTMLElement}
 * @throws {Error} when the page has no such element: a mistake in popup.html, which should fail at once
 */
function byId(id) {
    const el = document.getElementById(id);
    if (!el) throw new Error(`popup.html has no #${id}`);
    return el;
}

const ui = {
    status: byId("status"),
    now: byId("now"),
    nowSite: byId("now-site"),
    nowTime: /** @type {HubDuration} */ (byId("now-time")),
    range: /** @type {HubTabs} */ (byId("range")),
    search: /** @type {HTMLInputElement} */ (byId("search")),
    title: byId("title"),
    total: /** @type {HubDuration} */ (byId("total")),
    breakdown: /** @type {HubUsageList} */ (byId("breakdown")),
    count: byId("count"),
    sites: /** @type {HubUsageList} */ (byId("sites")),
    empty: byId("empty"),
};

/** @type {{ range: string, ranges: Map<string, Sites>, site: Site | null, placed: boolean }} */
const state = {
    range: ui.range.value,
    ranges: new Map(), // range → its totals, as last sent; only the one shown is kept up to date
    site: null,
    placed: false, // the breakdown has been scrolled to the current row since the range was chosen
};

/** Shows what the popup knows: the open interval, and the range shown with its time added. */
function render() {
    const { range, site } = state;
    const sites = state.ranges.get(range);
    ui.now.hidden = !site;
    ui.nowSite.textContent = site?.domain ?? "";
    ui.nowTime.since = site?.since ?? null; // counts up by itself
    if (!sites) return; // asked for: the hub answers at once

    const now = Date.now() / 1000;
    const open = openSecs(site?.since, sites.from, sites.to, now);
    const domains = withOpen(sites.domains, site?.domain, open);
    const query = ui.search.value;
    const shown = filterUsage(domains, query);
    const count = sites.domainCount + domains.length - sites.domains.length; // plus the open one, if it's new

    ui.title.textContent = rangeTitle(range, sites.from);
    ui.total.seconds = sites.total + open;
    ui.sites.max = domains[0]?.secs ?? 0; // bars keep their scale while searching
    ui.sites.items = shown;
    ui.count.textContent = query.trim() ? `${shown.length} of ${count}` : String(count);
    ui.empty.textContent = query.trim() ? "No matches." : "No sites yet.";

    const buckets = bucketsWithOpen(sites.buckets, sites.to, site?.since, now);
    ui.breakdown.hidden = range === "day";
    ui.breakdown.items = buckets.map((b, i) => {
        const next = i + 1 < buckets.length ? buckets[i + 1].at : sites.to;
        return { name: bucketLabel(range, b.at), secs: b.secs, dim: b.at > now, current: b.at <= now && now < next };
    });
    if (!state.placed) {
        state.placed = true;
        ui.breakdown.scrollToCurrent();
        ui.sites.scrollTop = 0;
    }
}

/**
 * Sets what the popup shows instead of the data, or `"on"` to show the data.
 *
 * @param {"connecting" | "on" | "off"} to
 * @param {string} [message]
 */
function show(to, message) {
    document.body.dataset.state = to;
    if (message) ui.status.textContent = message;
}

const port = browser.runtime.connectNative(HOST);
port.onMessage.addListener((raw) => {
    // From our own hub, but checked all the same: the same validator as everywhere else, objects in this case
    const m = validate(raw, ["snapshot", "patch"]);
    if (!m) return;
    /** @type {[string, unknown][]} */
    const entries = m.t === "snapshot" ? Object.entries(m.state) : [[m.key, m.value]];
    for (const [key, value] of entries) {
        if (key === "site") state.site = /** @type {Site | null} */ (value);
        else if (key.startsWith("sites:") && value) state.ranges.set(key.slice(6), /** @type {Sites} */ (value));
    }
    show("on");
    render();
});
port.onDisconnect.addListener((p) => {
    // The bridge exits at once while the hub isn't running
    if (p.error) console.warn("hub:", p.error.message);
    show("off", "The hub is off: start it from the bar's hub chevron.");
});

ui.range.addEventListener("change", () => {
    state.range = ui.range.value;
    state.placed = false;
    port.postMessage({ t: "view", range: state.range });
    render(); // what it had of this range, if anything, until the fresh copy comes
});
ui.search.addEventListener("input", () => {
    render();
    ui.sites.scrollTop = 0;
});

port.postMessage({ t: "watch" });
port.postMessage({ t: "view", range: state.range });
ui.search.focus();
setInterval(render, TICK);
