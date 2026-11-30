// Окно «Разложить закладки по папкам браузера»: предпросмотр, перенос, новые закладки, «Вернуть как было».
// deps: { getConfig(), busy(on), done(), say(msg) }
import { el } from './dom.js';
import { pickToolbar, planLayout } from '../lib/layout.js';
import { applyLayout, layoutState, undoLayout } from '../lib/layout-run.js';

const plural = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const marksWord = (n) => plural(n, 'закладка', 'закладки', 'закладок');

export function createLayoutDialog(deps) {
  const dlg = el('dialog', { class: 'dialog dialog-wide', 'aria-labelledby': 'lay-title' });
  document.body.append(dlg);
  let st = null;        // состояние из layoutState
  let skip = new Set(); // снятые категории
  let open = new Set(); // раскрытые списки
  let parentId = '';
  let sure = false;     // нажали «Вернуть как было» один раз
  let msg = '';
  let working = false;

  const close = () => dlg.close();
  const plan = () => planLayout(st.marks.filter((m) => !st.inside.has(m.id)), deps.getConfig(), { skipCats: skip });

  function groupRow(g) {
    const names = g.items.map((m) => m.title);
    const shown = open.has(g.category.id) ? names.join(', ') : `${names.slice(0, 3).join(', ')}${names.length > 3 ? ` и ещё ${names.length - 3}` : ''}`;
    return el('div', { class: 'review-row si-row' },
      el('input', { type: 'checkbox', checked: !g.skip, 'aria-label': `Разложить «${g.name}»`, disabled: working, onchange: (e) => { if (e.target.checked) skip.delete(g.category.id); else skip.add(g.category.id); draw(); } }),
      el('div', { class: 'what' },
        el('div', { class: 'si-line' }, el('b', {}, g.name), el('span', { class: 'chip' }, marksWord(g.items.length))),
        el('div', { class: 'muted si-note' }, shown)),
      g.items.length > 3 ? el('button', { type: 'button', class: 'link-btn', onclick: () => { if (open.has(g.category.id)) open.delete(g.category.id); else open.add(g.category.id); draw(); } }, open.has(g.category.id) ? 'Свернуть' : 'Показать все') : null);
  }

  function draw() {
    const fresh = st.rec;
    const p = plan();
    const chosen = p.groups.filter((g) => !g.skip);
    const total = p.total;
    const kids = [
      el('h2', { id: 'lay-title' }, fresh ? 'Раскладка в браузере' : 'Разложить закладки по папкам браузера'),
      el('p', { class: 'muted' }, fresh
        ? `Закладки разложены ${new Date(fresh.at).toLocaleString('ru', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })} по папкам категорий. Копия прежнего расположения сохранена.${total ? ' С тех пор в браузере появились новые закладки.' : ''}`
        : `В выбранной папке (например, на панели закладок) появятся папки по вашим категориям. Закладки внутри папок отсортируются по алфавиту. Перед началом мы сохраним копию нынешнего расположения: вернуть всё как было можно одной кнопкой. Старые папки останутся на месте, но опустеют.`),
      fresh ? null : el('label', { class: 'field' }, 'Куда положить',
        el('select', { disabled: working, onchange: (e) => { parentId = e.target.value; } }, st.tops.map((t) => el('option', { value: t.id, selected: t.id === parentId }, t.title || 'Без названия')))),
      !fresh && !st.tops.length ? el('p', { class: 'muted', role: 'alert' }, 'В браузере не нашлось папки, куда можно положить закладки.') : null,
      msg ? el('p', { class: 'muted', role: 'status' }, msg) : null,
      el('div', { class: 'si-list' },
        total || p.groups.length ? p.groups.map(groupRow) : [el('p', { class: 'muted' }, fresh ? 'Новых закладок нет: все лежат в папках раскладки.' : 'Закладок для раскладки нет.')],
        fresh ? el('div', { class: 'review-row si-row' }, el('div', { class: 'what' }, el('b', {}, 'Вернуть как было'),
          el('div', { class: 'muted si-note' }, `Закладки (${Object.keys(fresh.undo).length}) вернутся в прежние папки и на прежние места. Папки категорий, которые опустеют, удалим. Закладки, добавленные после раскладки, останутся там, где лежат сейчас.`))) : null),
      el('div', { class: 'actions' },
        el('span', { class: 'muted' }, fresh ? '' : `Отмечено ${plural(chosen.length, 'папка', 'папки', 'папок')}. Перенесём ${marksWord(total)}, ничего не удалится`), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'btn', onclick: close }, 'Закрыть'),
        fresh ? el('button', { type: 'button', class: `btn ${sure ? 'btn-danger' : ''}`, disabled: working, onclick: undo }, sure ? 'Точно вернуть?' : 'Вернуть как было') : null,
        el('button', { type: 'button', class: 'btn btn-primary', disabled: working || total === 0 || (!fresh && !parentId), onclick: run },
          fresh ? `Разложить новые (${total})` : `Разложить ${marksWord(total)}`)),
    ].filter(Boolean);
    dlg.replaceChildren(...kids);
  }

  /** Перечитывает состояние; если и это не вышло — показывает ошибку, но окно не зависает. */
  async function refresh() {
    try { st = await layoutState(); } catch (err) { msg = `${msg} Не удалось прочитать закладки: ${err.message}`; }
    draw();
  }

  async function run() {
    working = true; msg = 'Раскладываем…'; draw();
    deps.busy(true);
    try {
      const r = await applyLayout({ parentId: st.rec?.parentId ?? parentId, config: deps.getConfig(), skipCats: skip });
      await deps.done();
      deps.say?.(`Разложено закладок: ${r.moved}${r.failed ? `, не удалось: ${r.failed}` : ''}.`);
      close();
    } catch (err) {
      msg = `Не удалось разложить: ${err.message}. Что успело переехать, можно вернуть кнопкой «Вернуть как было».`;
      working = false; await refresh();
    } finally { deps.busy(false); working = false; }
  }

  async function undo() {
    if (!sure) { sure = true; draw(); setTimeout(() => { if (sure && dlg.open) { sure = false; draw(); } }, 6000); return; }
    sure = false; working = true; msg = 'Возвращаем…'; draw();
    deps.busy(true);
    try {
      const r = await undoLayout();
      await deps.done();
      deps.say?.(`Возвращено закладок: ${r.restored}${r.failed ? `, не удалось: ${r.failed}` : ''}.`);
      close();
    } catch (err) {
      msg = `Не удалось вернуть: ${err.message}`; working = false; await refresh();
    } finally { deps.busy(false); working = false; }
  }

  return {
    async open() {
      skip = new Set(); open = new Set(); sure = false; msg = ''; working = false;
      st = await layoutState();
      parentId = st.rec?.parentId ?? pickToolbar(st.tops)?.id ?? '';
      dlg.showModal();
      draw();
    },
  };
}
