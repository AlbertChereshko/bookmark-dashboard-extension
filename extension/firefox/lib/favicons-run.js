// Значки сайтов для Firefox: загрузка с самих сайтов (нужно доступ к сайтам), кэш в storage.local.
import { api } from './compat.js';
import { fetchHead } from './siteinfo-run.js';
import { MAX_ICON_BYTES, iconCandidates, originOf, pendingOrigins, pruneCache } from './favicons.js';

const KEY = 'favicons'; // { origin: { d: 'data:image/png;base64,…' | null, t } }
const SIZE = 32;
const CONCURRENCY = 4;
const FETCH_MS = 6000;

export async function loadFaviconCache() {
  const v = (await api.storage.local.get(KEY))[KEY];
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
const saveCache = (c) => api.storage.local.set({ [KEY]: c });
export const clearFaviconCache = () => api.storage.local.remove(KEY);

/** Картинка → PNG 32×32 в виде data-адреса; null, если не картинка или не открылась. */
async function toDataUrl(blob) {
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = c.height = SIZE;
    c.getContext('2d').drawImage(img, 0, 0, SIZE, SIZE);
    return c.toDataURL('image/png');
  } catch { return null; } finally { URL.revokeObjectURL(url); }
}

async function fetchIcon(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_MS);
  try {
    const res = await fetch(url, { credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl.signal });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob.size || blob.size > MAX_ICON_BYTES) return null;
    return await toDataUrl(blob.type.startsWith('image/') ? blob : new Blob([blob], { type: 'image/x-icon' }));
  } catch { return null; } finally { clearTimeout(timer); }
}

async function findIcon(pageUrl) {
  let html = '';
  try { html = await fetchHead(pageUrl); } catch { /* без страницы остаётся /favicon.ico */ }
  for (const c of iconCandidates(html, pageUrl)) { const d = await fetchIcon(c); if (d) return d; }
  return null;
}

/**
 * Догружает значки для источников, которых нет в кэше (или он устарел). onIcon(origin, dataUrl) вызывается по мере готовности.
 * Ошибки не бросает. Возвращает актуальный кэш.
 */
export async function fillFavicons(bookmarks, cache, onIcon, now = Date.now()) {
  const todo = [...pendingOrigins(bookmarks, cache, now)];
  const next = pruneCache(cache, bookmarks);
  let done = 0;
  const worker = async () => {
    for (let item = todo.shift(); item; item = todo.shift()) {
      const [origin, url] = item;
      const d = await findIcon(url);
      next[origin] = { d, t: now };
      if (d) onIcon?.(origin, d);
      if (++done % 10 === 0) await saveCache(next).catch(() => {});
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, todo.length) }, worker));
  await saveCache(next).catch(() => {});
  return next;
}
export { originOf };
