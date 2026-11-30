// Ввод-вывод уборки: корзина (storage.local, ключ trash), удаление и возврат закладок, проверка ссылок.
import { api } from './compat.js';
import { isCheckable, classifyStatus, trashEntry, addToTrash, cleanTrash, removeFromTrash, MAX_TRASH } from './cleanup.js';
import { categoryIdOf } from './dashboard.js';
import { INBOX_ID } from './schema.js';

const TRASH_KEY = 'trash';
const TIMEOUT_MS = 10_000;
const PARALLEL = 6;

export async function loadTrash() {
  const list = cleanTrash((await api.storage.local.get(TRASH_KEY))[TRASH_KEY]);
  return list;
}
const saveTrash = (list) => api.storage.local.set({ [TRASH_KEY]: list });

/** Убирает старше 30 дней; вызывается при открытии страницы «Уборка» и при запуске браузера (background.js). */
export async function purgeTrash() {
  const raw = (await api.storage.local.get(TRASH_KEY))[TRASH_KEY];
  const list = cleanTrash(raw);
  if (Array.isArray(raw) && list.length !== raw.length) await saveTrash(list);
  return list;
}

/**
 * Перемещает закладки в корзину: сначала запись в корзину, потом удаление в браузере (если запись не сохранилась,
 * ничего не удаляется). Не помещается в лимит корзины — отказ без удаления.
 * Возвращает { moved, failed, refused, trash }.
 */
export async function moveToTrash(bookmarks, config) {
  const current = await loadTrash();
  if (current.length + bookmarks.length > MAX_TRASH) return { moved: 0, failed: 0, refused: true, trash: current };
  const prepared = [];
  let failed = 0;
  for (const b of bookmarks) {
    try {
      const [node] = await api.bookmarks.get(b.id);
      prepared.push({ b, entry: trashEntry(b, { parentId: node?.parentId ?? null, index: node?.index ?? null, categoryId: categoryIdOf(b, config) }) });
    } catch {
      failed += 1;
    }
  }
  if (!prepared.length) return { moved: 0, failed, refused: false, trash: current };
  await saveTrash(addToTrash(current, prepared.map((p) => p.entry)));
  const lost = [];
  let moved = 0;
  for (const { b, entry } of prepared) {
    try { await api.bookmarks.remove(b.id); moved += 1; } catch { lost.push(entry.id); failed += 1; }
  }
  let trash = await loadTrash();
  if (lost.length) { trash = trash.filter((e) => !lost.includes(e.id)); await saveTrash(trash); }
  return { moved, failed, refused: false, trash };
}

/** Возвращает закладку: в прежнюю папку, а если её нет — в папку браузера по умолчанию. Возвращает новый id и категорию. */
export async function restoreFromTrash(entry) {
  let created;
  try {
    created = await api.bookmarks.create({ parentId: entry.parentId ?? undefined, index: entry.index ?? undefined, title: entry.title, url: entry.url });
  } catch {
    created = await api.bookmarks.create({ title: entry.title, url: entry.url });
  }
  await saveTrash(removeFromTrash(await loadTrash(), entry.id));
  return { newId: created.id, categoryId: entry.categoryId && entry.categoryId !== INBOX_ID ? entry.categoryId : null };
}

export async function eraseFromTrash(id) { const next = removeFromTrash(await loadTrash(), id); await saveTrash(next); return next; }
export async function emptyTrash() { await saveTrash([]); return []; }

/* ---------- проверка ссылок ---------- */

export const SITES_PERMISSION = { origins: ['<all_urls>'] };
export const hasSitesAccess = async () => { try { return await api.permissions.contains(SITES_PERMISSION); } catch { return false; } };
/** { ok, error }: причина нужна, чтобы не гадать, почему браузер не дал доступ. */
export async function requestSitesAccess() {
  try { return { ok: !!(await api.permissions.request(SITES_PERMISSION)), error: '' }; } catch (err) { return { ok: false, error: String(err?.message ?? err) }; }
}

/** Один адрес: 'ok' | 'broken' | 'unsure'. Cookie не отправляем, страницы не читаем. Сетевая ошибка проверяется дважды. */
async function checkOne(url, signal) {
  const ask = async (method) => {
    const res = await fetch(url, { method, redirect: 'follow', credentials: 'omit', cache: 'no-store', signal });
    res.body?.cancel?.().catch?.(() => {}); // тело не нужно, лишний трафик не тянем
    return res;
  };
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      let res = await ask('HEAD');
      if (res.status === 405 || res.status === 501 || res.status === 403) res = await ask('GET'); // часть сайтов не любит HEAD
      return classifyStatus(res.status);
    } catch {
      if (signal.aborted) return 'unsure';
    }
  }
  return 'broken'; // дважды не дошли до сайта: имя не найдено или соединение отвергнуто
}

/**
 * Проверяет закладки по очереди, по PARALLEL за раз. onProgress(сделано, всего), shouldStop() — отмена.
 * Возвращает { broken: [bookmark], unsure: число, checked: число, offline }.
 */
export async function checkLinks(bookmarks, { onProgress = () => {}, shouldStop = () => false } = {}) {
  const todo = bookmarks.filter((b) => isCheckable(b.url));
  const broken = [];
  let unsure = 0;
  let done = 0;
  let i = 0;
  const worker = async () => {
    while (i < todo.length && !shouldStop()) {
      const b = todo[i++];
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
      const res = await checkOne(b.url, ctl.signal);
      clearTimeout(timer);
      if (res === 'broken') broken.push(b); else if (res === 'unsure') unsure += 1;
      onProgress(++done, todo.length);
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  // Если «не открывается» больше половины адресов, дело, скорее всего, в сети (VPN, файрвол), а не в закладках.
  const suspicious = !offline && broken.length >= 5 && broken.length / Math.max(1, done) > 0.5;
  return { broken: offline || suspicious ? [] : broken, unsure, checked: done, total: todo.length, offline, suspicious, stopped: shouldStop() };
}
