// @ts-check
// Retry timing shared by the server, the extension and the shell.
// Pure functions only: the shell's QML engine (QV4) can't parse async functions or `catch {`.

// "Full jitter": a random delay in [0, min(max, base * 2^attempt)].
// Spreads reconnecting clients apart instead of having them retry in lockstep.
/**
 * @param {number} attempt  0 for the first retry
 * @param {{ base?: number, max?: number }} [opts]  ms
 * @returns {number} ms
 */
export function delay(attempt, { base = 500, max = 30000 } = {}) {
    return Math.round(Math.random() * Math.min(max, base * 2 ** attempt));
}
