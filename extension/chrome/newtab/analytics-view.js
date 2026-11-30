// Страница «Аналитика»: только отрисовка, данные и действия приходят из newtab.js.
import { el } from './dom.js';
import { findDuplicates } from '../lib/cleanup.js';
import { analyze, FORGOTTEN_DAYS, PERIODS } from '../lib/analytics.js';
import { INBOX_ID } from '../lib/schema.js';
import { hostOf, letterOf, textOn, tileColor } from '../lib/dashboard.js';
import { OTHER_ID, formatDuration, timeByCategory } from '../lib/timestats.js';

const PERIOD_LABEL = { 7: '7 дней', 30: '30 дней', 90: '90 дней', 365: 'Год' };
const PERIOD_TEXT = { 7: '7 дней', 30: '30 дней', 90: '90 дней', 365: 'год' };
const OTHER_COLOR = '#8E8E93';

const avatar = (b) => {
  const bg = tileColor(b);
  return el('span', { class: 'an-ava', 'aria-hidden': 'true', style: `background:${bg};color:${textOn(bg)}` }, letterOf(b));
};

function stat(label, value, note) {
  return el('div', { class: 'card an-stat' }, el('span', { class: 'muted' }, label), el('b', {}, String(value)), el('small', {}, note));
}

function chip(config, id) {
  const cat = config.categories.find((c) => c.id === id);
  return el('span', { class: 'an-chip' }, id === INBOX_ID ? 'Входящие' : (cat?.name ?? 'Входящие'));
}

function topCard(r, ctx) {
  const { config, period } = ctx;
  const rows = r.top.length
    ? r.top.map((t) => el('a', { class: 'an-row', href: t.bookmark.url },
      avatar(t.bookmark), el('span', { class: 'an-name' }, t.bookmark.title), chip(config, t.categoryId),
      el('span', { class: 'an-bar', 'aria-hidden': 'true' }, el('i', { style: `width:${Math.max(4, Math.round((t.visits / r.maxVisits) * 100))}%` })),
      el('b', { class: 'an-num' }, String(t.visits))))
    : [el('p', { class: 'muted' }, 'За этот период заходов на закладки не найдено.')];
  return el('section', { class: 'card an-top', 'aria-labelledby': 'an-top-h' },
    el('h2', { id: 'an-top-h' }, 'Самые посещаемые ', el('small', { class: 'muted' }, `визитов за ${PERIOD_TEXT[period]}`)), ...rows);
}

function timeCard(ctx) {
  const { config, time, timeOn, timePerm, period, actions } = ctx;
  const toggle = el('input', { type: 'checkbox', role: 'switch', checked: timeOn && timePerm, 'aria-label': 'Учёт времени по категориям' });
  toggle.addEventListener('change', async () => { toggle.disabled = true; await actions.setTrackTime(toggle.checked); });
  const head = el('div', { class: 'an-head' }, el('h2', {}, 'Время по категориям'), toggle);
  if (!(timeOn && timePerm)) {
    return el('section', { class: 'card an-time' }, head,
      el('p', { class: 'muted' }, 'Выключено. Если включить, расширение будет раз в минуту узнавать категорию открытой вкладки и копить минуты. Адреса и названия страниц не записываются; всё хранится только на этом устройстве. Понадобится доступ к вкладкам.'));
  }
  const { list, total } = timeByCategory(time, period);
  const name = (id) => (id === OTHER_ID ? 'Остальное' : id === INBOX_ID ? 'Входящие' : (config.categories.find((c) => c.id === id)?.name ?? 'Остальное'));
  const color = (id) => (id === OTHER_ID || id === INBOX_ID ? OTHER_COLOR : (config.categories.find((c) => c.id === id)?.color ?? OTHER_COLOR));
  const wipe = el('button', { type: 'button', class: 'btn btn-quiet-danger' }, 'Стереть учёт времени');
  wipe.addEventListener('click', () => {
    if (!wipe.dataset.sure) { wipe.dataset.sure = '1'; wipe.textContent = 'Точно стереть? Нажмите ещё раз'; return; }
    actions.wipeTime();
  });
  return el('section', { class: 'card an-time' }, head,
    el('p', { class: 'muted' }, 'Учёт включён. Считается, пока окно браузера в фокусе, и только на этом устройстве.'),
    total ? [
      el('div', { class: 'an-stack', 'aria-hidden': 'true' }, list.map((x) => el('i', { style: `flex:${x.sec};background:${color(x.id)}` }))),
      ...list.map((x) => el('div', { class: 'an-legend' }, el('span', { class: 'dot', style: `background:${color(x.id)}` }), el('span', { class: 'an-name' }, name(x.id)),
        el('span', { class: 'muted' }, formatDuration(x.sec)), el('b', { class: 'an-pct' }, `${Math.round((x.sec / total) * 100)}%`))),
    ] : el('p', { class: 'muted' }, 'Пока пусто: первые минуты появятся примерно через минуту после включения.'),
    el('div', { class: 'actions' }, wipe));
}

function forgottenCard(r, ctx) {
  const { config, actions } = ctx;
  const rows = r.forgotten.length
    ? r.forgotten.map((f) => el('div', { class: 'an-row an-forg' },
      avatar(f.bookmark),
      el('span', { class: 'an-name' }, el('b', {}, f.bookmark.title), el('small', { class: 'muted' }, hostOf(f.bookmark.url))),
      chip(config, f.categoryId),
      el('span', { class: 'muted an-days' }, f.never ? 'не открывали' : `${f.days} дн.`),
      el('a', { class: 'btn', href: f.bookmark.url }, 'Открыть'),
      el('button', { type: 'button', class: 'btn', onclick: () => actions.keep(f.bookmark.url) }, 'Оставить'),
      el('button', { type: 'button', class: 'btn', onclick: () => actions.trash(f.bookmark) }, 'В корзину')))
    : [el('p', { class: 'muted' }, 'Забытых закладок нет.')];
  return el('section', { class: 'card an-forgot', 'aria-labelledby': 'an-forg-h' },
    el('h2', { id: 'an-forg-h' }, 'Забытые закладки ', el('small', { class: 'muted' }, `не открывали дольше ${FORGOTTEN_DAYS} дней`)),
    ...rows,
    r.forgottenCount > r.forgotten.length ? el('p', { class: 'muted' }, `Показаны ${r.forgotten.length} из ${r.forgottenCount}, самые давние.`) : null,
    el('p', { class: 'muted' }, '«Оставить» — не напоминать об этой закладке 90 дней. «В корзину» — закладка хранится в разделе «Уборка» 30 дней, её можно вернуть.'));
}

function noHistory(ctx) {
  return el('section', { class: 'state an-noperm' },
    el('h1', {}, 'Нужен доступ к истории'),
    el('p', {}, 'Самые посещаемые и забытые закладки считаются по истории браузера. Она читается только на этом устройстве и никуда не отправляется. Доступ можно отозвать в настройках браузера.'),
    ctx.msg ? el('p', { class: 'error', role: 'alert' }, ctx.msg) : null,
    el('button', { type: 'button', class: 'btn btn-primary', onclick: ctx.actions.grantHistory }, 'Разрешить доступ к истории'));
}

/** ctx: { config, bookmarks, period, visits|null, kept, time, timeOn, timePerm, histPerm, loading, msg, actions } */
export function renderAnalytics(ctx) {
  const { config, bookmarks, period, actions } = ctx;
  const head = el('div', { class: 'an-title' },
    el('div', {}, el('h1', {}, 'Аналитика'), el('p', { class: 'muted' }, 'Как вы пользуетесь закладками. Данные считаются на этом устройстве.')),
    ctx.histPerm ? el('div', { class: 'an-period', role: 'group', 'aria-label': 'Период' }, PERIODS.map((p) =>
      el('button', { type: 'button', class: `btn${p === period ? ' is-on' : ''}`, 'aria-pressed': String(p === period), onclick: () => actions.setPeriod(p) }, PERIOD_LABEL[p]))) : null);
  if (!ctx.histPerm) {
    const inbox = bookmarks.length;
    return el('div', { class: 'an' }, head, el('div', { class: 'an-stats' }, stat('Закладок', inbox, 'в браузере'),
      stat('Категорий', config.categories.filter((c) => c.id !== INBOX_ID).length, 'ваших')), noHistory(ctx));
  }
  const note = ctx.msg ? el('p', { class: 'error', role: 'alert' }, ctx.msg) : null;
  if (!ctx.visits) return el('div', { class: 'an' }, head, note, el('p', { class: 'muted', role: 'status' }, 'Читаем историю…'));
  const dups = findDuplicates(bookmarks);
  const r = analyze({ bookmarks, config, visits: ctx.visits, kept: ctx.kept, periodDays: period });
  return el('div', { class: 'an' }, head, note,
    el('div', { class: 'an-stats' },
      stat('Закладок', r.total, r.added ? `+${r.added} за ${PERIOD_TEXT[period]}` : `за ${PERIOD_TEXT[period]} новых нет`),
      stat('Категорий', r.categories, 'без «Входящих»'),
      stat('Забытых', r.forgottenCount, `не открывали ${FORGOTTEN_DAYS}+ дней`),
      stat('Дубликатов', dups.length, dups.length ? `групп, лишних копий: ${dups.reduce((n, g) => n + g.extras.length, 0)}` : 'не нашли')),
    el('div', { class: 'an-row1' }, topCard(r, ctx), timeCard(ctx)),
    forgottenCard(r, ctx),
    el('p', { class: 'muted' }, 'Браузер хранит историю ограниченное время (Chrome — около 90 дней), поэтому за год заходов может быть меньше, чем было на самом деле.'));
}
