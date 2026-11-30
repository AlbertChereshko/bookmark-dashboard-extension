import { api } from './compat.js';
import { migrate } from './schema.js';
import { joinConfig, pickNewest, splitConfig } from './storage-merge.js';

const KEY = 'config';
const ASSIGN_KEY = 'assignments';
const URL_KEY = 'urlAssignments';

// В Firefox sync может быть выключен — тогда остаётся только local.
const syncArea = () => api.storage.sync ?? null;

async function readOr(area, key) {
  try {
    return (await area.get(key))[key];
  } catch {
    return undefined;
  }
}

export async function loadConfig() {
  const local = api.storage.local;
  const [fromSync, fromLocal, assignments, urlAssignments] = await Promise.all([
    syncArea() ? readOr(syncArea(), KEY) : undefined,
    readOr(local, KEY),
    readOr(local, ASSIGN_KEY),
    readOr(local, URL_KEY),
  ]);
  const newest = pickNewest(fromSync, fromLocal);
  return migrate(newest || assignments ? joinConfig(newest, assignments, urlAssignments) : undefined);
}

export async function saveConfig(config) {
  const [rest, assignments, urlAssignments] = splitConfig(config);
  const envelope = { config: rest, updatedAt: Date.now() };
  // local — основное хранилище и зеркало; ошибка здесь — настоящая ошибка записи
  await api.storage.local.set({ [KEY]: envelope, [ASSIGN_KEY]: assignments, [URL_KEY]: urlAssignments });
  try {
    await syncArea()?.set({ [KEY]: envelope });
  } catch {
    // квота sync превышена или он недоступен: копия в local уже записана
  }
}
