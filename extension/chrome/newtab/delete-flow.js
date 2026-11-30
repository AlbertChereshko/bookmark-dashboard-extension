// Удаление закладок на дашборде: через корзину «Уборки» (можно вернуть), массовый выбор в карточке, зона перетаскивания.
// deps: { getConfig(), getBookmark(id), commit(config), refresh(), askConfirm(opts), announce(text), render(), moveMany(list), expand(catId) }
import { el } from './dom.js';
import { loadTrash, moveToTrash, restoreFromTrash } from '../lib/cleanup-run.js';
import { MAX_TRASH } from '../lib/cleanup.js';
import { assignBookmark } from '../lib/dashboard.js';
import { confirmText, dropAssignments, undoText } from '../lib/delete-plan.js';

const UNDO_MS = 10_000;
const TILE_TYPE = 'application/x-bd-tile';
const NOT_FREE = '.card, .top, .side, dialog, .tile-pop, .sel-bar, .snack';

export function createDeleteFlow(deps) {
  const sel = { cat: null, ids: new Set() };
  let busy = false;
  let snackTimer;

  const snack = el('div', { class: 'snack', role: 'status', hidden: true });
  const zone = el('div', { class: 'drop-zone', hidden: true, 'aria-hidden': 'true' }, '🗑  Бросьте сюда, чтобы убрать в корзину');
  const bar = el('div', { class: 'sel-bar', role: 'region', 'aria-label': 'Выбранные закладки', hidden: true });
  document.body.append(snack, zone, bar);

  function toast(text, entries) {
    clearTimeout(snackTimer);
    snack.replaceChildren(el('span', {}, text), entries?.length ? el('button', { type: 'button', class: 'snack-undo', onclick: () => undo(entries) }, 'Вернуть') : null);
    snack.classList.toggle('is-above', !bar.hidden);
    snack.hidden = false;
    deps.announce(text);
    snackTimer = setTimeout(() => { snack.hidden = true; }, UNDO_MS);
  }

  async function undo(entries) {
    snack.hidden = true;
    clearTimeout(snackTimer);
    let cfg = deps.getConfig();
    let back = 0;
    for (const e of entries) {
      try {
        const { newId, categoryId } = await restoreFromTrash(e);
        if (categoryId) { try { cfg = assignBookmark(cfg, newId, categoryId); } catch { /* категории уже нет */ } }
        back += 1;
      } catch { /* остальные продолжаем */ }
    }
    if (back) await deps.commit(cfg);
    await deps.refresh();
    toast(undoText(back, entries.length));
  }

  /** Убирает закладки в корзину. Одну — сразу (есть «Вернуть»), несколько — после подтверждения. */
  async function remove(list) {
    if (!list.length || busy) return;
    if (list.length > 1) {
      const a = await deps.askConfirm({ ...confirmText(list), ok: 'Убрать в корзину' });
      if (!a.ok) return;
    }
    busy = true;
    try {
      const before = new Set((await loadTrash()).map((e) => e.id));
      const res = await moveToTrash(list, deps.getConfig());
      if (res.refused) toast(`В корзине помещается не больше ${MAX_TRASH} закладок. Очистите её на странице «Уборка»: ничего не удалено.`);
      else {
        const added = res.trash.filter((e) => !before.has(e.id));
        toast(`Убрано в корзину: ${res.moved}${res.failed ? `, не удалось: ${res.failed}` : ''}`, added);
        for (const b of list) sel.ids.delete(b.id);
        if (!sel.ids.size) stop(false);
      }
      await deps.refresh();
      // назначения категорий исчезнувших закладок больше не нужны
      const cleaned = dropAssignments(deps.getConfig(), list.filter((b) => !deps.getBookmark(b.id)).map((b) => b.id));
      if (cleaned) await deps.commit(cleaned);
    } catch (err) {
      toast(`Не удалось убрать: ${err.message}`);
    } finally { busy = false; }
  }

  /* ---------- массовый выбор ---------- */

  function drawBar() {
    const n = sel.ids.size;
    if (!sel.cat) { bar.hidden = true; return; }
    const list = [...sel.ids].map(deps.getBookmark).filter(Boolean);
    bar.replaceChildren(
      el('b', {}, n ? `Выбрано ${n}` : 'Отметьте закладки'),
      el('button', { type: 'button', class: 'btn', disabled: !n, onclick: () => deps.moveMany(list) }, 'Переместить…'),
      el('button', { type: 'button', class: 'btn btn-danger-soft', disabled: !n, onclick: () => remove(list) }, `Удалить (${n})`),
      el('button', { type: 'button', class: 'btn', onclick: () => stop() }, 'Отмена'));
    bar.hidden = false;
  }
  function start(catId, firstId) { deps.expand?.(catId); sel.cat = catId; sel.ids = new Set(firstId ? [firstId] : []); drawBar(); deps.render(); }
  function stop(render = true) { sel.cat = null; sel.ids = new Set(); drawBar(); if (render) deps.render(); }
  function toggle(id) { if (sel.ids.has(id)) sel.ids.delete(id); else sel.ids.add(id); drawBar(); deps.render(); }
  function selectAll(items) { sel.ids = sel.ids.size === items.length ? new Set() : new Set(items.map((b) => b.id)); drawBar(); deps.render(); }
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && sel.cat && !document.querySelector('dialog[open]')) stop(); });

  /* ---------- перетаскивание в свободное место ---------- */

  const isTile = (e) => e.dataTransfer?.types.includes(TILE_TYPE);
  const isFree = (e) => !e.target.closest?.(NOT_FREE) || e.target.closest?.('.drop-zone');
  let zoneTimer;
  const hideZone = () => { clearTimeout(zoneTimer); zone.hidden = true; zone.classList.remove('is-over'); };
  document.addEventListener('dragstart', (e) => { if (isTile(e)) { zone.hidden = false; zoneTimer = setTimeout(hideZone, 3000); } });
  document.addEventListener('dragend', hideZone);
  document.addEventListener('drop', hideZone, true); // на карточку, в меню или мимо: зона не должна остаться
  document.addEventListener('dragover', (e) => {
    if (!isTile(e)) return;
    clearTimeout(zoneTimer); zoneTimer = setTimeout(hideZone, 3000); // браузер шлёт dragover, пока идёт перетаскивание
    const free = isFree(e);
    zone.classList.toggle('is-over', free);
    if (free) e.preventDefault();
  });
  document.addEventListener('drop', (e) => {
    if (!isTile(e) || !isFree(e)) return;
    e.preventDefault();
    const b = deps.getBookmark(e.dataTransfer.getData(TILE_TYPE));
    if (b) remove([b]);
  });

  return {
    remove, start, stop, toggle, selectAll,
    get cat() { return sel.cat; },
    has: (id) => sel.ids.has(id),
    count: () => sel.ids.size,
  };
}
