// Ввод-вывод резервных копий: список версий в storage.local, расписание, восстановление.
import { api } from './compat.js';
import { readBookmarks } from './bookmarks.js';
import { loadConfig, saveConfig } from './storage.js';
import { loadLabels, saveLabels } from './labels.js';
import { normalizeUrl } from './suggest.js';
import { addVersion, backupDue, buildRestoredConfig, buildRestoredLabels, contentKey, makeBackup, normalizeBackupSettings, planRestore } from './backup.js';

const VERSIONS_KEY = 'backups';
const SETTINGS_KEY = 'backupSettings';
export const BACKUP_ALARM = 'backup-check';

export async function loadVersions() {
  const raw = (await api.storage.local.get(VERSIONS_KEY))[VERSIONS_KEY];
  return Array.isArray(raw) ? raw.filter((e) => e?.data?.bookmarks && Number.isFinite(e.createdAt)) : [];
}

/** Пишет список; при нехватке места по очереди выбрасывает самые старые копии (новая остаётся). */
async function saveVersions(list) {
  let cur = list;
  for (;;) {
    try { await api.storage.local.set({ [VERSIONS_KEY]: cur }); return cur; } catch (err) {
      if (cur.length <= 1) throw err;
      cur = cur.slice(0, -1);
    }
  }
}

export async function loadBackupSettings() { return normalizeBackupSettings((await api.storage.local.get(SETTINGS_KEY))[SETTINGS_KEY]); }
export async function saveBackupSettings(s) { const n = normalizeBackupSettings(s); await api.storage.local.set({ [SETTINGS_KEY]: n }); return n; }

/** Снимок текущего состояния. Если оно не изменилось с последней копии, новая не создаётся (created: false). */
export async function createBackup(reason = 'manual', now = Date.now()) {
  const [config, bookmarks, list, labels] = await Promise.all([loadConfig(), readBookmarks(), loadVersions(), loadLabels()]);
  const backup = makeBackup({ config, bookmarks, labels }, now);
  if (list[0] && contentKey(list[0].data) === contentKey(backup) && reason !== 'manual') return { created: false, versions: list, backup };
  const versions = await saveVersions(addVersion(list, backup, reason, now));
  return { created: true, versions, backup };
}

export async function deleteVersion(id) {
  return saveVersions((await loadVersions()).filter((e) => e.id !== id));
}

/** Текущее состояние в виде копии (для скачивания файла). */
export async function currentBackup(now = Date.now()) {
  const [config, bookmarks, labels] = await Promise.all([loadConfig(), readBookmarks(), loadLabels()]);
  return makeBackup({ config, bookmarks, labels }, now);
}

export async function previewRestore(backup) {
  const [bookmarks, config] = await Promise.all([readBookmarks(), loadConfig()]);
  return planRestore(backup, { bookmarks, config });
}

/** Находит (или создаёт) папку по пути из копии. Первый элемент — корневая папка браузера; не нашли — первая корневая. */
async function folderFinder() {
  const roots = (await api.bookmarks.getTree())[0]?.children ?? [];
  const cache = new Map();
  return async function folderFor(path) {
    const key = path.join('\u0000');
    if (cache.has(key)) return cache.get(key);
    const root = roots.find((r) => r.title === path[0]);
    let parent = root ?? roots[0];
    for (const title of root ? path.slice(1) : path) {
      const children = await api.bookmarks.getChildren(parent.id);
      parent = children.find((c) => !c.url && c.title === title) ?? await api.bookmarks.create({ parentId: parent.id, title });
    }
    cache.set(key, parent.id);
    return parent.id;
  };
}

/**
 * Восстановление. Сначала сохраняем текущее состояние как копию («перед восстановлением»), потом при addMissing
 * создаём недостающие закладки (существующие не удаляются и не двигаются), потом заменяем категории, правила и настройки.
 * Возвращает { created, failed, assigned }.
 */
export async function restoreBackup(backup, { addMissing = true } = {}) {
  await createBackup('before-restore');
  const before = await readBookmarks();
  const currentConfig = await loadConfig();
  let created = 0;
  let failed = 0;
  if (addMissing) {
    const { missing } = planRestore(backup, { bookmarks: before, config: currentConfig });
    const folderFor = await folderFinder();
    for (const b of missing) {
      try { await api.bookmarks.create({ parentId: await folderFor(b.path), title: b.title, url: b.url }); created += 1; } catch { failed += 1; }
    }
  }
  const after = created ? await readBookmarks() : before;
  const idsByUrl = new Map();
  for (const b of after) {
    const key = normalizeUrl(b.url);
    if (!idsByUrl.has(key)) idsByUrl.set(key, []);
    idsByUrl.get(key).push(b.id);
  }
  const next = buildRestoredConfig(backup, currentConfig, idsByUrl);
  await saveConfig(next);
  await saveLabels(buildRestoredLabels(backup, await loadLabels(), after));
  return { created, failed, assigned: Object.keys(next.assignments).length };
}

/* ---------- расписание ---------- */

export async function scheduleBackup(settings) {
  await api.alarms.clear(BACKUP_ALARM);
  if (settings?.enabled) api.alarms.create(BACKUP_ALARM, { delayInMinutes: 5, periodInMinutes: 60 });
}

/** Автокопия по расписанию. Возвращает true, если копия создана. Время запуска пишем и при сбое: повтор — через период. */
export async function runBackupIfDue(now = Date.now()) {
  const s = await loadBackupSettings();
  if (!backupDue(s, now)) return false;
  try {
    const r = await createBackup('auto', now);
    return r.created;
  } finally {
    await saveBackupSettings({ ...s, lastRun: now });
  }
}
