// Страница «Обслуживание»: только отрисовка, данные и действия приходят из newtab.js.
import { el } from './dom.js';
import { hostOf } from '../lib/dashboard.js';
import {
  EVERY_LABEL, HISTORY_PREVIEW_MAX, INACTIVE_MINUTES, RANGES, RANGE_LABEL, RANGE_TEXT, WHAT_LABEL, allExtraTabs, idleText,
} from '../lib/maintenance.js';

const HIST_SHOWN = 8;

const timeText = (ts) => {
  const d = new Date(ts);
  const t = d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(ts).setHours(0, 0, 0, 0)) / 86_400_000);
  if (days <= 0) return `сегодня, ${t}`;
  if (days === 1) return `вчера, ${t}`;
  return `${d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${t}`;
};

function check(label, checked, onchange, extra = {}) {
  const input = el('input', { type: 'checkbox', 'aria-label': label, ...extra });
  input.checked = checked;
  input.addEventListener('change', () => onchange(input.checked));
  return input;
}

function typeRow(id, title, hint, count, m, actions, chip) {
  return el('label', { class: 'mt-row' },
    check(title, !!m.sel[id], (v) => actions.toggleType(id, v)),
    el('span', { class: 'mt-what' }, el('b', {}, title, chip ? el('span', { class: 'an-chip mt-warn' }, chip) : null), el('small', { class: 'muted' }, hint)),
    el('span', { class: 'mt-count' }, count));
}

function clearCard(ctx) {
  const { m, actions } = ctx;
  const histCount = !m.perm.history ? 'число неизвестно'
    : m.hist ? `${m.hist.total}${m.hist.capped ? '+' : ''} записей` : 'считаем…';
  const range = el('div', { class: 'an-period', role: 'group', 'aria-label': 'За какой период' }, RANGES.map((r) =>
    el('button', { type: 'button', class: `btn${r === m.range ? ' is-on' : ''}`, 'aria-pressed': String(r === m.range), onclick: () => actions.setRange(r) }, RANGE_LABEL[r])));
  const any = Object.values(m.sel).some(Boolean);
  const chosen = [m.sel.cache && 'кэш', m.sel.history && 'история', m.sel.downloads && 'список загрузок', m.sel.cookies && 'cookies']
    .filter(Boolean);
  return el('section', { class: 'card mt-clear', 'aria-labelledby': 'mt-clear-h' },
    el('div', { class: 'an-head' }, el('h2', { id: 'mt-clear-h' }, 'Очистка данных браузера'), range),
    typeRow('cache', 'Кэш браузера', 'Картинки и скрипты сайтов. Сайты будут грузиться чуть дольше один раз.', 'размер браузер не сообщает', m, actions),
    typeRow('history', 'История посещений', 'Адреса страниц, которые вы открывали. Закладки не затрагиваются.', histCount, m, actions),
    typeRow('downloads', 'История загрузок', 'Только список в браузере, сами файлы остаются на диске.', '', m, actions),
    typeRow('cookies', 'Cookies и данные сайтов', 'Вы выйдете из аккаунтов на сайтах. По умолчанию выключено.', '', m, actions, 'Осторожно'),
    el('p', { class: 'mt-note muted' }, 'Закладки, пароли и настройки расширения не затрагиваются никогда. Историю браузер удаляет вместе со статистикой «Аналитики» и предложениями из истории.'),
    el('div', { class: 'mt-foot' },
      el('span', { class: 'muted' }, any ? `Будет удалено ${RANGE_TEXT[m.range]}: ${chosen.join(', ')}` : 'Ничего не выбрано'),
      el('span', { class: 'mt-btns' },
        el('button', { type: 'button', class: 'btn', onclick: actions.previewHistory }, 'Предпросмотр'),
        el('button', { type: 'button', class: 'btn btn-danger', disabled: !any, onclick: actions.clearNow }, 'Очистить…'))));
}

function historyCard(ctx) {
  const { m, actions } = ctx;
  if (!m.perm.history || !m.hist) return null;
  const list = m.hist.items.slice(0, m.histMore ? 50 : HIST_SHOWN);
  const picked = m.histSel.size;
  const rows = list.map((it) => el('label', { class: 'mt-hrow' },
    check(it.title || it.url, m.histSel.has(it.url), (v) => actions.toggleHist(it.url, v)),
    el('span', { class: 'an-name' }, el('b', {}, it.title || hostOf(it.url)), el('small', { class: 'muted' }, hostOf(it.url))),
    el('span', { class: 'muted cl-date' }, timeText(it.lastVisitTime))));
  return el('section', { class: 'card', 'aria-labelledby': 'mt-hist-h' },
    el('div', { class: 'an-head' },
      el('h2', { id: 'mt-hist-h' }, 'Выборочная чистка истории ', el('small', { class: 'muted' }, `показаны ${list.length} из ${m.hist.total}${m.hist.capped ? '+' : ''}`)),
      el('button', { type: 'button', class: 'btn btn-danger', disabled: !picked, onclick: actions.deleteHist }, `Удалить выбранные (${picked})…`)),
    ...(rows.length ? rows : [el('p', { class: 'muted' }, 'За этот период записей нет.')]),
    !m.histMore && m.hist.items.length > HIST_SHOWN ? el('button', { type: 'button', class: 'btn', onclick: actions.moreHist }, 'Показать ещё') : null,
    el('p', { class: 'muted' }, `Адрес удаляется из истории целиком, со всеми заходами. Читаем не больше ${HISTORY_PREVIEW_MAX} последних записей.`));
}

function tabsCard(ctx) {
  const { m, actions } = ctx;
  if (!m.perm.tabs) {
    return el('section', { class: 'card', 'aria-labelledby': 'mt-tabs-h' }, el('h2', { id: 'mt-tabs-h' }, 'Вкладки'),
      el('p', { class: 'muted' }, 'Чтобы увидеть открытые вкладки, нужен доступ к ним. Адреса и названия вкладок остаются в браузере.'),
      el('button', { type: 'button', class: 'btn btn-primary', onclick: actions.allowTabs }, 'Разрешить доступ к вкладкам'));
  }
  const windows = new Set(m.tabs.map((t) => t.windowId)).size;
  const idle = m.idle;
  const picked = idle.filter((t) => m.tabSel.has(t.id));
  const extras = allExtraTabs(m.dups);
  return el('section', { class: 'card', 'aria-labelledby': 'mt-tabs-h' },
    el('h2', { id: 'mt-tabs-h' }, 'Вкладки'),
    el('p', { class: 'muted' }, `Открыто ${m.tabs.length} вкладок в ${windows} окнах`),
    el('div', { class: 'an-head' },
      el('div', {}, el('h3', {}, 'Неактивные вкладки'), el('p', { class: 'muted' }, `${idle.length} не открывали больше ${INACTIVE_MINUTES} минут. Останутся в строке вкладок, но перестанут занимать память. Закреплённые и со звуком не трогаем.`)),
      el('button', { type: 'button', class: 'btn btn-primary', disabled: !picked.length, onclick: actions.discard }, `Выгрузить (${picked.length})`)),
    ...idle.slice(0, 12).map((t) => el('label', { class: 'mt-hrow' },
      check(t.title || t.url, m.tabSel.has(t.id), (v) => actions.toggleTab(t.id, v)),
      el('span', { class: 'an-name' }, el('b', {}, t.title || hostOf(t.url)), el('small', { class: 'muted' }, hostOf(t.url))),
      el('span', { class: 'muted cl-date' }, idleText(Date.now() - t.lastAccessed)))),
    idle.length > 12 ? el('p', { class: 'muted' }, `Показаны 12 из ${idle.length}. Выгружаются только отмеченные.`) : null,
    el('div', { class: 'an-head mt-sep' },
      el('div', {}, el('h3', {}, 'Дубликаты'), el('p', { class: 'muted' }, extras.length ? `${extras.length} вкладок с одинаковым адресом. Останется по одной (активная или самая левая).` : 'Одинаковых вкладок нет.')),
      el('button', { type: 'button', class: 'btn', disabled: !extras.length, onclick: actions.closeDups }, `Закрыть дубли (${extras.length})…`)),
    ...m.dups.slice(0, 5).map((g) => el('p', { class: 'mt-dup' }, el('b', {}, g.keep.title || hostOf(g.keep.url)), el('small', { class: 'muted' }, ` ещё ${g.extras.length}`))));
}

function scheduleCard(ctx) {
  const { m, actions } = ctx;
  const s = m.schedule;
  const sw = el('input', { type: 'checkbox', role: 'switch', class: 'mt-switch', 'aria-label': 'Автоочистка по расписанию' });
  sw.checked = s.enabled;
  sw.addEventListener('change', () => { sw.checked = s.enabled; actions.setEnabled(!s.enabled); }); // меняется только после подтверждения
  const sel = (label, map, value, key) => {
    const x = el('select', { 'aria-label': label, disabled: !s.enabled }, Object.entries(map).map(([k, v]) => el('option', { value: k }, v)));
    x.value = value;
    x.addEventListener('change', () => actions.setSchedule({ [key]: x.value }));
    return x;
  };
  return el('section', { class: 'card', 'aria-labelledby': 'mt-sch-h' },
    el('div', { class: 'an-head' }, el('h2', { id: 'mt-sch-h' }, 'Автоочистка по расписанию'), sw),
    el('p', { class: 'muted' }, s.enabled
      ? 'Включена. Браузер чистит данные сам, без вопросов. Закладки не затрагиваются.'
      : 'Выключена. Автоматически удалять данные опаснее, чем вручную: включайте, только если понимаете, что именно будет удалено.'),
    el('div', { class: 'mt-sel' }, sel('Как часто', EVERY_LABEL, s.every, 'every'), sel('Что чистить', WHAT_LABEL, s.what, 'what')),
    s.what === 'cacheHistory' ? el('p', { class: 'muted' }, 'История очищается за всё время: статистика и предложения из истории тоже обнуляются.') : null,
    s.enabled && s.lastRun ? el('p', { class: 'muted' }, `Последний раз: ${timeText(s.lastRun)}${s.lastError ? `, не вышло: ${s.lastError}` : ''}`) : null,
    s.enabled && !s.lastRun ? el('p', { class: 'muted' }, 'Первая очистка пройдёт через выбранный период.') : null);
}

/** ctx: { m, actions }. m — состояние страницы, см. newtab.js. */
export function renderMaintenance(ctx) {
  const { m } = ctx;
  return el('div', { class: 'an mt' },
    el('div', { class: 'an-title' }, el('div', {}, el('h1', {}, 'Обслуживание'), el('p', { class: 'muted' }, 'Разгрузите браузер. Очистка необратима, поэтому перед ней мы показываем, что именно будет удалено.'))),
    m.msg ? el('p', { class: m.ok ? 'muted' : 'error', role: m.ok ? 'status' : 'alert' }, m.msg) : null,
    el('div', { class: 'mt-cols' },
      el('div', { class: 'mt-col' }, clearCard(ctx), historyCard(ctx)),
      el('div', { class: 'mt-col' }, tabsCard(ctx), scheduleCard(ctx),
        el('p', { class: 'muted mt-note' }, 'Расширения не видят память и процессор отдельных вкладок. Это ограничение браузеров, поэтому мы выгружаем неактивные вкладки и чистим кэш.'))));
}
