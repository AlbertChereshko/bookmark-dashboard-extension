// Страница «Аналитика»: посещения, учёт времени, неиспользуемые закладки.
import { clearTimeStats, loadKept, loadTimeStats, loadVisits, saveKept, scheduleTrack } from '../lib/analytics-run.js';
import { keepBookmark } from '../lib/analytics.js';
import { emptyStats } from '../lib/timestats.js';
import { hasPermission, requestPermission } from '../lib/history.js';

export function createAnalyticsPage({ state, render, showError, setSetting, settings, trashMany }) {
  /* ---------- аналитика ---------- */

  const an = () => state.an;
  const stillAnalytics = () => state.page === 'analytics';

  function anCtx() {
    return {
      config: state.config, bookmarks: state.bookmarks, period: an().period, visits: an().visits, kept: an().kept,
      time: an().time, timeOn: settings().trackTime, timePerm: an().timePerm, histPerm: an().histPerm, msg: an().msg,
      actions: { setPeriod, keep, grantHistory, setTrackTime, wipeTime, trash: (b) => trashMany([b]) },
    };
  }

  async function openAnalytics() {
    state.page = 'analytics';
    an().visits = null;
    render();
    try {
      an().msg = '';
      an().histPerm = await hasPermission('history');
      an().timePerm = await hasPermission('tabs');
      [an().kept, an().time] = await Promise.all([loadKept(), loadTimeStats()]);
      if (stillAnalytics()) render();
      if (an().histPerm) an().visits = await loadVisits(state.bookmarks);
    } catch (err) {
      an().msg = `Не удалось прочитать историю: ${err.message}`;
      an().visits = {};
    }
    if (stillAnalytics()) render();
  }

  function setPeriod(p) { an().period = p; render(); }

  async function keep(url) {
    an().kept = keepBookmark(an().kept, url);
    render();
    await saveKept(an().kept).catch(showError);
  }

  async function grantHistory() {
    if (await requestPermission('history')) { await openAnalytics(); return; }
    an().msg = 'Доступ к истории не выдан.';
    render();
  }

  async function setTrackTime(on) {
    if (on && !(await requestPermission('tabs'))) { an().msg = 'Доступ к вкладкам не выдан, учёт времени остался выключенным.'; render(); return; }
    await setSetting('trackTime', on);
    await scheduleTrack(state.config);
    an().timePerm = await hasPermission('tabs');
    an().time = await loadTimeStats();
    render();
  }

  async function wipeTime() {
    await clearTimeStats();
    an().time = emptyStats();
    render();
  }

  return { open: openAnalytics, ctx: anCtx };
}
