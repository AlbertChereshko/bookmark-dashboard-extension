// Страница «Уборка»: только отрисовка, данные и действия приходят из newtab.js.
import { el } from './dom.js';
import { INBOX_ID } from '../lib/schema.js';
import { hostOf, letterOf, textOn, tileColor } from '../lib/dashboard.js';
import { allExtras, daysLeft, TRASH_DAYS } from '../lib/cleanup.js';

const dateText = (ts) => (ts ? new Date(ts).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }) : 'дата неизвестна');
const folderOf = (b) => (b.path?.length ? b.path[b.path.length - 1] : '');

function catName(config, b, categoryId) {
  if (!categoryId || categoryId === INBOX_ID) return 'Входящие';
  return config.categories.find((c) => c.id === categoryId)?.name ?? 'Входящие';
}

function stat(label, value, note) {
  return el('div', { class: 'card an-stat' }, el('span', { class: 'muted' }, label), el('b', {}, String(value)), el('small', {}, note));
}

/** Кнопка с подтверждением вторым нажатием (для необратимого). */
export function sureButton(label, sureLabel, cls, onSure) {
  const b = el('button', { type: 'button', class: cls }, label);
  b.addEventListener('click', () => {
    if (!b.dataset.sure) { b.dataset.sure = '1'; b.textContent = sureLabel; return; }
    onSure();
  });
  b.addEventListener('blur', () => { delete b.dataset.sure; b.textContent = label; });
  return b;
}

const avatar = (b) => {
  const bg = tileColor(b);
  return el('span', { class: 'an-ava', 'aria-hidden': 'true', style: `background:${bg};color:${textOn(bg)}` }, letterOf(b));
};

function dupCard(ctx) {
  const { config, dups, actions } = ctx;
  const extras = allExtras(dups);
  const head = el('div', { class: 'an-head' },
    el('div', {}, el('h2', {}, 'Дубликаты'), el('p', { class: 'muted' }, 'Одна и та же страница сохранена несколько раз. Остаётся самая старая закладка, лишние уходят в корзину.')),
    extras.length ? sureButton(`Убрать все лишние (${extras.length})`, 'Точно? Нажмите ещё раз', 'btn btn-primary', () => actions.trashMany(extras)) : null);
  if (!dups.length) return el('section', { class: 'card cl-dups', 'aria-labelledby': 'cl-dup-h' }, head, el('p', { class: 'muted' }, 'Дубликатов нет.'));
  const groups = dups.map((g) => el('div', { class: 'cl-group' },
    el('div', { class: 'cl-gtitle' }, el('b', {}, g.keep.title), el('small', { class: 'muted' }, hostOf(g.keep.url))),
    ...[g.keep, ...g.extras].map((b, i) => el('div', { class: 'cl-copy' },
      avatar(b), el('span', { class: 'an-chip' }, catName(config, b, config.assignments?.[b.id])),
      el('span', { class: 'muted cl-date' }, `добавлена ${dateText(b.dateAdded)}${folderOf(b) ? `, папка «${folderOf(b)}»` : ''}`),
      i === 0 ? el('span', { class: 'cl-keep' }, '✓ Останется')
        : el('button', { type: 'button', class: 'btn', onclick: () => actions.trashMany([b]) }, 'В корзину')))));
  const card = el('section', { class: 'card cl-dups', 'aria-labelledby': 'cl-dup-h' }, head, ...groups);
  card.querySelector('h2').id = 'cl-dup-h';
  return card;
}

function brokenCard(ctx) {
  const { check, sites, actions } = ctx;
  const intro = 'Проверяем по запросу: расширение откроет каждый адрес и посмотрит, отвечает ли сайт. Страницы не читаются, cookie не отправляются. Нужен доступ к сайтам.';
  let action;
  if (check.running) action = el('button', { type: 'button', class: 'btn', onclick: actions.stopCheck }, 'Остановить');
  else action = el('button', { type: 'button', class: 'btn btn-primary', onclick: actions.runCheck }, sites ? 'Проверить ссылки' : 'Разрешить и проверить');
  const body = [];
  if (check.running) body.push(el('p', { class: 'muted', role: 'status' }, `Проверено ${check.done} из ${check.total}…`));
  const r = check.result;
  if (r && !check.running) {
    if (r.offline) body.push(el('p', { class: 'error', role: 'alert' }, 'Нет подключения к интернету, проверка ничего не показала. Попробуйте позже.'));
    else if (r.suspicious) body.push(el('p', { class: 'error', role: 'alert' }, 'Слишком много адресов не открылось: похоже, проблема с сетью (VPN, файрвол или нет интернета), а не с закладками. Список не показываем, попробуйте позже.'));
    else {
      body.push(el('p', { class: 'muted', role: 'status' },
        `${r.stopped ? 'Остановлено. ' : ''}Проверено ${r.checked} из ${r.total}. Не открываются: ${check.broken.length}.${r.unsure ? ` Ещё ${r.unsure} ответили отказом или ошибкой сайта: их считаем рабочими.` : ''}`));
      if (!check.broken.length) body.push(el('p', {}, 'Битых ссылок не нашли.'));
    }
    for (const b of check.broken) {
      body.push(el('div', { class: 'an-row an-forg' }, avatar(b),
        el('span', { class: 'an-name' }, el('b', {}, b.title), el('small', { class: 'muted' }, hostOf(b.url))),
        el('a', { class: 'btn', href: b.url }, 'Открыть'),
        el('button', { type: 'button', class: 'btn', onclick: () => actions.dismissBroken(b.id) }, 'Оставить'),
        el('button', { type: 'button', class: 'btn', onclick: () => actions.trashMany([b]) }, 'В корзину')));
    }
    body.push(el('p', { class: 'muted' }, 'Сайт мог быть недоступен временно: перед удалением проверьте ссылку кнопкой «Открыть». «Оставить» убирает закладку из этого списка.'));
  }
  return el('section', { class: 'card cl-broken', 'aria-labelledby': 'cl-br-h' },
    el('div', { class: 'an-head' }, el('div', {}, el('h2', { id: 'cl-br-h' }, 'Битые ссылки'), el('p', { class: 'muted' }, intro)), action), ...body);
}

function trashCard(ctx) {
  const { config, trash, actions } = ctx;
  const head = el('div', { class: 'an-head' },
    el('div', {}, el('h2', { id: 'cl-tr-h' }, 'Корзина'), el('p', { class: 'muted' }, `Через ${TRASH_DAYS} дней закладки удаляются насовсем.`)),
    trash.length ? sureButton('Очистить корзину', 'Точно? Нажмите ещё раз', 'btn btn-quiet-danger', actions.empty) : null);
  const rows = trash.length ? trash.map((e) => el('div', { class: 'cl-trow' },
    el('span', { class: 'an-name' }, el('b', {}, e.title), el('small', { class: 'muted' }, `${hostOf(e.url)} · ${catName(config, e, e.categoryId)}`)),
    el('span', { class: 'muted cl-date' }, `осталось ${daysLeft(e)} дн.`),
    el('button', { type: 'button', class: 'btn', onclick: () => actions.restore(e) }, 'Вернуть'),
    sureButton('Стереть', 'Точно?', 'btn btn-quiet-danger', () => actions.erase(e.id))))
    : [el('p', { class: 'muted' }, 'Корзина пуста.')];
  return el('section', { class: 'card cl-trash', 'aria-labelledby': 'cl-tr-h' }, head, ...rows);
}

/** ctx: { config, bookmarks, dups, trash, sites, check:{running,done,total,result,broken}, msg, actions } */
export function renderCleanup(ctx) {
  const extras = allExtras(ctx.dups).length;
  return el('div', { class: 'an cl' },
    el('div', { class: 'an-title' }, el('div', {}, el('h1', {}, 'Уборка закладок'), el('p', { class: 'muted' }, `Дубликаты, битые ссылки и корзина. Удалённое хранится ${TRASH_DAYS} дней.`))),
    el('div', { class: 'an-stats' },
      stat('Дубликатов', ctx.dups.length, ctx.dups.length ? `групп, лишних копий: ${extras}` : 'не нашли'),
      stat('Битых ссылок', ctx.check.result && !ctx.check.result.offline ? ctx.check.broken.length : '—', ctx.check.result ? 'по последней проверке' : 'ещё не проверяли'),
      stat('В корзине', ctx.trash.length, `хранятся ${TRASH_DAYS} дней`)),
    ctx.msg ? el('p', { class: 'error', role: 'alert' }, ctx.msg) : null,
    dupCard(ctx), brokenCard(ctx), trashCard(ctx));
}
