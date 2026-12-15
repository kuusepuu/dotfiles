// @ts-check
import assert from "node:assert/strict";
import { test } from "node:test";
import { frame as encodeFrame, frames, lines, MAX_FRAME_OUT } from "../server/util.mjs";

/**
 * A byte stream that yields each part as one chunk.
 *
 * @param {...(string | number[] | Buffer)} parts
 * @returns {AsyncGenerator<Buffer>}
 */
async function* chunks(...parts) {
    for (const p of parts) yield Buffer.isBuffer(p) ? p : Buffer.from(/** @type {any} */ (p));
}

/**
 * Everything an async iterable yields, as an array.
 *
 * @param {AsyncIterable<string>} it
 * @returns {Promise<string[]>}
 */
const collect = (it) => Array.fromAsync(it);

/**
 * One native-messaging frame, built by hand (little-endian, as on this machine).
 *
 * @param {string} s
 * @returns {Buffer}
 */
const frame = (s) => {
    const body = Buffer.from(s);
    const head = Buffer.alloc(4);
    head.writeUInt32LE(body.length);
    return Buffer.concat([head, body]);
};

test("lines: splits across chunk boundaries and keeps the tail", async () => {
    assert.deepEqual(await collect(lines(chunks("a\nb", "c\n\nd", "\n"))), ["a", "bc", "", "d"]);
});

test("lines: a multi-byte character split between chunks survives", async () => {
    const euro = Buffer.from("€\n");
    assert.deepEqual(await collect(lines(chunks(euro.subarray(0, 1), euro.subarray(1)))), ["€"]);
});

test("lines: a peer that never sends a newline is cut off", async () => {
    await assert.rejects(collect(lines(chunks("x".repeat(10)), 8)), RangeError);
});

test("frames: reassembles frames split anywhere, including inside the length", async () => {
    const all = Buffer.concat([frame('{"a":1}'), frame("[]"), frame('"€"')]);
    const parts = [all.subarray(0, 2), all.subarray(2, 9), all.subarray(9, 10), all.subarray(10)];
    assert.deepEqual(await collect(frames(chunks(...parts))), ['{"a":1}', "[]", '"€"']);
});

test("frames: an oversize length is refused before its body arrives", async () => {
    const head = Buffer.alloc(4);
    head.writeUInt32LE(0xffffffff);
    await assert.rejects(collect(frames(chunks(head))), RangeError);
});

test("frames: invalid UTF-8 is refused, not replaced", async () => {
    const bad = Buffer.from([2, 0, 0, 0, 0xc3, 0x28]);
    await assert.rejects(collect(frames(chunks(bad))), TypeError);
});

test("frame: what the hub sends Firefox reads back as it was, byte for byte", async () => {
    const msgs = ['{"t":"snapshot","state":{}}', '"€ and 💡"', ""];
    assert.deepEqual(encodeFrame(msgs[1]), frame(msgs[1])); // the same bytes as the hand-built frame
    assert.deepEqual(await collect(frames(chunks(...msgs.map(encodeFrame)))), msgs);
});

test("frame: a message bigger than Firefox accepts is refused, not sent", () => {
    assert.throws(() => encodeFrame("x".repeat(MAX_FRAME_OUT + 1)), RangeError);
    assert.equal(encodeFrame("x".repeat(MAX_FRAME_OUT)).length, 4 + MAX_FRAME_OUT);
});
