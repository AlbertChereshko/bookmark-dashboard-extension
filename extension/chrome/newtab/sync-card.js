// Карточка «Синхронизация между браузерами» (макет 15б): не подключено, подключено, изменения объединены, ошибки.
import { el } from './dom.js';
import { describeSyncError } from '../lib/drive.js';

const pad = (n) => String(n).padStart(2, '0');
/** «сегодня, 14:32» / «вчера, 09:05» / «12.11, 18:40». */
export function whenText(ts, now = Date.now()) {
  const d = new Date(ts);
  const day = (x) => new Date(x).setHours(0, 0, 0, 0);
  const diff = Math.round((day(now) - day(ts)) / 86_400_000);
  const time = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  return `${diff === 0 ? 'сегодня' : diff === 1 ? 'вчера' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`}, ${time}`;
}

const ERR_TITLE = { 'login-required': 'Нужно войти заново', quota: 'Не хватает места на Диске', busy: 'Нет связи с Google', 'newer-format': 'Файл создан новой версией', 'bad-file': 'Файл на Диске повреждён', failed: 'Синхронизировать не удалось' };
const ERR_TEXT = { busy: 'Данные не потеряны. Повторим попытку через 5 минут.' };

/** st.sync: { connected, enabled, syncing, busy, lastSyncAt, lastMerge, error, redirectUrl } */
export function syncCard({ st, actions }) {
  const s = st.sync;
  const relogin = s.connected && s.error?.code === 'login-required';
  const dot = (cls) => el('span', { class: `sy-dot ${cls}`, 'aria-hidden': 'true' });
  const status = !s.connected ? ['off', 'Google-аккаунт', 'Не подключён. Расширение получит доступ только к своей папке на Диске, остальные файлы не видит.']
    : s.syncing ? ['busy', 'Подключено к Google', 'Идёт синхронизация…']
      : s.error ? ['err', 'Google-аккаунт', 'Подключён']
        : ['ok', 'Подключено к Google', s.lastSyncAt ? `Последняя синхронизация: ${whenText(s.lastSyncAt)}. Ничего менять не нужно.` : 'Синхронизации ещё не было.'];
  const head = el('div', { class: 'an-head st-row' },
    el('div', { class: 'sy-line' }, dot(status[0]), el('div', {}, el('b', {}, status[1]), el('p', { class: 'muted' }, status[2]))),
    el('span', { class: 'mt-btns' },
      !s.connected ? el('button', { type: 'button', class: 'btn btn-primary', disabled: s.busy, onclick: actions.syncSignIn }, 'Войти через Google') : null,
      s.connected ? el('button', { type: 'button', class: 'btn', disabled: s.busy || s.syncing, onclick: actions.syncNow }, 'Синхронизировать сейчас') : null,
      s.connected ? el('button', { type: 'button', class: 'btn', disabled: s.busy, onclick: actions.syncSignOut }, 'Выйти') : null));

  const sw = el('input', { type: 'checkbox', role: 'switch', class: 'mt-switch', 'aria-label': 'Синхронизировать автоматически' });
  sw.checked = s.enabled;
  sw.addEventListener('change', () => actions.syncToggle(sw.checked));
  const auto = !s.connected ? null : el('div', { class: 'an-head st-row' },
    el('div', {}, el('b', {}, 'Синхронизировать автоматически'), el('p', { class: 'muted' }, 'Отправка через минуту после изменений и при запуске браузера. Новое из другого браузера подтягивается раз в час.')), sw);
  const chips = s.connected && !s.error ? el('div', { class: 'sy-chips' }, ['Категории', 'Правила', 'Настройки', 'Назначения по адресам'].map((t) => el('span', { class: 'chip' }, t))) : null;

  const DAY = 24 * 3600 * 1000;
  const merged = s.connected && s.lastMerge && !s.error && Date.now() - s.lastMerge.at < DAY ? el('div', { class: 'sy-note', role: 'status' },
    dot('warn'), el('div', {}, el('b', {}, 'Изменения в двух браузерах объединены'), el('p', { class: 'muted' }, `Для каждой записи выбрано более новое изменение (записей: ${s.lastMerge.count}, ${whenText(s.lastMerge.at)}).${s.lastMerge.backupId ? ' Копия данных до слияния сохранена на этом компьютере.' : ''}`)),
    s.lastMerge.backupId ? el('button', { type: 'button', class: 'link-btn', onclick: actions.syncShowCopy }, 'Показать копию') : null) : null;

  const code = s.error?.code;
  const error = s.connected && code ? el('div', { class: 'sy-note sy-err', role: 'alert' },
    dot('err'), el('div', {}, el('b', {}, ERR_TITLE[code] ?? ERR_TITLE.failed), el('p', { class: 'muted' }, ERR_TEXT[code] ?? describeSyncError(code))),
    relogin ? el('button', { type: 'button', class: 'btn btn-primary', disabled: s.busy, onclick: actions.syncSignIn }, 'Войти через Google')
      : el('button', { type: 'button', class: 'link-btn', disabled: s.syncing, onclick: actions.syncNow }, 'Повторить')) : null;

  const redirect = s.connected ? null : el('div', { class: 'st-row' },
    el('b', {}, 'Адрес перенаправления (для Google Cloud)'),
    el('p', { class: 'muted' }, 'Нужен один раз при создании OAuth-клиента.'),
    el('div', { class: 'mt-btns st-btns' },
      el('input', { type: 'text', readonly: true, value: s.redirectUrl, 'aria-label': 'Адрес перенаправления', onfocus: (e) => e.target.select() }),
      el('button', { type: 'button', class: 'btn', onclick: actions.syncCopyRedirect }, 'Копировать')));
  return el('section', { class: 'card', 'aria-labelledby': 'st-sy-h' },
    el('h2', { id: 'st-sy-h' }, 'Синхронизация между браузерами'),
    el('p', { class: 'muted' }, 'Категории, правила и настройки копируются в скрытую папку вашего Google Диска и подтягиваются в другом браузере. Сами закладки не передаются: их синхронизирует сам браузер. Включённые доступы (история, время на сайтах) в каждом браузере свои.'),
    head, auto, chips, merged, error, redirect,
    s.connected ? el('p', { class: 'muted' }, 'Чтобы полностью отозвать доступ, сделайте это в настройках аккаунта Google (раздел «Безопасность» → «Сторонние приложения»). Файл в скрытой папке можно удалить там же.') : null);
}
