// Единая точка доступа к WebExtension API.
// Firefox даёт `browser.*`, Chromium (MV3) — `chrome.*` с промисами.
export const api = globalThis.browser ?? globalThis.chrome;

export const isFirefox = typeof globalThis.browser !== 'undefined'
  && typeof globalThis.browser.runtime?.getBrowserInfo === 'function';

/** Есть ли API (например, 'bookmarks', 'browsingData'): разрешение может быть не выдано. */
export const hasApi = (name) => Boolean(api?.[name]);
