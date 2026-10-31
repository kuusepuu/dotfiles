// @ts-check
/** @typedef {(line: string) => void} Send */

// The state the shell renders. Clients get a snapshot on connect, then one patch per changed key.
// Only each key's serialized value is kept: a set() that changes nothing sends nothing, and messages are
// spliced together from those strings, so a value is stringified once however many shells are connected.
// The format matches encode() in shared/protocol.mjs (tested in test/state.test.mjs).
export class State {
    /** @type {Map<string, string>} key → JSON of its value */
    #json = new Map();
    /** @type {Set<Send>} */
    #subs = new Set();

    /** @param {Record<string, unknown>} initial */
    constructor(initial) {
        for (const [k, v] of Object.entries(initial)) this.#json.set(k, JSON.stringify(v) ?? "null");
    }

    /** @param {string} key @param {unknown} value */
    set(key, value) {
        const json = JSON.stringify(value) ?? "null"; // undefined has no JSON form
        if (this.#json.get(key) === json) return;
        this.#json.set(key, json);
        // The value is already serialized: splice it in instead of stringifying it a second time
        const line = `{"t":"patch","key":${JSON.stringify(key)},"value":${json}}\n`;
        for (const send of this.#subs) send(line);
    }

    /**
     * Sends a snapshot, then every patch, until the returned function is called.
     * @param {Send} send
     * @returns {() => void}
     */
    subscribe(send) {
        const fields = this.#json.entries().map(([k, json]) => `${JSON.stringify(k)}:${json}`);
        send(`{"t":"snapshot","state":{${fields.toArray().join(",")}}}\n`);
        this.#subs.add(send);
        return () => this.#subs.delete(send);
    }
}
