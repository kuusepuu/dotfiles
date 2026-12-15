// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { decode, encode, RANGES, rangeKey, SHELL_KEYS, validate } from "#shared/protocol.mjs";

test("round-trips every message type", () => {
    for (const m of [
        { t: "snapshot", state: { "range:day": null } },
        { t: "patch", key: "current", value: null },
        { t: "idle", idle: true, since: 1 },
        { t: "tab", domain: "github.com", playing: true },
        { t: "watch" },
        { t: "view", range: "month" },
        { t: "view", range: null },
    ]) assert.deepEqual(decode(encode(m)), m);
});

test("validate checks objects the way decode checks text (Firefox hands the extension parsed messages)", () => {
    const patch = { t: "patch", key: "site", value: { domain: "a.com", since: 1 } };
    assert.deepEqual(validate(patch, ["snapshot", "patch"]), patch);
    assert.notEqual(validate(patch), patch); // a fresh object, not the peer's
    assert.equal(validate({ t: "tab", domain: "a.com", playing: false }, ["snapshot", "patch"]), null);
    for (const m of [null, undefined, 42, "patch", [], { t: 1 }, { t: "hasOwnProperty" }]) assert.equal(validate(m), null);
});

test("allow-list restricts what each sender may send", () => {
    assert.equal(decode(encode({ t: "patch", key: "range:day", value: 1 }), ["idle"]), null);
    assert.ok(decode(encode({ t: "idle", idle: false }), ["idle"]));
    assert.equal(decode(encode({ t: "watch" }), ["idle"]), null); // the shell's socket doesn't take watch
    assert.deepEqual(decode('{"t":"watch","extra":1}', ["tab", "watch"]), { t: "watch" });
});

test("rejects malformed and unknown input", () => {
    for (const s of ["", "{", "null", "42", '"tab"', "[]", '{"t":"nope"}', '{"t":"constructor"}', '{"t":"toString"}',
        '{"t":"idle","idle":"yes"}', '{"t":"idle","idle":true,"since":"0"}', '{"t":"patch","key":1,"value":2}']) {
        assert.equal(decode(s), null, s);
    }
});

test("only known fields survive, so nothing can smuggle a prototype", () => {
    const m = decode('{"t":"tab","domain":"a.com","playing":false,"__proto__":{"polluted":true},"extra":1}');
    assert.deepEqual(Object.keys(m), ["t", "domain", "playing"]);
    assert.equal(Object.getPrototypeOf(m), Object.prototype);
    assert.equal(/** @type {any} */ ({}).polluted, undefined);
});

test("tab domains must look like URL.hostname output", () => {
    for (const d of ["github.com", "xn--bcher-kva.de", "127.0.0.1", "[::1]", "my_host.lan", null]) {
        assert.ok(decode(encode({ t: "tab", domain: d, playing: false })), String(d));
    }
    for (const d of ["", "<b>x</b>", "a b", "GitHub.com", "a".repeat(254), 42, {}]) {
        assert.equal(decode(encode({ t: "tab", domain: d, playing: false })), null, String(d));
    }
});

test("tab must say whether it is playing, as a boolean", () => {
    assert.deepEqual(decode(encode({ t: "tab", domain: null, playing: false })), { t: "tab", domain: null, playing: false });
    for (const playing of [undefined, "yes", 1, null]) {
        assert.equal(decode(encode({ t: "tab", domain: "a.com", playing })), null, String(playing));
    }
});

test("focus takes a window class, or null when nothing has focus", () => {
    for (const app of ["kitty", "steam_app_2073850", "a,b <b>", null]) {
        assert.deepEqual(decode(encode({ t: "focus", app }), ["focus"]), { t: "focus", app });
    }
    for (const app of ["", undefined, 42, {}, [], true]) assert.equal(decode(encode({ t: "focus", app })), null, String(app));
    assert.equal(decode(encode({ t: "focus", app: "kitty" }), ["tab", "watch", "view"]), null); // not from the extension
});

test("view takes only the known ranges, or null", () => {
    for (const range of RANGES) assert.deepEqual(decode(encode({ t: "view", range }), ["idle", "view"]), { t: "view", range });
    for (const range of ["decade", "Day", "", "__proto__", "toString", 1, {}, [], undefined]) {
        assert.equal(decode(encode({ t: "view", range })), null, String(range));
    }
    assert.equal(decode('{"t":"view"}'), null);
});

test("rangeKey names a range's key for each kind of client", () => {
    assert.equal(rangeKey("shell", "week"), "range:week");
    assert.equal(rangeKey("extension", "week"), "sites:week");
    assert.ok(SHELL_KEYS.includes(rangeKey("shell", "day"))); // the bar shows today's total
});
