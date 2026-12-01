// Страница «Настройки»: пока раздел «Резервные копии» (этап 9) и «Экспорт и импорт между браузерами» (этап 13).
import { el } from './dom.js';
import { sureButton } from './cleanup-view.js';
import { EVERY_LABEL } from '../lib/maintenance.js';
import { MAX_BACKUPS } from '../lib/backup.js';
import { syncCard } from './sync-card.js';
import { isFirefox } from '../lib/compat.js';

const REASON = { auto: 'автоматически', manual: 'вручную', 'before-restore': 'перед восстановлением', 'before-edit': 'перед правкой закладки', 'before-import': 'перед импортом', 'before-sync': 'перед синхронизацией' };
const kb = (n) => `${Math.max(1, Math.round(n / 1024))} КБ`;
const when = (ts) => new Date(ts).toLocaleString('ru-RU', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
const plural = (n, one, few, many) => {
  const m = n % 100;
  const d = n % 10;
  return m > 10 && m < 15 ? many : d === 1 ? one : d >= 2 && d <= 4 ? few : many;
};

function versionRow(v, actions) {
  return el('div', { class: 'st-ver' },
    el('span', { class: 'st-when' }, el('b', {}, when(v.createdAt)), el('small', { class: 'muted' }, `${v.count} ${plural(v.count, 'закладка', 'закладки', 'закладок')} · ${kb(v.size)}`)),
    el('span', { class: 'an-chip' }, REASON[v.reason] ?? 'копия'),
    el('span', { class: 'mt-btns' },
      el('button', { type: 'button', class: 'btn', onclick: () => actions.restore(v) }, 'Восстановить…'),
      el('button', { type: 'button', class: 'btn', onclick: () => actions.download(v) }, 'Скачать'),
      sureButton('Удалить', 'Точно?', 'btn btn-quiet-danger', () => actions.remove(v.id))));
}

function backupCard({ st, actions }) {
  const sw = el('input', { type: 'checkbox', role: 'switch', class: 'mt-switch', 'aria-label': 'Автоматические копии' });
  sw.checked = st.settings.enabled;
  sw.addEventListener('change', () => actions.setAuto({ enabled: sw.checked }));
  const sel = el('select', { 'aria-label': 'Как часто делать копию', disabled: !st.settings.enabled }, Object.entries(EVERY_LABEL).map(([k, v]) => el('option', { value: k }, v)));
  sel.value = st.settings.every;
  sel.addEventListener('change', () => actions.setAuto({ every: sel.value }));
  return el('section', { class: 'card', 'aria-labelledby': 'st-bk-h' },
    el('h2', { id: 'st-bk-h' }, 'Резервные копии'),
    el('p', { class: 'muted' }, `Копия — это закладки (адреса, названия, папки), категории, правила и настройки. Последние ${MAX_BACKUPS} копий лежат в самом расширении. Если удалить расширение, они пропадут, поэтому важную копию скачайте файлом.`),
    el('div', { class: 'an-head st-row' }, el('div', {}, el('b', {}, 'Автоматические копии'), el('p', { class: 'muted' }, 'Без вопросов, без доступа к сайтам и истории. Если ничего не изменилось, новая копия не создаётся.')), sw),
    el('div', { class: 'an-head st-row' }, el('b', {}, 'Как часто'), sel),
    ...(st.versions.length ? st.versions.map((v) => versionRow(v, actions)) : [el('p', { class: 'muted' }, 'Копий пока нет.')]),
    el('div', { class: 'mt-btns st-btns' },
      el('button', { type: 'button', class: 'btn btn-primary', disabled: st.busy, onclick: actions.create }, 'Создать копию сейчас'),
      el('button', { type: 'button', class: 'btn', onclick: actions.downloadNow }, 'Скачать файл копии'),
      el('button', { type: 'button', class: 'btn', onclick: actions.openFile }, 'Открыть файл копии…')));
}

function categoriesCard({ actions }) {
  return el('section', { class: 'card', 'aria-labelledby': 'st-cat-h' },
    el('h2', { id: 'st-cat-h' }, 'Категоризация'),
    el('p', { class: 'muted' }, 'Подберём категории и правила по закладкам из «Входящих». Список покажем до создания, вы отметите, что оставить.'),
    el('button', { type: 'button', class: 'btn', onclick: actions.starter }, 'Подобрать категории по закладкам…'));
}

function accessCard({ st, actions }) {
  return el('section', { class: 'card', 'aria-labelledby': 'st-ac-h' },
    el('h2', { id: 'st-ac-h' }, 'Доступ к сайтам'),
    el('p', { class: 'muted' }, (isFirefox ? 'Нужен для «Подобрать названия и описания» и для значков сайтов (в Firefox их берём с самих сайтов). Его можно отозвать в любой момент.' : 'Нужен только для «Подобрать названия и описания». Его можно отозвать в любой момент.')),
    el('div', { class: 'an-head st-row' },
      el('div', {}, el('b', {}, st.siteAccess ? 'Доступ к сайтам выдан' : 'Доступ к сайтам не выдан'),
        el('p', { class: 'muted' }, st.siteAccess ? (isFirefox ? 'Расширение читает начало страниц закладок для подбора названий и загружает значки сайтов (в кэш на этом компьютере). Ничего не отправляется никому, кроме самих сайтов.' : 'Расширение может читать начало страниц закладок для подбора названий и описаний. Ничего не отправляется наружу.') : (isFirefox ? 'Пока значки сайтов не загружаются: вместо них буквы. Страницы закладок не читаются.' : 'Страницы закладок не читаются. Доступ запрашивается при первом подборе названий.'))),
      st.siteAccess ? el('button', { type: 'button', class: 'btn btn-danger-soft', onclick: actions.revokeAccess }, 'Отозвать доступ…') : el('button', { type: 'button', class: 'btn', onclick: actions.grantAccess }, isFirefox ? 'Включить значки сайтов' : 'Выдать доступ')));
}

function layoutCard({ st, actions }) {
  const sw = el('input', { type: 'checkbox', role: 'switch', class: 'mt-switch', 'aria-label': 'Обновлять папки в браузере автоматически' });
  sw.checked = st.layoutAuto;
  sw.addEventListener('change', () => actions.setLayoutAuto(sw.checked));
  return el('section', { class: 'card', 'aria-labelledby': 'st-ly-h' },
    el('h2', { id: 'st-ly-h' }, 'Папки в браузере'),
    el('p', { class: 'muted' }, 'После «Разложить в браузере» новая категория сама получает папку в закладках браузера, а закладка, которой вы поменяли категорию, переезжает в её папку. Ничего не удаляется, прежние места запоминаются, вернуть всё можно в окне раскладки.'),
    el('div', { class: 'an-head st-row' }, el('b', {}, 'Обновлять папки автоматически'), sw));
}

function transferCard({ actions }) {
  return el('section', { class: 'card', 'aria-labelledby': 'st-tr-h' },
    el('h2', { id: 'st-tr-h' }, 'Экспорт и импорт между браузерами'),
    el('p', { class: 'muted' }, 'Подходит для Chrome, Firefox, Edge, Brave и других. Формат HTML понимают все браузеры; JSON — копия с категориями и правилами, её читает это расширение. Импорт только добавляет закладки, существующие не меняются, одинаковые адреса не дублируются.'),
    el('div', { class: 'mt-btns st-btns' },
      el('button', { type: 'button', class: 'btn', onclick: actions.exportHtml }, 'Экспорт в HTML'),
      el('button', { type: 'button', class: 'btn', onclick: actions.downloadNow }, 'Экспорт в JSON'),
      el('button', { type: 'button', class: 'btn', onclick: actions.importPick }, 'Импорт из файла…')));
}

/** ctx: { st: { versions, settings, msg, ok, busy }, actions } */
export function renderSettings(ctx) {
  const { st } = ctx;
  return el('div', { class: 'an st' },
    el('div', { class: 'an-title' }, el('div', {}, el('h1', {}, 'Настройки'), el('p', { class: 'muted' }, 'Всё хранится в браузере. Своего сервера у расширения нет: если включить синхронизацию, данные уходят только в скрытую папку вашего Google Диска.'))),
    st.msg ? el('p', { class: st.ok ? 'muted' : 'error', role: st.ok ? 'status' : 'alert' }, st.msg) : null,
    categoriesCard(ctx), backupCard(ctx), layoutCard(ctx), transferCard(ctx), syncCard(ctx), accessCard(ctx));
}
