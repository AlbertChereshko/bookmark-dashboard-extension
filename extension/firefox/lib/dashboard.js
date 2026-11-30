// Чистая логика дашборда (без DOM и без API браузера — тестируется в node).
import { INBOX_ID } from './schema.js';

export const CATEGORY_COLORS = ['#4C7DF7', '#8B6CF0', '#1FA9A3', '#E5588A', '#3DB46D', '#E0A100', '#FF7A2F', '#8E8E93'];

/** Первая буква названия для плитки без значка. */
export function letterOf(bookmark) {
  const source = (bookmark.title && bookmark.title !== bookmark.url ? bookmark.title : hostOf(bookmark.url)) || '?';
  const ch = [...source.trim()][0] ?? '?';
  return ch.toLocaleUpperCase('ru');
}

export function hostOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return '';
  }
}

/** Цвет плитки без значка: стабильно по домену, из палитры категорий. */
export function tileColor(bookmark) {
  const s = hostOf(bookmark.url) || bookmark.url || '';
  let h = 0;
  for (const ch of s) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  return CATEGORY_COLORS[h % CATEGORY_COLORS.length];
}

function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Цвет буквы на плитке: белый или тёмный, что контрастнее (WCAG). */
export function textOn(hex) {
  const l = luminance(hex);
  return (1.05) / (l + 0.05) >= (l + 0.05) / (luminance('#161616') + 0.05) ? '#FFFFFF' : '#161616';
}

export function sortedCategories(config) {
  return [...config.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
}

/** Категория закладки: ручное назначение, если такая категория ещё есть, иначе «Входящие». */
export function categoryIdOf(bookmark, config) {
  const id = config.assignments[bookmark.id];
  return id && config.categories.some((c) => c.id === id) ? id : INBOX_ID;
}

/** Поиск: все слова запроса должны встретиться в названии, адресе, папке или названии категории. */
export function matchesQuery(bookmark, categoryName, query, extra = '') {
  const words = query.toLocaleLowerCase('ru').split(/\s+/).filter(Boolean);
  if (!words.length) return true;
  const hay = [bookmark.title, bookmark.url, bookmark.path.join(' '), categoryName, extra].join(' ').toLocaleLowerCase('ru');
  return words.every((w) => hay.includes(w));
}

/**
 * Группы для показа: [{ category, items }] в порядке категорий.
 * Пустые группы при поиске скрываются; «Входящие» без закладок не показываются никогда.
 */
export function groupBookmarks(bookmarks, config, query = '', extraText = () => '') {
  const cats = sortedCategories(config);
  const byId = new Map(cats.map((c) => [c.id, { category: c, items: [] }]));
  for (const b of bookmarks) {
    const cat = byId.get(categoryIdOf(b, config));
    if (matchesQuery(b, cat.category.name, query, extraText(b))) cat.items.push(b);
  }
  return cats.map((c) => byId.get(c.id)).filter((g) => g.items.length > 0 || (!query.trim() && g.category.id !== INBOX_ID));
}

/* ---- Изменения конфига: каждая функция возвращает новый конфиг, вход не трогает. ---- */

function newId(config) {
  let id;
  do id = `c${Math.random().toString(36).slice(2, 8)}`; while (config.categories.some((c) => c.id === id));
  return id;
}

export function cleanName(name) {
  return String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
}

export function addCategory(config, name, color = CATEGORY_COLORS[0]) {
  const clean = cleanName(name);
  if (!clean) throw new Error('Название не может быть пустым');
  const next = structuredClone(config);
  const order = Math.max(0, ...next.categories.map((c) => c.order ?? 0)) + 1;
  const category = { id: newId(next), name: clean, color, order };
  next.categories.push(category);
  return { config: next, category };
}

export function updateCategory(config, id, { name, color }) {
  const next = structuredClone(config);
  const cat = next.categories.find((c) => c.id === id);
  if (!cat) throw new Error('Категория не найдена');
  if (name !== undefined) {
    const clean = cleanName(name);
    if (!clean) throw new Error('Название не может быть пустым');
    if (id !== INBOX_ID) cat.name = clean; // «Входящие» не переименовываем
  }
  if (color !== undefined && id !== INBOX_ID) cat.color = color;
  return next;
}

/** Удаление: закладки возвращаются во «Входящие» (в браузере ничего не удаляется), правила категории удаляются. */
export function deleteCategory(config, id) {
  if (id === INBOX_ID) throw new Error('«Входящие» удалить нельзя');
  const next = structuredClone(config);
  next.categories = next.categories.filter((c) => c.id !== id);
  next.rules = next.rules.filter((r) => r.categoryId !== id);
  for (const [bid, cid] of Object.entries(next.assignments)) {
    if (cid === id) delete next.assignments[bid];
  }
  return next;
}

export function assignBookmark(config, bookmarkId, categoryId) {
  if (!config.categories.some((c) => c.id === categoryId)) throw new Error('Категория не найдена');
  const next = structuredClone(config);
  if (categoryId === INBOX_ID) delete next.assignments[bookmarkId];
  else next.assignments[bookmarkId] = categoryId;
  return next;
}

/** Ставит категорию `id` перед `beforeId` (null — в конец); «Входящие» всегда первая. */
export function moveCategory(config, id, beforeId) {
  if (id === INBOX_ID || id === beforeId) return config;
  const next = structuredClone(config);
  const list = sortedCategories(next).filter((c) => c.id !== id);
  const moved = next.categories.find((c) => c.id === id);
  if (!moved) throw new Error('Категория не найдена');
  const at = beforeId ? list.findIndex((c) => c.id === beforeId) : -1;
  // на «Входящие» — сразу после них; неизвестный или пустой beforeId — в конец
  const insertAt = beforeId === INBOX_ID ? 1 : at < 0 ? list.length : at;
  list.splice(insertAt, 0, moved);
  // «Входящие» остаются первыми
  list.sort((a, b) => (a.id === INBOX_ID ? -1 : b.id === INBOX_ID ? 1 : 0));
  list.forEach((c, i) => { c.order = i; });
  return next;
}
