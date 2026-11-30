// Ввод-вывод обслуживания: очистка данных браузера, история, вкладки, расписание.
import { api } from './compat.js';
import { hasPermission, requestPermission } from './history.js';
import { DEFAULT_SCHEDULE, HISTORY_PREVIEW_MAX, WHAT_TYPES, isDue, normalizeSchedule, sinceFor, dataTypes } from './maintenance.js';

const KEY = 'maintenance';
export const MAINT_ALARM = 'maintenance-check';

export { hasPermission, requestPermission };

export async function loadSchedule() {
  return normalizeSchedule((await api.storage.local.get(KEY))[KEY] ?? DEFAULT_SCHEDULE);
}
export async function saveSchedule(s) {
  const next = normalizeSchedule(s);
  await api.storage.local.set({ [KEY]: next });
  return next;
}

/** Очистка по выбранным типам. Закладки, пароли и настройки расширения browsingData не трогает. */
export async function clearData(range, sel) {
  const types = dataTypes(sel);
  if (!Object.keys(types).length) return false;
  await api.browsingData.remove({ since: sinceFor(range) }, types);
  return true;
}

/** Записи истории за период: { total (не больше предела), capped, items }. Нужен доступ к истории. */
export async function readHistoryRange(range) {
  const items = await api.history.search({ text: '', startTime: sinceFor(range), maxResults: HISTORY_PREVIEW_MAX });
  items.sort((a, b) => b.lastVisitTime - a.lastVisitTime);
  return { total: items.length, capped: items.length >= HISTORY_PREVIEW_MAX, items };
}

/** Удаляет страницы из истории целиком (все заходы на адрес). Возвращает число удалённых. */
export async function deleteHistoryUrls(urls) {
  let n = 0;
  for (const url of urls) {
    try { await api.history.deleteUrl({ url }); n += 1; } catch { /* пропускаем, считаем только удалённое */ }
  }
  return n;
}

export const listTabs = () => api.tabs.query({});

/** Выгружает вкладки из памяти (остаются в строке вкладок). Возвращает число выгруженных. */
export async function discardTabs(ids) {
  let n = 0;
  for (const id of ids) {
    try { if (await api.tabs.discard(id)) n += 1; } catch { /* вкладка закрыта или нельзя выгрузить */ }
  }
  return n;
}

export async function closeTabs(ids) {
  let n = 0;
  for (const id of ids) {
    try { await api.tabs.remove(id); n += 1; } catch { /* уже закрыта */ }
  }
  return n;
}

/* ---------- расписание ---------- */

/** Раз в час смотрим, не пора ли; сама чистка — по периоду из настроек. Выключено — будильника нет. */
export async function scheduleMaintenance(schedule) {
  await api.alarms.clear(MAINT_ALARM);
  if (schedule?.enabled) api.alarms.create(MAINT_ALARM, { delayInMinutes: 5, periodInMinutes: 60 });
}

/** Автоочистка. Без разрешения browsingData ничего не чистит, причина записывается и видна на странице. */
export async function runMaintenanceIfDue(now = Date.now()) {
  const s = await loadSchedule();
  if (!isDue(s, now)) return false;
  try {
    if (!(await hasPermission('browsingData'))) throw new Error('нет доступа к очистке данных');
    await api.browsingData.remove({ since: 0 }, WHAT_TYPES[s.what]);
    await saveSchedule({ ...s, lastRun: now, lastError: '' });
    return true;
  } catch (err) {
    // Не повторяем каждый час: следующая попытка — через период, причина видна на странице.
    await saveSchedule({ ...s, lastRun: now, lastError: String(err?.message ?? err) });
    return false;
  }
}
