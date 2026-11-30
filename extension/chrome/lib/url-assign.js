// Назначения категорий по адресу сайта: переносятся между браузерами, где у закладок разные id.
// Рабочая модель остаётся прежней (assignments: id → категория); urlAssignments — её переносимая проекция.
import { normalizeUrl } from './suggest.js';

const MAX_URLS = 20000;

/**
 * Проекция назначений по адресу. Записи для адресов, которых сейчас нет в браузере, сохраняются
 * (закладка может быть в другом браузере); записи для имеющихся адресов берутся из assignments.
 * Если категория закладки не выбрана (Входящие) — запись по этому адресу убирается.
 */
export function buildUrlAssignments(config, bookmarks) {
  const cats = new Set(config.categories.map((c) => c.id));
  const present = new Set();
  const fresh = {};
  for (const b of bookmarks) {
    if (!b.url) continue;
    const key = normalizeUrl(b.url);
    present.add(key);
    const cat = config.assignments?.[b.id];
    if (cat && cats.has(cat)) fresh[key] = cat;
  }
  const out = {};
  for (const [key, cat] of Object.entries(config.urlAssignments ?? {})) if (!present.has(key) && cats.has(cat)) out[key] = cat;
  return Object.fromEntries(Object.entries({ ...out, ...fresh }).slice(0, MAX_URLS));
}

/** Закладкам без назначения по id подставляет категорию из urlAssignments. Возвращает { config, changed }. */
export function applyUrlAssignments(config, bookmarks) {
  const cats = new Set(config.categories.map((c) => c.id));
  const urls = config.urlAssignments ?? {};
  let changed = 0;
  const assignments = { ...config.assignments };
  for (const b of bookmarks) {
    if (!b.url || assignments[b.id]) continue;
    const cat = urls[normalizeUrl(b.url)];
    if (cat && cats.has(cat)) { assignments[b.id] = cat; changed += 1; }
  }
  return { config: changed ? { ...config, assignments } : config, changed };
}

/** Применяет адреса к закладкам, затем пересобирает проекцию. Возвращает { config, changed } (changed — стоит ли сохранить). */
export function reconcileUrlAssignments(config, bookmarks) {
  const applied = applyUrlAssignments(config, bookmarks);
  const urlAssignments = buildUrlAssignments(applied.config, bookmarks);
  const same = JSON.stringify(urlAssignments) === JSON.stringify(config.urlAssignments ?? {});
  return { config: same ? applied.config : { ...applied.config, urlAssignments }, changed: !!applied.changed || !same };
}
