// Ввод-вывод аналитики: заходы из истории, «Оставить», учёт времени. Данные только в storage.local.
import { api } from './compat.js';
import { readBookmarks } from './bookmarks.js';
import { loadConfig } from './storage.js';
import { hasPermission, readVisits } from './history.js';
import { urlsToLookUp, fixKept } from './analytics.js';
import { OTHER_ID, addSeconds, categoryForUrl, emptyStats, fixStats, sampleSeconds } from './timestats.js';

const KEPT_KEY = 'analyticsKept';
const TIME_KEY = 'timeStats';
export const TRACK_ALARM = 'track';
const BATCH = 40; // сколько адресов спрашиваем у браузера одновременно

/** Заходы по всем закладкам: { url: [время, ...] }. Адрес без записей в истории даёт пустой список. */
export async function loadVisits(bookmarks) {
  const urls = urlsToLookUp(bookmarks);
  const out = {};
  for (let i = 0; i < urls.length; i += BATCH) {
    await Promise.all(urls.slice(i, i + BATCH).map(async (u) => {
      try { out[u] = await readVisits(u); } catch { out[u] = []; }
    }));
  }
  return out;
}

export async function loadKept() { return fixKept((await api.storage.local.get(KEPT_KEY))[KEPT_KEY]); }
export async function saveKept(kept) { await api.storage.local.set({ [KEPT_KEY]: kept }); }

export async function loadTimeStats() { return fixStats((await api.storage.local.get(TIME_KEY))[TIME_KEY]); }
export async function clearTimeStats() { await api.storage.local.remove(TIME_KEY); }

/** Вешает или снимает отсчёт раз в минуту: нужен только при включённом учёте времени. */
export async function scheduleTrack(config) {
  try {
    await api.alarms.clear(TRACK_ALARM);
    if (config.settings.trackTime) api.alarms.create(TRACK_ALARM, { periodInMinutes: 1 });
  } catch {
    // alarms недоступен — учёт просто не пойдёт
  }
}

/**
 * Один отсчёт: если окно браузера в фокусе, засчитываем время с прошлого отсчёта категории открытой вкладки.
 * Адреса не сохраняются, только секунды по категориям.
 */
export async function trackTick({ now = Date.now() } = {}) {
  const config = await loadConfig();
  if (!config.settings.trackTime || !(await hasPermission('tabs'))) return false;
  const stats = await loadTimeStats();
  let win;
  try { win = await api.windows.getLastFocused(); } catch { win = null; }
  if (!win?.focused) { await api.storage.local.set({ [TIME_KEY]: { ...stats, lastBeat: 0 } }); return false; }
  const [tab] = await api.tabs.query({ active: true, windowId: win.id });
  const url = tab?.url ?? '';
  let id = null;
  if (/^https?:\/\//i.test(url)) id = categoryForUrl(url, await readBookmarks(), config) ?? OTHER_ID;
  const sec = id ? sampleSeconds(stats.lastBeat, now) : 0;
  await api.storage.local.set({ [TIME_KEY]: addSeconds(stats, id, sec, now) });
  return sec > 0;
}
