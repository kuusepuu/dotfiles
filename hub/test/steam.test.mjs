// @ts-check
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { manifestName, readManifestName, SteamNames } from "../server/sources/steam.mjs";

const MANIFEST = `"AppState"
{
\t"appid"\t\t"2073850"
\t"universe"\t\t"1"
\t"name"\t\t"THE FINALS"
\t"InstalledDepots"
\t{
\t\t"2073851"
\t\t{
\t\t\t"name"\t\t"not this one"
\t\t}
\t}
}
`;

/**
 * A library directory with the given files in it, removed when disposed.
 *
 * @param {Record<string, string>} files - file name → contents
 * @returns {Promise<AsyncDisposable & { dir: string }>}
 */
async function library(files) {
    const dir = await mkdtemp(join(tmpdir(), "hub-steam-"));
    for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text);
    return { dir, [Symbol.asyncDispose]: () => rm(dir, { recursive: true, force: true }) };
}

test("manifestName: the top-level name, not a nested block's", () => {
    assert.equal(manifestName(MANIFEST), "THE FINALS");
    // A nested name before the top-level one is skipped too
    const nestedFirst = `"AppState"\n{\n\t"UserConfig"\n\t{\n\t\t"name"\t\t"no"\n\t}\n\t"name"\t\t"yes"\n}\n`;
    assert.equal(manifestName(nestedFirst), "yes");
    assert.equal(manifestName(`"AppState"\r\n{\r\n\t"name"\t\t"CRLF"\r\n}\r\n`), "CRLF");
});

test("manifestName: escapes undone, control characters and extra space dropped, null without a name", () => {
    assert.equal(manifestName(`"AppState"\n{\n\t"name"\t\t"Say \\"hi\\" \\\\ bye"\n}\n`), 'Say "hi" \\ bye');
    assert.equal(manifestName(`"AppState"\n{\n\t"name"\t\t"  Two\\nLines\u0007  "\n}\n`), "Two Lines");
    assert.equal(manifestName(`"AppState"\n{\n\t"name"\t\t"unterminated\n}\n`), null);
    assert.equal(manifestName(`"AppState"\n{\n\t"name"\t\t"   "\n}\n`), null);
    assert.equal(manifestName(`"AppState"\n{\n\t"appid"\t\t"1"\n}\n`), null);
    assert.equal(manifestName(`"AppState"\n{\n\t"name"\t\t"${"x".repeat(500)}"\n}\n`)?.length, 128);
});

test("readManifestName refuses a file over 64 KiB", async () => {
    await using lib = await library({ "big.acf": MANIFEST + " ".repeat(1 << 16) });
    await assert.rejects(readManifestName(join(lib.dir, "big.acf")), RangeError);
});

test("SteamNames: Proton windows get their game's name, everything else stays as it is", async () => {
    await using lib = await library({ "appmanifest_2073850.acf": MANIFEST });
    const steam = new SteamNames(lib.dir);
    assert.equal(await steam.name("steam_app_2073850"), "THE FINALS");
    assert.equal(await steam.name("firefox"), "firefox");
    assert.equal(await steam.name("steam"), "steam");
    assert.equal(await steam.name("steam_app_x"), "steam_app_x");
    assert.equal(await steam.name("steam_app_../2073850"), "steam_app_../2073850"); // never a path
    assert.equal(await steam.name("steam_app_42"), "steam_app_42"); // no manifest
});

test("SteamNames reads each manifest once", async () => {
    await using lib = await library({ "appmanifest_1.acf": MANIFEST });
    const steam = new SteamNames(lib.dir);
    assert.equal(await steam.name("steam_app_1"), "THE FINALS");
    assert.equal(await steam.name("steam_app_2"), "steam_app_2");
    await writeFile(join(lib.dir, "appmanifest_1.acf"), MANIFEST.replace("THE FINALS", "Renamed"));
    await writeFile(join(lib.dir, "appmanifest_2.acf"), MANIFEST);
    assert.equal(await steam.name("steam_app_1"), "THE FINALS");
    assert.equal(await steam.name("steam_app_2"), "steam_app_2");
});
