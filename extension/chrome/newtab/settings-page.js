// Действия страницы «Настройки»: копии, скачивание и открытие файла, восстановление с предпросмотром.
// deps: { render, isOpen(), askConfirm(opts), reload(), openStarter(), importFile(file) → текст ошибки или '' } — из newtab.js.
import { el } from './dom.js';
import { renderSettings } from './settings-view.js';
import { MAX_FILE_BYTES, fileName, validateBackup } from '../lib/backup.js';
import { htmlFileName } from '../lib/transfer.js';
import { buildHtmlExport } from '../lib/transfer-run.js';
import {
  createBackup, currentBackup, deleteVersion, loadBackupSettings, loadVersions, previewRestore, restoreBackup, saveBackupSettings, scheduleBackup,
} from '../lib/backup-run.js';
import { hasSiteAccess, requestSiteAccess, revokeSiteAccess } from '../lib/siteinfo-run.js';
import { loadLayoutAuto, saveLayoutAuto } from '../lib/layout-run.js';
import { describeAuthError, googleAuth } from '../lib/google-auth.js';
import { describeSyncError } from '../lib/drive.js';
import { clearSyncState, loadSyncState, setSyncEnabled, syncNow } from '../lib/sync-run.js';

const when = (ts) => new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });

export function createSettingsPage(deps) {
  const st = { versions: [], settings: { enabled: true, every: 'week', lastRun: 0 }, msg: '', ok: false, busy: false, siteAccess: false, layoutAuto: true, sync: { connected: false, enabled: true, syncing: false, busy: false, lastSyncAt: 0, lastMerge: null, error: null, redirectUrl: '' } };
  const say = (msg, ok = false) => { st.msg = msg; st.ok = ok; if (deps.isOpen()) deps.render(); };

  /** Скачивание файла: адрес blob создаётся на странице расширения, отдельных разрешений не нужно. */
  function saveFile(backup) { saveText(JSON.stringify(backup, null, 1), 'application/json', fileName(backup.createdAt)); }
  function saveText(text, type, name) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = el('a', { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  }

  /** Предпросмотр и подтверждение, затем восстановление. */
  async function restoreFrom(backup) {
    if (st.busy) return;
    const plan = await previewRestore(backup);
    const answer = await deps.askConfirm({
      title: `Восстановить копию от ${when(backup.createdAt)}?`,
      rows: [
        ['Закладок в копии', String(plan.total)],
        ['Из них нет в браузере', String(plan.missing.length)],
        ['Категорий / правил', `${plan.categories} / ${plan.rules}`],
        ['С назначенной категорией', String(plan.categorized)],
      ],
      warn: 'Категории, правила и настройки заменятся данными из копии. Перед этим текущее состояние сохранится как копия, его можно будет вернуть. Существующие закладки не удаляются и не двигаются. Учёт времени и предложения из истории не включаются и не выключаются.',
      option: plan.missing.length ? `Добавить недостающие закладки (${plan.missing.length})` : null,
      ok: 'Восстановить',
    });
    if (!answer.ok) return;
    st.busy = true;
    try {
      const r = await restoreBackup(backup, { addMissing: answer.checked });
      st.versions = await loadVersions();
      await deps.reload();
      say(`Восстановлено. Добавлено закладок: ${r.created}${r.failed ? `, не удалось: ${r.failed}` : ''}. Категорий назначено: ${r.assigned}. Прежнее состояние сохранено в списке копий.`, !r.failed);
    } catch (err) {
      say(`Восстановить не удалось: ${err.message}`);
    } finally { st.busy = false; }
  }

  const input = el('input', { type: 'file', accept: '.json,application/json', hidden: true });
  document.body.append(input);
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (file.size > MAX_FILE_BYTES) return say('Файл слишком большой для копии закладок.');
    let raw;
    try { raw = JSON.parse(await file.text()); } catch { return say('Файл не читается: это не JSON.'); }
    const v = validateBackup(raw);
    if (!v.ok) return say(v.error);
    if (v.skipped) say(`В файле пропущено записей без адреса: ${v.skipped}.`);
    await restoreFrom(v.backup).catch((err) => say(`Восстановить не удалось: ${err.message}`));
  });

  const importInput = el('input', { type: 'file', accept: '.html,.htm,.json,text/html,application/json', hidden: true });
  document.body.append(importInput);
  importInput.addEventListener('change', async () => {
    const file = importInput.files?.[0];
    importInput.value = '';
    if (!file) return;
    try { const err = await deps.importFile(file); if (err) say(err); } catch (err) { say(`Импорт не удался: ${err.message}`); }
  });

  /** Состояние входа и последней синхронизации: только локальные данные, без запросов к Google. */
  async function loadSync() {
    const sync = st.sync;
    try { sync.redirectUrl = googleAuth.redirectUrl(); } catch { sync.redirectUrl = ''; }
    sync.connected = (await googleAuth.status()).connected;
    const { enabled, lastSyncAt, lastMerge, error } = await loadSyncState();
    Object.assign(sync, { enabled, lastSyncAt, lastMerge, error });
  }
  async function runSync(manual) {
    const sync = st.sync;
    if (sync.syncing) return;
    sync.syncing = true;
    deps.render();
    try {
      const r = await syncNow();
      await loadSync();
      if (r.ok) { await deps.reload?.(); say(r.pulled ? 'Изменения из другого браузера применены.' : 'Синхронизировано.', true); } else if (manual) say(describeSyncError(r.code));
    } catch (err) { say(`Синхронизировать не удалось: ${err.message}`); } finally { sync.syncing = false; deps.render(); }
  }

  const actions = {
    async syncSignIn() {
      const sync = st.sync;
      if (sync.busy) return;
      sync.busy = true;
      deps.render();
      let ok = false;
      try { await googleAuth.signIn(); sync.connected = true; ok = true; say('Подключено к Google.', true); } catch (err) { say(describeAuthError(err), err.code === 'cancelled'); } finally { sync.busy = false; deps.render(); }
      if (ok) await runSync(true);
    },
    async syncSignOut() {
      try {
        await googleAuth.signOut();
        await clearSyncState();
        Object.assign(st.sync, { connected: false, enabled: true, lastSyncAt: 0, lastMerge: null, error: null });
        say('Вы вышли из Google в этом браузере. Данные на Диске остались.', true);
      } catch (err) { say(`Выйти не удалось: ${err.message}`); }
    },
    syncNow: () => runSync(true),
    async syncToggle(on) { st.sync.enabled = on; await setSyncEnabled(on); deps.render(); },
    syncShowCopy() { document.getElementById('st-bk-h')?.scrollIntoView({ behavior: 'smooth' }); },
    async syncCopyRedirect() {
      try { await navigator.clipboard.writeText(st.sync.redirectUrl); say('Адрес скопирован.', true); } catch { say('Скопировать не удалось: выделите адрес в поле и нажмите Ctrl+C.'); }
    },
    async setLayoutAuto(on) { st.layoutAuto = on; await saveLayoutAuto(on); deps.render(); },
    async grantAccess() {
      st.siteAccess = await requestSiteAccess();
      if (st.siteAccess) document.dispatchEvent(new Event('bd-site-access'));
      say(st.siteAccess ? 'Доступ к сайтам выдан.' : 'Доступ не выдан.', st.siteAccess);
    },
    async revokeAccess() {
      const a = await deps.askConfirm({ title: 'Отозвать доступ к сайтам?', warn: 'Подбор названий и описаний перестанет работать, пока вы снова не разрешите доступ. Закладки, подписи и описания останутся как есть.', ok: 'Отозвать' });
      if (!a.ok) return;
      st.siteAccess = !(await revokeSiteAccess());
      say(st.siteAccess ? 'Доступ отозвать не удалось: отзовите его в настройках расширения в браузере.' : 'Доступ к сайтам отозван.', !st.siteAccess);
    },
    importPick: () => importInput.click(),
    async exportHtml() {
      try { const r = await buildHtmlExport(); saveText(r.html, 'text/html', htmlFileName(Date.now())); say(`Файл HTML сохранён в папку загрузок: ${r.count} закладок.`, true); } catch (err) { say(`Экспорт не удался: ${err.message}`); }
    },
    async create() {
      if (st.busy) return;
      st.busy = true;
      try {
        const r = await createBackup('manual');
        st.versions = r.versions;
        say(`Копия создана: ${r.backup.bookmarks.length} закладок.`, true);
      } catch (err) { say(`Копию создать не удалось: ${err.message}`); } finally { st.busy = false; }
    },
    downloadNow: async () => { try { saveFile(await currentBackup()); say('Файл копии сохранён в папку загрузок.', true); } catch (err) { say(`Не удалось: ${err.message}`); } },
    download: (v) => { saveFile(v.data); say('Файл копии сохранён в папку загрузок.', true); },
    openFile: () => input.click(),
    starter: () => deps.openStarter(),
    restore: (v) => restoreFrom(v.data).catch((err) => say(`Восстановить не удалось: ${err.message}`)),
    async remove(id) { st.versions = await deleteVersion(id); say('Копия удалена.', true); },
    async setAuto(patch) {
      st.settings = await saveBackupSettings({ ...st.settings, ...patch });
      await scheduleBackup(st.settings);
      deps.render();
    },
  };

  return {
    view: () => renderSettings({ st, actions }),
    async open() {
      st.msg = '';
      st.siteAccess = await hasSiteAccess();
      st.layoutAuto = await loadLayoutAuto().catch(() => true);
      await loadSync().catch((err) => { st.msg = describeAuthError(err); });
      deps.render();
      try { [st.versions, st.settings] = await Promise.all([loadVersions(), loadBackupSettings()]); } catch (err) { st.msg = `Не удалось прочитать копии: ${err.message}`; }
      if (deps.isOpen()) deps.render();
    },
  };
}
