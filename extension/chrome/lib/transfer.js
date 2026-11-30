// Перенос закладок между браузерами: чистая логика (без DOM и API браузера).
// Экспорт — HTML (формат Netscape, его понимают все браузеры) и JSON (копия расширения, см. backup.js).
// Импорт — те же два формата; в окне показывается план: что новое, что уже есть, что пропустим.
import { decodeEntities } from './siteinfo.js';
import { normalizeUrl } from './suggest.js';
import { MAX_BOOKMARKS, isWebUrl, validateBackup } from './backup.js';
import { INBOX_ID } from './schema.js';
import { categoryIdOf } from './dashboard.js';
import { byTitle, folderName } from './layout.js';

export const MAX_IMPORT_BYTES = 20 * 1024 * 1024;

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const secs = (ms) => (Number.isFinite(ms) && ms > 0 ? Math.floor(ms / 1000) : Math.floor(Date.now() / 1000));
export const htmlFileName = (ts) => `bookmark-dashboard-${new Date(ts).toISOString().slice(0, 10)}.html`;

/** Закладки → файл Netscape HTML: папки по категориям, внутри по алфавиту. labels — чтобы выгрузить полные названия. */
export function exportHtml(bookmarks, config, labels = {}) {
  const cats = [...config.categories].sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const by = new Map(cats.map((c) => [c.id, []]));
  for (const b of bookmarks) if (b.url && !/^place:/i.test(b.url)) by.get(categoryIdOf(b, config))?.push({ ...b, title: labels?.[b.id]?.title ?? b.title });
  const out = ['<!DOCTYPE NETSCAPE-Bookmark-file-1>', '<!-- Создано расширением Bookmark Dashboard -->', '<META HTTP-EQUIV="Content-Type" CONTENT="text/html; charset=UTF-8">', '<TITLE>Bookmarks</TITLE>', '<H1>Bookmarks</H1>', '<DL><p>'];
  for (const c of cats) {
    const items = by.get(c.id).sort(byTitle);
    if (!items.length) continue;
    out.push(`    <DT><H3>${esc(folderName(c))}</H3>`, '    <DL><p>');
    for (const b of items) out.push(`        <DT><A HREF="${esc(b.url)}" ADD_DATE="${secs(b.dateAdded)}">${esc(b.title || b.url)}</A>`);
    out.push('    </DL><p>');
  }
  out.push('</DL><p>');
  return out.join('\n');
}

/** Разбор Netscape HTML → [{ title, url, path, dateAdded }]. Папки берутся из вложенных <DL>. */
export function parseNetscape(html) {
  const out = [];
  const stack = [];
  let pending = null;
  const token = /<h3\b[^>]*>([\s\S]*?)<\/h3>|<a\b([^>]*)>([\s\S]*?)<\/a>|<dl\b[^>]*>|<\/dl>/gi;
  const clean = (s) => decodeEntities(String(s).replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
  for (const m of String(html).matchAll(token)) {
    if (m[1] !== undefined) pending = clean(m[1]);
    else if (m[2] !== undefined) {
      const href = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(m[2]);
      const url = decodeEntities(href?.[1] ?? href?.[2] ?? href?.[3] ?? '').trim();
      if (!url) continue;
      const add = Number(/\badd_date\s*=\s*["']?(\d+)/i.exec(m[2])?.[1]);
      out.push({ title: clean(m[3]).slice(0, 300) || url.slice(0, 300), url: url.slice(0, 4000), path: stack.filter(Boolean).slice(0, 20), dateAdded: Number.isFinite(add) && add > 0 ? add * 1000 : 0 });
      if (out.length > MAX_BOOKMARKS) break;
    } else if (/^<dl/i.test(m[0])) { stack.push(pending ?? ''); pending = null; } else stack.pop();
  }
  return out;
}

/** Определяет формат и читает файл: { ok, format, entries } или { ok: false, error }. entry.categoryName — имя категории/папки. */
export function parseImportFile(text) {
  const s = String(text).replace(/^﻿/, '');
  if (s.trimStart().startsWith('{')) {
    let raw;
    try { raw = JSON.parse(s); } catch { return { ok: false, error: 'Файл не читается: это не JSON.' }; }
    const v = validateBackup(raw);
    if (!v.ok) return { ok: false, error: v.error };
    const names = new Map(v.backup.config.categories.map((c) => [c.id, c]));
    const entries = v.backup.bookmarks.map((b) => ({ title: b.title, url: b.url, path: b.path, dateAdded: b.dateAdded, categoryName: names.get(b.categoryId)?.name ?? '', categoryColor: names.get(b.categoryId)?.color }));
    return { ok: true, format: 'json', entries, folders: new Set(entries.map((e) => e.path.join('/'))).size };
  }
  if (!/<a\s[^>]*href/i.test(s)) return { ok: false, error: 'В файле не нашлось закладок. Подходит HTML-файл, который браузер сохраняет при экспорте закладок, или копия Bookmark Dashboard (JSON).' };
  const entries = parseNetscape(s);
  if (entries.length > MAX_BOOKMARKS) return { ok: false, error: `В файле больше ${MAX_BOOKMARKS} закладок.` };
  return { ok: true, format: 'html', entries, folders: new Set(entries.map((e) => e.path.join('/'))).size };
}

const same = (a, b) => a.trim().toLocaleLowerCase('ru') === b.trim().toLocaleLowerCase('ru');

/**
 * План импорта. fresh — новые (по адресу, без повторов внутри файла), dups — адрес уже сохранён, skipped — не http(s).
 * Категория записи: существующая по имени ({ id }), новая из JSON ({ newName, color }) или пусто (решат правила).
 * adopt — дубли без категории, для которых файл знает категорию.
 */
export function planImport(entries, { bookmarks, config }) {
  const have = new Map();
  for (const b of bookmarks) { const k = normalizeUrl(b.url); if (!have.has(k)) have.set(k, b); }
  const seen = new Set();
  const fresh = [];
  const dups = [];
  let skipped = 0;
  const catOf = (e) => {
    if (!e.categoryName || e.categoryName === INBOX_ID || same(e.categoryName, config.categories.find((c) => c.id === INBOX_ID)?.name ?? 'Входящие')) return null;
    const c = config.categories.find((x) => same(x.name, e.categoryName));
    if (c) return { id: c.id };
    return e.categoryColor ? { newName: e.categoryName.slice(0, 40), color: e.categoryColor } : null;
  };
  for (const e of entries) {
    if (!isWebUrl(e.url)) { skipped += 1; continue; }
    const k = normalizeUrl(e.url);
    if (seen.has(k)) continue;
    seen.add(k);
    const cat = catOf(e);
    if (have.has(k)) dups.push({ entry: e, existing: have.get(k), cat });
    else fresh.push({ ...e, cat });
  }
  const adopt = dups.filter((d) => d.cat?.id && categoryIdOf(d.existing, config) === INBOX_ID);
  const newCategories = [...new Map(fresh.filter((f) => f.cat?.newName).map((f) => [f.cat.newName.toLocaleLowerCase('ru'), { name: f.cat.newName, color: f.cat.color }])).values()];
  return { total: entries.length, fresh, dups, skipped, adopt, newCategories };
}

/** Конфиг после импорта: недостающие категории и назначения для новых закладок (idOf: запись → id в браузере) и для adopt. */
export function applyToConfig(config, plan, createdIds, { adoptDups = true } = {}) {
  const next = structuredClone(config);
  const byName = new Map(next.categories.map((c) => [c.name.toLocaleLowerCase('ru'), c.id]));
  let order = Math.max(0, ...next.categories.map((c) => c.order ?? 0));
  for (const n of plan.newCategories) {
    if (byName.has(n.name.toLocaleLowerCase('ru'))) continue;
    let id;
    do id = `c${Math.random().toString(36).slice(2, 8)}`; while (next.categories.some((c) => c.id === id));
    next.categories.push({ id, name: n.name, color: n.color, order: ++order });
    byName.set(n.name.toLocaleLowerCase('ru'), id);
  }
  const catId = (cat) => cat?.id ?? (cat?.newName ? byName.get(cat.newName.toLocaleLowerCase('ru')) : null);
  let assigned = 0;
  plan.fresh.forEach((f, i) => { const id = createdIds[i]; const c = catId(f.cat); if (id && c) { next.assignments[id] = c; assigned += 1; } });
  let adopted = 0;
  if (adoptDups) for (const d of plan.adopt) { next.assignments[d.existing.id] = d.cat.id; adopted += 1; }
  return { config: next, assigned, adopted };
}
