// Короткие подписи закладок. Подпись одновременно становится названием закладки в самом браузере,
// а прежнее полное название хранится здесь: labels[id] = { label, title }.
// Чистая логика (без DOM); хранение — в storage.local.
import { api } from './compat.js';

export const MAX_LABEL = 40;
const KEY = 'labels';

/** Полное название: то, что было у закладки до подписи. */
export const fullTitleOf = (b, labels) => labels?.[b.id]?.title ?? b.title;
/** Подпись или '' (в браузере у такой закладки название = подпись). */
export const labelOf = (b, labels) => (labels?.[b.id] ? labels[b.id].label : '');

/** Сводит подписи с закладками браузера. Возвращает { labels, changed }.
 *  Нет закладки — запись удаляется. Название в браузере поменяли руками: это новая подпись; вернули полное — подпись снята. */
export function reconcileLabels(bookmarks, labels) {
  const byId = new Map(bookmarks.map((b) => [b.id, b]));
  const next = {};
  let changed = false;
  for (const [id, e] of Object.entries(labels ?? {})) {
    const b = byId.get(id);
    if (!b || !e || typeof e.label !== 'string' || typeof e.title !== 'string') { changed = true; continue; }
    if (b.title === e.label) { next[id] = e; continue; }
    changed = true;
    if (b.title === e.title) continue;
    next[id] = { label: b.title, title: e.title };
  }
  return { labels: next, changed };
}

export async function loadLabels() {
  const v = (await api.storage.local.get(KEY))[KEY];
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
export const saveLabels = (labels) => api.storage.local.set({ [KEY]: labels });
