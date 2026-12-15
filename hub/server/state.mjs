// @ts-check

/**
 * Receives one serialized message, newline included.
 *
 * @typedef {(line: string) => void} Send
 */

/**
 * One subscriber's hold on the state, returned by {@link State#subscribe}. Disposing it unsubscribes.
 *
 * @typedef {object} SubscriptionOps
 * @property {(keys: string[]) => void} setKeys - replaces the keys this subscriber gets, and sends it a patch with
 *   the current value of each key it didn't get before
 */

/**
 * @typedef {SubscriptionOps & Disposable} Subscription
 */

/**
 * Options for {@link State}.
 *
 * @typedef {object} StateOptions
 * @property {(key: string) => void} [refresh] - called when a key gains its first subscriber, before its value is
 *   sent: whoever computes the key `set()`s it there. Keys nobody gets are left as they were, and may go stale.
 */

/**
 * The state the clients render. Each gets a snapshot when it subscribes, then one patch per changed key.
 *
 * Only each key's serialized value is kept: a `set()` that changes nothing sends nothing, and messages are spliced
 * together from those strings, so a value is stringified once however many clients are connected. The format
 * matches `encode()` in shared/protocol.mjs (tested in test/state.test.mjs).
 *
 * Which keys exist can change: a client that views a range subscribes to that range's key, and {@link watched}
 * tells the producer which keys anyone gets, so it computes those alone.
 */
export class State {
    /** @type {Map<string, string>} key → JSON of its value */
    #json = new Map();
    /** @type {Map<Send, Set<string> | null>} subscriber → the keys it gets, or null for all of them */
    #subs = new Map();
    /** @type {((key: string) => void) | undefined} */
    #refresh;

    /**
     * @param {Record<string, unknown>} initial - the keys there are from the start, with their values
     * @param {StateOptions} [options]
     */
    constructor(initial, options = {}) {
        for (const [k, v] of Object.entries(initial)) this.#json.set(k, JSON.stringify(v) ?? "null");
        this.#refresh = options.refresh;
    }

    /**
     * Replaces a key's value, and sends a patch to every subscriber that gets it, if it changed.
     *
     * @param {string} key
     * @param {unknown} value - anything JSON can hold; `undefined` is sent as `null`
     */
    set(key, value) {
        const json = JSON.stringify(value) ?? "null"; // undefined has no JSON form
        if (this.#json.get(key) === json) return;
        this.#json.set(key, json);
        const line = patch(key, json);
        for (const [send, keys] of this.#subs) if (!keys || keys.has(key)) send(line);
    }

    /**
     * Whether any subscriber gets this key.
     *
     * @param {string} key
     * @returns {boolean}
     */
    watched(key) {
        for (const keys of this.#subs.values()) if (!keys || keys.has(key)) return true;
        return false;
    }

    /**
     * Sends a snapshot, then every patch, until the subscription is disposed. With `keys`, both hold only those
     * keys: each client gets what it renders and nothing else.
     *
     * @param {Send} send
     * @param {string[]} [keys] - all of them when left out
     * @returns {Subscription}
     */
    subscribe(send, keys) {
        const only = keys ? new Set(keys) : null;
        if (only) this.#refreshUnwatched(only);
        const fields = this.#json
            .entries()
            .filter(([k]) => !only || only.has(k))
            .map(([k, json]) => `${JSON.stringify(k)}:${json}`);
        send(`{"t":"snapshot","state":{${fields.toArray().join(",")}}}\n`);
        this.#subs.set(send, only);
        return {
            setKeys: (next) => this.#setKeys(send, next),
            [Symbol.dispose]: () => void this.#subs.delete(send),
        };
    }

    /**
     * Replaces a subscriber's keys, and sends it the keys it is new to.
     *
     * @param {Send} send
     * @param {string[]} keys
     */
    #setKeys(send, keys) {
        const before = this.#subs.get(send);
        if (before === undefined) return; // disposed
        const added = new Set(keys).difference(before ?? new Set());
        // Refreshed before the subscriber holds them: a changed value reaches it once, below
        this.#refreshUnwatched(added);
        this.#subs.set(send, new Set(keys));
        for (const k of added) {
            const json = this.#json.get(k);
            if (json !== undefined) send(patch(k, json));
        }
    }

    /**
     * Has the producer bring the keys nobody gets up to date, before someone does.
     *
     * @param {Set<string>} keys
     */
    #refreshUnwatched(keys) {
        if (!this.#refresh) return;
        for (const k of keys) if (!this.watched(k)) this.#refresh(k);
    }
}

/**
 * A patch message for a value that is already serialized, spliced in instead of stringified a second time.
 *
 * @param {string} key
 * @param {string} json
 * @returns {string}
 */
function patch(key, json) {
    return `{"t":"patch","key":${JSON.stringify(key)},"value":${json}}\n`;
}
