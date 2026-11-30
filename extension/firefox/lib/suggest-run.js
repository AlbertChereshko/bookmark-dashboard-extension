// Проверка истории и запись предложений. Запускается из фонового скрипта (alarms) и со страницы («Проверить сейчас»).
import { api } from './compat.js';
import { readBookmarks } from './bookmarks.js';
import { loadConfig } from './storage.js';
import { hasPermission, readHistory, readVisits } from './history.js';
import { WINDOW_DAYS, DEFAULT_MIN_VISITS, isExcluded } from './suggest-rules.js';
import { applyRun, fixState, isDue, normalizeUrl, pickCandidates } from './suggest.js';

const KEY = 'suggestions';
const ALARM = 'suggest';
const MAX_VISIT_LOOKUPS = 150; // страниц, по которым спрашиваем заходы: бережём браузер

export async function loadSuggestState() {
  return fixState((await api.storage.local.get(KEY))[KEY]);
}
export async function saveSuggestState(state) {
  await api.storage.local.set({ [KEY]: state });
  await updateBadge(state);
}

/** Число на значке: только пока предложения включены (иначе после перезапуска всплыло бы старое). */
export async function updateBadge(state, enabled) {
  const on = enabled ?? (await loadConfig()).settings.suggestEnabled;
  const n = on ? state.items.length : 0;
  try {
    await api.action.setBadgeText({ text: n ? String(n) : '' });
    if (n) await api.action.setBadgeBackgroundColor?.({ color: '#FF7A2F' });
  } catch {
    // значка может не быть — не критично
  }
}

/** Проверяет историю. Возвращает { state, added } или null, если выключено / нет доступа. */
export async function runSuggestions({ now = Date.now() } = {}) {
  const config = await loadConfig();
  if (!config.settings.suggestEnabled || !(await hasPermission('history'))) return null;
  const state = await loadSuggestState();
  const bookmarks = await readBookmarks();
  const saved = new Set(bookmarks.map((b) => normalizeUrl(b.url)));
  const minVisits = config.settings.suggestMinVisits ?? DEFAULT_MIN_VISITS;

  const history = (await readHistory(now - WINDOW_DAYS * 86_400_000))
    .filter((h) => h.url && (h.visitCount ?? 0) >= minVisits && !isExcluded(h.url, state.dismissed) && !saved.has(normalizeUrl(h.url)))
    .sort((a, b) => (b.visitCount ?? 0) - (a.visitCount ?? 0))
    .slice(0, MAX_VISIT_LOOKUPS);
  const visits = {};
  for (const h of history) {
    try { visits[h.url] = await readVisits(h.url); } catch { visits[h.url] = []; }
  }
  const found = pickCandidates({ history, visits, bookmarks, config, state, now });
  // страница могла за это время отложить или исключить сайт: читаем состояние заново и не затираем его
  const fresh = await loadSuggestState();
  const result = applyRun(fresh, found.filter((f) => !fresh.dismissed.includes(f.host) && !((fresh.snoozed[f.url] ?? 0) > now)), now);
  await saveSuggestState(result.state);
  if (result.added > 0 && config.settings.suggestNotify) await notify(result.added);
  return result;
}

async function notify(n) {
  if (!api.notifications || !(await hasPermission('notifications'))) return;
  try {
    await api.notifications.create('suggest', {
      type: 'basic', iconUrl: 'icons/icon-128.png', title: 'Закладки',
      message: n === 1 ? 'Есть новое предложение для закладок' : `Новых предложений для закладок: ${n}`,
    });
  } catch {
    // нет значка или запрещено системой — молча
  }
}

/** Ставит или снимает расписание по настройкам. */
export async function scheduleSuggest(config) {
  await api.alarms.clear(ALARM);
  if (config.settings.suggestEnabled) {
    await api.alarms.create(ALARM, { periodInMinutes: Math.max(1, config.settings.suggestEveryDays) * 1440 });
  } else {
    await updateBadge({ items: [] }, false);
  }
}

export const SUGGEST_ALARM = ALARM;

/** После запуска браузера: проверка, если пропустили срок. */
export async function runIfDue() {
  const config = await loadConfig();
  if (config.settings.suggestEnabled && isDue(await loadSuggestState(), config.settings.suggestEveryDays)) await runSuggestions();
}
