// @ts-check
// hub/config.json, imported as a JSON module: read once at startup, never evaluated as code.
import raw from "../config.json" with { type: "json" };

/**
 * The hub's settings, from config.json.
 *
 * @typedef {object} Config
 * @property {Set<string>} browsers - Hyprland window classes whose time is split by tab domain
 */

/**
 * Reads config.json, keeping only well-formed values and falling back to the defaults for the rest.
 *
 * @returns {Config}
 */
export function loadConfig() {
    const browsers = Array.isArray(raw.browsers) ? raw.browsers.filter((b) => typeof b === "string") : ["firefox"];
    return Object.freeze({ browsers: new Set(browsers) });
}
