// @ts-check
// hub/config.json, imported as a JSON module: read once at startup, never evaluated as code.
import raw from "../config.json" with { type: "json" };

/** @typedef {{ browsers: Set<string> }} Config */

/** @returns {Config} */
export function loadConfig() {
    const browsers = Array.isArray(raw.browsers) ? raw.browsers.filter((b) => typeof b === "string") : ["firefox"];
    // Hyprland window classes whose time is split by tab domain
    return Object.freeze({ browsers: new Set(browsers) });
}
