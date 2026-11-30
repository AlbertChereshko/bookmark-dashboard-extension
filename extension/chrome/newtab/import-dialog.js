// Окно «Импорт закладок из файла»: предпросмотр (новые / уже есть / пропустим), выбор папки, запись.
// deps: { busy(on), done(), say(msg) }
import { el } from './dom.js';
import { MAX_IMPORT_BYTES, parseImportFile } from '../lib/transfer.js';
import { applyImport, importState } from '../lib/transfer-run.js';

const plural = (n, one, few, many) => `${n} ${n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many}`;
const marksWord = (n) => plural(n, 'закладка', 'закладки', 'закладок');
const FORMAT = { html: 'HTML-закладки (Chrome, Firefox, Edge, Brave)', json: 'копия Bookmark Dashboard (JSON)' };

export function createImportDialog(deps) {
  const dlg = el('dialog', { class: 'dialog dialog-wide', 'aria-labelledby': 'imp-title' });
  const input = el('input', { type: 'file', accept: '.html,.htm,.json,text/html,application/json', hidden: true });
  document.body.append(dlg, input);
  let s = null; // { name, parsed, tops, plan, parentId }
  let adopt = true;
  let showFresh = false;
  let msg = '';
  let working = false;

  const close = () => dlg.close();
  dlg.addEventListener('cancel', (e) => { if (working) e.preventDefault(); }); // Esc во время записи не закрывает окно

  function draw() {
    const p = s.plan;
    dlg.replaceChildren(...[
      el('h2', { id: 'imp-title' }, 'Импорт закладок из файла'),
      el('p', { class: 'muted' }, 'Файл читается только на этом компьютере, никуда не отправляется. Ничего не удаляется и не перезаписывается: закладки только добавляются, существующие остаются как есть. Перед импортом сохраняется копия. Полные названия сайтов и подписи JSON-файл не переносит: берутся названия закладок.'),
      el('div', { class: 'review-row si-row' },
        el('div', { class: 'what' }, el('b', {}, s.name), el('div', { class: 'muted si-note' }, `Формат: ${FORMAT[s.parsed.format]} · ${marksWord(p.total)} в ${plural(s.parsed.folders, 'папке', 'папках', 'папках')}`)),
        el('button', { type: 'button', class: 'btn', disabled: working, onclick: () => input.click() }, 'Выбрать другой файл')),
      msg ? el('p', { class: 'muted', role: 'status' }, msg) : null,
      el('div', { class: 'si-list' },
        el('div', { class: 'review-row si-row' },
          el('div', { class: 'what' },
            el('div', { class: 'si-line' }, el('b', {}, 'Новых'), el('span', { class: 'chip' }, plural(p.fresh.length, 'шт.', 'шт.', 'шт.'))),
            el('div', { class: 'muted si-note' }, p.fresh.length
              ? `Будут добавлены. Категории подберём по вашим правилам, остальные уйдут во «Входящие».${p.newCategories.length ? ` Новые категории из файла: ${p.newCategories.map((c) => `«${c.name}»`).join(', ')}.` : ''}`
              : 'Всё из файла уже есть в браузере.'),
            showFresh ? el('div', { class: 'muted si-note' }, p.fresh.map((f) => f.title).join(', ')) : null),
          p.fresh.length > 3 ? el('button', { type: 'button', class: 'link-btn', onclick: () => { showFresh = !showFresh; draw(); } }, showFresh ? 'Свернуть' : 'Показать все') : null),
        el('div', { class: 'review-row si-row' }, el('div', { class: 'what' },
          el('div', { class: 'si-line' }, el('b', {}, 'Уже есть'), el('span', { class: 'chip' }, `${p.dups.length} шт.`)),
          el('div', { class: 'muted si-note' }, 'Такой адрес уже сохранён — не добавляем.'))),
        p.skipped ? el('div', { class: 'review-row si-row' }, el('div', { class: 'what' },
          el('div', { class: 'si-line' }, el('b', {}, 'Пропустим'), el('span', { class: 'chip' }, `${p.skipped} шт.`)),
          el('div', { class: 'muted si-note' }, 'Адреса не из интернета: javascript:, chrome://, file:// и подобные.'))) : null),
      el('label', { class: 'field' }, 'Куда положить',
        el('select', { disabled: working, 'aria-label': 'Куда положить', onchange: (e) => { s.parentId = e.target.value; } },
          s.tops.map((t) => el('option', { value: t.id, selected: t.id === s.parentId }, `${t.title || 'Без названия'} / Импорт ${new Date().toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`)))),
      p.adopt.length ? el('label', { class: 'si-check' },
        el('input', { type: 'checkbox', checked: adopt, disabled: working, onchange: (e) => { adopt = e.target.checked; } }),
        ` Уже сохранённым закладкам без категории назначить категорию из файла (${p.adopt.length})`) : null,
      !s.tops.length ? el('p', { class: 'muted', role: 'alert' }, 'В браузере не нашлось папки, куда можно положить закладки.') : null,
      el('div', { class: 'actions' },
        el('span', { class: 'muted' }, `Добавим ${marksWord(p.fresh.length)}. Ничего не удалится`), el('span', { class: 'spacer' }),
        el('button', { type: 'button', class: 'btn', onclick: close }, 'Закрыть'),
        el('button', { type: 'button', class: 'btn btn-primary', disabled: working || !s.parentId || (!p.fresh.length && !(adopt && p.adopt.length)), onclick: run }, `Импортировать ${marksWord(p.fresh.length)}`)),
    ].filter(Boolean));
  }

  async function load(name, parsed) {
    const st = await importState(parsed.entries);
    s = { name, parsed, tops: st.tops, plan: st.plan, parentId: s?.parentId && st.tops.some((t) => t.id === s.parentId) ? s.parentId : st.defaultParent };
    showFresh = false;
  }

  async function run() {
    working = true; msg = 'Импортируем…'; draw();
    deps.busy(true);
    try {
      const r = await applyImport({ entries: s.parsed.entries, parentId: s.parentId, adoptDups: adopt });
      await deps.done();
      deps.say?.(`Импорт: добавлено закладок ${r.created}${r.failed ? `, не удалось: ${r.failed}` : ''}${r.adopted ? `, категорий назначено существующим: ${r.adopted}` : ''}.`);
      close();
    } catch (err) {
      msg = `Не удалось импортировать: ${err.message}. Копия состояния до импорта лежит в списке копий.`;
      working = false;
      try { await load(s.name, s.parsed); } catch { /* оставляем прежний план */ }
      draw();
    } finally { deps.busy(false); working = false; }
  }

  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try { await openFile(file); } catch (err) { msg = `Не удалось прочитать файл: ${err.message}`; if (s) draw(); }
  });

  /** Читает файл и открывает окно; ошибка формата — строка в ответе (её показывает вызывающий). */
  async function openFile(file) {
    if (file.size > MAX_IMPORT_BYTES) return 'Файл слишком большой для импорта закладок.';
    const parsed = parseImportFile(await file.text());
    if (!parsed.ok) { if (dlg.open) { msg = parsed.error; draw(); } return parsed.error; }
    msg = '';
    await load(file.name, parsed);
    if (!dlg.open) { adopt = true; working = false; dlg.showModal(); }
    draw();
    return '';
  }

  return { open: openFile, pick: () => input.click() };
}
