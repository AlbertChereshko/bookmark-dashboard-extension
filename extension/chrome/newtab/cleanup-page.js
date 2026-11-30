// Страница «Уборка»: дубликаты, корзина, проверка ссылок. Подключается из newtab.js; deps — общее состояние и функции страницы.
import { MAX_TRASH, findDuplicates } from '../lib/cleanup.js';
import { checkLinks, emptyTrash, eraseFromTrash, hasSitesAccess, loadTrash, moveToTrash, purgeTrash, requestSitesAccess, restoreFromTrash } from '../lib/cleanup-run.js';
import { assignBookmark } from '../lib/dashboard.js';

export function createCleanupPage({ state, render, announce, commit, refreshBookmarks }) {
  /* ---------- уборка ---------- */

  const cl = () => state.cl;

  function clCtx() {
    return {
      config: state.config, bookmarks: state.bookmarks, dups: findDuplicates(state.bookmarks), trash: cl().trash, sites: cl().sites,
      check: cl().check, msg: cl().msg,
      actions: { trashMany, restore, erase, empty, runCheck, stopCheck, dismissBroken },
    };
  }

  async function openCleanup() {
    state.page = 'cleanup';
    render();
    try {
      cl().msg = '';
      [cl().trash, cl().sites] = await Promise.all([purgeTrash(), hasSitesAccess()]);
    } catch (err) {
      cl().msg = `Не удалось прочитать корзину: ${err.message}`;
    }
    if (state.page === 'cleanup') render();
  }

  async function trashMany(list) {
    if (cl().busy) return; // два быстрых нажатия не должны гоняться за корзиной
    cl().busy = true;
    try { await trashNow(list); } finally { cl().busy = false; }
  }

  async function trashNow(list) {
    cl().msg = '';
    const res = await moveToTrash(list, state.config);
    cl().trash = res.trash;
    if (res.refused) { cl().msg = `В корзине помещается не больше ${MAX_TRASH} закладок. Сначала очистите её или уберите меньше за раз: ничего не удалено.`; render(); return; }
    const gone = new Set(list.map((b) => b.id));
    cl().check.broken = cl().check.broken.filter((b) => !gone.has(b.id));
    if (res.failed) cl().msg = `Не удалось убрать закладок: ${res.failed}.`;
    announce(res.moved ? `В корзину перенесено: ${res.moved}` : '');
    await refreshBookmarks();
  }

  async function restore(entry) {
    try {
      const { newId, categoryId } = await restoreFromTrash(entry);
      if (categoryId) await commit(assignBookmark(state.config, newId, categoryId));
      cl().trash = await loadTrash();
      announce('Закладка возвращена');
    } catch (err) {
      cl().msg = `Не удалось вернуть закладку: ${err.message}`;
    }
    await refreshBookmarks();
  }


  async function erase(id) { cl().trash = await eraseFromTrash(id); render(); }
  async function empty() { cl().trash = await emptyTrash(); render(); }

  async function runCheck() {
    const c = cl().check;
    cl().msg = '';
    if (!cl().sites) {
      const res = await requestSitesAccess();
      if (!res.ok) {
        cl().msg = res.error
          ? `Браузер не принял запрос доступа к сайтам: ${res.error}. Если вы только что обновили расширение, перезагрузите его в chrome://extensions и откройте вкладку заново.`
          : 'Доступ к сайтам не выдан, проверка не запущена.';
        render();
        return;
      }
    }
    cl().sites = true;
    Object.assign(c, { running: true, stop: false, done: 0, total: 0, result: null, broken: [] });
    render();
    const result = await checkLinks(state.bookmarks, {
      shouldStop: () => c.stop,
      onProgress: (done, total) => { c.done = done; c.total = total; if (state.page === 'cleanup' && done % 5 === 0) render(); },
    });
    Object.assign(c, { running: false, result, broken: result.broken });
    if (state.page === 'cleanup') render();
  }
  function stopCheck() { cl().check.stop = true; }
  function dismissBroken(id) { cl().check.broken = cl().check.broken.filter((b) => b.id !== id); render(); }

  return { open: openCleanup, ctx: clCtx, trashMany };
}
