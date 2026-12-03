// @ts-check
// Async helpers for the server (not importable from QML: QV4 has no async).

/**
 * Waits `ms`, or rejects with the signal's reason as soon as `signal` aborts.
 *
 * @param {number} ms
 * @param {AbortSignal} [signal]
 */
export function sleep(ms, signal) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const t = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(signal.reason);
        }, { once: true });
    });
}
