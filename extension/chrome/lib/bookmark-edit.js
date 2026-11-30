// Правка закладки: проверка названия и адреса (чистая логика) и запись в браузер.
import { api } from './compat.js';
import { MAX_LABEL } from './labels.js';

export const MAX_TITLE = 200;
export const MAX_URL = 2000;
export const BACKUP_GAP_MS = 10 * 60 * 1000; // копию перед правкой делаем не чаще, чем раз в 10 минут

/**
 * Проверяет ввод. Адрес без схемы получает https://; разрешены только http и https
 * (если адрес не менялся, он остаётся как был: у старых закладок бывают другие схемы).
 * Возвращает { ok: true, title, url } или { ok: false, field: 'title'|'url', error }.
 */
export function checkEdit({ title, url }, original = {}) {
  const t = String(title ?? '').trim();
  if (!t) return { ok: false, field: 'title', error: 'Название не может быть пустым.' };
  if (t.length > MAX_TITLE) return { ok: false, field: 'title', error: `Название длиннее ${MAX_TITLE} символов.` };
  let u = String(url ?? '').trim();
  if (!u) return { ok: false, field: 'url', error: 'Укажите адрес.' };
  if (u === original.url) return { ok: true, title: t, url: u };
  if (!/^[a-z][a-z0-9+.-]*:/i.test(u) || /^[^/\s]+:\d+(\/|$)/.test(u)) u = `https://${u}`; // «site.com» и «localhost:3000» без схемы
  if (u.length > MAX_URL) return { ok: false, field: 'url', error: 'Адрес слишком длинный.' };
  let parsed;
  try { parsed = new URL(u); } catch { return { ok: false, field: 'url', error: 'Адрес не похож на ссылку.' }; }
  if (!/^https?:$/.test(parsed.protocol)) return { ok: false, field: 'url', error: 'Адрес должен начинаться с http:// или https://.' };
  if (!parsed.hostname) return { ok: false, field: 'url', error: 'В адресе нет сайта.' };
  return { ok: true, title: t, url: u };
}

/** Нужна ли копия перед правкой: последней нет или она старше BACKUP_GAP_MS. */
export const needsBackupBeforeEdit = (versions, now = Date.now()) => !versions?.[0] || now - versions[0].createdAt > BACKUP_GAP_MS;

/**
 * План правки. edit: { label, title (полное), url }; original: закладка браузера { id, title, url }.
 * Подпись становится названием закладки в браузере; полное название хранится в labels. Подписи нет — в браузере полное название.
 * Возвращает { ok: true, browserTitle, url, entry|null, changed } или { ok: false, field, error }.
 */
export function planEdit(edit, original, labels = {}) {
  const label = String(edit.label ?? '').trim().replace(/\s+/g, ' ');
  if (label.length > MAX_LABEL) return { ok: false, field: 'label', error: `Подпись длиннее ${MAX_LABEL} символов.` };
  const chk = checkEdit({ title: edit.title, url: edit.url }, { url: original.url });
  if (!chk.ok) return chk;
  const browserTitle = label || chk.title;
  const entry = label ? { label, title: chk.title } : null;
  const was = labels[original.id] ?? null;
  const sameEntry = (!entry && !was) || (entry && was && entry.label === was.label && entry.title === was.title);
  return { ok: true, browserTitle, url: chk.url, entry, changed: browserTitle !== original.title || chk.url !== original.url || !sameEntry };
}

/**
 * Применяет правку: копия (если нужно) → подписи в хранилище → закладка в браузере.
 * Подписи пишем раньше закладки, чтобы событие браузера не приняло подпись за ручное переименование.
 * Возвращает { changed, labels } (labels — новый словарь). При сбое записи закладки подписи откатываются.
 */
export async function saveBookmarkEdit(edit, original, labels, deps) {
  const plan = planEdit(edit, original, labels);
  if (!plan.ok) throw new Error(plan.error);
  if (!plan.changed) return { changed: false, labels };
  if (needsBackupBeforeEdit(await deps.loadVersions())) await deps.createBackup('before-edit');
  const next = { ...labels };
  if (plan.entry) next[original.id] = plan.entry; else delete next[original.id];
  await deps.saveLabels(next);
  try {
    await api.bookmarks.update(original.id, { title: plan.browserTitle, url: plan.url });
  } catch (err) {
    await deps.saveLabels(labels);
    throw err;
  }
  return { changed: true, labels: next };
}
