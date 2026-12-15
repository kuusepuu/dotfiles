// @ts-check
import { endianness } from "node:os";
import { StringDecoder } from "node:string_decoder";

/**
 * A `net.Socket`, or any async iterable of Buffers (in tests).
 *
 * @typedef {AsyncIterable<Buffer>} ByteStream
 */

/**
 * Splits a byte stream into lines, without the `"\n"`. Multi-byte characters split across chunks stay intact.
 *
 * @param {ByteStream} stream
 * @param {number} [max=1048576] - the longest line allowed, in characters
 * @returns {AsyncGenerator<string, void, void>}
 * @throws {RangeError} when the peer sends more than `max` characters without a newline. That ends the caller's
 *   `for await`, and with it the connection.
 */
export async function* lines(stream, max = 1 << 20) {
    const utf8 = new StringDecoder("utf8");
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
const LE = endianness() === "LE";
const readLength = LE ? "readUInt32LE" : "readUInt32BE";
const writeLength = LE ? "writeUInt32LE" : "writeUInt32BE";

/** The largest message Firefox accepts from a native-messaging host: 1 MiB. */
export const MAX_FRAME_OUT = 1 << 20;

/**
 * Splits a Firefox native-messaging stream into messages: a u32 length, then that many bytes of UTF-8 JSON.
 *
 * @param {ByteStream} stream
 * @param {number} [max=4096] - the longest frame allowed, in bytes
 * @returns {AsyncGenerator<string, void, void>}
 * @throws {RangeError} on a frame longer than `max` bytes, checked before its body is buffered
 * @throws {TypeError} on invalid UTF-8, which is rejected, not repaired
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

/**
 * Frames one JSON message for Firefox: a u32 length in the host's byte order, then the UTF-8 bytes.
 *
 * @param {string} json
 * @returns {Buffer}
 * @throws {RangeError} when the message is longer than {@link MAX_FRAME_OUT} bytes, which Firefox would refuse
 */
export function frame(json) {
    const body = Buffer.from(json, "utf8");
    if (body.length > MAX_FRAME_OUT) throw new RangeError(`frame of ${body.length} bytes`);
    const out = Buffer.allocUnsafe(4 + body.length);
    out[writeLength](body.length, 0);
    body.copy(out, 4);
    return out;
}

/**
 * Logs a line to stdout (the journal, under systemd) as `[scope] …args`.
 *
 * @param {string} scope
 * @param {...unknown} args
 */
export const log = (scope, ...args) => console.log(`[${scope}]`, ...args);
