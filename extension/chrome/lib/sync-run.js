// Синхронизация категорий, правил и настроек через Google Диск (этап 15г): состояние, запуск, расписание.
import { api } from './compat.js';
import { readBookmarks } from './bookmarks.js';
import { loadConfig, saveConfig } from './storage.js';
import { createBackup } from './backup-run.js';
import { googleAuth } from './google-auth.js';
import { createDrive } from './drive.js';
import { reconcileUrlAssignments } from './url-assign.js';
import { applyRecords, applyRemoteUrls, buildDoc, dedupeCategories, envelopeTime, flatten, mergeRecords, parseDoc, patchDoc } from './sync-merge.js';

const KEY = 'syncState'; // storage.local: { enabled, base, lastSyncAt, lastMerge, error }
export const SYNC_PUSH_ALARM = 'sync-push';
export const SYNC_PULL_ALARM = 'sync-pull';
const PUSH_DELAY_MIN = 1; // отправка через минуту после изменений
const RETRY_MIN = 5; // повтор после сбоя сети
const PULL_EVERY_MIN = 60; // как часто подтягиваем изменения из другого браузера

const DEFAULT = { enabled: true, base: null, lastSyncAt: 0, lastMerge: null, error: null };

export async function loadSyncState() {
  const s = (await api.storage.local.get(KEY))[KEY];
  return { ...DEFAULT, ...(s && typeof s === 'object' ? s : {}) };
}
const saveSyncState = (s) => api.storage.local.set({ [KEY]: s });
export const clearSyncState = () => api.storage.local.remove(KEY);
export async function setSyncEnabled(on) { const s = await loadSyncState(); await saveSyncState({ ...s, enabled: !!on }); }

async function localUpdatedAt() {
  const env = (await api.storage.local.get('config')).config;
  return envelopeTime(env);
}

let running = null;

/**
 * Одна синхронизация: читает файл с Диска, сливает, сохраняет здесь (копия перед этим) и отправляет на Диск, если есть что.
 * Ошибки не бросает: запоминает код в состоянии и возвращает { ok: false, code }.
 * Успех: { ok: true, pulled, pushed, merged } (merged — число записей, изменённых в обоих браузерах).
 */
export function syncNow(now = Date.now()) {
  running ??= run(now).finally(() => { running = null; });
  return running;
}

async function run(now) {
  const state = await loadSyncState();
  try {
    const token = await googleAuth.getToken();
    const drive = createDrive(token);
    const fileId = await drive.find();
    const remote = fileId ? parseDoc(await drive.read(fileId)) : {};
    const bookmarks = await readBookmarks();
    const loaded = await loadConfig();
    const local = reconcileUrlAssignments(loaded, bookmarks).config;
    const m = mergeRecords({ local: flatten(local), base: state.base, remote, localTime: await localUpdatedAt(), now });
    let next = applyRemoteUrls(applyRecords(local, m.values), bookmarks, m.remoteWon);
    next = dedupeCategories(reconcileUrlAssignments(next, bookmarks).config);
    const patched = patchDoc(m.doc, flatten(next), now); // слитые дубли уходят надгробиями, изменённые правила и адреса — новыми значениями
    const pulled = m.remoteWon.length;
    let lastMerge = state.lastMerge;
    if (JSON.stringify(next) !== JSON.stringify(loaded)) {
      // копия перед любым изменением локального конфига; гонка со второй вкладкой возможна (etag у файла не используем): побеждает последняя запись
      const { versions } = await createBackup('before-sync', now);
      const backupId = versions[0]?.id ?? null;
      await saveConfig(next);
      if (m.conflicts) lastMerge = { at: now, backupId, count: m.conflicts };
    }
    // после слияния файл и локальные данные должны совпасть: то, что убрала очистка ссылок, уходит надгробием при следующем запуске
    const changedKeys = new Set([...m.changedRemote, ...patched]);
    const pushed = changedKeys.size > 0 || !fileId;
    if (pushed) await drive.write(fileId, buildDoc(m.doc, now));
    await saveSyncState({ ...state, base: flatten(next), lastSyncAt: now, lastMerge, error: null });
    return { ok: true, pulled, pushed: pushed ? changedKeys.size : 0, merged: m.conflicts };
  } catch (err) {
    const raw = err?.code;
    const code = raw === 'network' ? 'busy' : raw === 'cancelled' || raw === 'denied' ? 'login-required'
      : ['login-required', 'busy', 'quota', 'bad-file', 'newer-format'].includes(raw) ? raw : 'failed';
    await saveSyncState({ ...state, error: { code, at: now } }).catch(() => {});
    return { ok: false, code };
  }
}

/** Автоматический запуск (по будильнику или при старте): только если вход был и автосинхронизация включена. */
export async function runSyncAuto() {
  const [state, auth] = await Promise.all([loadSyncState(), googleAuth.status()]);
  if (!auth.connected || !state.enabled) return null;
  const r = await syncNow();
  if (!r.ok && r.code === 'busy') await scheduleSyncPush(RETRY_MIN);
  return r;
}

/** Отправка через минуту после изменений: повторный вызов сдвигает срок. */
export async function scheduleSyncPush(minutes = PUSH_DELAY_MIN) {
  const [state, auth] = await Promise.all([loadSyncState(), googleAuth.status()]);
  if (auth.connected && state.enabled) api.alarms.create(SYNC_PUSH_ALARM, { delayInMinutes: minutes });
}
export const scheduleSyncPull = () => api.alarms.create(SYNC_PULL_ALARM, { delayInMinutes: PULL_EVERY_MIN, periodInMinutes: PULL_EVERY_MIN });

export const WATCH_KEYS = ['config', 'assignments', 'urlAssignments'];
