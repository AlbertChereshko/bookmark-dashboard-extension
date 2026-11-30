// Уборка закладок: чистая логика (без DOM и API браузера).
import { normalizeUrl } from './suggest.js';
import { isWeb } from './analytics.js';

const DAY = 86_400_000;
export const TRASH_DAYS = 30;
export const MAX_TRASH = 500;          // больше в корзине не держим (самые старые стираются)

/** Группы дубликатов: один адрес (без #якоря, www и слэша на конце) сохранён несколько раз. */
export function findDuplicates(bookmarks) {
  const byUrl = new Map();
  for (const b of bookmarks) {
    if (!isWeb(b.url)) continue;
    const key = normalizeUrl(b.url);
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(b);
  }
  const groups = [];
  for (const [key, items] of byUrl) {
    if (items.length < 2) continue;
    const sorted = [...items].sort((a, b) => (a.dateAdded || 0) - (b.dateAdded || 0));
    groups.push({ key, keep: sorted[0], extras: sorted.slice(1) });
  }
  return groups.sort((a, b) => b.extras.length - a.extras.length || a.keep.title.localeCompare(b.keep.title, 'ru'));
}

/** Все лишние копии (кроме тех, что остаются). */
export const allExtras = (groups) => groups.flatMap((g) => g.extras);

/** Запись корзины. Здесь только то, что нужно, чтобы вернуть закладку. */
export function trashEntry(bookmark, { parentId = null, index = null, categoryId = null }, now = Date.now()) {
  return {
    id: `${bookmark.id}-${now}`, title: bookmark.title, url: bookmark.url, dateAdded: bookmark.dateAdded || 0,
    parentId, index, categoryId, path: bookmark.path ?? [], deletedAt: now,
  };
}

/** Выбрасывает просроченные записи и лишние сверх лимита; новые первыми. */
export function cleanTrash(list, now = Date.now()) {
  const arr = Array.isArray(list) ? list : [];
  return arr
    .filter((e) => e && typeof e.url === 'string' && Number.isFinite(e.deletedAt) && now - e.deletedAt < TRASH_DAYS * DAY)
    .sort((a, b) => b.deletedAt - a.deletedAt)
    .slice(0, MAX_TRASH);
}

export const daysLeft = (entry, now = Date.now()) => Math.max(0, Math.ceil((entry.deletedAt + TRASH_DAYS * DAY - now) / DAY));

export const addToTrash = (list, entries, now = Date.now()) => cleanTrash([...entries, ...cleanTrash(list, now)], now);
export const removeFromTrash = (list, id) => (Array.isArray(list) ? list : []).filter((e) => e.id !== id);

/**
 * Что значит ответ сайта: 'ok' — открывается, 'broken' — страницы нет (404/410) или сайт не найден,
 * 'unsure' — отвечает, но не пускает или временно сломан (401/403/429/5xx): такое битым не считаем.
 */
export function classifyStatus(status) {
  if (status === 404 || status === 410) return 'broken';
  if (status >= 200 && status < 400) return 'ok';
  return 'unsure';
}

/** Адреса, которые не проверяем: не сайты, свой компьютер и локальная сеть. */
export function isCheckable(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
  const h = u.hostname.toLowerCase();
  if (!h.includes('.') || h.endsWith('.local') || h.endsWith('.localhost') || h.endsWith('.internal')) return false;
  if (h.includes(':') || h.startsWith('[')) return false;
  const m = h.match(/^(\d+)\.(\d+)\.\d+\.\d+$/);
  if (m) {
    const [a, b] = [Number(m[1]), Number(m[2])];
    if (a === 10 || a === 127 || a === 0 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)) return false;
  }
  return true;
}
