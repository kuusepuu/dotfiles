// @ts-check

// The chevron's run, `--k`, and the same run for the fill inside the border, `--ki`. The fill is inset by the border
// width on every side, so its slants are shorter: ki = k × (h − 2·bw) / h keeps them parallel to the outline's.
// h 26px, bw 2px, k 6px → ki ≈ 5.1px.
const sheet = new CSSStyleSheet();
sheet.replaceSync(`
    :host {
        --h: 26px;
        --bw: 2px;
        --k: 6px;
        --ki: 5.1px;
        display: flex;
        gap: 0;
    }
    button {
        position: relative;
        isolation: isolate;
        flex: 1;
        height: var(--h);
        margin: 0;
        margin-inline-start: calc(var(--hub-tab-gap, 6px) - var(--k));
        padding: 0 calc(var(--k) + 4px);
        border: 0;
        background: color-mix(in srgb, var(--hub-accent, Highlight) 40%, transparent);
        color: var(--hub-muted, GrayText);
        font: inherit;
        font-weight: 600;
        cursor: pointer;
        clip-path: polygon(0 0, calc(100% - var(--k)) 0, 100% 50%, calc(100% - var(--k)) 100%, 0 100%, var(--k) 50%);
    }
    /* The fill, inset by the border width: what shows around it is the outline */
    button::before {
        content: "";
        position: absolute;
        inset: var(--bw);
        z-index: -1;
        background: var(--hub-fill, Canvas);
        clip-path: polygon(calc(var(--k) - var(--ki)) 0, calc(100% - var(--ki)) 0, 100% 50%,
            calc(100% - var(--ki)) 100%, calc(var(--k) - var(--ki)) 100%, var(--k) 50%);
    }
    /* A closed strip: flat outer ends */
    button:first-child {
        margin-inline-start: 0;
        clip-path: polygon(0 0, calc(100% - var(--k)) 0, 100% 50%, calc(100% - var(--k)) 100%, 0 100%);
    }
    button:first-child::before {
        clip-path: polygon(0 0, calc(100% - var(--ki)) 0, 100% 50%, calc(100% - var(--ki)) 100%, 0 100%);
    }
    button:last-child {
        clip-path: polygon(0 0, 100% 0, 100% 100%, 0 100%, var(--k) 50%);
    }
    button:last-child::before {
        clip-path: polygon(calc(var(--k) - var(--ki)) 0, 100% 0, 100% 100%, calc(var(--k) - var(--ki)) 100%, var(--k) 50%);
    }
    button:hover {
        background: var(--hub-accent, Highlight);
        color: var(--hub-text, CanvasText);
    }
    button[aria-selected="true"] {
        background: var(--hub-accent, Highlight);
        color: var(--hub-accent, Highlight);
    }
    button[aria-selected="true"]::before {
        background: color-mix(in srgb, var(--hub-accent, Highlight) 25%, var(--hub-fill, Canvas));
    }
    button:focus-visible {
        outline: none;
        text-decoration: underline;
        text-underline-offset: 3px;
    }
`);

/**
 * A row of tabs drawn as one closed chevron strip: flat outer ends, each tip nested in the next tab's notch, the
 * selected tab filled. The tabs are declared in markup as `<button value="…">Label</button>` children. The element
 * copies them into its shadow root, where each gets a `::before` for its fill (an outline along a slant needs a
 * second clipped layer, and `::slotted()` can't reach a pseudo-element). ←/→, Home and End move between tabs.
 *
 * @attr {string} value - the selected tab's value. Defaults to the first tab's.
 * @prop {string} value - reflects the `value` attribute
 * @fires change - the user picked another tab; `value` already holds it
 * @csspart tab - each tab's `<button>`
 * @cssprop --hub-accent - the outline and the selected tab. Defaults to Highlight.
 * @cssprop --hub-fill - the inside of the tabs. Defaults to Canvas.
 * @cssprop --hub-text - a hovered tab's label. Defaults to CanvasText.
 * @cssprop --hub-muted - the other tabs' labels. Defaults to GrayText.
 * @cssprop --hub-tab-gap - the slanted gap between tabs. Defaults to 6px.
 */
export class HubTabs extends HTMLElement {
    static observedAttributes = ["value"];

    #root = this.attachShadow({ mode: "open" });
    /** @type {HTMLButtonElement[]} */
    #tabs = [];

    constructor() {
        super();
        this.#root.adoptedStyleSheets = [sheet];
        this.#root.addEventListener("click", (e) => {
            const tab = /** @type {Element} */ (e.target).closest("button");
            if (tab) this.#pick(tab, false);
        });
        this.#root.addEventListener("keydown", (e) => this.#onKey(/** @type {KeyboardEvent} */ (e)));
    }

    /**
     * The selected tab's value.
     *
     * @returns {string}
     */
    get value() {
        return this.getAttribute("value") ?? this.#tabs[0]?.value ?? "";
    }

    /** @param {string} value */
    set value(value) {
        this.setAttribute("value", value);
    }

    /** In the page: build the tabs from the markup's buttons, once. */
    connectedCallback() {
        if (this.#tabs.length) return;
        this.setAttribute("role", "tablist");
        this.#tabs = [...this.querySelectorAll(":scope > button")].map((el) => {
            const b = /** @type {HTMLButtonElement} */ (el);
            const tab = document.createElement("button");
            tab.type = "button";
            tab.value = b.value;
            tab.textContent = b.textContent;
            tab.setAttribute("role", "tab");
            tab.setAttribute("part", "tab");
            return tab;
        });
        this.#root.replaceChildren(...this.#tabs);
        this.#render();
    }

    /** `value` changed. */
    attributeChangedCallback() {
        this.#render();
    }

    /** Marks the selected tab, and makes it the one Tab stops at (a roving tabindex). */
    #render() {
        const value = this.value;
        for (const tab of this.#tabs) {
            const on = tab.value === value;
            tab.setAttribute("aria-selected", String(on));
            tab.tabIndex = on ? 0 : -1;
        }
    }

    /**
     * Selects a tab because the user chose it, and says so with `change`.
     *
     * @param {HTMLButtonElement} tab
     * @param {boolean} focus - move the focus to it too (keyboard)
     */
    #pick(tab, focus) {
        if (focus) tab.focus();
        if (tab.value === this.value) return;
        this.value = tab.value;
        this.dispatchEvent(new Event("change", { bubbles: true }));
    }

    /**
     * Arrow keys, Home and End move between tabs, and select as they go.
     *
     * @param {KeyboardEvent} e
     */
    #onKey(e) {
        const i = this.#tabs.findIndex((t) => t.value === this.value);
        const n = this.#tabs.length;
        const to = { ArrowLeft: i - 1, ArrowRight: i + 1, Home: 0, End: n - 1 }[e.key];
        if (to === undefined || !n) return;
        e.preventDefault();
        this.#pick(this.#tabs[(to + n) % n], true);
    }
}
