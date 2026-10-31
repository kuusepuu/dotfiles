// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "#shared/protocol.mjs";
import { State } from "../server/state.mjs";

test("snapshot, then one patch per real change, in encode()'s format", () => {
    const state = new State({ today: null, current: { app: "kitty" } });
    /** @type {string[]} */
    const got = [];
    const unsubscribe = state.subscribe((l) => got.push(l));
    state.set("today", { total: 5 });
    state.set("today", { total: 5 }); // unchanged: nothing sent
    state.set("current", undefined); // serialized as null
    unsubscribe();
    state.set("today", { total: 6 }); // unsubscribed

    assert.deepEqual(got, [
        encode({ t: "snapshot", state: { today: null, current: { app: "kitty" } } }),
        encode({ t: "patch", key: "today", value: { total: 5 } }),
        encode({ t: "patch", key: "current", value: null }),
    ]);
    for (const line of got) assert.ok(decode(line));
});
