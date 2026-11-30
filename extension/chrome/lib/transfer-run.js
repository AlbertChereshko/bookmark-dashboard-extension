// Перенос закладок: чтение для экспорта и запись при импорте.
import { api } from './compat.js';
import { readBookmarks } from './bookmarks.js';
import { loadConfig, saveConfig } from './storage.js';
import { loadLabels } from './labels.js';
import { createBackup } from './backup-run.js';
import { collect } from './layout.js';
import { applyToConfig, exportHtml, planImport } from './transfer.js';

export async function buildHtmlExport() {
  const [bookmarks, config, labels] = await Promise.all([readBookmarks(), loadConfig(), loadLabels()]);
  return { html: exportHtml(bookmarks, config, labels), count: bookmarks.filter((b) => b.url && !/^place:/i.test(b.url)).length };
}

/** Папки верхнего уровня и состояние для плана; defaultParent — «Другие закладки», иначе первая. */
export async function importState(entries) {
  const [tree, bookmarks, config] = await Promise.all([api.bookmarks.getTree(), readBookmarks(), loadConfig()]);
  const { tops } = collect(tree);
  const other = tops.find((t) => /other|друг/i.test(t.title)) ?? tops.find((t) => /меню|menu/i.test(t.title)) ?? tops[0];
  return { tops, defaultParent: other?.id ?? '', plan: planImport(entries, { bookmarks, config }) };
}

async function childFolder(parentId, title, cache) {
  const key = `${parentId}\u0000${title}`;
  if (cache.has(key)) return cache.get(key);
  const kids = await api.bookmarks.getChildren(parentId);
  const id = kids.find((k) => !k.url && k.title === title)?.id ?? (await api.bookmarks.create({ parentId, title })).id;
  cache.set(key, id);
  return id;
}

/**
 * Импорт: сначала копия «перед импортом», потом папка «Импорт <дата>» в parentId и закладки в ней (с исходными папками),
 * потом категории и назначения. Существующие закладки не меняются (кроме категории у тех, что без неё, при adoptDups).
 * Возвращает { created, failed, assigned, adopted }.
 */
export async function applyImport({ entries, parentId, adoptDups = true }, now = Date.now()) {
  await createBackup('before-import', now);
  const [bookmarks, config] = await Promise.all([readBookmarks(), loadConfig()]);
  const plan = planImport(entries, { bookmarks, config }); // заново: за время окна закладки могли измениться
  const cache = new Map();
  const root = await childFolder(parentId, `Импорт ${new Date(now).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}`, cache);
  const createdIds = [];
  let created = 0;
  let failed = 0;
  for (const f of plan.fresh) {
    try {
      let parent = root;
      for (const p of f.path) parent = await childFolder(parent, p, cache);
      createdIds.push((await api.bookmarks.create({ parentId: parent, title: f.title, url: f.url })).id);
      created += 1;
    } catch { createdIds.push(null); failed += 1; }
  }
  const r = applyToConfig(config, plan, createdIds, { adoptDups });
  await saveConfig(r.config);
  return { created, failed, assigned: r.assigned, adopted: r.adopted };
}
