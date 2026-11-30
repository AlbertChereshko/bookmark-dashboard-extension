// Раскладка закладок в браузере по папкам-категориям: чистая логика (без API браузера).
import { categoryIdOf } from './dashboard.js';

export const LAYOUT_KEY = 'layout';

export const byTitle = (a, b) => a.title.localeCompare(b.title, 'ru', { numeric: true, sensitivity: 'base' });
export const folderName = (cat) => (cat.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 100) || 'Без названия';

/** Дерево браузера → { tops: [{id,title}], marks: [{id,title,url,parentId,index}] }. Закладки place: и без адреса пропускаем. */
export function collect(tree) {
  const tops = [];
  const marks = [];
  const walk = (node, depth) => {
    (node.children ?? []).forEach((c, index) => {
      if (c.url) { if (!/^place:/i.test(c.url)) marks.push({ id: c.id, title: c.title || c.url, url: c.url, parentId: node.id, index }); }
      else { if (depth === 0) tops.push({ id: c.id, title: c.title }); walk(c, depth + 1); }
    });
  };
  for (const root of tree ?? []) walk(root, 0);
  return { tops, marks };
}

/** Идентификаторы закладок внутри папки (на любой глубине). */
export function idsUnder(tree, folderId) {
  const out = new Set();
  const grab = (n) => (n.children ?? []).forEach((c) => (c.url ? out.add(c.id) : grab(c)));
  const find = (n) => { if (n.id === folderId) { grab(n); return true; } return (n.children ?? []).some((c) => !c.url && find(c)); };
  for (const r of tree ?? []) if (find(r)) break;
  return out;
}

export function nodeExists(tree, id) {
  const find = (n) => n.id === id || (n.children ?? []).some((c) => !c.url && find(c));
  return (tree ?? []).some(find);
}

/** Куда что переедет: [{ category, name, items }] по порядку категорий, закладки по алфавиту; пустые категории не берём. */
export function planLayout(marks, config, { skipCats = new Set() } = {}) {
  const cats = [...config.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const byCat = new Map(cats.map((c) => [c.id, []]));
  for (const m of marks) byCat.get(categoryIdOf(m, config))?.push(m);
  const groups = cats.map((c) => ({ category: c, name: folderName(c), items: byCat.get(c.id).sort(byTitle), skip: skipCats.has(c.id) })).filter((g) => g.items.length);
  return { groups, total: groups.filter((g) => !g.skip).reduce((n, g) => n + g.items.length, 0) };
}

/** Порядок возврата: по родителям, внутри — по прежнему месту. */
export function undoSteps(undo) {
  return Object.entries(undo ?? {}).map(([id, v]) => ({ id, ...v })).sort((a, b) => (a.parentId === b.parentId ? a.index - b.index : String(a.parentId).localeCompare(String(b.parentId))));
}

/** Папка по умолчанию для раскладки: «Панель закладок» (Chrome, Firefox), иначе первая. */
export function pickToolbar(tops) {
  return tops.find((t) => /^toolbar_+$/.test(t.id) || /панель закладок|bookmarks bar|bookmarks toolbar|toolbar/i.test(t.title ?? '')) ?? tops[0];
}
