// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "#shared/protocol.mjs";
import { State } from "../server/state.mjs";

test("snapshot, then one patch per real change, in encode()'s format", () => {
    const state = new State({ "range:day": null, current: { app: "kitty" } });
    /** @type {string[]} */
    const got = [];
    {
        using _sub = state.subscribe((l) => got.push(l));
        state.set("range:day", { total: 5 });
        state.set("range:day", { total: 5 }); // unchanged: nothing sent
        state.set("current", undefined); // serialized as null
    }
    state.set("range:day", { total: 6 }); // unsubscribed

    assert.deepEqual(got, [
        encode({ t: "snapshot", state: { "range:day": null, current: { app: "kitty" } } }),
        encode({ t: "patch", key: "range:day", value: { total: 5 } }),
        encode({ t: "patch", key: "current", value: null }),
    ]);
    for (const line of got) assert.ok(decode(line));
});

test("a subscription with keys gets a snapshot of those keys and only their patches", () => {
    const state = new State({ "range:day": 1, "sites:day": 2, site: null });
    /** @type {string[]} */
    const got = [];
    state.subscribe((l) => got.push(l), ["sites:day", "site"]);
    state.set("range:day", 3);
    state.set("site", { domain: "a.com", since: 1 });
    assert.deepEqual(got, [
        encode({ t: "snapshot", state: { "sites:day": 2, site: null } }),
        encode({ t: "patch", key: "site", value: { domain: "a.com", since: 1 } }),
    ]);
});

test("setKeys sends the value of each key the subscriber is new to, then only the patches of its keys", () => {
    const state = new State({ a: 1, b: 2, c: 3 });
    /** @type {string[]} */
    const got = [];
    const sub = state.subscribe((l) => got.push(l), ["a"]);
    sub.setKeys(["a", "b"]); // b is new: its value now; a it already has
    state.set("b", 20);
    sub.setKeys(["c"]); // a and b go away
    state.set("a", 10);
    state.set("b", 21);
    assert.deepEqual(got, [
        encode({ t: "snapshot", state: { a: 1 } }),
        encode({ t: "patch", key: "b", value: 2 }),
        encode({ t: "patch", key: "b", value: 20 }),
        encode({ t: "patch", key: "c", value: 3 }),
    ]);
});

test("watched says whether anyone gets a key; disposing a subscription lets go of its keys", () => {
    const state = new State({ a: 1, b: 2 });
    const sub = state.subscribe(() => {}, ["a"]);
    assert.ok(state.watched("a"));
    assert.ok(!state.watched("b"));
    sub[Symbol.dispose]();
    assert.ok(!state.watched("a"));
    sub.setKeys(["b"]); // disposed: does nothing
    assert.ok(!state.watched("b"));
    using _all = state.subscribe(() => {}); // all keys, even ones that don't exist yet
    assert.ok(state.watched("anything"));
});

test("refresh runs when a key gains its first subscriber, before its value goes out, and never for the next", () => {
    /** @type {string[]} */
    const refreshed = [];
    const state = new State({ "range:week": "stale" }, {
        refresh: (key) => {
            refreshed.push(key);
            state.set(key, "fresh");
        },
    });
    /** @type {string[]} */
    const first = [];
    const sub = state.subscribe((l) => first.push(l), ["current"]);
    sub.setKeys(["current", "range:week"]);
    assert.deepEqual(first.slice(1), [encode({ t: "patch", key: "range:week", value: "fresh" })]); // once, fresh

    /** @type {string[]} */
    const second = [];
    state.subscribe((l) => second.push(l), ["range:week"]); // someone already gets it: it is kept fresh
    assert.deepEqual(refreshed, ["current", "range:week"]);
    assert.deepEqual(second, [encode({ t: "snapshot", state: { "range:week": "fresh" } })]);
});
