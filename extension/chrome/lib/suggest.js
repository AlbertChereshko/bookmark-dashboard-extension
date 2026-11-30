// Предложения из истории: чистая логика (без DOM и API браузера).
import { INBOX_ID } from './schema.js';
import { hostOf } from './dashboard.js';
import { suggestCategory } from './autocat.js';
import {
  DEFAULT_MIN_DAYS, DEFAULT_MIN_VISITS, MAX_SUGGESTIONS, SNOOZE_DAYS, WINDOW_DAYS, isExcluded, score,
} from './suggest-rules.js';

const DAY = 86_400_000;

/** Адрес для сравнения с закладками: без якоря, «www.» и хвостового «/». */
export function normalizeUrl(url) {
  try {
    const u = new URL(url);
    u.hash = '';
    u.hostname = u.hostname.replace(/^www\./, '');
    return u.href.replace(/\/$/, '');
  } catch {
    return String(url);
  }
}

const dayKey = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
};

export const emptyState = () => ({ items: [], dismissed: [], snoozed: {}, lastRun: 0 });

/** Приводит сохранённое к форме состояния (старое/битое — пустое). */
export function fixState(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  return {
    items: Array.isArray(s.items) ? s.items : [],
    dismissed: Array.isArray(s.dismissed) ? s.dismissed : [],
    snoozed: s.snoozed && typeof s.snoozed === 'object' ? s.snoozed : {},
    lastRun: Number.isFinite(s.lastRun) ? s.lastRun : 0,
  };
}

/**
 * Отбор кандидатов.
 * history: [{ url, title, lastVisitTime }]; visits: { [url]: [timestamp, ...] } — заходы на страницу.
 * Страница подходит, если её нет в закладках, сайт не исключён и не отложен, а заходов за окно
 * не меньше minVisits в не меньше чем minDays разных днях. От одного сайта — одна страница (лучшая).
 */
export function pickCandidates({ history, visits, bookmarks, config, state, now = Date.now() }) {
  const st = fixState(state);
  const minVisits = config.settings.suggestMinVisits ?? DEFAULT_MIN_VISITS;
  const minDays = config.settings.suggestMinDays ?? DEFAULT_MIN_DAYS;
  const since = now - WINDOW_DAYS * DAY;
  const saved = new Set(bookmarks.map((b) => normalizeUrl(b.url)));
  const bestByHost = new Map();

  for (const item of history) {
    if (isExcluded(item.url, st.dismissed)) continue;
    if (saved.has(normalizeUrl(item.url))) continue;
    if ((st.snoozed[item.url] ?? 0) > now) continue;
    const times = (visits[item.url] ?? []).filter((t) => t >= since);
    const days = new Set(times.map(dayKey)).size;
    if (times.length < minVisits || days < minDays) continue;
    const host = hostOf(item.url);
    const cand = {
      url: item.url, title: item.title || host, host, visits: times.length, days,
      lastVisit: Math.max(...times),
    };
    const best = bestByHost.get(host);
    if (!best || score(cand) > score(best)) bestByHost.set(host, cand);
  }

  return [...bestByHost.values()]
    .sort((a, b) => score(b) - score(a))
    .slice(0, MAX_SUGGESTIONS)
    .map((c) => {
      const s = suggestCategory({ title: c.title, url: c.url, path: [] }, config);
      return { ...c, categoryId: s && s.categoryId !== INBOX_ID ? s.categoryId : INBOX_ID };
    });
}

/** Записывает итог проверки. added — сколько адресов появилось впервые. */
export function applyRun(state, found, now = Date.now()) {
  const st = fixState(state);
  const known = new Set(st.items.map((i) => i.url));
  const snoozed = Object.fromEntries(Object.entries(st.snoozed).filter(([, until]) => until > now));
  return { state: { ...st, items: found, snoozed, lastRun: now }, added: found.filter((f) => !known.has(f.url)).length };
}

export function removeItem(state, url) {
  const st = fixState(state);
  return { ...st, items: st.items.filter((i) => i.url !== url) };
}

export function snoozeItem(state, url, now = Date.now(), days = SNOOZE_DAYS) {
  const st = removeItem(state, url);
  return { ...st, snoozed: { ...st.snoozed, [url]: now + days * DAY } };
}

export function dismissSite(state, host) {
  const st = fixState(state);
  if (!host) return st;
  return {
    ...st,
    dismissed: st.dismissed.includes(host) ? st.dismissed : [...st.dismissed, host],
    items: st.items.filter((i) => i.host !== host),
  };
}

export function restoreSite(state, host) {
  const st = fixState(state);
  return { ...st, dismissed: st.dismissed.filter((d) => d !== host) };
}

/** «Стереть»: предложения, отложенные и отказы. */
export function clearState(state) {
  return { ...emptyState(), lastRun: fixState(state).lastRun };
}

/** Когда пора проверять: прошло не меньше периода с прошлой проверки. */
export function isDue(state, everyDays, now = Date.now()) {
  return now - fixState(state).lastRun >= everyDays * DAY;
}
