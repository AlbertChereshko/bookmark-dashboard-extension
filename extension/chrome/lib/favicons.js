// Значки сайтов для Firefox (там нет API значков закладок): чистая логика — поиск адреса значка в HTML и правила кэша.
import { isPublicHttp } from './siteinfo.js';

export const OK_TTL_MS = 30 * 24 * 3600 * 1000;   // найденный значок обновляем раз в месяц
export const MISS_TTL_MS = 7 * 24 * 3600 * 1000;  // не нашли — пробуем снова через неделю
export const MAX_ICON_BYTES = 200 * 1024;
export const MAX_CANDIDATES = 3;

/** Ключ кэша — источник (протокол + хост): значок один на сайт. null, если адрес не годится. */
export function originOf(url) {
  try { const u = new URL(url); return /^https?:$/.test(u.protocol) ? u.origin : null; } catch { return null; }
}

const attr = (tag, name) => new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag)?.slice(1).find((x) => x !== undefined);

/** Адреса значков из <link rel="icon">: сначала обычные, потом apple-touch-icon; в конце /favicon.ico. Только публичные http(s). */
export function iconCandidates(html, pageUrl) {
  const plain = [], touch = [];
  for (const m of String(html ?? '').matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(m[0], 'rel') ?? '').toLowerCase().split(/\s+/);
    const href = attr(m[0], 'href');
    if (!href || !rel.some((r) => r === 'icon' || r === 'apple-touch-icon' || r === 'apple-touch-icon-precomposed')) continue;
    let abs;
    try { abs = new URL(href.replace(/&amp;/g, '&'), pageUrl).href; } catch { continue; }
    (rel.includes('icon') ? plain : touch).push(abs);
  }
  const root = originOf(pageUrl);
  const all = [...plain, ...touch, ...(root ? [`${root}/favicon.ico`] : [])];
  return [...new Set(all)].filter(isPublicHttp).slice(0, MAX_CANDIDATES);
}

/** Нужно ли (пере)загружать значок для записи кэша. */
export function isStale(entry, now = Date.now()) {
  if (!entry || typeof entry.t !== 'number') return true;
  return now - entry.t > (entry.d ? OK_TTL_MS : MISS_TTL_MS);
}

/** Источники, для которых нужен значок: по одному адресу страницы на источник; свежие записи пропускаются. */
export function pendingOrigins(bookmarks, cache, now = Date.now()) {
  const out = new Map();
  for (const b of bookmarks) {
    const o = b.url ? originOf(b.url) : null;
    if (o && !out.has(o) && isStale(cache[o], now) && isPublicHttp(b.url)) out.set(o, b.url);
  }
  return out;
}

/** Убирает из кэша источники, которых больше нет в закладках. */
export function pruneCache(cache, bookmarks) {
  const live = new Set(bookmarks.map((b) => (b.url ? originOf(b.url) : null)).filter(Boolean));
  return Object.fromEntries(Object.entries(cache).filter(([o]) => live.has(o)));
}
