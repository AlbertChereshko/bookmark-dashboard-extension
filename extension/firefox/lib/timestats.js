// Время по категориям: чистая логика. Считаем по выборке раз в минуту, храним только секунды по дням и категориям.
import { categoryIdOf, hostOf } from './dashboard.js';
import { normalizeUrl } from './suggest.js';

const DAY = 86_400_000;
export const OTHER_ID = 'other';     // сайты, которых нет в закладках
export const MAX_SAMPLE_SEC = 90;    // больше за один отсчёт не засчитываем (браузер спал, ноутбук закрыт)
export const KEEP_STATS_DAYS = 400;

export const emptyStats = () => ({ days: {}, lastBeat: 0 });

export function fixStats(raw) {
  const s = raw && typeof raw === 'object' ? raw : {};
  const days = {};
  if (s.days && typeof s.days === 'object') {
    for (const [d, cats] of Object.entries(s.days)) {
      if (!cats || typeof cats !== 'object') continue;
      const clean = Object.fromEntries(Object.entries(cats).filter(([, v]) => Number.isFinite(v) && v > 0));
      if (Object.keys(clean).length) days[d] = clean;
    }
  }
  return { days, lastBeat: Number.isFinite(s.lastBeat) ? s.lastBeat : 0 };
}

export const dayKey = (ts) => {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

/** Категория страницы: точный адрес закладки, иначе сайт закладки, иначе «Остальное». */
export function categoryForUrl(url, bookmarks, config) {
  const norm = normalizeUrl(url);
  const exact = bookmarks.find((b) => normalizeUrl(b.url) === norm);
  if (exact) return categoryIdOf(exact, config);
  const host = hostOf(url);
  const site = host && bookmarks.find((b) => hostOf(b.url) === host);
  return site ? categoryIdOf(site, config) : OTHER_ID;
}

/** Секунды, которые засчитываем за отсчёт: время с прошлого, но не больше MAX_SAMPLE_SEC. */
export const sampleSeconds = (lastBeat, now) => (lastBeat ? Math.max(0, Math.min(MAX_SAMPLE_SEC, Math.round((now - lastBeat) / 1000))) : 0);

/** Добавляет секунды категории за сегодня, старые дни выбрасывает. Вход не меняется. */
export function addSeconds(stats, categoryId, seconds, now = Date.now()) {
  const st = fixStats(stats);
  const keepFrom = dayKey(now - KEEP_STATS_DAYS * DAY);
  const days = Object.fromEntries(Object.entries(st.days).filter(([d]) => d >= keepFrom));
  if (seconds > 0) {
    const key = dayKey(now);
    days[key] = { ...days[key], [categoryId]: (days[key]?.[categoryId] ?? 0) + seconds };
  }
  return { days, lastBeat: now };
}

/** Сумма за период: [{ id, sec }] по убыванию и общее время. */
export function timeByCategory(stats, periodDays, now = Date.now()) {
  const from = dayKey(now - (periodDays - 1) * DAY);
  const sum = {};
  for (const [d, cats] of Object.entries(fixStats(stats).days)) {
    if (d < from) continue;
    for (const [id, sec] of Object.entries(cats)) sum[id] = (sum[id] ?? 0) + sec;
  }
  const list = Object.entries(sum).map(([id, sec]) => ({ id, sec })).sort((a, b) => b.sec - a.sec);
  return { list, total: list.reduce((n, x) => n + x.sec, 0) };
}

/** «3 ч 20 мин», «45 мин», «меньше минуты». */
export function formatDuration(sec) {
  const min = Math.round(sec / 60);
  if (min < 1) return 'меньше минуты';
  const h = Math.floor(min / 60);
  const m = min % 60;
  return h ? (m ? `${h} ч ${m} мин` : `${h} ч`) : `${m} мин`;
}
