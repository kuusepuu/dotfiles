// @ts-check
// Async helpers for the server (not importable from QML: QV4 has no async).

/** @type {(ms: number, signal?: AbortSignal) => Promise<void>} */
export const sleep = (ms, signal) =>
    new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const t = setTimeout(resolve, ms);
        signal?.addEventListener("abort", () => {
            clearTimeout(t);
            reject(signal.reason);
        }, { once: true });
    });
