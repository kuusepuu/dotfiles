// @ts-check
// Reports the active tab's domain to the hub, and whether it is making sound. Only that leaves the browser: no
// paths, no titles, nothing from private windows.
//
// Transport: native messaging. Firefox starts hub/bridge/hub-bridge (only for this extension's ID) and frames
// each message; the bridge pipes them into the hub's Unix socket. There is no port for anything else to reach.
// MV3 unloads this page when idle, which closes the port; every tab or focus event wakes it, reconnects and
// re-reports. While the hub is off, an alarm retries every 30 s for as long as this Firefox has focus.
import { domainOf } from "../shared/format.mjs";
import { browser } from "./webext.js";

/** @typedef {import("./webext.js").Port} Port */

const HOST = "hub";
const RETRY = "reconnect";

/** @type {Port | null} */
let port = null;
/** @type {{ domain: string | null, playing: boolean } | undefined} the last tab sent on this port */
let sent;

/**
 * The port to the hub, opened if there is none. When the hub isn't running, the bridge exits at once and the
 * port disconnects: the alarm then retries in 30 s.
 *
 * @returns {Port}
 */
function connect() {
    if (port) return port;
    const p = browser.runtime.connectNative(HOST);
    port = p;
    sent = undefined;
    p.onDisconnect.addListener(() => {
        port = null;
        browser.alarms.create(RETRY, { delayInMinutes: 0.5 });
    });
    return p;
}

/**
 * Sends the focused window's active tab to the hub, unless it is the one this port last sent. Stays quiet while
 * focus is elsewhere: another Firefox may be the one in front, and focusing this one reports anyway.
 *
 * @param {number} [windowId] - the window that just got focus; by default the last focused one, if it still has it
 */
async function report(windowId) {
    if (windowId === undefined) {
        const win = await browser.windows.getLastFocused();
        if (!win.focused) return;
        windowId = win.id;
    }
    const [tab] = await browser.tabs.query({ active: true, windowId });
    const ok = tab && !tab.incognito;
    const domain = ok ? domainOf(tab.url ?? "") : null;
    const playing = ok ? tab.audible === true : false;
    const p = connect();
    if (sent?.domain === domain && sent.playing === playing) return;
    sent = { domain, playing };
    p.postMessage({ t: "tab", domain, playing });
}

// Listeners at the top level, so the event that wakes the page is the one they hear
browser.tabs.onActivated.addListener(() => report());
browser.tabs.onUpdated.addListener((_id, change, tab) => {
    if ((change.url || change.audible !== undefined) && tab.active) report();
}, { properties: ["url", "audible"] });
browser.windows.onFocusChanged.addListener((id) => {
    // WINDOW_ID_NONE: focus left Firefox. Hyprland already reports that, so keep the last tab.
    if (id !== browser.windows.WINDOW_ID_NONE) report(id);
});
browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY) report();
});
browser.runtime.onStartup.addListener(() => report());
browser.runtime.onInstalled.addListener(() => report());
report();
