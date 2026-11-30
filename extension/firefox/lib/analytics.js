// Аналитика закладок: чистая логика (без DOM и API браузера).
import { INBOX_ID } from './schema.js';
import { categoryIdOf } from './dashboard.js';
import { normalizeUrl } from './suggest.js';

const DAY = 86_400_000;

export const PERIODS = [7, 30, 90, 365];
export const FORGOTTEN_DAYS = 90;   // «забытая»: не открывали столько дней
export const KEEP_DAYS = 90;        // «Оставить»: не напоминать столько дней
export const TOP_SHOWN = 7;
export const FORGOTTEN_SHOWN = 10;

/** Можно ли спросить заходы по адресу: только http(s). */
export const isWeb = (url) => /^https?:\/\//i.test(url);

/** Закладки, по которым нужны заходы (без повторяющихся адресов). */
export function urlsToLookUp(bookmarks) {
  return [...new Set(bookmarks.filter((b) => isWeb(b.url)).map((b) => b.url))];
}

/**
 * visits: { [url]: [время захода, мс] } — все заходы, которые знает браузер.
 * kept: { [нормализованный адрес]: до какого времени не напоминать }.
 */
export function analyze({ bookmarks, config, visits, kept = {}, now = Date.now(), periodDays = 30 }) {
  const since = now - periodDays * DAY;
  const forgottenSince = now - FORGOTTEN_DAYS * DAY;
  const top = [];
  const forgotten = [];

  for (const b of bookmarks) {
    if (!isWeb(b.url)) continue;
    const times = visits[b.url] ?? [];
    const inPeriod = times.filter((t) => t >= since).length;
    if (inPeriod > 0) top.push({ bookmark: b, categoryId: categoryIdOf(b, config), visits: inPeriod });
    const last = times.length ? Math.max(...times) : 0;
    const added = b.dateAdded || 0;
    const quiet = last < forgottenSince && added < forgottenSince;
    if (quiet && (kept[normalizeUrl(b.url)] ?? 0) <= now) {
      forgotten.push({ bookmark: b, categoryId: categoryIdOf(b, config), days: Math.floor((now - (last || added)) / DAY), never: !last });
    }
  }
  top.sort((a, b) => b.visits - a.visits);
  forgotten.sort((a, b) => b.days - a.days);

  return {
    total: bookmarks.length,
    categories: config.categories.filter((c) => c.id !== INBOX_ID).length,
    added: bookmarks.filter((b) => (b.dateAdded || 0) >= since).length,
    maxVisits: top[0]?.visits ?? 0,
    top: top.slice(0, TOP_SHOWN),
    forgotten: forgotten.slice(0, FORGOTTEN_SHOWN),
    forgottenCount: forgotten.length,
  };
}

/** «Оставить»: не напоминать об этой закладке KEEP_DAYS дней; просроченные записи выбрасываются. */
export function keepBookmark(kept, url, now = Date.now()) {
  const live = Object.fromEntries(Object.entries(kept ?? {}).filter(([, until]) => until > now));
  return { ...live, [normalizeUrl(url)]: now + KEEP_DAYS * DAY };
}

export function fixKept(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([, v]) => Number.isFinite(v)));
}
