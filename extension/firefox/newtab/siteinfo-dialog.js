// Окно «Подобрать названия и описания»: читает страницы закладок, показывает предложения, применяет отмеченные.
// deps: { getLabels(), setLabels(l), getNotes(), setNotes(n), busy(on), done(), deps: { loadVersions, createBackup, saveLabels } }
import { el } from './dom.js';
import { MAX_LABEL, fullTitleOf } from '../lib/labels.js';
import { saveBookmarkEdit } from '../lib/bookmark-edit.js';
import { MAX_NOTE, detectLang, needsTranslation, noteOf } from '../lib/siteinfo.js';
import { hasSiteAccess, makeTranslator, requestSiteAccess, saveNotes, scanBookmarks } from '../lib/siteinfo-run.js';

const prettyHost = (url) => { try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; } };
const BATCH = 100; // за один раз читаем не больше стольких страниц

export function createSiteInfoDialog(deps) {
  const dlg = el('dialog', { class: 'dialog dialog-wide', 'aria-labelledby': 'si-title' });
  document.body.append(dlg);
  let ctl = null;
  let rows = [];
  let st = { phase: 'idle', total: 0, read: 0, failed: 0, targets: [], msg: '', reasons: new Map(), foreign: [] };
  const canTranslate = () => !!globalThis.Translator;

  const close = () => { ctl?.abort(); ctl = null; dlg.close(); };
  dlg.addEventListener('close', () => { ctl?.abort(); ctl = null; });

  function draw() {
    const picked = rows.filter((r) => r.on).length;
    dlg.replaceChildren(...[
      el('h2', { id: 'si-title' }, 'Подобрать названия и описания'),
      el('p', { class: 'muted' }, st.phase === 'need-access'
        ? 'Чтобы прочитать название и описание сайта, расширению нужен доступ к страницам ваших закладок. Страницы закладок будут открыты автоматически (сайт увидит ваш IP-адрес, но не cookie и не реферер), читается только начало страницы. Ссылки с токенами и локальные адреса пропускаются. Описания не на русском переводятся встроенным переводчиком браузера (Chrome), на компьютере. Ничего не отправляется в сторонние сервисы, доступ можно отозвать в настройках браузера.'
        : st.phase === 'translate' ? `Переведено описаний: ${st.read} из ${st.total}${st.failed ? `, не удалось: ${st.failed}` : ''}.` : `Прочитано страниц: ${st.read} из ${st.total}${st.failed ? `, не открылось: ${st.failed}` : ''}. Название, описание и подпись берутся с самих сайтов; ничего не изменится, пока вы не нажмёте «Принять».`),
      st.phase === 'scan' || st.phase === 'translate' ? el('progress', { class: 'si-progress', max: String(st.total || 1), value: String(st.phase === 'translate' ? st.read : st.read + st.failed) }) : null,
      st.msg ? el('p', { class: 'muted', role: 'status' }, st.msg) : null,
      el('div', { class: 'si-list' }, rows.map(rowView)),
      el('div', { class: 'actions' },
        el('span', { class: 'muted' }, rows.length ? `Отмечено ${picked}` : ''), el('span', { class: 'spacer' }),
        st.phase === 'need-access' ? el('button', { type: 'button', class: 'btn btn-primary', onclick: grant }, 'Разрешить доступ к сайтам') : null,
        st.foreign.length && !rows.length && canTranslate() && st.phase !== 'scan' && st.phase !== 'apply' && st.phase !== 'translate' ? el('button', { type: 'button', class: 'btn', onclick: translateOld }, `Перевести старые описания (${st.foreign.length})`) : null,
        el('button', { type: 'button', class: 'btn', onclick: close }, 'Закрыть'),
        rows.length ? el('button', { type: 'button', class: 'btn btn-primary', disabled: picked === 0 || st.phase === 'apply', onclick: apply }, `Принять отмеченные (${picked})`) : null)].filter(Boolean));
  }

  function rowView(r) {
    const s = r.s;
    const b = r.b;
    const head = el('div', { class: 'si-line' },
      el('span', { class: 'muted' }, b.title), el('span', { class: 'muted' }, '→'),
      el('b', {}, r.name || (r.was ? 'перевод описания' : 'название без изменений')), el('span', { class: 'chip' }, s.host));
    const body = r.edit
      ? el('div', { class: 'si-edit' },
        el('input', { type: 'text', maxlength: String(MAX_LABEL), value: r.name, 'aria-label': 'Подпись', placeholder: 'Подпись (2–3 слова)', oninput: (e) => { r.name = e.target.value; } }),
        el('textarea', { rows: '3', maxlength: String(MAX_NOTE), 'aria-label': 'Описание', placeholder: 'Описание', oninput: (e) => { r.note = e.target.value; } }, r.note))
      : el('div', { class: 'muted si-note' }, r.was ? [r.note, el('br'), el('small', {}, `Было: ${r.was}`)] : r.note ? (s.untranslated ? `${r.note} (не переведено: переводчик в этом браузере недоступен)` : r.note) : 'Описания на странице нет');
    return el('div', { class: 'review-row si-row' },
      el('input', { type: 'checkbox', checked: r.on, 'aria-label': `Принять для «${b.title}»`, onchange: (e) => { r.on = e.target.checked; draw(); } }),
      el('div', { class: 'what' }, head, body),
      el('button', { type: 'button', class: 'link-btn', onclick: () => { r.edit = !r.edit; draw(); } }, r.edit ? 'Готово' : 'Изменить'));
  }

  async function scan() {
    st = { ...st, phase: 'scan', read: 0, failed: 0, msg: '', reasons: new Map() };
    ctl = new AbortController();
    const my = ctl;
    draw();
    const labels = deps.getLabels();
    const res = await scanBookmarks(st.targets, labels, {
      signal: my.signal,
      onItem: ({ bookmark, suggestion, error }) => {
        if (error) { st.failed += 1; st.reasons.set(error, (st.reasons.get(error) ?? 0) + 1); } else if (!suggestion || (!suggestion.name && !suggestion.note)) st.failed += 1;
        else { st.read += 1; rows.push({ b: bookmark, s: suggestion, name: suggestion.name, note: suggestion.note, on: true, edit: false }); }
        draw();
      },
    });
    if (my.signal.aborted) return;
    st.phase = 'done';
    const notes = [res.skipped ? `не из интернета: ${res.skipped}` : '', res.withTokens ? `ссылки с токенами (приглашения, «поделиться»): ${res.withTokens}` : ''].filter(Boolean);
    const why = [...st.reasons].sort((a, b) => b[1] - a[1]).map(([r, n]) => `${r} — ${n}`).join('; ');
    st.msg = [notes.length ? `Пропущено закладок: ${notes.join('; ')}.` : '', why ? `Не открылось: ${why}.` : '', !notes.length && !why && !rows.length ? 'Ничего подходящего на страницах не нашлось.' : ''].filter(Boolean).join(' ');
    draw();
  }

  /** Переводит уже сохранённые описания не на русском встроенным переводчиком; сайты не открываются. */
  async function translateOld() {
    let shown = false;
    const translate = makeTranslator(undefined, { onStatus: (f) => { shown = true; st.msg = `Загружается языковая модель переводчика${f > 0 ? `: ${Math.round(f * 100)}%` : '…'} Это разовая загрузка, потом перевод идёт на компьютере.`; draw(); } });
    st = { ...st, phase: 'translate', read: 0, failed: 0, total: st.foreign.length, msg: 'Описания переводятся на этом компьютере встроенным переводчиком браузера, сайты не открываются.' };
    ctl = new AbortController();
    const my = ctl;
    rows = [];
    draw();
    const todo = st.foreign;
    const left = [];
    for (const item of todo) {
      const { b, text } = item;
      if (my.signal.aborted) return;
      const ru = await translate(text, detectLang(text));
      if (shown) { shown = false; st.msg = ''; }
      if (ru && /[а-яё]/i.test(ru)) { st.read += 1; rows.push({ b, s: { name: '', note: ru, host: prettyHost(b.url), untranslated: false }, name: '', note: ru, was: text, on: true, edit: false }); } else { st.failed += 1; left.push(item); }
      draw();
    }
    if (my.signal.aborted) return;
    st.foreign = left; // не переведённые можно попробовать ещё раз
    st.phase = 'done';
    st.msg = st.failed ? `Не удалось перевести: ${st.failed}. Chrome не скачал языковую модель переводчика (сейчас она не загружена). Проверьте интернет и свободное место на диске, перезапустите Chrome и повторите; описания пока остаются в оригинале.` : '';
    draw();
  }

  async function grant() {
    if (await requestSiteAccess()) scan(); else { st.msg = 'Доступ не выдан, страницы не читались.'; draw(); }
  }

  async function apply() {
    const chosen = rows.filter((r) => r.on);
    st.phase = 'apply';
    st.msg = 'Записываем…';
    draw();
    deps.busy(true);
    let done = 0;
    let failed = 0;
    try {
      const notes = { ...deps.getNotes() };
      let labels = deps.getLabels();
      for (const r of chosen) {
        const b = r.b;
        try {
          const name = r.name.trim().replace(/\s+/g, ' ').slice(0, MAX_LABEL);
          if (name && name !== b.title) {
            const out = await saveBookmarkEdit({ label: name, title: fullTitleOf(b, labels), url: b.url }, b, labels, deps.deps);
            labels = out.labels;
          }
          const note = r.note.trim().slice(0, MAX_NOTE);
          if (note) notes[b.id] = { text: note, url: b.url }; else if (noteOf(b, notes)) delete notes[b.id];
          done += 1;
        } catch { failed += 1; }
      }
      deps.setLabels(labels);
      deps.setNotes(notes);
      await saveNotes(notes);
    } finally { await deps.done().catch(() => {}); deps.busy(false); }
    close();
    deps.say?.(`Принято закладок: ${done}${failed ? `, не удалось: ${failed}` : ''}.`);
  }

  return {
    /** bookmarks — закладки, для которых подбираем; уже с описанием пропускаются. */
    async open(bookmarks) {
      const notes = deps.getNotes();
      const targets = bookmarks.filter((b) => !noteOf(b, notes));
      rows = [];
      st = { phase: 'idle', total: 0, read: 0, failed: 0, targets: targets.slice(0, BATCH), reasons: new Map(), foreign: [], msg: targets.length > BATCH ? `Сейчас прочитаем первые ${BATCH} из ${targets.length}, остальные — при следующем запуске.` : '' };
      st.total = st.targets.length;
      st.foreign = bookmarks.map((b) => ({ b, text: noteOf(b, notes) })).filter((x) => x.text && needsTranslation(x.text));
      dlg.showModal();
      if (!st.targets.length) { st.phase = 'done'; st.msg = 'У всех закладок здесь уже есть описания.'; draw(); return; }
      if (await hasSiteAccess()) scan(); else { st.phase = 'need-access'; draw(); }
    },
  };
}
