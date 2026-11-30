// Резервные копии: чистая логика (без DOM и API браузера).
// Копия = настройки расширения + список закладок (адрес, название, папка, категория). Назначения категорий
// хранятся ещё и по адресу: id закладок в другом браузере или после переустановки другие.
import { INBOX_ID, defaultConfig, migrate } from './schema.js';
import { normalizeUrl } from './suggest.js';
import { EVERY_DAYS } from './maintenance.js';

export const FORMAT = 'bookmark-dashboard-backup';
export const BACKUP_VERSION = 1;
export const MAX_BACKUPS = 5;                   // хранится в storage.local расширения (квота ~10 МБ)
export const MAX_FILE_BYTES = 20 * 1024 * 1024;
export const MAX_BOOKMARKS = 50_000;
const DAY = 86_400_000;
const COLOR = /^#[0-9a-fA-F]{6}$/;
const THEMES = ['auto', 'light', 'dark'];
// Переключатели, которые файл не должен включать сам: они запускают сбор данных.
export const KEEP_CURRENT = ['trackTime', 'suggestEnabled', 'suggestNotify'];

export const isWebUrl = (url) => /^https?:\/\//i.test(String(url));
const str = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');

/** Копия текущего состояния. bookmarks — плоский список из readBookmarks(). */
export function makeBackup({ config, bookmarks, labels = {} }, now = Date.now()) {
  const known = new Set(config.categories.map((c) => c.id));
  return {
    format: FORMAT,
    backupVersion: BACKUP_VERSION,
    createdAt: now,
    config: structuredClone(config),
    bookmarks: bookmarks.map((b) => {
      const id = config.assignments?.[b.id];
      const full = labels?.[b.id]?.title;
      // title — название в браузере (подпись, если она есть), fullTitle — полное название из расширения
      return { title: b.title, ...(full && full !== b.title ? { fullTitle: full } : {}), url: b.url, path: b.path ?? [], dateAdded: b.dateAdded ?? 0, categoryId: id && id !== INBOX_ID && known.has(id) ? id : null };
    }),
  };
}

/** Ключ содержимого без времени создания: одинаковое состояние не копируем второй раз. */
export const contentKey = (backup) => JSON.stringify([backup.config, backup.bookmarks]);

/** Чистит конфиг из файла: только известные поля и типы (цвет попадает в style, поэтому строго #RRGGBB). */
export function sanitizeConfig(raw) {
  const base = migrate(raw); // выбросит ошибку, если версия схемы новее поддерживаемой
  const d = defaultConfig();
  const categories = [];
  const ids = new Set();
  for (const c of base.categories) {
    const id = str(c?.id, 64);
    if (!id || ids.has(id)) continue;
    ids.add(id);
    categories.push({ id, name: str(c.name, 40) || 'Без названия', color: COLOR.test(c.color) ? c.color : '#8e8e93', order: Number.isFinite(c.order) ? c.order : categories.length });
  }
  if (!ids.has(INBOX_ID)) categories.unshift(d.categories[0]);
  const rules = base.rules
    .filter((r) => r && ids.has(r.categoryId) && (r.type === 'domain' || r.type === 'keyword') && typeof r.value === 'string' && r.value.trim())
    .slice(0, 500)
    .map((r) => ({ id: str(r.id, 64) || `r${Math.random().toString(36).slice(2, 8)}`, categoryId: r.categoryId, type: r.type, value: str(r.value, 100) }));
  const settings = { ...d.settings };
  for (const [k, def] of Object.entries(d.settings)) {
    const v = base.settings?.[k];
    if (typeof v === typeof def && (k !== 'theme' || THEMES.includes(v)) && (typeof v !== 'number' || (Number.isFinite(v) && v >= 0 && v <= 365))) settings[k] = v;
  }
  const assignments = {};
  for (const [id, cat] of Object.entries(base.assignments ?? {}).slice(0, MAX_BOOKMARKS)) if (typeof cat === 'string' && ids.has(cat)) assignments[id] = cat;
  return { schemaVersion: base.schemaVersion, categories, rules, assignments, settings };
}

/** Проверка файла/копии. { ok: true, backup, skipped } или { ok: false, error }. */
export function validateBackup(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || raw.format !== FORMAT) return { ok: false, error: 'Это не файл копии Bookmark Dashboard.' };
  if (!Number.isInteger(raw.backupVersion) || raw.backupVersion < 1) return { ok: false, error: 'В файле нет версии копии.' };
  if (raw.backupVersion > BACKUP_VERSION) return { ok: false, error: 'Файл создан более новой версией расширения. Обновите расширение.' };
  if (!Array.isArray(raw.bookmarks) || raw.bookmarks.length > MAX_BOOKMARKS) return { ok: false, error: `В файле нет списка закладок или их больше ${MAX_BOOKMARKS}.` };
  let config;
  try { config = sanitizeConfig(raw.config); } catch (err) { return { ok: false, error: `Настройки в файле не читаются: ${err.message}` }; }
  const known = new Set(config.categories.map((c) => c.id));
  let skipped = 0;
  const bookmarks = [];
  for (const b of raw.bookmarks) {
    if (!b || typeof b.url !== 'string' || !b.url) { skipped += 1; continue; }
    bookmarks.push({
      title: str(b.title, 300) || b.url.slice(0, 300),
      ...(typeof b.fullTitle === 'string' && b.fullTitle ? { fullTitle: b.fullTitle.slice(0, 300) } : {}),
      url: b.url.slice(0, 4000),
      path: Array.isArray(b.path) ? b.path.slice(0, 20).map((p) => str(p, 200)).filter(Boolean) : [],
      dateAdded: Number.isFinite(b.dateAdded) ? b.dateAdded : 0,
      categoryId: typeof b.categoryId === 'string' && known.has(b.categoryId) && b.categoryId !== INBOX_ID ? b.categoryId : null,
    });
  }
  const createdAt = Number.isFinite(raw.createdAt) ? raw.createdAt : 0;
  return { ok: true, skipped, backup: { format: FORMAT, backupVersion: raw.backupVersion, createdAt, config, bookmarks } };
}

/** Что даст восстановление: считаем заранее для окна подтверждения. */
export function planRestore(backup, current) {
  const have = new Set(current.bookmarks.map((b) => normalizeUrl(b.url)));
  const seen = new Set();
  const missing = [];
  let skippedUrls = 0;
  for (const b of backup.bookmarks) {
    const key = normalizeUrl(b.url);
    if (have.has(key) || seen.has(key)) continue;
    seen.add(key);
    if (isWebUrl(b.url)) missing.push(b); else skippedUrls += 1;
  }
  return {
    total: backup.bookmarks.length,
    missing,
    skippedUrls,
    categories: backup.config.categories.filter((c) => c.id !== INBOX_ID).length,
    rules: backup.config.rules.length,
    categorized: backup.bookmarks.filter((b) => b.categoryId).length,
  };
}

/**
 * Конфиг после восстановления. Категории, правила и настройки берутся из копии (кроме переключателей сбора данных),
 * назначения — из копии по адресу; прежние назначения сохраняются, если их категория осталась.
 * idsByUrl: Map нормализованный адрес -> [id закладок в браузере сейчас].
 */
export function buildRestoredConfig(backup, currentConfig, idsByUrl) {
  const next = structuredClone(backup.config);
  for (const k of KEEP_CURRENT) next.settings[k] = currentConfig.settings[k];
  const ids = new Set(next.categories.map((c) => c.id));
  const assignments = {};
  for (const [id, cat] of Object.entries(currentConfig.assignments ?? {})) if (ids.has(cat)) assignments[id] = cat;
  for (const b of backup.bookmarks) {
    if (!b.categoryId) continue;
    for (const id of idsByUrl.get(normalizeUrl(b.url)) ?? []) assignments[id] = b.categoryId;
  }
  next.assignments = assignments;
  next.urlAssignments = {}; // старая проекция по адресам вернула бы категории закладкам, которых в копии без категории; пересоберётся при загрузке
  return next;
}

/* ---------- список копий и расписание ---------- */

/** Новые первыми, не больше MAX_BACKUPS. entry: { id, createdAt, reason: 'auto'|'manual'|'before-restore', count, size, data }. */
export function addVersion(list, backup, reason, now = Date.now()) {
  const entry = { id: `b${now}`, createdAt: backup.createdAt || now, reason, count: backup.bookmarks.length, size: JSON.stringify(backup).length, data: backup };
  return [entry, ...(Array.isArray(list) ? list : []).filter((e) => e && e.id !== entry.id)].slice(0, MAX_BACKUPS);
}

export const DEFAULT_BACKUP_SETTINGS = { enabled: true, every: 'week', lastRun: 0 };

export function normalizeBackupSettings(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: r.enabled === undefined ? true : r.enabled === true,
    every: r.every in EVERY_DAYS ? r.every : DEFAULT_BACKUP_SETTINGS.every,
    lastRun: Number.isFinite(r.lastRun) ? r.lastRun : 0,
  };
}

export function backupDue(settings, now = Date.now()) {
  const s = normalizeBackupSettings(settings);
  return s.enabled && now - s.lastRun >= EVERY_DAYS[s.every] * DAY;
}

export const fileName = (ts) => `bookmark-dashboard-${new Date(ts).toISOString().slice(0, 10)}.json`;

/**
 * Подписи после восстановления: закладка в браузере сейчас названа так же, как в копии (подпись) —
 * возвращаем ей полное название из копии. Остальные подписи не трогаем.
 * after — плоский список закладок браузера; возвращает новый словарь id -> { label, title }.
 */
export function buildRestoredLabels(backup, currentLabels, after) {
  const labels = { ...currentLabels };
  const byUrl = new Map();
  for (const b of after) {
    const key = normalizeUrl(b.url);
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(b);
  }
  for (const e of backup.bookmarks) {
    if (!e.fullTitle) continue;
    for (const b of byUrl.get(normalizeUrl(e.url)) ?? []) if (b.title === e.title) labels[b.id] = { label: e.title, title: e.fullTitle };
  }
  return labels;
}
