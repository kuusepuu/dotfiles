// @ts-nocheck (the WebExtension `browser` global has no types here)
// Reports the active tab's domain to the hub. Only the domain leaves the browser: no paths, no titles,
// nothing from private windows.
//
// Transport: native messaging. Firefox starts hub/bridge/hub-bridge (only for this extension's ID) and frames
// each message; the bridge pipes them into the hub's Unix socket. There is no port for anything else to reach.
// MV3 unloads this page when idle, which closes the port; every tab or focus event wakes it, reconnects and
// re-reports, and while the hub is off an alarm retries every 30 s.
import { domainOf } from "./shared/format.mjs";

const HOST = "hub";
const RETRY = "reconnect";

let port = null;
let sent; // last domain sent on this port (undefined = nothing yet)

function connect() {
    if (port) return port;
    port = browser.runtime.connectNative(HOST);
    sent = undefined;
    port.onDisconnect.addListener(() => {
        // The bridge exits at once when the hub isn't running: back off to the alarm
        port = null;
        browser.alarms.create(RETRY, { delayInMinutes: 0.5 });
    });
    return port;
}

async function report() {
    const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
    const domain = tab && !tab.incognito ? domainOf(tab.url ?? "") : null;
    const p = connect();
    if (domain === sent) return;
    sent = domain;
    p.postMessage({ t: "tab", domain });
}

browser.tabs.onActivated.addListener(report);
browser.tabs.onUpdated.addListener((_id, change, tab) => {
    if (change.url && tab.active) report();
}, { properties: ["url"] });
browser.windows.onFocusChanged.addListener((id) => {
    // WINDOW_ID_NONE: focus left Firefox. Hyprland already reports that, so keep the last tab.
    if (id !== browser.windows.WINDOW_ID_NONE) report();
});
browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === RETRY) report();
});
browser.runtime.onStartup.addListener(report);
browser.runtime.onInstalled.addListener(report);
report();
