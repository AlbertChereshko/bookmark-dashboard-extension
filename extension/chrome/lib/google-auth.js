// Вход через Google для синхронизации (этап 15в): OAuth «неявным потоком» через identity.launchWebAuthFlow.
// Область только drive.appdata: скрытая папка приложения на Диске, остальных файлов расширение не видит.
// Токен живёт час и хранится в памяти и в storage.session (пропадает при закрытии браузера); пароль и Client secret не нужны.
import { api } from './compat.js';

export const CLIENT_ID = '302784593230-ltt6gg46p28vbmnn3ktohucduuef7sd2.apps.googleusercontent.com'; // не секрет
export const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';
const KEY_TOKEN = 'syncToken'; // storage.session: { token, expiresAt }
const KEY_ACCOUNT = 'syncAccount'; // storage.local: { connected, since }
const SKEW = 60_000; // токен считаем просроченным за минуту до конца

/** code: cancelled — окно закрыли; login-required — нужен вход; denied — нет нужной области; network — нет сети; failed — прочее. */
export class AuthError extends Error {
  constructor(code, message) { super(message ?? code); this.name = 'AuthError'; this.code = code; }
}

const MESSAGES = {
  cancelled: 'Вход отменён. Ничего не изменилось.',
  'login-required': 'Нужно войти заново: доступ к Google истёк или был отозван. Настройки и закладки не изменены.',
  denied: 'Google не выдал доступ к скрытой папке приложения. Повторите вход и разрешите доступ.',
  network: 'Нет связи с Google. Проверьте интернет и повторите.',
  failed: 'Войти не удалось. Повторите позже.',
};
export const describeAuthError = (err) => MESSAGES[err?.code] ?? MESSAGES.failed;

export function buildAuthUrl({ redirectUri, state, interactive = true }) {
  const p = new URLSearchParams({
    client_id: CLIENT_ID, response_type: 'token', redirect_uri: redirectUri, scope: SCOPE, state, include_granted_scopes: 'false',
  });
  if (!interactive) p.set('prompt', 'none');
  return `${AUTH_URL}?${p}`;
}

const NEEDS_LOGIN = new Set(['interaction_required', 'login_required', 'consent_required', 'account_selection_required']);

/** Разбирает адрес, на который Google вернул пользователя: токен лежит в части после «#». */
export function parseAuthResponse(responseUrl, state, now = Date.now()) {
  let u;
  try { u = new URL(responseUrl); } catch { throw new AuthError('failed', 'bad-response'); }
  const q = new URLSearchParams(u.hash.replace(/^#/, ''));
  for (const [k, v] of new URLSearchParams(u.search)) if (!q.has(k)) q.set(k, v);
  if (q.get('state') !== state) throw new AuthError('failed', 'state-mismatch');
  const error = q.get('error');
  if (error) throw new AuthError(error === 'access_denied' ? 'cancelled' : NEEDS_LOGIN.has(error) ? 'login-required' : 'failed', error);
  const token = q.get('access_token');
  const sec = Number(q.get('expires_in'));
  if (!token || !(sec > 0)) throw new AuthError('failed', 'no-token');
  if (!(q.get('scope') ?? '').split(/\s+/).includes(SCOPE)) throw new AuthError('denied', 'no-scope');
  return { token, expiresAt: now + sec * 1000 };
}

function mapFlowError(err, interactive) {
  const m = String(err?.message ?? err);
  if (/could not be loaded|network|offline|ERR_/i.test(m)) return new AuthError('network', m);
  if (!interactive) return new AuthError('login-required', m);
  if (/did not approve|closed|cancel|dismiss/i.test(m)) return new AuthError('cancelled', m);
  return new AuthError('failed', m);
}

const randomState = () => [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** deps нужны тестам; в расширении всё берётся по умолчанию. */
export function createGoogleAuth({ a = api, now = Date.now, random = randomState, fetchFn = (...args) => fetch(...args) } = {}) {
  let mem = null;

  async function cached() {
    if (mem && mem.expiresAt - SKEW > now()) return mem;
    try {
      const s = a.storage.session ? (await a.storage.session.get(KEY_TOKEN))[KEY_TOKEN] : null;
      if (s?.token && s.expiresAt - SKEW > now()) { mem = s; return s; }
    } catch { /* сессионного хранилища нет: обойдёмся памятью */ }
    return null;
  }
  const remember = async (t) => { mem = t; try { await a.storage.session?.set({ [KEY_TOKEN]: t }); } catch { /* только память */ } };
  const forget = async () => { mem = null; try { await a.storage.session?.remove(KEY_TOKEN); } catch { /* нечего чистить */ } };
  const readAccount = async () => (await a.storage.local.get(KEY_ACCOUNT))[KEY_ACCOUNT] ?? null;

  async function flow(interactive) {
    const state = random();
    let url;
    try {
      url = await a.identity.launchWebAuthFlow({ url: buildAuthUrl({ redirectUri: a.identity.getRedirectURL(), state, interactive }), interactive });
    } catch (err) { throw mapFlowError(err, interactive); }
    if (!url) throw new AuthError(interactive ? 'cancelled' : 'login-required');
    const t = parseAuthResponse(url, state, now());
    await remember(t);
    return t;
  }

  return {
    /** Адрес перенаправления, его нужно добавить в OAuth-клиент в Google Cloud. */
    redirectUrl: () => a.identity.getRedirectURL(),
    /** Подключён ли браузер к Google (запомнено, что вход был) и есть ли сейчас действующий токен. */
    async status() { return { connected: !!(await readAccount())?.connected, hasToken: !!(await cached()) }; },
    /** Вход с окном Google. */
    async signIn() {
      const t = await flow(true);
      await a.storage.local.set({ [KEY_ACCOUNT]: { connected: true, since: now() } });
      return t.token;
    },
    /** Токен для запросов к Диску: из памяти, иначе тихо (без окна). Если нужен вход — AuthError('login-required'). */
    async getToken() {
      const c = await cached();
      if (c) return c.token;
      if (!(await readAccount())?.connected) throw new AuthError('login-required', 'not-connected');
      return (await flow(false)).token;
    },
    /** Выход: токен отзывается у Google (если сеть есть), локальные следы стираются в любом случае. */
    async signOut() {
      const c = await cached();
      await forget();
      await a.storage.local.remove(KEY_ACCOUNT);
      if (!c) return;
      try { await fetchFn(`${REVOKE_URL}?token=${encodeURIComponent(c.token)}`, { method: 'POST' }); } catch { /* токен всё равно истечёт через час */ }
    },
  };
}

export const googleAuth = createGoogleAuth();
