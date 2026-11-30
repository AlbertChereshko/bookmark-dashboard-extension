// Умные названия и описания сайтов: разбор страницы и подбор предложений. Чистая логика (без DOM и сети).
// Источник — сама страница (title, og:site_name, meta description). Никаких внешних сервисов.

export const MAX_HTML = 256 * 1024;   // читаем только начало страницы
export const MAX_NOTE = 400;          // длина описания
export const MAX_NAME = 24;           // длина предложенного названия

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', laquo: '«', raquo: '»', mdash: '—', ndash: '–', hellip: '…' };
export function decodeEntities(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : '';
    }
    return ENTITIES[e.toLowerCase()] ?? m;
  });
}
const clean = (s) => decodeEntities(s ?? '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

const WILDCARD_DNS = ['nip.io', 'sslip.io', 'xip.io', 'localtest.me', 'lvh.me'];
const LOCAL_SUFFIX = ['.local', '.localhost', '.internal', '.localdomain', '.lan', '.home', '.corp', '.intranet', '.arpa'];

/** Адрес можно открывать из расширения: http(s) на портах 80/443, не локальная сеть (в том числе по именам-обманкам). */
export function isPublicHttp(url) {
  let u;
  try { u = new URL(url); } catch { return false; }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return false;
  if (u.port && u.port !== '80' && u.port !== '443') return false;
  const h = u.hostname.toLowerCase().replace(/\.+$/, '');
  if (!h || h === 'localhost' || !h.includes('.') || h.startsWith('[')) return false;
  if (LOCAL_SUFFIX.some((x) => h.endsWith(x)) || WILDCARD_DNS.some((x) => h === x || h.endsWith(`.${x}`))) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(h)) {
    const [a, b, c] = h.split('.').map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && (b === 168 || (b === 0 && c === 0))) || (a === 198 && (b === 18 || b === 19))) return false;
  }
  return true;
}

/** Ссылки с токенами (приглашения, «поделиться», подтверждения): автоматически не открываем. */
export function looksPrivate(url) {
  let u;
  try { u = new URL(url); } catch { return true; }
  return u.hash.length > 1 || u.search.length > 60
    || /(token|auth|session|unsubscribe|confirm|verify|invite|share|reset|magic|signature|[?&]key=|password)/i.test(u.pathname + u.search);
}

/** Читаемый адрес без схемы и www; %-коды раскрываются (если получится). */
export function prettyUrl(url) {
  let s = String(url).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '');
  try { s = decodeURIComponent(s); } catch { /* оставляем как есть */ }
  return s;
}

/** Достаёт из начала HTML: { title, siteName, description, lang }. */
export function parseSiteInfo(html) {
  const head = String(html).slice(0, MAX_HTML);
  const meta = {};
  for (const m of head.matchAll(/<meta\s+((?:[^>"']|"[^"]*"|'[^']*')*?)\/?>/gi)) {
    const attrs = {};
    for (const a of m[1].matchAll(/([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi)) attrs[a[1].toLowerCase()] = a[2] ?? a[3] ?? a[4] ?? '';
    const key = (attrs.property || attrs.name || '').toLowerCase();
    if (key && attrs.content != null && !(key in meta)) meta[key] = clean(attrs.content);
  }
  const t = head.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const lang = head.match(/<html[^>]*\blang\s*=\s*["']?([a-z-]+)/i);
  return {
    title: t ? clean(t[1]) : '',
    siteName: meta['og:site_name'] || meta['application-name'] || '',
    description: meta['og:description'] || meta.description || meta['twitter:description'] || '',
    lang: lang ? lang[1].toLowerCase() : '',
  };
}

const SECOND_LEVEL = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac']);
/** «ai.craftum.com» → «Craftum»; «bbc.co.uk» → «Bbc». */
export function brandOf(url) {
  let h;
  try { h = new URL(url).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
  const parts = h.split('.');
  if (parts.length < 2) return '';
  let i = parts.length - 2;
  if (parts.length >= 3 && (SECOND_LEVEL.has(parts[parts.length - 2]) || parts[parts.length - 2].length <= 2) && parts[parts.length - 1].length === 2) i = parts.length - 3;
  const word = parts[i];
  return word ? word[0].toLocaleUpperCase() + word.slice(1) : '';
}

const wordsOf = (s) => s.split(/\s+/).filter(Boolean).length;
const okName = (s) => s && s.length <= MAX_NAME && wordsOf(s) <= 2;

/** Короткое название (1–2 слова): название сайта, затем короткий кусок заголовка, затем имя из домена. */
export function suggestName(info, url) {
  const brand = brandOf(url);
  if (okName(info.siteName)) return info.siteName;
  const segs = info.title.split(/\s+[|\-–—:·»]\s+|\s*[|«»]\s*/).map((s) => s.trim()).filter(Boolean);
  const mine = segs.find((s) => okName(s) && brand && s.toLocaleLowerCase().includes(brand.toLocaleLowerCase()));
  if (mine) return mine === mine.toLocaleLowerCase() && mine.toLocaleLowerCase() === brand.toLocaleLowerCase() ? brand : mine;
  if (brand) return brand;
  return segs.find(okName) ?? '';
}

/** Описание: не больше трёх предложений и MAX_NOTE символов. Пусто, если на странице его нет. */
export function suggestNote(info) {
  let d = info.description.trim();
  if (d.length < 20) return '';
  const sentences = d.match(/[^.!?…]+[.!?…]+(\s|$)|[^.!?…]+$/g)?.map((s) => s.trim()).filter(Boolean) ?? [d];
  d = sentences.slice(0, 3).join(' ');
  if (d.length > MAX_NOTE) {
    d = d.slice(0, MAX_NOTE);
    const cut = Math.max(d.lastIndexOf('. '), d.lastIndexOf('! '), d.lastIndexOf('? '));
    d = cut > 80 ? d.slice(0, cut + 1) : `${d.slice(0, d.lastIndexOf(' ') > 60 ? d.lastIndexOf(' ') : MAX_NOTE).trimEnd()}…`;
  }
  return d;
}

/** Язык текста: 'ru' (русский), 'uk' (украинский) или код из <html lang>, иначе 'en'. */
export function detectLang(text, htmlLang = '') {
  const t = String(text);
  if (/[іїєґІЇЄҐ]/.test(t)) return 'uk';
  if (/[а-яёА-ЯЁ]/.test(t)) return 'ru';
  const code = String(htmlLang).split('-')[0];
  return /^[a-z]{2}$/.test(code) ? code : 'en';
}

/** Описание не на русском, которое имеет смысл переводить: латиница без кириллицы либо украинский. */
export const needsTranslation = (text) => { const t = String(text); return /[іїєґІЇЄҐ]/.test(t) || (!/[а-яёА-ЯЁ]/.test(t) && (t.match(/[a-z]{3,}/gi) ?? []).length >= 4); };

/** Подпись по умолчанию для закладки без своей: короткое имя сайта из названия или домена, иначе первые слова названия. */
export function autoLabel(title, url) {
  const t = String(title ?? '').replace(/\s+/g, ' ').trim();
  const name = suggestName({ siteName: '', title: t }, url);
  return (name || t.split(' ').slice(0, 2).join(' ')).slice(0, MAX_NAME);
}

const TAIL_WORDS = new Set(['для', 'и', 'в', 'на', 'с', 'со', 'по', 'от', 'из', 'к', 'о', 'как', 'что', 'или', 'а', 'за', 'под', 'при']);
/** Подпись из 2–3 слов по описанию (по-русски): «Grok — ИИ-ассистент от xAI…» → «ИИ-ассистент от xAI». Пусто, если не из чего. */
export function suggestLabel(note) {
  const first = String(note).split(/[.!?…]/)[0].split(/:\s/)[0];
  const after = first.split(/\s[—–-]\s|\sэто\s/).filter(Boolean);
  const clause = (after.length > 1 ? after.slice(1).join(' ') : first).split(/[,;(]/)[0].trim();
  const words = clause.split(/\s+/).filter(Boolean).slice(0, 3);
  while (words.length > 1 && TAIL_WORDS.has(words[words.length - 1].toLowerCase())) words.pop();
  if (words.length < 2) return '';
  const label = words.join(' ');
  return label.length > 32 ? '' : label[0].toLocaleUpperCase('ru') + label.slice(1);
}

/**
 * Предложение для закладки: { name, note, host }. name — подпись: короткое название сайта, а если оно совпало
 * с названием закладки — короткое описание из 2–3 слов. Пусто, если подпись уже есть или подобрать нечего.
 * opts.note — описание уже по-русски (после перевода), вместо описания со страницы; opts.untranslated — перевода нет, описательную подпись не ставим.
 */
export function buildSuggestion(bookmark, info, existingLabel, opts = {}) {
  const proposed = suggestName(info, bookmark.url);
  const same = proposed.toLocaleLowerCase() === bookmark.title.trim().toLocaleLowerCase();
  let host = '';
  try { host = new URL(bookmark.url).hostname.replace(/^www\./, ''); } catch { /* нет адреса */ }
  const bad = (t) => t.includes('\uFFFD'); // признак неверной кодировки страницы
  const note = opts.note ?? suggestNote(info);
  const okNote = bad(note) ? '' : note;
  let name = proposed;
  if (!name || same) name = opts.untranslated ? '' : suggestLabel(okNote);
  if (existingLabel || bad(name) || name.toLocaleLowerCase() === bookmark.title.trim().toLocaleLowerCase()) name = '';
  return { name, note: okNote, host };
}

/* ---- Хранение описаний: notes[id] = { text, url } (url нужен, чтобы описание не пережило смену адреса) ---- */

export const noteOf = (b, notes) => (notes?.[b.id] && notes[b.id].url === b.url ? notes[b.id].text : '');

/** Убирает описания удалённых закладок и тех, у кого поменялся адрес. */
export function reconcileNotes(bookmarks, notes) {
  const byId = new Map(bookmarks.map((b) => [b.id, b]));
  const next = {};
  let changed = false;
  for (const [id, n] of Object.entries(notes ?? {})) {
    const b = byId.get(id);
    if (b && n && typeof n.text === 'string' && n.url === b.url) next[id] = n; else changed = true;
  }
  return { notes: next, changed };
}
