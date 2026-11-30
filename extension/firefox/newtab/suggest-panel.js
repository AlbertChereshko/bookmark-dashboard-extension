// Предложения из истории: колокольчик, панель и окно настроек предложений (этап 5).
// deps: { state, commit(config), announce(text), showError(err) }
import { api } from '../lib/compat.js';
import { el } from './dom.js';
import { fav, pl } from './common.js';
import { readBookmarks } from '../lib/bookmarks.js';
import { INBOX_ID } from '../lib/schema.js';
import { requestPermission } from '../lib/history.js';
import { loadSuggestState, runSuggestions, saveSuggestState, scheduleSuggest } from '../lib/suggest-run.js';
import { dismissSite, clearState, removeItem, restoreSite, snoozeItem } from '../lib/suggest.js';
import { assignBookmark, sortedCategories } from '../lib/dashboard.js';

const $ = (id) => document.getElementById(id);

export function createSuggestPanel({ state, commit, announce, showError }) {
  const settings = () => state.config.settings;
  const sugPanel = $('sug-panel');

  function renderBell() {
    if (!state.config || !state.sug) return;
    const n = settings().suggestEnabled ? state.sug.items.length : 0;
    const badge = $('bell-count');
    badge.hidden = n === 0;
    badge.textContent = String(n);
    $('bell').setAttribute('aria-label', n ? `Предложения из истории: ${n}` : 'Предложения из истории');
    if (state.sugOpen) renderPanel();
  }

  function toggleSug(open) {
    state.sugOpen = open;
    sugPanel.hidden = !open;
    $('bell').setAttribute('aria-expanded', String(open));
    if (open) { state.sugMsg = ''; renderPanel(); }
  }
  $('bell').addEventListener('click', () => toggleSug(!state.sugOpen));
  document.addEventListener('click', (e) => {
    // кнопка внутри панели могла уже исчезнуть при перерисовке — это не клик снаружи
    if (state.sugOpen && e.target.isConnected && !e.target.closest('.bell-wrap') && !e.target.closest('dialog')) toggleSug(false);
  });

  function whenText(ts) {
    return ts ? `проверено ${new Date(ts).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}` : 'ещё не проверялось';
  }

  function renderPanel() {
    const { items, lastRun } = state.sug;
    const on = settings().suggestEnabled;
    const head = el('div', { class: 'sug-head' }, el('h2', { id: 'sug-title' }, 'Предложения из истории'),
      el('p', { class: 'muted' }, on ? `${items.length ? `${items.length} новых · ` : ''}${whenText(lastRun)}` : 'выключено'));
    const body = [];
    if (!on) {
      body.push(el('div', { class: 'sug-empty' }, el('b', {}, 'Предложения выключены'),
        el('p', { class: 'muted' }, 'Расширение может раз в несколько дней смотреть вашу историю и предлагать страницы, на которые вы часто заходите. Всё считается в браузере, закладка создаётся только по вашему нажатию.'),
        el('button', { type: 'button', class: 'btn btn-primary', onclick: enableSuggest }, 'Включить…')));
    } else if (!items.length) {
      body.push(el('div', { class: 'sug-empty' }, el('b', {}, 'Пока нечего предложить'),
        el('p', { class: 'muted' }, `Страницы, на которые вы часто заходите и которых нет в закладках, появятся здесь. Проверка раз в ${pl(settings().suggestEveryDays, ['день', 'дня', 'дней'])}.`)),
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', id: 'sug-check', onclick: checkNow }, 'Проверить сейчас')));
    } else {
      body.push(...items.map(sugCard));
      body.push(el('div', { class: 'actions' }, el('button', { type: 'button', class: 'btn', id: 'sug-check', onclick: checkNow }, 'Проверить сейчас')));
    }
    if (state.sugMsg) body.push(el('p', { class: 'error', role: 'alert' }, state.sugMsg));
    body.push(el('button', { type: 'button', class: 'link-btn sug-link', onclick: openSugSettings }, 'Настройки предложений →'));
    sugPanel.replaceChildren(head, ...body);
  }

  function sugCard(item) {
    const select = el('select', { class: 'sug-cat', 'aria-label': `Категория для ${item.title}` },
      sortedCategories(state.config).map((c) => el('option', { value: c.id, selected: c.id === item.categoryId }, c.name)));
    return el('article', { class: 'sug-card' },
      el('div', { class: 'sug-top' }, fav(item), el('div', { class: 'what' }, el('b', {}, item.title),
        el('small', {}, `${item.host} · ${pl(item.visits, ['заход', 'захода', 'заходов'])} за ${pl(item.days, ['день', 'дня', 'дней'])}`))),
      el('label', { class: 'sug-to' }, el('span', { class: 'muted' }, 'Куда:'), select,
        item.categoryId === INBOX_ID ? el('small', { class: 'muted' }, 'нет уверенности') : null),
      el('div', { class: 'sug-actions' },
        el('button', { type: 'button', class: 'btn btn-primary', onclick: () => acceptSuggestion(item, select.value) }, 'В закладки'),
        el('button', { type: 'button', class: 'btn', onclick: () => updateSug(snoozeItem(state.sug, item.url)) }, 'Позже'),
        el('button', { type: 'button', class: 'link-btn', onclick: () => updateSug(dismissSite(state.sug, item.host)) }, 'Не предлагать сайт')));
  }

  async function updateSug(next) {
    state.sug = next;
    renderBell();
    try { await saveSuggestState(next); } catch (err) { showError(err); }
  }

  async function acceptSuggestion(item, categoryId) {
    try {
      const b = await api.bookmarks.create({ title: item.title, url: item.url });
      state.bookmarks = await readBookmarks();
      state.sug = removeItem(state.sug, item.url);
      await saveSuggestState(state.sug);
      await commit(categoryId === INBOX_ID ? state.config : assignBookmark(state.config, b.id, categoryId));
      announce(`Добавлено в закладки: ${item.title}`);
    } catch (err) { showError(err); }
  }

  async function checkNow() {
    const btn = $('sug-check');
    if (btn) { btn.disabled = true; btn.textContent = 'Проверяем…'; }
    try {
      const r = await runSuggestions();
      state.sug = await loadSuggestState();
      state.sugMsg = r ? '' : 'Нет доступа к истории: включите предложения в настройках.';
    } catch (err) {
      state.sugMsg = `Не удалось прочитать историю: ${err.message}`;
    }
    renderBell();
  }

  /** Включение: сначала просим доступ к истории (нужно нажатие), потом сохраняем настройку и проверяем. */
  async function enableSuggest() {
    if (!(await requestPermission('history'))) {
      state.sugMsg = 'Доступ к истории не выдан, предложения остались выключенными.';
      renderPanel();
      return false;
    }
    await setSetting('suggestEnabled', true);
    state.sugMsg = '';
    await checkNow();
    return true;
  }

  async function setSetting(key, value) {
    const next = { ...state.config, settings: { ...state.config.settings, [key]: value } };
    await commit(next);
    if (key === 'suggestEnabled' || key === 'suggestEveryDays') await scheduleSuggest(next);
  }

  /* ---- окно настроек предложений ---- */

  const sugDlg = $('sug');
  function openSugSettings() { renderSugSettings(); sugDlg.showModal(); }
  $('sug-set-close').addEventListener('click', () => sugDlg.close());

  function numberRow(label, hint, key, min, max) {
    const input = el('input', { type: 'number', min: String(min), max: String(max), value: String(settings()[key]), 'aria-label': label, class: 'num' });
    input.addEventListener('change', () => {
      const v = Math.min(max, Math.max(min, Math.round(Number(input.value)) || min));
      input.value = String(v);
      setSetting(key, v);
    });
    return row(label, hint, input);
  }

  function row(label, hint, control) {
    return el('div', { class: 'set-row' }, el('div', { class: 'what' }, el('b', {}, label), el('small', {}, hint)), control);
  }

  function renderSugSettings() {
    const s = settings();
    const enabled = el('input', { type: 'checkbox', checked: s.suggestEnabled, 'aria-label': 'Предлагать закладки по истории' });
    enabled.addEventListener('change', async () => {
      if (enabled.checked) { if (!(await enableSuggest())) enabled.checked = false; } else await setSetting('suggestEnabled', false);
    });
    const every = el('select', { 'aria-label': 'Как часто проверять' },
      [2, 3, 7].map((d) => el('option', { value: String(d), selected: s.suggestEveryDays === d }, pl(d, ['день', 'дня', 'дней']))));
    every.addEventListener('change', () => setSetting('suggestEveryDays', Number(every.value)));
    const notify = el('input', { type: 'checkbox', checked: s.suggestNotify, 'aria-label': 'Системные уведомления' });
    notify.addEventListener('change', async () => {
      if (notify.checked && !(await requestPermission('notifications'))) notify.checked = false;
      await setSetting('suggestNotify', notify.checked);
    });
    const dismissed = el('div', { class: 'set-excl' });
    const fillDismissed = () => {
      const list = state.sug.dismissed;
      dismissed.replaceChildren(el('b', {}, `Не предлагать эти сайты (${list.length})`),
        ...(list.length ? list.map((h) => el('div', { class: 'excl-row' }, el('span', {}, h),
          el('button', { type: 'button', class: 'btn', onclick: async () => { await updateSug(restoreSite(state.sug, h)); fillDismissed(); } }, 'Вернуть')))
          : [el('small', { class: 'muted' }, 'Список пуст.')]));
    };
    fillDismissed();
    const wipe = el('button', { type: 'button', class: 'btn btn-quiet-danger' }, 'Стереть историю предложений и отказы');
    wipe.addEventListener('click', async () => {
      if (!wipe.dataset.sure) { wipe.dataset.sure = '1'; wipe.textContent = 'Точно стереть? Нажмите ещё раз'; return; }
      delete wipe.dataset.sure; wipe.textContent = 'Стереть историю предложений и отказы';
      await updateSug(clearState(state.sug));
      fillDismissed();
    });
    $('sug-set-body').replaceChildren(
      row('Предлагать закладки по истории', 'Читается только в браузере и никуда не отправляется. Закладка создаётся только по вашему нажатию.', enabled),
      row('Как часто проверять', 'Срок примерный: браузер запускает проверку по своему расписанию.', every),
      numberRow('Не меньше заходов', 'Сколько раз нужно зайти на страницу за 30 дней.', 'suggestMinVisits', 2, 50),
      numberRow('Разных дней', 'Заходы в разные дни, а не за один вечер.', 'suggestMinDays', 1, 14),
      row('Системные уведомления', 'Всплывающее окно при новых предложениях. Колокольчик и счётчик работают всегда.', notify),
      dismissed, wipe);
  }

  return { renderBell, toggleSug, setSetting, settings };
}
