// @ts-check
// Wire protocol, shared by the server, the extension and the shell.
// QML-safe (the shell's QV4 engine): no async, no `catch {`.
//
// server → shell      { t: "snapshot", state }            on connect, NDJSON over shell.sock
//                     { t: "patch", key, value }          replaces state[key]
// shell → server      { t: "idle", idle, since? }         since = unix ms the idle period began
// extension → server  { t: "tab", domain }                native messaging (Firefox frames it) over ext.sock;
//                                                         the active tab's domain, null for non-web/private
//
// State keys (all replaced whole by patches; closed intervals only, the shell adds the open one):
//   today:   { day, total, apps: [{ name, secs }], domains: [{ name, secs }] }
//   week:    { from, total, days: [{ day, secs }] ×7 oldest first, apps, domains }
//   current: { app, domain, since } | null                                      the open interval

/** Directory under $XDG_RUNTIME_DIR that holds the hub's sockets (systemd's RuntimeDirectory=). */
export const SOCKET_DIR = "hub";
export const SHELL_SOCKET = "shell.sock";
export const EXT_SOCKET = "ext.sock";

/** @param {object} msg */
export const encode = (msg) => JSON.stringify(msg) + "\n";

/** @param {unknown} v @returns {v is string} */
const isStr = (v) => typeof v === "string";
// What URL.hostname can produce: lowercase LDH labels, punycode, "_", IPv4 and bracketed IPv6
const HOSTNAME = /^[a-z0-9._:\[\]-]{1,253}$/;

// Each validator returns a fresh object holding only the fields the receiver reads, or null.
// Nothing else from the peer survives decoding (no extra keys, no "__proto__" own properties).
/** @type {Record<string, (m: any) => object | null>} */
const validators = {
    snapshot: (m) => typeof m.state === "object" && m.state !== null ? { t: "snapshot", state: m.state } : null,
    patch: (m) => isStr(m.key) && "value" in m ? { t: "patch", key: m.key, value: m.value } : null,
    idle: (m) =>
        typeof m.idle === "boolean" && (m.since === undefined || Number.isFinite(m.since))
            ? { t: "idle", idle: m.idle, since: m.since }
            : null,
    tab: (m) => m.domain === null || (isStr(m.domain) && HOSTNAME.test(m.domain)) ? { t: "tab", domain: m.domain } : null,
};

/**
 * Parses one message; returns it normalized, or null when it is malformed or of a type not in `allowed`.
 * `allowed` restricts which types this receiver accepts from this sender.
 * @param {string} text
 * @param {string[]} [allowed]
 * @returns {any}
 */
export function decode(text, allowed) {
    let m;
    try {
        m = JSON.parse(text);
    } catch (_e) {
        return null;
    }
    if (typeof m !== "object" || m === null || !isStr(m.t)) return null;
    if (!Object.prototype.hasOwnProperty.call(validators, m.t)) return null;
    if (allowed && allowed.indexOf(m.t) < 0) return null;
    return validators[m.t](m);
}
