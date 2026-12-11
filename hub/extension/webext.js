// @ts-check
// The WebExtension `browser` global, typed. Only the part of the API this extension uses is described here,
// in JSDoc, instead of installing a type package for all of it.

/**
 * An extension event. A listener is added, and removed, by reference.
 *
 * @template {(...args: any[]) => void} L
 * @typedef {object} WebExtEvent
 * @property {(listener: L) => void} addListener
 * @property {(listener: L) => void} removeListener
 */

/**
 * A connection to a native-messaging host: here, hub/bridge/hub-bridge, which Firefox starts once per port.
 *
 * @typedef {object} Port
 * @property {(message: unknown) => void} postMessage - sends a message, serialized as JSON
 * @property {() => void} disconnect
 * @property {WebExtEvent<(message: unknown) => void>} onMessage - a message from the host, already parsed
 * @property {WebExtEvent<(port: Port) => void>} onDisconnect - the host exited or closed its end
 * @property {{ message: string } | null} [error] - why it disconnected, when Firefox knows
 */

/**
 * A browser tab, with only the fields used here. `url` is there because of the `tabs` permission.
 *
 * @typedef {object} Tab
 * @property {boolean} active
 * @property {boolean} incognito - in a private window
 * @property {string} [url]
 * @property {boolean} [audible] - making sound, even if the tab is muted
 */

/**
 * The `browser` namespace, as far as this extension uses it.
 *
 * @typedef {object} WebExt
 * @property {object} runtime
 * @property {(application: string) => Port} runtime.connectNative
 * @property {WebExtEvent<() => void>} runtime.onStartup
 * @property {WebExtEvent<() => void>} runtime.onInstalled
 * @property {object} tabs
 * @property {(query: { active?: boolean, windowId?: number }) => Promise<Tab[]>} tabs.query
 * @property {WebExtEvent<() => void>} tabs.onActivated
 * @property {object} tabs.onUpdated
 * @property {(listener: (tabId: number, change: { url?: string, audible?: boolean }, tab: Tab) => void, filter?: { properties: string[] }) => void} tabs.onUpdated.addListener
 * @property {object} windows
 * @property {number} windows.WINDOW_ID_NONE - the window id reported when focus leaves the browser
 * @property {() => Promise<{ id: number, focused: boolean }>} windows.getLastFocused - `focused` is false while
 *   another app has focus
 * @property {WebExtEvent<(windowId: number) => void>} windows.onFocusChanged
 * @property {object} alarms
 * @property {(name: string, info: { delayInMinutes: number }) => void} alarms.create
 * @property {WebExtEvent<(alarm: { name: string }) => void>} alarms.onAlarm
 */

/** The WebExtension API: Firefox's `browser` global, with the types above. */
export const browser = /** @type {WebExt} */ (/** @type {any} */ (globalThis).browser);
