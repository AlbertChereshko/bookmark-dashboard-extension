// Чтение страниц закладок (сеть) и хранение описаний. Нужно необязательное разрешение на доступ к сайтам.
import { api } from './compat.js';
import { MAX_HTML, buildSuggestion, detectLang, isPublicHttp, looksPrivate, parseSiteInfo, suggestNote } from './siteinfo.js';

const NOTES_KEY = 'notes';
const FETCH_TIMEOUT_MS = 8000;
const ORIGINS = { origins: ['<all_urls>'] };

export async function hasSiteAccess() {
  try { return await api.permissions.contains(ORIGINS); } catch { return false; }
}
/** Отзывает доступ к сайтам; true, если доступа больше нет. Закладки, подписи и описания не затрагиваются. */
export async function revokeSiteAccess() {
  try { await api.permissions.remove(ORIGINS); } catch { /* проверим ниже */ }
  return !(await hasSiteAccess());
}
export async function requestSiteAccess() {
  try { return await api.permissions.request(ORIGINS); } catch { return false; }
}

export async function loadNotes() {
  const v = (await api.storage.local.get(NOTES_KEY))[NOTES_KEY];
  return v && typeof v === 'object' && !Array.isArray(v) ? v : {};
}
export const saveNotes = (notes) => api.storage.local.set({ [NOTES_KEY]: notes });

/** Кодировка: из заголовка Content-Type, иначе из <meta> в первых байтах страницы; по умолчанию UTF-8. */
export function pickCharset(contentType, bytes) {
  const fromHeader = /charset\s*=\s*["']?([\w-]+)/i.exec(contentType ?? '')?.[1];
  const fromMeta = fromHeader ? null : /<meta[^>]+charset\s*=\s*["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(bytes.slice(0, 2048)))?.[1];
  const label = fromHeader || fromMeta || 'utf-8';
  try { new TextDecoder(label); return label; } catch { return 'utf-8'; }
}

/** Читает начало страницы: без cookie и реферера, не дольше FETCH_TIMEOUT_MS и не больше MAX_HTML байт. Возвращает текст HTML. */
export async function fetchHead(url, fetchFn = fetch, outer) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
  outer?.addEventListener('abort', () => ctl.abort(), { once: true });
  try {
    const res = await fetchFn(url, { credentials: 'omit', redirect: 'follow', referrerPolicy: 'no-referrer', signal: ctl.signal, headers: { Accept: 'text/html,application/xhtml+xml' } });
    if (res.url && !isPublicHttp(res.url)) throw new Error('адрес после перенаправления не из интернета');
    if (!res.ok) throw new Error(`ответ ${res.status}`);
    const type = res.headers.get('content-type') ?? 'text/html';
    if (!/html|xml/i.test(type)) throw new Error('это не страница');
    const reader = res.body?.getReader();
    let bytes;
    if (!reader) bytes = new Uint8Array(await res.arrayBuffer()).slice(0, MAX_HTML);
    else {
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
        if (size >= MAX_HTML || /<\/head>/i.test(new TextDecoder('latin1').decode(value))) { await reader.cancel(); break; }
      }
      bytes = new Uint8Array(Math.min(size, MAX_HTML));
      let off = 0;
      for (const c of chunks) { const part = c.slice(0, bytes.length - off); bytes.set(part, off); off += part.length; if (off >= bytes.length) break; }
    }
    return new TextDecoder(pickCharset(type, bytes)).decode(bytes);
  } finally { clearTimeout(timer); }
}

/**
 * Встроенный переводчик браузера (Chrome 138+, работает на компьютере, ничего никуда не отправляет).
 * Возвращает (text, from) => русский текст или null; null вместо функции, если переводчика в браузере нет.
 */
export function makeTranslator(T = globalThis.Translator, { onStatus, stallMs = 30000 } = {}) {
  if (!T) return null;
  const cache = new Map();
  const get = (from) => {
    if (!cache.has(from)) {
      cache.set(from, (async () => {
        try {
          const opts = { sourceLanguage: from, targetLanguage: 'ru' };
          const av = await T.availability(opts);
          if (av === 'unavailable') return null;
          if (av !== 'available') onStatus?.(0);
          // модель может не скачиваться (Chrome молчит): ждём создания, пока идёт прогресс; без прогресса 30 секунд — сдаёмся
          let timer;
          let giveUp;
          const stuck = new Promise((res) => { giveUp = res; });
          const arm = () => { clearTimeout(timer); timer = setTimeout(() => giveUp(null), stallMs); };
          arm();
          try {
            return await Promise.race([T.create({ ...opts, monitor: (m) => m.addEventListener('downloadprogress', (e) => { arm(); onStatus?.(e.loaded); }) }), stuck]);
          } finally { clearTimeout(timer); }
        } catch { return null; }
      })());
    }
    return cache.get(from);
  };
  return async (text, from) => {
    const t = await get(from);
    if (!t) return null;
    try { return (await t.translate(text)) || null; } catch { return null; }
  };
}

/** Причина сбоя чтения страницы человеческими словами (для сводки в окне). */
export function reasonOf(err) {
  const m = String(err?.message ?? err);
  if (err?.name === 'AbortError') return 'нет ответа за 8 секунд';
  const code = /^ответ (\d+)/.exec(m)?.[1];
  if (code) return `сайт ответил ${code}`;
  if (/не страница/.test(m)) return 'это не страница (файл или API)';
  if (/перенаправлен/.test(m)) return 'перенаправление на локальный адрес';
  return 'нет соединения или сайт закрыт для расширений';
}

/**
 * Подбирает предложения для списка закладок по 4 параллельно.
 * onItem(result) вызывается по мере готовности: { bookmark, suggestion | null, error | null }.
 * Остановка — через signal.
 */
export async function scanBookmarks(bookmarks, labels, { signal, onItem, fetchFn = fetch, concurrency = 4, translate = makeTranslator() } = {}) {
  const open = bookmarks.filter((b) => isPublicHttp(b.url));
  const queue = open.filter((b) => !looksPrivate(b.url));
  let next = 0;
  async function worker() {
    while (next < queue.length && !signal?.aborted) {
      const b = queue[next++];
      let result;
      try {
        const html = await fetchHead(b.url, fetchFn, signal);
        const info = parseSiteInfo(html);
        let note = suggestNote(info);
        let untranslated = false;
        const lang = detectLang(note, info.lang);
        if (note && lang !== 'ru') {
          const ru = translate ? await translate(note, lang) : null;
          if (ru && /[а-яё]/i.test(ru)) note = ru; else untranslated = true;
        }
        result = { bookmark: b, suggestion: { ...buildSuggestion(b, info, labels?.[b.id]?.label, { note, untranslated }), untranslated }, error: null };
      } catch (err) { result = { bookmark: b, suggestion: null, error: reasonOf(err) }; }
      if (!signal?.aborted) onItem?.(result);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, queue.length) }, worker));
  return { total: queue.length, skipped: bookmarks.length - open.length, withTokens: open.length - queue.length };
}
