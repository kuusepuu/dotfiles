// @ts-check
// Defines the hub's elements, and does nothing else. The classes stay importable on their own, to be defined under
// other names or in a scoped registry, without this side effect. Each name is defined once: importing this twice,
// or next to another copy, leaves the first definition in place.
import { HubDuration } from "./duration.js";
import { HubTabs } from "./tabs.js";
import { HubUsageList } from "./usage-list.js";

/** @type {[string, CustomElementConstructor][]} */
const elements = [
    ["hub-duration", HubDuration], // first: hub-usage-list creates them
    ["hub-usage-list", HubUsageList],
    ["hub-tabs", HubTabs],
];

for (const [name, element] of elements) {
    if (!customElements.get(name)) customElements.define(name, element);
}
