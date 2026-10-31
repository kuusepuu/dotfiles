// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode } from "#shared/protocol.mjs";

test("round-trips every message type", () => {
    for (const m of [
        { t: "snapshot", state: { today: null } },
        { t: "patch", key: "current", value: null },
        { t: "idle", idle: true, since: 1 },
        { t: "tab", domain: "github.com" },
    ]) assert.deepEqual(decode(encode(m)), m);
});

test("allow-list restricts what each sender may send", () => {
    assert.equal(decode(encode({ t: "patch", key: "today", value: 1 }), ["idle"]), null);
    assert.ok(decode(encode({ t: "idle", idle: false }), ["idle"]));
});

test("rejects malformed and unknown input", () => {
    for (const s of ["", "{", "null", "42", '"tab"', "[]", '{"t":"nope"}', '{"t":"constructor"}', '{"t":"toString"}',
        '{"t":"idle","idle":"yes"}', '{"t":"idle","idle":true,"since":"0"}', '{"t":"patch","key":1,"value":2}']) {
        assert.equal(decode(s), null, s);
    }
});

test("only known fields survive, so nothing can smuggle a prototype", () => {
    const m = decode('{"t":"tab","domain":"a.com","__proto__":{"polluted":true},"extra":1}');
    assert.deepEqual(Object.keys(m), ["t", "domain"]);
    assert.equal(Object.getPrototypeOf(m), Object.prototype);
    assert.equal(/** @type {any} */ ({}).polluted, undefined);
});

test("tab domains must look like URL.hostname output", () => {
    for (const d of ["github.com", "xn--bcher-kva.de", "127.0.0.1", "[::1]", "my_host.lan", null]) {
        assert.ok(decode(encode({ t: "tab", domain: d })), String(d));
    }
    for (const d of ["", "<b>x</b>", "a b", "GitHub.com", "a".repeat(254), 42, {}]) {
        assert.equal(decode(encode({ t: "tab", domain: d })), null, String(d));
    }
});
