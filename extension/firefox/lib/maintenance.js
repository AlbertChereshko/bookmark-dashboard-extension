// Обслуживание браузера: чистая логика (без DOM и API браузера).
import { normalizeUrl } from './suggest.js';
import { isWeb } from './analytics.js';

const MIN = 60_000;
const DAY = 86_400_000;
export const INACTIVE_MINUTES = 30;       // вкладка не открывалась дольше — кандидат на выгрузку
export const HISTORY_PREVIEW_MAX = 5000;  // сколько записей истории читаем для числа и списка

export const RANGES = ['hour', 'day', 'week', 'all'];
export const RANGE_LABEL = { hour: 'Час', day: 'День', week: 'Неделя', all: 'Всё время' };
export const RANGE_TEXT = { hour: 'за последний час', day: 'за последний день', week: 'за последнюю неделю', all: 'за всё время' };

/** Начало периода в мс для browsingData/history (0 — всё время). */
export function sinceFor(range, now = Date.now()) {
  if (range === 'hour') return now - 60 * MIN;
  if (range === 'day') return now - DAY;
  if (range === 'week') return now - 7 * DAY;
  return 0;
}

/** Что чистим: { cache, history, downloads, cookies } -> только включённые (формат browsingData). */
export function dataTypes(sel) {
  const out = {};
  for (const k of ['cache', 'history', 'downloads', 'cookies']) if (sel?.[k]) out[k] = true;
  return out;
}

const webTab = (t) => typeof t.url === 'string' && isWeb(t.url);

/** Вкладки, которые можно выгрузить: не активная, не закреплённая, без звука, ещё не выгруженная, давно не открывалась. */
export function inactiveTabs(tabs, now = Date.now(), minutes = INACTIVE_MINUTES) {
  return tabs
    .filter((t) => webTab(t) && !t.active && !t.pinned && !t.audible && !t.discarded
      && Number.isFinite(t.lastAccessed) && now - t.lastAccessed >= minutes * MIN)
    .sort((a, b) => a.lastAccessed - b.lastAccessed);
}

/** Дубли вкладок: один адрес открыт несколько раз. Остаётся активная, потом закреплённая, потом самая левая. */
export function duplicateTabs(tabs) {
  const byUrl = new Map();
  for (const t of tabs) {
    if (!webTab(t)) continue;
    const key = normalizeUrl(t.url);
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key).push(t);
  }
  const rank = (t) => (t.active ? 0 : t.pinned ? 1 : 2);
  const groups = [];
  for (const [key, items] of byUrl) {
    if (items.length < 2) continue;
    const sorted = [...items].sort((a, b) => rank(a) - rank(b) || a.windowId - b.windowId || a.index - b.index);
    const extras = sorted.slice(1).filter((t) => !t.pinned && !t.active && !t.audible);
    if (extras.length) groups.push({ key, keep: sorted[0], extras });
  }
  return groups;
}

export const allExtraTabs = (groups) => groups.flatMap((g) => g.extras);

/** «не открывали 2 ч» / «1 ч 40 мин» / «52 мин». */
export function idleText(ms) {
  const m = Math.max(1, Math.floor(ms / MIN));
  if (m < 60) return `не открывали ${m} мин`;
  const h = Math.floor(m / 60);
  const r = m % 60;
  if (h >= 24) return `не открывали ${Math.floor(h / 24)} дн.`;
  return r && h < 5 ? `не открывали ${h} ч ${r} мин` : `не открывали ${h} ч`;
}

/* ---------- расписание ---------- */

export const EVERY_DAYS = { day: 1, week: 7, month: 30 };
export const EVERY_LABEL = { day: 'Раз в день', week: 'Раз в неделю', month: 'Раз в месяц' };
export const WHAT_LABEL = { cache: 'Только кэш', cacheHistory: 'Кэш и история' };
export const WHAT_TYPES = { cache: { cache: true }, cacheHistory: { cache: true, history: true } };

export const DEFAULT_SCHEDULE = { enabled: false, every: 'week', what: 'cache', lastRun: 0, lastError: '' };

/** Защита от мусора в storage: неизвестное значение — значение по умолчанию (расписание выключено). */
export function normalizeSchedule(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: r.enabled === true,
    every: r.every in EVERY_DAYS ? r.every : DEFAULT_SCHEDULE.every,
    what: r.what in WHAT_TYPES ? r.what : DEFAULT_SCHEDULE.what,
    lastRun: Number.isFinite(r.lastRun) ? r.lastRun : 0,
    lastError: typeof r.lastError === 'string' ? r.lastError : '',
  };
}

/** Пора ли чистить. Первый запуск — через период после включения (lastRun ставится при включении). */
export function isDue(schedule, now = Date.now()) {
  const s = normalizeSchedule(schedule);
  return s.enabled && now - s.lastRun >= EVERY_DAYS[s.every] * DAY;
}
