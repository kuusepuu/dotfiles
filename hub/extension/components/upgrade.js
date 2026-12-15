// @ts-check

/**
 * Re-sets a property that was set on the element before its class was defined. Such a value is an own property of
 * the element, and it hides the class's accessor of the same name, so the element would never hear about it, or
 * about any later change. Deleting it and setting it again sends it through the accessor.
 *
 * @param {HTMLElement} el
 * @param {string} name
 */
export function upgradeProperty(el, name) {
    if (!Object.hasOwn(el, name)) return;
    const own = /** @type {Record<string, unknown>} */ (/** @type {unknown} */ (el));
    const value = own[name];
    delete own[name];
    own[name] = value;
}
