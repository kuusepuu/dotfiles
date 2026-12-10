// @ts-check
import { open } from "node:fs/promises";
import { log } from "../util.mjs";

// Proton runs each game in a window of this class; native Linux games pick their own
const STEAM_APP = /^steam_app_(\d{1,10})$/;
const MAX_MANIFEST = 1 << 16; // bytes; a manifest is about 1 KiB
const MAX_NAME = 128;

/**
 * Names Steam games. A game that runs through Proton has the window class `steam_app_<id>`, and the library's
 * `appmanifest_<id>.acf` (written by Steam for every installed app) holds its name. Each name is read once and
 * cached, as is a manifest that can't be read: a running game's is there, unless it lives in another library.
 */
export class SteamNames {
    #dir;
    /** @type {Map<string, string | null>} app id → its name, or null when the manifest has none */
    #names = new Map();

    /**
     * @param {string} dir - the library's `steamapps` directory
     */
    constructor(dir) {
        this.#dir = dir;
    }

    /**
     * The game's name for a Steam game's window class. Any other class, or a game without a readable manifest, is
     * returned as it is.
     *
     * @param {string} cls - a window class
     * @returns {Promise<string>}
     */
    async name(cls) {
        const id = STEAM_APP.exec(cls)?.[1];
        if (!id) return cls;
        if (!this.#names.has(id)) {
            const name = await readManifestName(`${this.#dir}/appmanifest_${id}.acf`).catch((err) => {
                log("steam", `no name for ${cls}: ${err}`);
                return null;
            });
            this.#names.set(id, name);
        }
        return this.#names.get(id) ?? cls;
    }
}

/**
 * Reads an app's name from its Steam manifest.
 *
 * @param {string} path
 * @returns {Promise<string | null>} null when the manifest has no name
 * @throws {RangeError} when the file is larger than 64 KiB
 * @throws {Error} when it can't be read
 */
export async function readManifestName(path) {
    await using file = await open(path);
    // One bounded read: a byte past the limit means it is too long, however the file changes meanwhile
    const buf = Buffer.alloc(MAX_MANIFEST + 1);
    const { bytesRead } = await file.read(buf, 0, buf.length, 0);
    if (bytesRead > MAX_MANIFEST) throw new RangeError(`${path}: longer than ${MAX_MANIFEST} bytes`);
    return manifestName(buf.toString("utf8", 0, bytesRead));
}

/**
 * The `"name"` of a manifest's top-level block. Manifests are Valve's text KeyValues: quoted keys and values,
 * blocks in braces on lines of their own, and backslash escapes. Nested blocks may have a `"name"` of their own,
 * so only the first level counts.
 *
 * @param {string} text
 * @returns {string | null} the name, as plain text on one line; null when there is none
 */
export function manifestName(text) {
    let depth = 0;
    for (const line of text.split("\n")) {
        const t = line.trim();
        if (t === "{") depth++;
        else if (t === "}") depth--;
        else if (depth === 1) {
            const m = /^"name"\s+"((?:[^"\\]|\\.)*)"$/i.exec(t);
            if (m) return clean(m[1]);
        }
    }
    return null;
}

/**
 * A manifest value as plain text: escapes undone, whitespace collapsed to single spaces, other control characters
 * dropped, and at most {@link MAX_NAME} characters.
 *
 * @param {string} raw - the value between its quotes
 * @returns {string | null} null when nothing is left
 */
function clean(raw) {
    const text = raw
        .replace(/\\(.)/g, (_, c) => (c === "n" || c === "t" ? " " : c))
        .replace(/\s+/g, " ")
        .replace(/\p{Cc}/gu, "")
        .trim()
        .slice(0, MAX_NAME);
    return text || null;
}
