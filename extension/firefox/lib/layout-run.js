// Раскладка закладок в браузере: запись в дерево закладок и возврат. Запись о раскладке (layout) хранится в storage.local.
import { api } from './compat.js';
import { INBOX_ID } from './schema.js';
import { LAYOUT_KEY, byTitle, collect, folderName, idsUnder, nodeExists, planLayout, undoSteps } from './layout.js';

const AUTO_KEY = 'layoutAuto';

export async function loadLayout() {
  const v = (await api.storage.local.get(LAYOUT_KEY))[LAYOUT_KEY];
  return v && typeof v === 'object' && v.folders && typeof v.folders === 'object' ? v : null;
}
/** Автообновление папок в браузере (по умолчанию включено). */
export async function loadLayoutAuto() { return (await api.storage.local.get(AUTO_KEY))[AUTO_KEY] !== false; }
export const saveLayoutAuto = (on) => api.storage.local.set({ [AUTO_KEY]: !!on });
const saveLayout = (rec) => api.storage.local.set({ [LAYOUT_KEY]: rec });

/**
 * Старая раскладка лежала в обёртке «Bookmark Dashboard»: переносим папки категорий в верхнюю папку (parentId)
 * и убираем пустую обёртку. Одинаковые по названию папки в верхней папке сливаются. Безопасно вызывать много раз.
 */
let migrating = null;
export function migrateLayout(bm = api.bookmarks) {
  // один перенос за раз: запуск страницы и syncLayout не должны писать запись раскладки одновременно
  if (!migrating) migrating = migrateNow(bm).finally(() => { migrating = null; });
  return migrating;
}
async function migrateNow(bm) {
  const rec = await loadLayout();
  if (!rec?.rootId) return false;
  const rootId = rec.rootId;
  if (await alive(bm, rootId)) {
    for (const [cat, fid] of Object.entries(rec.folders)) {
      if (!(await alive(bm, fid))) continue;
      const [node] = [].concat(await bm.get(fid));
      if (node.parentId !== rootId) continue;
      const twin = await findFolder(bm, rec.parentId, node.title);
      if (twin && twin !== fid) {
        for (const k of await bm.getChildren(fid)) await bm.move(k.id, { parentId: twin });
        await bm.remove(fid);
        rec.created = rec.created.filter((x) => x !== fid);
        rec.folders[cat] = twin;
      } else await bm.move(fid, { parentId: rec.parentId });
    }
    try { if ((await bm.getChildren(rootId)).length === 0) await bm.remove(rootId); } catch { /* уже нет */ }
  }
  rec.created = rec.created.filter((x) => x !== rootId);
  rec.rootId = null;
  await saveLayout(rec);
  return true;
}

/** Состояние для окна: tops (куда класть), rec (прошлая раскладка, если её папки ещё есть), marks, inside (уже в папках раскладки). */
export async function layoutState(bm = api.bookmarks) {
  await migrateLayout(bm).catch(() => {});
  const tree = await bm.getTree();
  const { tops, marks } = collect(tree);
  let rec = await loadLayout();
  const folders = rec ? Object.values(rec.folders).filter((id) => nodeExists(tree, id)) : [];
  if (rec && !folders.length) rec = null;
  const inside = new Set();
  for (const id of folders) idsUnder(tree, id).forEach((x) => inside.add(x));
  return { tops, marks, rec, inside };
}

/** Папка с таким названием среди детей parentId (чтобы не плодить вторую папку категории). */
async function findFolder(bm, parentId, title) {
  try { return (await bm.getChildren(parentId)).find((k) => !k.url && k.title === title)?.id ?? null; } catch { return null; }
}

async function alive(bm, id) { try { await bm.get(id); return true; } catch { return false; } }

/** Расставляет папку по алфавиту: переносит на нужное место только то, что стоит не там. */
export async function sortFolder(bm, folderId) {
  const key = (k) => ({ ...k, title: k.title || k.url });
  const kids = (await bm.getChildren(folderId)).filter((k) => k.url).map(key);
  const want = [...kids].sort(byTitle);
  for (let i = 0; i < want.length; i += 1) {
    const now = (await bm.getChildren(folderId)).filter((k) => k.url);
    if (now[i]?.id !== want[i].id) await bm.move(want[i].id, { parentId: folderId, index: i });
  }
}

/**
 * Раскладывает закладки, лежащие вне папки раскладки (в первый раз — все).
 * Перед переносом записывает прежнее место каждой закладки (для возврата).
 * Возвращает { moved, failed, folders }.
 */
export async function applyLayout({ parentId, config, skipCats }, bm = api.bookmarks, now = () => Date.now()) {
  const st = await layoutState(bm);
  const rec = st.rec ?? { v: 2, at: now(), parentId, rootId: null, folders: {}, created: [], undo: {} };
  const marks = st.marks.filter((m) => !st.inside.has(m.id));
  const plan = planLayout(marks, config, { skipCats });
  const chosen = plan.groups.filter((g) => !g.skip);
  const fresh = new Set(); // записи возврата, добавленные в этот раз
  for (const g of chosen) for (const m of g.items) if (!(m.id in rec.undo)) { rec.undo[m.id] = { parentId: m.parentId, index: m.index }; fresh.add(m.id); }
  rec.at = now();
  await saveLayout(rec); // сначала запоминаем, потом двигаем: при сбое вернуть можно
  let moved = 0;
  let failed = 0;
  for (const g of chosen) {
    let fid = rec.folders[g.category.id];
    if (!fid || !(await alive(bm, fid))) {
      fid = await findFolder(bm, rec.parentId ?? parentId, g.name);
      if (!fid) { fid = (await bm.create({ parentId: rec.parentId ?? parentId, title: g.name })).id; rec.created.push(fid); }
      rec.folders[g.category.id] = fid;
      await saveLayout(rec);
    }
    for (const m of g.items) {
      try { await bm.move(m.id, { parentId: fid }); moved += 1; } catch { failed += 1; if (fresh.has(m.id)) delete rec.undo[m.id]; }
    }
    await sortFolder(bm, fid);
  }
  await saveLayout(rec);
  return { moved, failed, folders: chosen.length };
}

/** «Вернуть как было»: закладки — в прежние папки и на прежние места, созданные пустые папки удаляются. */
export async function undoLayout(bm = api.bookmarks) {
  const rec = await loadLayout();
  if (!rec) return { restored: 0, failed: 0, removed: 0 };
  let restored = 0;
  let failed = 0;
  const left = {};
  for (const s of undoSteps(rec.undo)) {
    try {
      try { await bm.move(s.id, { parentId: s.parentId, index: s.index }); } catch { await bm.move(s.id, { parentId: s.parentId }); }
      restored += 1;
    } catch (err) {
      if (await alive(bm, s.id)) { failed += 1; left[s.id] = { parentId: s.parentId, index: s.index }; } // закладка есть, а вернуть не вышло
    }
  }
  let removed = 0;
  for (const id of [...rec.created].reverse()) {
    try { if ((await bm.getChildren(id)).length === 0) { await bm.remove(id); removed += 1; } } catch { /* папки уже нет */ }
  }
  if (failed) await saveLayout({ ...rec, undo: left }); else await api.storage.local.remove(LAYOUT_KEY);
  return { restored, failed, removed };
}

/**
 * Автообновление после изменения настроек на дашборде (prev → next): новая категория получает папку в браузере,
 * переименованная — новое имя папки, закладка с новой категорией переезжает в её папку. Работает, только если раскладка уже
 * делалась и автообновление не выключено. Возвращает число изменений (0 — ничего не трогали).
 */
export async function syncLayout(prev, next, bm = api.bookmarks) {
  if (!prev || !(await loadLayoutAuto())) return 0;
  const st = await layoutState(bm);
  const rec = st.rec;
  if (!rec) return 0;
  const parentId = rec.parentId;
  let changes = 0;
  const known = new Set(prev.categories.map((c) => c.id));
  const catOf = new Map(next.categories.map((c) => [c.id, c]));
  const folderFor = async (catId) => {
    const cat = catOf.get(catId);
    if (!cat) return null;
    let fid = rec.folders[catId];
    if (fid && !(await alive(bm, fid))) fid = null;
    if (!fid) {
      fid = (await findFolder(bm, parentId, folderName(cat))) ?? null;
      if (!fid) { fid = (await bm.create({ parentId, title: folderName(cat) })).id; rec.created.push(fid); changes += 1; }
      rec.folders[catId] = fid;
    }
    return fid;
  };
  for (const c of next.categories) {
    if (!known.has(c.id)) await folderFor(c.id);
    else if (rec.folders[c.id] && (await alive(bm, rec.folders[c.id]))) {
      const [node] = [].concat(await bm.get(rec.folders[c.id]));
      if (node.title !== folderName(c)) { await bm.update(node.id, { title: folderName(c) }); changes += 1; }
    }
  }
  const ids = new Set([...Object.keys(prev.assignments ?? {}), ...Object.keys(next.assignments ?? {})]);
  const touched = new Set();
  for (const id of ids) {
    if ((prev.assignments?.[id] ?? null) === (next.assignments?.[id] ?? null)) continue;
    const target = next.assignments?.[id] ?? INBOX_ID;
    if (target === INBOX_ID && !rec.folders[INBOX_ID]) continue; // «Входящие» без папки — не создаём ради одной закладки
    try {
      const fid = await folderFor(target);
      if (!fid) continue;
      const [b] = [].concat(await bm.get(id));
      if (!b?.url || b.parentId === fid) continue;
      if (!(id in rec.undo)) rec.undo[id] = { parentId: b.parentId, index: b.index };
      await bm.move(id, { parentId: fid });
      touched.add(fid);
      changes += 1;
    } catch { /* закладки уже нет или не переносится: остальные продолжаем */ }
  }
  for (const fid of touched) await sortFolder(bm, fid).catch(() => {});
  if (changes) { rec.at = Date.now(); await saveLayout(rec); }
  return changes;
}
