// Страница «Обслуживание»: очистка кэша и истории, вкладки, автоочистка.
import { EVERY_LABEL, RANGE_TEXT, WHAT_LABEL, allExtraTabs, duplicateTabs, inactiveTabs } from '../lib/maintenance.js';
import { clearData, closeTabs, deleteHistoryUrls, discardTabs, listTabs, loadSchedule, readHistoryRange, saveSchedule, scheduleMaintenance } from '../lib/maintenance-run.js';
import { hasPermission, requestPermission } from '../lib/history.js';

export function createMaintenancePage({ state, render, askConfirm, askConfirmEx }) {
  const mt = () => state.mt;
  const stillMaint = () => state.page === 'maintenance';
  const say = (msg, ok = false) => { mt().msg = msg; mt().ok = ok; if (stillMaint()) render(); };


  async function loadHistoryPreview() {
    const m = mt();
    if (!m.perm.history) return;
    try {
      m.hist = await readHistoryRange(m.range);
      const urls = new Set(m.hist.items.map((i) => i.url));
      m.histSel = new Set([...m.histSel].filter((u) => urls.has(u)));
    } catch (err) {
      m.hist = null;
      m.msg = `Не удалось прочитать историю: ${err.message}`; m.ok = false;
    }
  }

  async function loadTabsInfo() {
    const m = mt();
    if (!m.perm.tabs) return;
    try {
      m.tabs = await listTabs();
      m.idle = inactiveTabs(m.tabs);
      m.dups = duplicateTabs(m.tabs);
      m.tabSel = new Set(m.idle.slice(0, 12).map((t) => t.id)); // отмечаем только те, что видны в списке
    } catch (err) {
      m.msg = `Не удалось прочитать вкладки: ${err.message}`; m.ok = false;
    }
  }

  async function openMaintenance() {
    state.page = 'maintenance';
    const m = mt();
    m.msg = '';
    render();
    const [bd, hi, tb, schedule] = await Promise.all([hasPermission('browsingData'), hasPermission('history'), hasPermission('tabs'), loadSchedule()]);
    m.perm = { browsingData: bd, history: hi, tabs: tb };
    m.schedule = schedule;
    await Promise.all([loadHistoryPreview(), loadTabsInfo()]);
    if (stillMaint()) render();
  }


  const histTypeText = (sel) => [sel.cache && 'кэш', sel.history && 'история посещений', sel.downloads && 'история загрузок', sel.cookies && 'cookies и данные сайтов'].filter(Boolean);

  const mtActions = {
    async setRange(r) { mt().range = r; mt().histSel = new Set(); mt().histMore = false; await loadHistoryPreview(); if (stillMaint()) render(); },
    toggleType(id, v) { mt().sel = { ...mt().sel, [id]: v }; render(); },
    async previewHistory() {
      if (!mt().perm.history) {
        if (!(await requestPermission('history'))) return say('Доступ к истории не выдан, предпросмотр недоступен.');
        mt().perm.history = true;
      }
      await loadHistoryPreview();
      say('', true);
    },
    async clearNow() {
      const m = mt();
      if (m.busy) return;
      if (!m.perm.browsingData) { // запрос доступа должен идти прямо из нажатия
        if (!(await requestPermission('browsingData'))) return say('Доступ к очистке данных не выдан, ничего не удалено.');
        m.perm.browsingData = true;
      }
      const names = histTypeText(m.sel);
      const rows = names.map((n) => [n, n === 'история посещений' && m.hist ? `${m.hist.total}${m.hist.capped ? '+' : ''} записей` : RANGE_TEXT[m.range]]);
      const ok = await askConfirm({
        title: 'Очистить данные браузера?', rows, ok: 'Очистить',
        warn: m.sel.cookies
          ? 'Действие нельзя отменить. Вы выйдете из аккаунтов на сайтах. Закладки и пароли не затрагиваются.'
          : 'Действие нельзя отменить. Закладки и пароли не затрагиваются.',
      });
      if (!ok) return;
      m.busy = true;
      try {
        await clearData(m.range, m.sel);
        m.histSel = new Set();
        await loadHistoryPreview();
        say(`Готово: удалено ${names.join(', ')} ${RANGE_TEXT[m.range]}.`, true);
      } catch (err) {
        say(`Очистка не удалась: ${err.message}`);
      } finally { m.busy = false; }
    },
    toggleHist(url, v) { v ? mt().histSel.add(url) : mt().histSel.delete(url); render(); },
    moreHist() { mt().histMore = true; render(); },
    async deleteHist() {
      const m = mt();
      const urls = [...m.histSel];
      if (!urls.length || m.busy) return;
      const ok = await askConfirm({
        title: 'Удалить из истории?', rows: [['Страниц', String(urls.length)]], ok: 'Удалить',
        warn: 'Действие нельзя отменить. Адрес удаляется из истории целиком, закладки не затрагиваются.',
      });
      if (!ok) return;
      m.busy = true;
      try {
        const n = await deleteHistoryUrls(urls);
        m.histSel = new Set();
        await loadHistoryPreview();
        say(n === urls.length ? `Удалено из истории: ${n}.` : `Удалено ${n} из ${urls.length}, остальные не удалось.`, n === urls.length);
      } finally { m.busy = false; }
    },
    async allowTabs() {
      if (!(await requestPermission('tabs'))) return say('Доступ к вкладкам не выдан.');
      mt().perm.tabs = true;
      await loadTabsInfo();
      say('', true);
    },
    toggleTab(id, v) { v ? mt().tabSel.add(id) : mt().tabSel.delete(id); render(); },
    async discard() {
      const m = mt();
      if (m.busy) return;
      m.busy = true;
      try {
        const n = await discardTabs([...m.tabSel]);
        await loadTabsInfo();
        say(`Выгружено вкладок: ${n}. Они остались в строке вкладок и загрузятся при открытии.`, true);
      } finally { m.busy = false; }
    },
    async closeDups() {
      const m = mt();
      const extras = allExtraTabs(m.dups);
      if (!extras.length || m.busy) return;
      const ok = await askConfirm({
        title: 'Закрыть дубли вкладок?', rows: [['Будет закрыто', String(extras.length)], ['Адресов с дублями', String(m.dups.length)]], ok: 'Закрыть',
        warn: 'Несохранённые данные в закрытых вкладках пропадут. Остаётся активная или самая левая вкладка каждого адреса.',
      });
      if (!ok) return;
      m.busy = true;
      try {
        const n = await closeTabs(extras.map((t) => t.id));
        await loadTabsInfo();
        say(`Закрыто дублей: ${n}.`, true);
      } finally { m.busy = false; }
    },
    async setEnabled(on) {
      const m = mt();
      if (on) {
        if (!m.perm.browsingData) {
          if (!(await requestPermission('browsingData'))) return say('Доступ к очистке данных не выдан, автоочистка осталась выключенной.');
          m.perm.browsingData = true;
        }
        const ok = await askConfirm({
          title: 'Включить автоочистку?', ok: 'Включить',
          rows: [['Как часто', EVERY_LABEL[m.schedule.every]], ['Что чистить', WHAT_LABEL[m.schedule.what]]],
          warn: 'Браузер будет удалять эти данные сам, без вопросов и без возврата. Закладки не затрагиваются.',
        });
        if (!ok) return render();
      }
      m.schedule = await saveSchedule({ ...m.schedule, enabled: on, lastRun: on ? Date.now() : m.schedule.lastRun, lastError: '' });
      await scheduleMaintenance(m.schedule);
      say(on ? 'Автоочистка включена.' : 'Автоочистка выключена.', true);
    },
    async setSchedule(patch) {
      const m = mt();
      m.schedule = await saveSchedule({ ...m.schedule, ...patch });
      render();
    },
  };

  return { open: openMaintenance, actions: mtActions };
}
