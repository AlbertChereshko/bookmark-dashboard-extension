// Слияние данных между браузерами (этап 15г). Чистая логика, без API браузера.
// Данные раскладываются на «записи» (категория, правило, настройка, назначение по адресу). У каждой записи в файле на Диске
// есть время изменения t; при расхождении побеждает более новое изменение. Удаление — запись-«надгробие» (v: null).
// base — значения записей на момент прошлой синхронизации: по ним видно, что изменили именно здесь.
import { normalizeUrl } from './suggest.js';

/** Настройки, которые едут между браузерами. Включённые доступы (история, время на сайтах) у каждого браузера свои. */
export const SYNCED_SETTINGS = ['theme', 'suggestEveryDays', 'suggestMinVisits', 'suggestMinDays'];
export const FORMAT = 1;
const TOMBSTONE_MS = 90 * 24 * 3600 * 1000;

const sortKeys = (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1))) : x);
const same = (a, b) => JSON.stringify(a, sortKeys) === JSON.stringify(b, sortKeys);

/** Конфиг → { 'c:id': категория, 'r:id': правило, 's:имя': значение, 'u:адрес': categoryId }. */
export function flatten(config) {
  const out = {};
  for (const c of config.categories ?? []) out[`c:${c.id}`] = c;
  for (const r of config.rules ?? []) out[`r:${r.id}`] = r;
  for (const k of SYNCED_SETTINGS) if (config.settings?.[k] !== undefined) out[`s:${k}`] = config.settings[k];
  for (const [u, cat] of Object.entries(config.urlAssignments ?? {})) out[`u:${u}`] = cat;
  return out;
}

/** Складывает значения записей в конфиг и убирает ссылки на удалённые категории. Не мутирует вход. */
export function applyRecords(config, values) {
  const pick = (p) => Object.entries(values).filter(([k, v]) => k.startsWith(p) && v !== undefined).map(([k, v]) => [k.slice(2), v]);
  const categories = pick('c:').map(([, v]) => v).sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
  const ids = new Set(categories.map((c) => c.id));
  const settings = { ...config.settings };
  for (const [k, v] of pick('s:')) settings[k] = v;
  const urlAssignments = Object.fromEntries(pick('u:').filter(([, cat]) => ids.has(cat)));
  const assignments = Object.fromEntries(Object.entries(config.assignments ?? {}).filter(([, cat]) => ids.has(cat)));
  return {
    ...config, categories, settings, urlAssignments, assignments,
    rules: pick('r:').map(([, v]) => v).filter((r) => ids.has(r.categoryId)),
  };
}

/**
 * local, base — значения записей (base: null, если синхронизации ещё не было); remote — { ключ: { v, t } } из файла.
 * localTime — время последнего сохранения здесь (им помечаются записи, изменённые здесь).
 * Возвращает { values, doc, remoteWon, changedRemote, conflicts }.
 */
export function mergeRecords({ local, base, remote, localTime, now = Date.now() }) {
  const values = {};
  const doc = {};
  const remoteWon = [];
  let conflicts = 0;
  const keys = new Set([...Object.keys(local), ...Object.keys(base ?? {}), ...Object.keys(remote)]);
  for (const k of keys) {
    const lv = local[k];
    const bv = base?.[k];
    const r = remote[k];
    const localChanged = !same(lv, bv);
    let win; // { v, t }
    if (!r) win = { v: lv ?? null, t: localChanged ? localTime : (base ? 0 : localTime) };
    else {
      const rv = r.v ?? undefined;
      if (same(rv, lv)) win = r;
      else if (!localChanged) { win = r; remoteWon.push(k); } else {
        const remoteChanged = !same(rv, bv);
        if (remoteChanged) conflicts += 1; // изменили и здесь, и там
        if (remoteChanged && r.t > localTime) { win = r; remoteWon.push(k); } else win = { v: lv ?? null, t: localTime };
      }
    }
    if (win.v === null && win.t < now - TOMBSTONE_MS) continue; // старое надгробие больше не нужно
    doc[k] = win;
    if (win.v !== null) values[k] = win.v;
  }
  const changedRemote = Object.keys(doc).filter((k) => !remote[k] || !same(remote[k], doc[k]));
  return { values, doc, remoteWon, changedRemote, conflicts };
}

/**
 * Категории с одним именем (без учёта регистра) сливаются в одну: остаётся с наименьшим id, чтобы оба браузера выбрали одну и ту же.
 * Назначения, адреса и правила переезжают на неё; одинаковые правила склеиваются. Дубли появляются, когда в двух браузерах
 * категории с одинаковыми именами создавались независимо (id у них разные).
 */
export function dedupeCategories(config) {
  const key = (c) => String(c.name ?? '').trim().toLowerCase();
  const keep = new Map();
  for (const c of config.categories ?? []) { const k = key(c); const cur = keep.get(k); if (!cur || c.id < cur.id) keep.set(k, c); }
  const to = new Map((config.categories ?? []).map((c) => [c.id, keep.get(key(c)).id]));
  if ([...to].every(([a, b]) => a === b)) return config;
  const re = (id) => to.get(id) ?? id;
  const map = (o) => Object.fromEntries(Object.entries(o ?? {}).map(([k, v]) => [k, re(v)]));
  const seen = new Set();
  const rules = [];
  for (const r of config.rules ?? []) {
    const m = { ...r, categoryId: re(r.categoryId) };
    const sig = JSON.stringify({ ...m, id: 0 }, sortKeys);
    if (seen.has(sig)) continue;
    seen.add(sig);
    rules.push(m);
  }
  return {
    ...config, rules,
    categories: config.categories.filter((c) => to.get(c.id) === c.id),
    assignments: map(config.assignments), urlAssignments: map(config.urlAssignments),
  };
}

/** Приводит записи файла к значениям values: изменившиеся получают время now, исчезнувшие — надгробие. Возвращает ключи изменений. */
export function patchDoc(doc, values, now) {
  const changed = [];
  for (const k of new Set([...Object.keys(doc), ...Object.keys(values)])) {
    const live = doc[k]?.v ?? undefined;
    if (same(live, values[k])) continue;
    doc[k] = { v: values[k] ?? null, t: now };
    changed.push(k);
  }
  return changed;
}

/**
 * Закладкам с адресом, назначение которого пришло из другого браузера, ставит ту категорию (или снимает её).
 * Остальные назначения по id не трогаются.
 */
export function applyRemoteUrls(config, bookmarks, remoteWon) {
  const won = new Set(remoteWon.filter((k) => k.startsWith('u:')).map((k) => k.slice(2)));
  if (!won.size) return config;
  const assignments = { ...config.assignments };
  for (const b of bookmarks) {
    if (!b.url) continue;
    const u = normalizeUrl(b.url);
    if (!won.has(u)) continue;
    const cat = config.urlAssignments?.[u];
    if (cat) assignments[b.id] = cat; else delete assignments[b.id];
  }
  return { ...config, assignments };
}

/** Разбор файла с Диска: возвращает записи или бросает Error с кодом. */
export function parseDoc(text) {
  let d;
  try { d = JSON.parse(text); } catch { const e = new Error('bad-file'); e.code = 'bad-file'; throw e; }
  if (!d || typeof d !== 'object' || d.app !== 'bookmark-dashboard' || typeof d.records !== 'object') { const e = new Error('bad-file'); e.code = 'bad-file'; throw e; }
  if (d.version > FORMAT) { const e = new Error('newer-format'); e.code = 'newer-format'; throw e; }
  const records = {};
  for (const [k, e] of Object.entries(d.records)) if (e && typeof e === 'object' && Number.isFinite(e.t) && 'v' in e && validValue(k, e.v)) records[k] = e;
  return records;
}

const isObj = (x) => !!x && typeof x === 'object' && !Array.isArray(x);
/** Форма значения по префиксу ключа; надгробие (null) допустимо везде. Кривые записи отбрасываются, остальные работают. */
function validValue(key, v) {
  if (v === null) return true;
  const p = key.slice(0, 2);
  if (p === 'c:') return isObj(v) && typeof v.id === 'string' && v.id !== '' && typeof v.name === 'string';
  if (p === 'r:') return isObj(v) && typeof v.id === 'string' && v.id !== '' && typeof v.categoryId === 'string';
  if (p === 'u:') return typeof v === 'string' && v !== '';
  if (p === 's:') return SYNCED_SETTINGS.includes(key.slice(2)) && (v === null || ['string', 'number', 'boolean'].includes(typeof v));
  return false;
}
/**
 * Время последнего сохранения конфига здесь. Конфиг без отметки (старая версия, ни разу не сохранялся) считается самым старым (0):
 * при расхождении побеждает то, что пришло с Диска, а не локальные данные, которым неизвестен возраст.
 */
export const envelopeTime = (env) => (Number.isFinite(env?.updatedAt) ? env.updatedAt : 0);
export const buildDoc = (doc, now = Date.now()) => JSON.stringify({ app: 'bookmark-dashboard', version: FORMAT, updatedAt: now, records: doc });
