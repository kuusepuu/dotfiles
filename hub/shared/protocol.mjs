// @ts-check
// Wire protocol, shared by the server, the extension and the shell.
// QML-safe (the shell's QV4 engine): no async, no `catch {`.
// The shell imports it as quickshell/lib/protocol.mjs: that directory is a symlink to this one.
//
// server → shell      { t: "snapshot", state }            on connect, NDJSON over shell.sock
//                     { t: "patch", key, value }          replaces state[key]
// shell → server      { t: "focus", app }                 the focused window's class (Wayland app id), null when
//                                                         nothing has focus. The shell reports it, not Hyprland:
//                                                         the hub's sandbox gets no Hyprland socket (see README)
//                     { t: "idle", idle, since? }         since = unix ms the idle period began
//                     { t: "view", range }                the range the popup shows; null when it closes
// extension → server  { t: "tab", domain, playing }       native messaging (Firefox frames it) over ext.sock;
//                                                         the active tab's domain, null for non-web/private, and
//                                                         whether it is making sound (idle doesn't cut it then)
//                     { t: "watch" }                      subscribes this connection to the browser's keys
//                     { t: "view", range }                adds the range the popup shows to them
// server → extension  { t: "snapshot" | "patch", … }      as for the shell, framed for native messaging
//
// Ranges are calendar periods in local time (see periodBounds in format.mjs): day, week (Monday first), month,
// year, and all (from the first tracked month). A range's key is computed only while some client views it.
//
// State keys (all replaced whole by patches; closed intervals only, the clients add the open one):
//   shell:     range:<r>: { range, from, to, total, apps: [{ name, secs }], domains: [{ name, secs }],
//                           appCount, domainCount, buckets: [{ at, secs }] }
//                           the lists hold the top MAX_LIST (server/db.mjs); total and the counts cover everything;
//                           buckets: the rows of the breakdown, the whole period
//              current:   { app, domain, since } | null                          the open interval
//   extension: sites:<r>: { range, from, to, total, domains, domainCount, buckets }  site time only
//              site:      { domain, since } | null                 the open interval, while it has a domain
// The shell always gets range:day (the bar shows today's total). Only domains ever go to the browser: no app names,
// no per-app time.

/** Directory under $XDG_RUNTIME_DIR that holds the hub's sockets (systemd's RuntimeDirectory=). */
export const SOCKET_DIR = "hub";
/** The shell's socket in {@link SOCKET_DIR}. */
export const SHELL_SOCKET = "shell.sock";
/** The extension's socket in {@link SOCKET_DIR}, reached through the native-messaging bridge. */
export const EXT_SOCKET = "ext.sock";
/** The calendar ranges a client can view. */
export const RANGES = ["day", "week", "month", "year", "all"];
/** The state keys the shell always gets. */
export const SHELL_KEYS = ["range:day", "current"];
/** The state keys the extension always gets with `watch`: domains only. */
export const EXTENSION_KEYS = ["site"];

/**
 * The state key that holds a range for one kind of client (`rangeKey("shell", "week")` -> `"range:week"`).
 *
 * @param {"shell" | "extension"} client
 * @param {string} range - one of {@link RANGES}
 * @returns {string}
 */
export const rangeKey = (client, range) => `${client === "shell" ? "range" : "sites"}:${range}`;

/**
 * Serializes a message as one line of NDJSON.
 *
 * @param {object} msg
 * @returns {string}
 */
export const encode = (msg) => JSON.stringify(msg) + "\n";

/**
 * Whether `v` is a string.
 *
 * @param {unknown} v
 * @returns {v is string}
 */
const isStr = (v) => typeof v === "string";

// What URL.hostname can produce: lowercase LDH labels, punycode, "_", IPv4 and bracketed IPv6
const HOSTNAME = /^[a-z0-9._:\[\]-]{1,253}$/;

// Dispatch table, each validator returns a fresh object holding only the fields the receiver reads, or null.
// Nothing else from the peer survives decoding (no extra keys, no "__proto__" own properties).
/** @type {Record<string, (m: any) => object | null>} */
const validators = {
    snapshot: (m) => typeof m.state === "object" && m.state !== null ? { t: "snapshot", state: m.state } : null,
    patch: (m) => isStr(m.key) && "value" in m ? { t: "patch", key: m.key, value: m.value } : null,
    focus: (m) => m.app === null || (isStr(m.app) && m.app !== "") ? { t: "focus", app: m.app } : null,
    idle: (m) =>
        typeof m.idle === "boolean" && (m.since === undefined || Number.isFinite(m.since))
            ? { t: "idle", idle: m.idle, since: m.since }
            : null,
    tab: (m) =>
        (m.domain === null || (isStr(m.domain) && HOSTNAME.test(m.domain))) && typeof m.playing === "boolean"
            ? { t: "tab", domain: m.domain, playing: m.playing }
            : null,
    watch: () => ({ t: "watch" }),
    view: (m) => m.range === null || RANGES.indexOf(m.range) >= 0 ? { t: "view", range: m.range } : null,
};

/**
 * Checks one message that is already an object (as the extension gets them from Firefox) and returns it
 * normalized: a fresh object with only the fields its type defines. Returns `null` when the message is malformed
 * or its type isn't in `allowed`.
 *
 * @param {unknown} m
 * @param {string[]} [allowed] - the types this receiver accepts from this sender; all of them when left out
 * @returns {any}
 */
export function validate(m, allowed) {
    if (typeof m !== "object" || m === null) return null;
    const t = /** @type {{ t?: unknown }} */ (m).t;
    if (!isStr(t) || !Object.prototype.hasOwnProperty.call(validators, t)) return null;
    if (allowed && allowed.indexOf(t) < 0) return null;
    return validators[t](m);
}

/**
 * Parses one line or frame of JSON and checks it with {@link validate}. Returns `null` when the text isn't JSON,
 * or when `validate` would.
 *
 * @param {string} text
 * @param {string[]} [allowed] - the types this receiver accepts from this sender; all of them when left out
 * @returns {any}
 */
export function decode(text, allowed) {
    let m;
    try {
        m = JSON.parse(text);
    } catch (_e) {
        return null;
    }
    return validate(m, allowed);
}
