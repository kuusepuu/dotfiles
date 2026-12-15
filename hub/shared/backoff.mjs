// @ts-check
// Retry timing shared by the server, the extension and the shell.
// Pure functions only: the shell's QML engine (QV4) can't parse async functions or `catch {`.
// The shell imports it as quickshell/lib/backoff.mjs: that directory is a symlink to this one.

/**
 * A "full jitter" backoff delay: a random number of ms in `[0, min(max, base * 2^attempt)]`. Spreads reconnecting
 * clients apart instead of having them retry in lockstep.
 *
 * @param {number} attempt - 0 for the first retry
 * @param {object} [opts]
 * @param {number} [opts.base=500] - ms
 * @param {number} [opts.max=30000] - ms
 * @returns {number} ms
 */
export function delay(attempt, { base = 500, max = 30000 } = {}) {
    return Math.round(Math.random() * Math.min(max, base * 2 ** attempt));
}
