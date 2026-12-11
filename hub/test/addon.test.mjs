// @ts-check
// The add-on as Firefox loads it. hub/ is its root, and Firefox refuses any file whose real path is outside that root,
// a symlink out of it included. A module refused there fails silently: the page stays as it was, so this checks it.
import assert from "node:assert/strict";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { test } from "node:test";

const root = realpathSync(join(import.meta.dirname, ".."));
const manifestPath = join(root, "manifest.json");
const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));

// Static imports and re-exports, and what a page loads; the add-on has no dynamic imports
const IMPORT = /^\s*(?:import|export)\s+(?:[^"';]*?\s+from\s+)?["']([^"']+)["']/gm;
const HTML_REF = /<(?:script|link)\b[^>]*?\b(?:src|href)="([^"]+)"/g;

/**
 * Where a path the add-on refers to really is.
 *
 * @param {string} from - the file that refers to it: the manifest, a page or a module
 * @param {string} ref - the path as written, relative to `from`'s folder
 * @returns {string} the real path, symlinks resolved
 * @throws {assert.AssertionError} when the file doesn't exist, or its real path leads out of the add-on's root
 */
function resolve(from, ref) {
    const file = join(dirname(from), ref);
    assert.ok(existsSync(file), `${relative(root, from)}: ${ref} doesn't exist`);
    const real = realpathSync(file);
    assert.ok(real.startsWith(root + sep), `${relative(root, from)}: ${ref} leads out of the add-on, to ${real}`);
    return real;
}

/**
 * Every file the add-on loads, found by following the manifest's entry points, then each page's scripts and
 * stylesheets, then each module's imports.
 *
 * @returns {string[]} paths relative to the add-on's root
 */
function loaded() {
    const queue = [
        ...manifest.background.scripts,
        manifest.action.default_popup,
        manifest.action.default_icon,
        ...Object.values(manifest.icons),
    ].map((ref) => resolve(manifestPath, ref));
    /** @type {Set<string>} */
    const seen = new Set();
    while (queue.length) {
        const file = /** @type {string} */ (queue.pop());
        if (seen.has(file)) continue;
        seen.add(file);
        if (!/\.(m?js|html)$/.test(file)) continue;
        const page = file.endsWith(".html");
        for (const [, ref] of readFileSync(file, "utf8").matchAll(page ? HTML_REF : IMPORT)) {
            // A page's path is relative unless it has a scheme or starts at /; a module's only with ./ or ../
            const ok = page ? !/^([a-z][a-z0-9+.-]*:|\/)/i.test(ref) : /^\.\.?\//.test(ref);
            assert.ok(ok, `${relative(root, file)}: "${ref}" isn't a relative path inside the add-on`);
            queue.push(resolve(file, ref));
        }
    }
    return [...seen].map((f) => relative(root, f));
}

test("every file the add-on loads is a real file inside its root, the shared library included", () => {
    const files = loaded();
    for (const f of ["extension/background.js", "extension/popup/popup.js", "extension/components/define.js"]) {
        assert.ok(files.includes(f), `${f} isn't reached`);
    }
    for (const f of ["shared/format.mjs", "shared/protocol.mjs", "shared/usage.mjs"]) {
        assert.ok(files.includes(f), `${f} isn't reached`);
    }
});

test("the add-on loads nothing outside extension/ and shared/, which is all its package needs", () => {
    for (const f of loaded()) {
        assert.ok(f.startsWith("extension/") || f.startsWith("shared/"), `the add-on loads ${f}`);
    }
});
