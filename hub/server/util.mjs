// @ts-check
import { endianness } from "node:os";
import { StringDecoder } from "node:string_decoder";

/** @typedef {AsyncIterable<Buffer>} ByteStream  a net.Socket, or any async iterable of Buffers (tests) */

/**
 * Splits a byte stream into lines (without the "\n"). Throws, which ends the caller's `for await` and with it
 * the connection, when a peer sends more than `max` characters without a newline.
 * @param {ByteStream} stream
 * @param {number} [max]
 * @returns {AsyncGenerator<string, void, void>}
 */
export async function* lines(stream, max = 1 << 20) {
    const utf8 = new StringDecoder("utf8"); // keeps multi-byte characters split across chunks intact
    let buf = "";
    for await (const chunk of stream) {
        buf += utf8.write(chunk);
        let start = 0;
        for (let i; (i = buf.indexOf("\n", start)) >= 0; start = i + 1) yield buf.slice(start, i);
        buf = buf.slice(start); // one slice per chunk, not one per line
        if (buf.length > max) throw new RangeError(`line longer than ${max}`);
    }
}

// Native messaging frames lengths in the host's byte order (little-endian on x86 and arm64)
const readLength = endianness() === "LE" ? "readUInt32LE" : "readUInt32BE";

/**
 * Splits a Firefox native-messaging stream into messages: a u32 length, then that many bytes of UTF-8 JSON.
 * Throws on a frame longer than `max` bytes (checked before buffering it) or on invalid UTF-8.
 * @param {ByteStream} stream
 * @param {number} [max]
 * @returns {AsyncGenerator<string, void, void>}
 */
export async function* frames(stream, max = 4096) {
    const utf8 = new TextDecoder("utf-8", { fatal: true });
    /** @type {Buffer} */
    let buf = Buffer.alloc(0);
    for await (const chunk of stream) {
        // Whatever is left over is at most one partial frame (≤ 4 + max bytes), so this never grows
        buf = buf.length === 0 ? chunk : Buffer.concat([buf, chunk]);
        while (buf.length >= 4) {
            const len = buf[readLength](0);
            if (len > max) throw new RangeError(`frame of ${len} bytes`);
            if (buf.length < 4 + len) break;
            yield utf8.decode(buf.subarray(4, 4 + len));
            buf = buf.subarray(4 + len);
        }
    }
}

/** @param {string} scope @param {...unknown} args */
export const log = (scope, ...args) => console.log(`[${scope}]`, ...args);
