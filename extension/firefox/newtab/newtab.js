import { api } from '../lib/compat.js';
import { el } from './dom.js';
import { applyFavicon, fav, plural, setFaviconCache } from './common.js';
import { isFirefox } from '../lib/compat.js';
import { fillFavicons, loadFaviconCache } from '../lib/favicons-run.js';
import { createInboxDialogs } from './inbox-dialogs.js';
import { createSuggestPanel } from './suggest-panel.js';
import { renderAnalytics } from './analytics-view.js';
import { emptyStats } from '../lib/timestats.js';
import { renderCleanup } from './cleanup-view.js';
import { needsStarter, planStarter } from '../lib/starter.js';
import { createSettingsPage } from './settings-page.js';
import { renderMaintenance } from './maintenance-view.js';
import { normalizeSchedule } from '../lib/maintenance.js';
import { readBookmarks } from '../lib/bookmarks.js';
import { planEdit, saveBookmarkEdit } from '../lib/bookmark-edit.js';
import { fullTitleOf, labelOf, loadLabels, reconcileLabels, saveLabels } from '../lib/labels.js';
import { autoLabel, noteOf, prettyUrl, reconcileNotes, MAX_NOTE } from '../lib/siteinfo.js';
import { hasSiteAccess, loadNotes, saveNotes } from '../lib/siteinfo-run.js';
import { createSiteInfoDialog } from './siteinfo-dialog.js';
import { createLayoutDialog } from './layout-dialog.js';
import { createDeleteFlow } from './delete-flow.js';
import { createCleanupPage } from './cleanup-page.js';
import { createAnalyticsPage } from './analytics-page.js';
import { createMaintenancePage } from './maintenance-page.js';
import { migrateLayout, syncLayout } from '../lib/layout-run.js';
import { createImportDialog } from './import-dialog.js';
import { createBackup, loadVersions } from '../lib/backup-run.js';
import { loadConfig, saveConfig } from '../lib/storage.js';
import { buildUrlAssignments, reconcileUrlAssignments } from '../lib/url-assign.js';
import { INBOX_ID } from '../lib/schema.js';
import { loadSuggestState } from '../lib/suggest-run.js';
import { addRule, planInbox, removeRule } from '../lib/autocat.js';
import { CATEGORY_COLORS, addCategory, assignBookmark, categoryIdOf, deleteCategory, groupBookmarks, hostOf, moveCategory, sortedCategories, updateCategory } from '../lib/dashboard.js';

const PREVIEW = 8; // плиток в карточке до нажатия «Ещё»
const THEMES = ['auto', 'light', 'dark'];
const THEME_LABEL = { auto: 'Тема: как в системе', light: 'Тема: светлая', dark: 'Тема: тёмная' };
const THEME_ICON = { auto: '◐', light: '☀', dark: '☾' };

const $ = (id) => document.getElementById(id);
const view = $('view');
$('theme').textContent = THEME_ICON.auto;
const VIEWS = { tiles: 'Плитки', list: 'Список', table: 'Таблица' };
const savedView = (() => { try { return localStorage.getItem('bd-view'); } catch { return null; } })();
const state = { bookmarks: [], labels: {}, notes: {}, view: savedView in VIEWS ? savedView : 'tiles', cols: 0, config: null, query: '', filter: 'all', expanded: new Set(), editing: null, sug: null, sugOpen: false, sugMsg: '',
  page: 'home',
  mt: { range: 'week', sel: { cache: true, history: false, downloads: false, cookies: false }, perm: { browsingData: false, history: false, tabs: false },
    hist: null, histSel: new Set(), histMore: false, tabs: [], idle: [], dups: [], tabSel: new Set(), schedule: normalizeSchedule(), msg: '', ok: false, busy: false },
  cl: { trash: [], sites: false, msg: '', check: { running: false, stop: false, done: 0, total: 0, result: null, broken: [] } }, an: { period: 30, visits: null, kept: {}, time: emptyStats(), timePerm: false, histPerm: true, msg: '' } };

/* ---------- данные ---------- */

/** Подписи закладок сводятся с браузером: переименование в самом браузере становится новой подписью. */
const siteDialog = createSiteInfoDialog({
  getLabels: () => state.labels, setLabels: (l) => { state.labels = l; }, getNotes: () => state.notes, setNotes: (n) => { state.notes = n; },
  busy: (on) => { editBusy = on; }, say: (m) => announce(m),
  done: async () => { state.bookmarks = await readBookmarks(); render(); },
  deps: { loadVersions, createBackup, saveLabels },
});
const layoutDialog = createLayoutDialog({
  getConfig: () => state.config, busy: (on) => { editBusy = on; }, say: (m) => announce(m),
  done: async () => { state.bookmarks = await readBookmarks(); render(); },
});
const importDialog = createImportDialog({
  busy: (on) => { editBusy = on; }, say: (m) => announce(m),
  done: async () => { await load(); },
});
$('layout-open').addEventListener('click', () => layoutDialog.open());
let editBusy = false; // пока правка записывается, подписи с браузером не сводим
async function refreshLabels() {
  if (editBusy) return;
  const r = reconcileLabels(state.bookmarks, await loadLabels());
  if (r.changed) await saveLabels(r.labels);
  state.labels = r.labels;
  const n = reconcileNotes(state.bookmarks, await loadNotes());
  if (n.changed) await saveNotes(n.notes);
  state.notes = n.notes;
}

// Firefox: значки сайтов догружаются в фоне, один раз за открытие страницы (и после выдачи доступа в настройках)
let iconsRunning = false;
async function fillIcons() {
  if (!isFirefox || iconsRunning || !(await hasSiteAccess())) return;
  iconsRunning = true;
  try { await fillFavicons(state.bookmarks, await loadFaviconCache(), applyFavicon); } catch { /* значки не критичны */ } finally { iconsRunning = false; }
}
document.addEventListener('bd-site-access', fillIcons);

async function load() {
  view.replaceChildren(...Array.from({ length: 4 }, () => el('div', { class: 'skeleton' })).map((s) => s));
  view.className = 'grid';
  try {
    const [bookmarks, config, sug] = await Promise.all([readBookmarks(), loadConfig(), loadSuggestState()]);
    if (isFirefox) setFaviconCache(await loadFaviconCache().catch(() => ({})));
    state.bookmarks = bookmarks;
    await refreshLabels();
    // назначения по адресу (из другого браузера) → закладкам без категории; проекция по адресу обновляется
    const rec = reconcileUrlAssignments(config, bookmarks);
    if (rec.changed) await saveConfig(rec.config);
    state.config = rec.config;
    state.sug = sug;
    applyTheme();
    render();
    fillIcons();
  } catch (err) {
    showError(err);
  }
}

async function commit(given) {
  const prev = state.config;
  // только пересборка проекции: подставлять назначения нельзя, иначе «во Входящие» откатится
  const nextConfig = { ...given, urlAssignments: buildUrlAssignments(given, state.bookmarks) };
  state.config = nextConfig;
  render();
  try {
    await saveConfig(nextConfig);
  } catch (err) {
    showError(err);
    return;
  }
  // папки и закладки в браузере подтягиваются за категориями (если раскладка делалась и автообновление включено)
  syncLayout(prev, nextConfig).then((n) => { if (n) scheduleReload(); }).catch(() => {});
}

let reloadTimer;
function scheduleReload() {
  clearTimeout(reloadTimer);
  reloadTimer = setTimeout(async () => {
    try {
      [state.bookmarks, state.config, state.sug] = await Promise.all([readBookmarks(), loadConfig(), loadSuggestState()]);
      await refreshLabels();
      applyTheme();
      render();
    } catch (err) {
      showError(err);
    }
  }, 250);
}

/* ---------- тема ---------- */

function applyTheme() {
  const t = THEMES.includes(state.config?.settings.theme) ? state.config.settings.theme : 'auto';
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.dataset.theme = t;
  const btn = $('theme');
  btn.textContent = THEME_ICON[t];
  btn.title = btn.ariaLabel = THEME_LABEL[t];
}

$('theme').addEventListener('click', () => {
  if (!state.config) return;
  const cur = THEMES.indexOf(state.config.settings.theme);
  const next = THEMES[(cur + 1) % THEMES.length];
  const cfg = structuredClone(state.config);
  cfg.settings.theme = next;
  state.config = cfg;
  applyTheme();
  saveConfig(cfg).catch(showError);
});

/* ---------- отрисовка ---------- */

// Маленький регион для скринридера: читается только итог поиска, а не вся перерисовка.
function announce(text) {
  const live = $('live');
  if (live.textContent !== text) live.textContent = text;
}

const inbox = createInboxDialogs({ state, commit, announce, showError });
const sug = createSuggestPanel({ state, commit, announce, showError });

function renderBanner() {
  const topics = needsStarter(state.config) ? planStarter(state.bookmarks, state.config).length : 0;
  if (topics) {
    $('banner').replaceChildren(el('div', { class: 'banner' },
      el('p', {}, `Своих категорий пока нет. Среди закладок нашли ${topics} тем, по которым можно их создать.`),
      el('button', { type: 'button', class: 'btn btn-primary', onclick: () => inbox.openStarter() }, 'Подобрать…')));
    return;
  }
  const n = planInbox(state.bookmarks, state.config).length;
  if (!n) { $('banner').replaceChildren(); return; }
  $('banner').replaceChildren(el('div', { class: 'banner' },
    el('p', {}, `Во «Входящих» ${plural(n)} можно разложить по правилам.`),
    el('button', { type: 'button', class: 'btn btn-primary', onclick: () => inbox.openReview() }, 'Разобрать…')));
}


function render() {
  const { config } = state;
  if (state.page !== 'home' && deleteFlow.cat) deleteFlow.stop(false); // режим выбора живёт только на главной
  renderNav();
  renderBanner();
  sug.renderBell();
  view.className = '';
  renderViewSwitch();
  $('nav-analytics').classList.toggle('is-active', state.page === 'analytics');
  $('nav-analytics').setAttribute('aria-current', state.page === 'analytics' ? 'page' : 'false');
  $('nav-cleanup').classList.toggle('is-active', state.page === 'cleanup');
  $('nav-cleanup').setAttribute('aria-current', state.page === 'cleanup' ? 'page' : 'false');
  $('nav-maint').classList.toggle('is-active', state.page === 'maintenance');
  $('nav-maint').setAttribute('aria-current', state.page === 'maintenance' ? 'page' : 'false');
  $('nav-settings').classList.toggle('is-active', state.page === 'settings');
  $('nav-settings').setAttribute('aria-current', state.page === 'settings' ? 'page' : 'false');
  if (state.page === 'settings') {
    $('banner').replaceChildren();
    announce('');
    view.replaceChildren(settingsPage.view());
    return;
  }
  if (state.page === 'maintenance') {
    $('banner').replaceChildren();
    announce('');
    view.replaceChildren(renderMaintenance({ m: state.mt, actions: maintPage.actions }));
    return;
  }
  if (state.page === 'cleanup') {
    $('banner').replaceChildren();
    announce('');
    view.replaceChildren(renderCleanup(cleanupPage.ctx()));
    return;
  }
  if (state.page === 'analytics') {
    $('banner').replaceChildren();
    announce('');
    view.replaceChildren(renderAnalytics(analyticsPage.ctx()));
    return;
  }
  if (state.bookmarks.length === 0) {
    view.replaceChildren(el('section', { class: 'state' },
      el('h1', {}, 'Закладок пока нет'),
      el('p', {}, 'Добавьте закладку в браузере (Ctrl+D), и она появится здесь, во «Входящих».')));
    return;
  }
  let groups = groupBookmarks(state.bookmarks, config, state.query, (b) => `${labelOf(b, state.labels)} ${fullTitleOf(b, state.labels)} ${noteOf(b, state.notes)}`);
  if (state.filter !== 'all' && !state.query.trim()) groups = groups.filter((g) => g.category.id === state.filter);
  if (groups.length === 0 && state.filter !== 'all' && !state.query.trim()) {
    const cat = config.categories.find((c) => c.id === state.filter);
    view.replaceChildren(el('section', { class: 'state' }, el('h1', {}, cat ? `В «${cat.name}» пусто` : 'Здесь пусто'),
      el('p', {}, 'Перетащите закладки на эту категорию в боковой панели или переместите их через меню «⋯» на плитке.')));
    announce('');
    return;
  }
  if (groups.length === 0) {
    announce('Ничего не найдено');
    view.replaceChildren(el('section', { class: 'state' }, el('h1', {}, 'Ничего не найдено'),
      el('p', {}, 'Попробуйте другие слова или очистите поиск (Esc).')));
    return;
  }
  announce(state.query.trim() ? `Найдено закладок: ${groups.reduce((n, g) => n + g.items.length, 0)}` : '');
  const wide = state.filter !== 'all' && !state.query.trim();
  const n = colsFor(wide);
  state.cols = n;
  const cols = Array.from({ length: n }, () => ({ h: 0, cards: [] }));
  for (const g of groups) { // каждая следующая карточка — в самую короткую колонку: отступы без дыр
    const col = cols.reduce((a, b) => (b.h < a.h ? b : a));
    col.cards.push(renderCard(g, wide));
    col.h += estimateHeight(g.items.length, g.category.id, wide);
  }
  view.replaceChildren(el('div', { class: 'masonry', style: `--cols:${n}` }, cols.map((c) => el('div', { class: 'mcol' }, c.cards))));
}

/** Сколько колонок карточек помещается: на странице одной категории и в «Списке»/«Таблице» — одна, во всю ширину. */
function colsFor(wide) {
  if (wide || state.view !== 'tiles') return 1;
  return Math.max(1, Math.min(4, Math.floor((view.clientWidth + 16) / (420 + 16))));
}
function estimateHeight(count, id, wide) {
  const shown = wide || state.query.trim() || state.expanded.has(id) ? count : Math.min(count, PREVIEW);
  const body = state.view === 'tiles' ? Math.ceil(shown / (wide ? 8 : 4)) * 100 : shown * 56 + (state.view === 'table' ? 36 : 0);
  return 56 + body;
}
let resizeTimer;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => { if (state.page === 'home' && state.config && colsFor(state.filter !== 'all' && !state.query.trim()) !== state.cols) render(); }, 150);
});

function renderViewSwitch() {
  $('view-switch').replaceChildren(...Object.entries(VIEWS).map(([id, label]) => el('button', {
    type: 'button', class: `view-btn${state.view === id ? ' is-active' : ''}`, 'aria-pressed': String(state.view === id),
    onclick: () => { state.view = id; try { localStorage.setItem('bd-view', id); } catch { /* не критично */ } render(); },
  }, label)));
  $('view-switch').hidden = state.page !== 'home';
  $('layout-open').hidden = state.page !== 'home';
}

function renderNav() {
  const { config } = state;
  const counts = new Map();
  for (const b of state.bookmarks) {
    const id = categoryIdOf(b, config);
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  const item = (id, label, count, color) => el('button', {
    type: 'button',
    class: `nav-item${state.page === 'home' && state.filter === id ? ' is-active' : ''}`,
    'aria-current': state.page === 'home' && state.filter === id ? 'true' : undefined,
    'data-cat': id === 'all' ? undefined : id,
    onclick: () => { state.page = 'home'; state.filter = id; state.query = ''; $('q').value = ''; render(); },
    ondragover: id === 'all' ? undefined : (e) => dropOver(e, e.currentTarget),
    ondragleave: (e) => e.currentTarget.classList.remove('drop-target'),
    ondrop: id === 'all' ? undefined : (e) => dropOn(e, id),
  }, color ? el('span', { class: 'dot', style: `background:${color}` }) : null, el('span', {}, label),
  el('span', { class: 'count' }, String(count)));

  const cats = sortedCategories(config);
  $('nav').replaceChildren(
    item('all', 'Все закладки', state.bookmarks.length),
    ...cats.filter((c) => c.id === INBOX_ID).map((c) => item(c.id, c.name, counts.get(c.id) ?? 0)),
    el('div', { class: 'nav-title' }, 'Категории'),
    ...cats.filter((c) => c.id !== INBOX_ID).map((c) => item(c.id, c.name, counts.get(c.id) ?? 0, c.color)),
    el('button', { type: 'button', class: 'nav-item', onclick: () => openEdit(null) }, el('span', {}, '+'), el('span', {}, 'Новая категория')),
  );
}

function renderCard({ category, items }, wide = false) {
  const searching = Boolean(state.query.trim());
  const open = searching || state.expanded.has(category.id) || state.filter === category.id;
  const shown = open ? items : items.slice(0, PREVIEW);
  const card = el('section', { class: `card${wide ? ' wide' : ''}`, 'data-cat': category.id, 'aria-label': category.name,
    ondragover: (e) => dropOver(e, card),
    ondragleave: () => card.classList.remove('drop-target'),
    ondrop: (e) => dropOn(e, category.id),
  },
  el('div', { class: 'card-head' },
    category.id === INBOX_ID ? null : el('button', {
      type: 'button', class: 'grip', draggable: 'true', title: 'Перетащите, чтобы изменить порядок', 'aria-label': `Переместить категорию «${category.name}»`,
      ondragstart: (e) => { e.dataTransfer.setData('application/x-bd-cat', category.id); e.dataTransfer.effectAllowed = 'move'; card.classList.add('is-dragging'); },
      ondragend: () => card.classList.remove('is-dragging'),
    }, '⋮⋮'),
    el('span', { class: 'dot', style: `background:${category.color}` }),
    el('h2', {}, category.name),
    el('span', { class: 'count' }, String(items.length)),
    items.length > PREVIEW && !searching && state.filter !== category.id
      ? el('button', { type: 'button', class: 'link-btn', onclick: () => { state.expanded.has(category.id) ? state.expanded.delete(category.id) : state.expanded.add(category.id); render(); } },
        state.expanded.has(category.id) ? 'Свернуть' : 'Ещё')
      : null,
    state.view !== 'tiles' ? el('button', { type: 'button', class: 'link-btn si-open', style: 'margin-left:auto', onclick: () => siteDialog.open(items) }, '✨ Подобрать названия и описания') : null,
    deleteFlow.cat === category.id
      ? [el('button', { type: 'button', class: 'link-btn', onclick: () => deleteFlow.selectAll(items) }, deleteFlow.count() === items.length ? 'Снять все' : 'Выбрать все'),
        el('button', { type: 'button', class: 'btn', onclick: () => deleteFlow.stop() }, 'Готово')]
      : [items.length ? el('button', { type: 'button', class: 'link-btn', title: 'Отметить закладки, чтобы переместить или удалить сразу несколько', onclick: () => deleteFlow.start(category.id) }, 'Выбрать') : null,
        category.id === INBOX_ID ? null : el('button', { type: 'button', class: 'link-btn', onclick: () => openEdit(category.id) }, 'Изменить')],
  ));
  if (shown.length === 0) {
    card.append(el('p', { class: 'empty-note' }, 'Пусто. Перетащите сюда закладки или переместите через меню плитки.'));
  } else {
    if (state.view === 'tiles') card.append(el('div', { class: 'tiles' }, shown.map(renderTile)));
    else card.append(el('div', { class: `rows${state.view === 'table' ? ' is-table' : ''}`, role: 'list' },
      state.view === 'table' ? el('div', { class: 'row row-head', 'aria-hidden': 'true' }, el('span'), el('span', {}, 'Подпись'), el('span', {}, 'Название'), el('span', {}, 'Описание'), el('span')) : null,
      shown.map(renderRow)));
  }
  return card;
}

const menuBtn = (b, cls) => el('button', { type: 'button', class: cls, title: 'Действия с закладкой', 'aria-label': `Действия с закладкой «${b.title}»`, 'aria-haspopup': 'menu', onclick: (e) => openTileMenu(b, e.currentTarget) }, '⋯');
const dragTile = (b, wrap) => ({
  draggable: 'true',
  ondragstart: (e) => { e.dataTransfer.setData('application/x-bd-tile', b.id); e.dataTransfer.effectAllowed = 'move'; wrap.classList.add('is-dragging'); },
  ondragend: () => wrap.classList.remove('is-dragging'),
});
const shortUrl = prettyUrl;

/** Строка «Списка» (название и адрес целиком, справа подпись) или «Таблицы» (отдельные столбцы). */
function renderRow(b) {
  const full = fullTitleOf(b, state.labels);
  const label = labelOf(b, state.labels);
  const auto = label ? '' : autoLabel(full, b.url); // подпись по умолчанию: не пишется в браузер, пока вы её не примете
  const autoTip = 'Подпись по умолчанию, из названия сайта. Чтобы задать свою, выберите «Изменить».';
  const note = noteOf(b, state.notes);
  const table = state.view === 'table';
  const wrap = el('div', { class: 'row-wrap', role: 'listitem' });
  Object.assign(wrap, dragTile(b, wrap));
  const link = el('a', { class: 'row', href: b.url, title: `${full}\n${b.url}`, draggable: 'false' }, fav(b),
    table
      ? [el('span', { class: `cell cell-label${auto ? ' is-auto' : ''}`, title: auto ? autoTip : undefined }, auto ? el('span', { class: 'visually-hidden' }, 'Подпись по умолчанию: ') : null, label || auto || '—'), el('span', { class: 'cell cell-title' }, full), el('span', { class: `cell ${note ? 'cell-note' : 'cell-url'}` }, note || shortUrl(b.url))]
      : [el('span', { class: 'row-text' }, el('span', { class: 'row-title' }, full), el('span', { class: note ? 'row-note' : 'row-url' }, note || shortUrl(b.url))), label || auto ? el('span', { class: `chip${auto ? ' chip-auto' : ''}`, title: auto ? autoTip : undefined }, auto ? el('span', { class: 'visually-hidden' }, 'Подпись по умолчанию: ') : null, label || auto) : null]);
  const sel = selectable(wrap, b);
  if (sel) { link.setAttribute('role', 'checkbox'); link.setAttribute('aria-checked', String(deleteFlow.has(b.id))); }
  wrap.append(link);
  if (!sel) wrap.append(menuBtn(b, 'row-menu'));
  return wrap;
}

/** Режим выбора: плитка этой категории помечается галочкой, клик по ней не открывает сайт, а отмечает/снимает выбор. */
function selectable(wrap, b) {
  wrap._bm = b;
  if (!deleteFlow.cat || categoryIdOf(b, state.config) !== deleteFlow.cat) return false;
  const on = deleteFlow.has(b.id);
  wrap.classList.add('is-selectable');
  wrap.classList.toggle('is-selected', on);
  wrap.draggable = false;
  wrap.addEventListener('click', (e) => { e.preventDefault(); deleteFlow.toggle(b.id); });
  wrap.append(el('span', { class: 'sel-mark', 'aria-hidden': 'true' }, on ? '✓' : ''));
  return true;
}

function renderTile(b) {
  const wrap = el('div', { class: 'tile-wrap' });
  Object.assign(wrap, dragTile(b, wrap));
  const sel = selectable(wrap, b);
  wrap.append(
    el('a', { class: 'tile', href: b.url, title: `${fullTitleOf(b, state.labels)}\n${b.url}`, draggable: 'false', ...(sel ? { role: 'checkbox', 'aria-checked': String(deleteFlow.has(b.id)) } : {}) }, fav(b), el('span', { class: 'tile-name' }, b.title)));
  if (!sel) wrap.append(menuBtn(b, 'tile-menu')); // append(null) написал бы слово «null»
  return wrap;
}


/* ---------- состояния ---------- */

function showError(err) {
  const details = `${err?.name ?? 'Error'}: ${err?.message ?? err}\n${(err?.stack ?? '').split('\n').slice(0, 4).join('\n')}`;
  view.className = '';
  view.replaceChildren(el('section', { class: 'state', role: 'alert' },
    el('h1', {}, 'Не удалось прочитать закладки'),
    el('p', {}, 'Закладки в браузере целы. Попробуйте ещё раз.'),
    el('div', { class: 'actions', style: 'justify-content:center' },
      el('button', { type: 'button', class: 'btn btn-primary', onclick: load }, 'Повторить'),
      el('button', { type: 'button', class: 'btn', onclick: (e) => { navigator.clipboard?.writeText(details); e.currentTarget.textContent = 'Скопировано'; } }, 'Скопировать подробности')),
    el('pre', {}, details)));
}

/* ---------- перетаскивание ---------- */

function dropOver(e, target) {
  const types = e.dataTransfer.types;
  if (types.includes('application/x-bd-tile') || types.includes('application/x-bd-cat')) {
    e.preventDefault();
    target.classList.add('drop-target');
  }
}

function dropOn(e, categoryId) {
  e.preventDefault();
  e.currentTarget.classList.remove('drop-target');
  const tile = e.dataTransfer.getData('application/x-bd-tile');
  const cat = e.dataTransfer.getData('application/x-bd-cat');
  if (tile) commit(assignBookmark(state.config, tile, categoryId));
  else if (cat) commit(moveCategory(state.config, cat, categoryId));
}

/* ---------- диалоги ---------- */

const editDlg = $('edit');
const moveDlg = $('move');

function openEdit(id) {
  state.editing = id;
  const cat = id ? state.config.categories.find((c) => c.id === id) : null;
  $('edit-title').textContent = cat ? 'Категория' : 'Новая категория';
  $('edit-name').value = cat?.name ?? '';
  $('edit-error').hidden = true;
  $('edit-delete-box').hidden = true;
  for (const n of ['edit-delete', 'edit-left', 'edit-right']) $(n).hidden = !cat;
  const color = cat?.color ?? CATEGORY_COLORS[state.config.categories.length % CATEGORY_COLORS.length];
  const swatches = CATEGORY_COLORS.map((c) => el('label', { title: c },
    el('input', { type: 'radio', name: 'color', value: c, checked: c.toLowerCase() === color.toLowerCase(), 'aria-label': `Цвет ${c}` }),
    el('span', { style: `background:${c}` })));
  $('edit-colors').replaceChildren(el('legend', {}, 'Цвет'), el('div', { class: 'swatches' }, swatches));
  $('edit-rules').hidden = !cat;
  $('rule-error').hidden = true;
  $('rule-value').value = '';
  renderRules();
  editDlg.showModal();
  $('edit-name').focus();
}

function renderRules() {
  const id = state.editing;
  const rules = id ? state.config.rules.filter((r) => r.categoryId === id) : [];
  $('rules-list').replaceChildren(...(rules.length ? rules.map((r) => el('li', {},
    el('span', { class: 'kind' }, r.type === 'domain' ? 'домен' : 'слово'),
    el('span', { class: 'val' }, r.value),
    el('button', { type: 'button', class: 'link-btn', 'aria-label': `Удалить правило ${r.value}`, onclick: () => { commit(removeRule(state.config, r.id)); renderRules(); } }, 'Удалить')))
    : [el('li', {}, el('span', { class: 'val muted' }, 'Правил нет — закладки сюда только вручную.'))]));
}

$('rule-add').addEventListener('click', () => {
  try {
    commit(addRule(state.config, state.editing, $('rule-type').value, $('rule-value').value));
    $('rule-value').value = '';
    $('rule-error').hidden = true;
    renderRules();
  } catch (err) {
    $('rule-error').textContent = err.message;
    $('rule-error').hidden = false;
  }
});
$('rule-value').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); $('rule-add').click(); } });

$('edit-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const color = editDlg.querySelector('input[name=color]:checked')?.value ?? CATEGORY_COLORS[0];
  try {
    const next = state.editing
      ? updateCategory(state.config, state.editing, { name: $('edit-name').value, color })
      : addCategory(state.config, $('edit-name').value, color).config;
    editDlg.close();
    commit(next);
  } catch (err) {
    $('edit-error').textContent = err.message;
    $('edit-error').hidden = false;
  }
});
$('edit-cancel').addEventListener('click', () => editDlg.close());
$('edit-delete').addEventListener('click', () => { $('edit-delete-box').hidden = false; $('edit-delete-confirm').focus(); });
$('edit-delete-confirm').addEventListener('click', () => {
  const id = state.editing;
  editDlg.close();
  if (state.filter === id) state.filter = 'all';
  commit(deleteCategory(state.config, id));
});
function shift(dir) {
  const list = sortedCategories(state.config).filter((c) => c.id !== INBOX_ID);
  const i = list.findIndex((c) => c.id === state.editing);
  const target = dir < 0 ? list[i - 1] : list[i + 2]; // «перед следующим за соседом»
  if (dir < 0 && !target) return;
  commit(moveCategory(state.config, state.editing, target?.id ?? null));
}
$('edit-left').addEventListener('click', () => shift(-1));
$('edit-right').addEventListener('click', () => shift(1));

/* ---------- меню плитки и правка закладки ---------- */

const deleteFlow = createDeleteFlow({
  getConfig: () => state.config, getBookmark: (id) => state.bookmarks.find((b) => b.id === id), commit, refresh: refreshBookmarks,
  askConfirm: askConfirmEx, announce, render, moveMany: openMoveMany, expand: (id) => state.expanded.add(id), // выбирать можно только то, что видно
});

let tileMenu = null;
function closeTileMenu() { tileMenu?.remove(); tileMenu = null; }
/** Всплывающее меню: items — [{ label, fn, danger }] или 'sep'; at — { x, y } (правая кнопка) или anchor — кнопка «⋯». */
function openPop(items, { anchor, at, label = 'Действия' }) {
  closeTileMenu();
  const item = (it) => (it === 'sep' ? el('div', { class: 'menu-sep', role: 'separator' })
    : el('button', { type: 'button', role: 'menuitem', class: `menu-item${it.danger ? ' is-danger' : ''}`, onclick: () => { closeTileMenu(); it.fn(); } }, it.label));
  tileMenu = el('div', { class: 'tile-pop', role: 'menu', 'aria-label': label }, items.map(item));
  document.body.append(tileMenu);
  const w = tileMenu.offsetWidth;
  const h = tileMenu.offsetHeight;
  if (at) {
    tileMenu.style.left = `${Math.max(8, Math.min(at.x, innerWidth - w - 8))}px`;
    tileMenu.style.top = `${Math.max(8, Math.min(at.y, innerHeight - h - 8))}px`;
  } else {
    const r = anchor.getBoundingClientRect();
    tileMenu.style.left = `${Math.max(8, Math.min(r.right - w, innerWidth - w - 8))}px`;
    tileMenu.style.top = `${r.bottom + 6 + h > innerHeight ? Math.max(8, r.top - h - 6) : r.bottom + 6}px`;
  }
  tileMenu.querySelector('button').focus();
}
function openTileMenu(b, anchor, at) {
  const cat = categoryIdOf(b, state.config);
  openPop([
    { label: 'Изменить название и адрес…', fn: () => openBmEdit(b) },
    { label: 'Переместить в категорию…', fn: () => openMove(b) },
    { label: 'Выбрать несколько', fn: () => deleteFlow.start(cat, b.id) },
    'sep',
    { label: 'Удалить', danger: true, fn: () => deleteFlow.remove([b]) },
  ], { anchor, at, label: 'Действия с закладкой' });
}
function openCardMenu(category, items, at) {
  openPop([
    { label: 'Выбрать закладки', fn: () => deleteFlow.start(category.id) },
    ...(category.id === INBOX_ID ? [] : [{ label: 'Изменить категорию…', fn: () => openEdit(category.id) }]),
  ], { at, label: `Категория «${category.name}»` });
}
document.addEventListener('contextmenu', (e) => {
  if (state.page !== 'home' || e.target.closest('dialog, input, textarea')) return;
  const wrap = e.target.closest('.tile-wrap, .row-wrap');
  const at = { x: e.clientX, y: e.clientY };
  if (wrap?._bm) { e.preventDefault(); openTileMenu(wrap._bm, null, at); return; }
  const head = e.target.closest('.card-head');
  const card = head?.closest('.card');
  const category = card && state.config.categories.find((c) => c.id === card.dataset.cat);
  if (category) { e.preventDefault(); openCardMenu(category, null, at); }
});
document.addEventListener('click', (e) => { if (tileMenu && !e.target.closest('.tile-pop') && !e.target.closest('.tile-menu, .row-menu')) closeTileMenu(); });
document.addEventListener('keydown', (e) => {
  if (!tileMenu) return;
  if (e.key === 'Escape') { e.stopPropagation(); closeTileMenu(); return; }
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    const items = [...tileMenu.querySelectorAll('button')];
    items[(items.indexOf(document.activeElement) + (e.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length].focus();
  }
}, true);

const bmEditDlg = $('bm-edit');
let bmEditing = null;
const EDIT_FIELD = { label: 'bm-edit-label', title: 'bm-edit-name', url: 'bm-edit-url' };
function bmEditError(msg, field) {
  $('bm-edit-error').hidden = !msg;
  $('bm-edit-error').textContent = msg ?? '';
  for (const id of Object.values(EDIT_FIELD)) $(id).removeAttribute('aria-invalid');
  if (field) { const i = $(EDIT_FIELD[field]); i.setAttribute('aria-invalid', 'true'); i.focus(); }
}
function openBmEdit(b) {
  bmEditing = b;
  $('bm-edit-label').value = labelOf(b, state.labels);
  $('bm-edit-name').value = fullTitleOf(b, state.labels);
  $('bm-edit-url').value = b.url;
  $('bm-edit-note').value = noteOf(b, state.notes);
  bmEditError(null);
  bmEditDlg.showModal();
  $('bm-edit-label').focus();
}
$('bm-edit-cancel').addEventListener('click', () => bmEditDlg.close());
$('bm-edit-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const edit = { label: $('bm-edit-label').value, title: $('bm-edit-name').value, url: $('bm-edit-url').value };
  const chk = planEdit(edit, bmEditing, state.labels);
  if (!chk.ok) return bmEditError(chk.error, chk.field);
  $('bm-edit-save').disabled = true;
  editBusy = true;
  try {
    const r = await saveBookmarkEdit(edit, bmEditing, state.labels, { loadVersions, createBackup, saveLabels });
    state.labels = r.labels;
    let noteError = null;
    try {
      const note = $('bm-edit-note').value.trim().slice(0, MAX_NOTE);
      const url = chk.url;
      if (note !== noteOf({ id: bmEditing.id, url }, state.notes) || url !== bmEditing.url) {
        const notes = { ...state.notes };
        if (note) notes[bmEditing.id] = { text: note, url }; else delete notes[bmEditing.id];
        await saveNotes(notes);
        state.notes = notes;
      }
    } catch (err) { noteError = err; }
    state.bookmarks = await readBookmarks();
    render();
    if (noteError) { bmEditError(`Закладка сохранена, а описание нет: ${noteError.message}`); return; }
    bmEditDlg.close();
  } catch (err) { bmEditError(`Не удалось сохранить: ${err.message}`); } finally { editBusy = false; $('bm-edit-save').disabled = false; }
});

function openMove(b) { openMoveMany([b]); }
function openMoveMany(list) {
  const b = list[0];
  const many = list.length > 1;
  $('move-what').textContent = many ? `Закладок: ${list.length}` : b.title;
  const current = many ? null : categoryIdOf(b, state.config);
  $('move-list').replaceChildren(...sortedCategories(state.config).map((c) => el('button', {
    type: 'button', class: 'nav-item', 'aria-current': c.id === current ? 'true' : undefined,
    onclick: () => {
      moveDlg.close();
      let next = state.config;
      for (const x of list) next = assignBookmark(next, x.id, c.id);
      const host = hostOf(b.url);
      if (!many && $('move-remember').checked && host && c.id !== INBOX_ID) {
        try { next = addRule(next, c.id, 'domain', host); } catch (err) { showError(err); return; }
      }
      commit(next);
      if (many) deleteFlow.stop();
    },
  }, el('span', { class: 'dot', style: `background:${c.color}` }), el('span', {}, c.name),
  c.id === current ? el('span', { class: 'count' }, 'сейчас') : null)));
  const host = many ? '' : hostOf(b.url);
  $('move-remember').checked = false;
  $('move-remember-box').hidden = !host;
  const old = state.config.rules.find((r) => r.type === 'domain' && r.value === host);
  const oldCat = old && state.config.categories.find((c) => c.id === old.categoryId);
  $('move-remember-text').textContent = oldCat
    ? `Для сайта ${host} уже есть правило (категория «${oldCat.name}»). Если отметить, оно переедет в выбранную категорию`
    : `Запомнить: закладки с сайта ${host} предлагать в выбранную категорию`;
  moveDlg.showModal();
}
$('move-cancel').addEventListener('click', () => moveDlg.close());



/* ---------- поиск и горячие клавиши ---------- */

const q = $('q');
/* ---------- обслуживание ---------- */

const confirmDlg = $('confirm');
/** Окно подтверждения: rows — [[подпись, значение]], option — подпись необязательной галочки. Возвращает { ok, checked }. */
function askConfirmEx({ title, rows = [], warn, ok = 'Подтвердить', option = null }) {
  $('confirm-title').textContent = title;
  $('confirm-rows').replaceChildren(...rows.map(([a, b]) => el('div', {}, el('span', {}, a), el('b', {}, b))));
  $('confirm-rows').hidden = !rows.length;
  $('confirm-opt').hidden = !option;
  $('confirm-opt-text').textContent = option ?? '';
  $('confirm-opt-input').checked = true;
  $('confirm-warn').textContent = warn ?? '';
  $('confirm-yes').textContent = ok;
  return new Promise((resolve) => {
    const done = (v) => { const checked = !!option && $('confirm-opt-input').checked; confirmDlg.close(); resolve({ ok: v, checked }); };
    $('confirm-yes').onclick = () => done(true);
    $('confirm-no').onclick = () => done(false);
    confirmDlg.oncancel = () => resolve({ ok: false, checked: false }); // Esc
    confirmDlg.showModal();
    $('confirm-no').focus(); // по умолчанию «Отмена»: случайный Enter ничего не удаляет
  });
}
const askConfirm = async (opts) => (await askConfirmEx(opts)).ok;

/* ---------- настройки: резервные копии ---------- */

const cleanupPage = createCleanupPage({ state, render, announce, commit, refreshBookmarks });
const analyticsPage = createAnalyticsPage({ state, render, showError, setSetting: sug.setSetting, settings: sug.settings, trashMany: cleanupPage.trashMany });
const maintPage = createMaintenancePage({ state, render, askConfirm, askConfirmEx });
$('nav-cleanup').addEventListener('click', cleanupPage.open);
$('nav-analytics').addEventListener('click', analyticsPage.open);
$('nav-maint').addEventListener('click', maintPage.open);

/** Сразу перечитывает закладки, не дожидаясь событий браузера, и перерисовывает страницу. */
async function refreshBookmarks() {
  try { state.bookmarks = await readBookmarks(); } catch (err) { showError(err); return; }
  render();
}

const settingsPage = createSettingsPage({ render, isOpen: () => state.page === 'settings', askConfirm: askConfirmEx, reload: load, openStarter: () => inbox.openStarter(), importFile: (f) => importDialog.open(f) });
$('nav-settings').addEventListener('click', () => { state.page = 'settings'; settingsPage.open(); });

q.addEventListener('input', () => { state.query = q.value; state.page = 'home'; render(); });
q.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') view.querySelector('.tile')?.click();
  if (e.key === 'Escape' && q.value) { q.value = ''; state.query = ''; render(); e.stopPropagation(); }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && state.sugOpen && !document.querySelector('dialog[open]')) { sug.toggleSug(false); $('bell').focus(); return; }
  if (document.querySelector('dialog[open]')) return;
  const typing = /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.tagName);
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); q.focus(); q.select(); return; }
  if (typing || e.ctrlKey || e.metaKey || e.altKey) return;
  if (e.key === '/') { e.preventDefault(); q.focus(); }
  else if (e.key.toLowerCase() === 'n' || e.key.toLowerCase() === 'т') { e.preventDefault(); if (state.config) openEdit(null); }
});

/* ---------- живые обновления ---------- */

for (const name of ['onCreated', 'onRemoved', 'onChanged', 'onMoved']) api.bookmarks?.[name]?.addListener(scheduleReload);
// Учёт времени пишет раз в минуту: из-за него закладки заново не читаем.
api.storage.onChanged?.addListener((changes) => {
  if (Object.keys(changes).every((k) => k === 'timeStats' || k === 'analyticsKept')) return;
  scheduleReload();
});

load();
migrateLayout().catch(() => {}); // раскладка из версии с обёрткой «Bookmark Dashboard» поднимается наверх
