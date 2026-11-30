import { api } from './lib/compat.js';
import { loadConfig, saveConfig } from './lib/storage.js';
import { TRACK_ALARM, scheduleTrack, trackTick } from './lib/analytics-run.js';
import { purgeTrash } from './lib/cleanup-run.js';
import { BACKUP_ALARM, loadBackupSettings, runBackupIfDue, scheduleBackup } from './lib/backup-run.js';
import { MAINT_ALARM, loadSchedule, runMaintenanceIfDue, scheduleMaintenance } from './lib/maintenance-run.js';
import { SYNC_PULL_ALARM, SYNC_PUSH_ALARM, WATCH_KEYS, runSyncAuto, scheduleSyncPull, scheduleSyncPush } from './lib/sync-run.js';
import { SUGGEST_ALARM, loadSuggestState, runIfDue, runSuggestions, scheduleSuggest, updateBadge } from './lib/suggest-run.js';

// При установке и обновлении приводим конфиг к актуальной схеме и ставим расписание.
api.runtime.onInstalled.addListener(async () => {
  const config = await loadConfig();
  await saveConfig(config);
  await scheduleSuggest(config);
  await scheduleTrack(config);
  await scheduleMaintenance(await loadSchedule());
  await scheduleBackup(await loadBackupSettings());
  await scheduleSyncPull();
});

// Фоновый скрипт Chrome засыпает: всё делаем по событиям.
api.runtime.onStartup.addListener(async () => {
  const config = await loadConfig();
  await scheduleSuggest(config);
  await scheduleTrack(config);
  await purgeTrash().catch(() => {});
  await scheduleMaintenance(await loadSchedule());
  await runMaintenanceIfDue();
  await scheduleBackup(await loadBackupSettings());
  await runBackupIfDue().catch(() => {});
  await updateBadge(await loadSuggestState());
  await runIfDue();
  await scheduleSyncPull();
  await runSyncAuto().catch(() => {});
});
api.alarms.onAlarm.addListener((a) => {
  if (a.name === SUGGEST_ALARM) runSuggestions().catch(() => {});
  if (a.name === TRACK_ALARM) trackTick().catch(() => {});
  if (a.name === BACKUP_ALARM) runBackupIfDue().catch(() => {});
  if (a.name === MAINT_ALARM) runMaintenanceIfDue().catch(() => {});
  if (a.name === SYNC_PUSH_ALARM || a.name === SYNC_PULL_ALARM) runSyncAuto().catch(() => {});
});
// Нажатие на системное уведомление открывает новую вкладку со страницей предложений.
api.notifications?.onClicked?.addListener(() => api.tabs.create({}));
// Изменения категорий и настроек уходят на Диск через минуту (повторная правка сдвигает срок).
api.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && WATCH_KEYS.some((k) => k in changes)) scheduleSyncPush().catch(() => {});
});
