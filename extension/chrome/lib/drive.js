// Файл синхронизации в скрытой папке приложения на Google Диске (область drive.appdata).
const FILE_NAME = 'bookmark-dashboard-sync.json';
const API = 'https://www.googleapis.com/drive/v3/files';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

/** code: login-required — токен не принят; quota — на Диске нет места; busy — сеть, перегрузка Google, лимит запросов; failed — прочее. */
export class SyncError extends Error {
  constructor(code, message) { super(message ?? code); this.name = 'SyncError'; this.code = code; }
}
const MESSAGES = {
  'login-required': 'Нужно войти заново: доступ к Google истёк или был отозван. Настройки и закладки не изменены.',
  quota: 'Не хватает места на Диске. Файл синхронизации небольшой, но Диск заполнен: освободите место и повторите.',
  busy: 'Нет связи с Google. Данные не потеряны, попробуем позже.',
  'newer-format': 'Файл на Диске создан более новой версией расширения. Обновите расширение, чтобы продолжить.',
  'bad-file': 'Файл синхронизации на Диске повреждён. Локальные данные не тронуты.',
  failed: 'Синхронизировать не удалось. Данные не потеряны, повторите позже.',
};
export const describeSyncError = (code) => MESSAGES[code] ?? MESSAGES.failed;

async function failure(res) {
  if (res.status === 401) return new SyncError('login-required', 'http-401');
  let reason = '';
  try { reason = (await res.json())?.error?.errors?.[0]?.reason ?? ''; } catch { /* тела нет */ }
  if (reason === 'storageQuotaExceeded') return new SyncError('quota', reason);
  if (res.status === 429 || res.status >= 500 || /ratelimit/i.test(reason)) return new SyncError('busy', `http-${res.status}`);
  return new SyncError('failed', `http-${res.status} ${reason}`.trim());
}

export function createDrive(token, fetchFn = (...a) => fetch(...a)) {
  async function call(url, init = {}) {
    let res;
    try { res = await fetchFn(url, { ...init, headers: { ...init.headers, Authorization: `Bearer ${token}` } }); } catch { throw new SyncError('busy', 'network'); }
    if (!res.ok) throw await failure(res);
    return res;
  }
  return {
    /** id файла или null. Если вдруг их несколько, берётся последний изменённый. */
    async find() {
      const q = encodeURIComponent(`name='${FILE_NAME}'`);
      const res = await call(`${API}?spaces=appDataFolder&q=${q}&orderBy=modifiedTime%20desc&pageSize=5&fields=files(id)`);
      return (await res.json()).files?.[0]?.id ?? null;
    },
    async read(id) { return (await call(`${API}/${id}?alt=media`)).text(); },
    /** Создаёт или обновляет файл; возвращает id. Если файл исчез между чтением и записью, создаёт заново. */
    async write(id, text) {
      if (id) {
        try { await call(`${UPLOAD}/${id}?uploadType=media`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: text }); return id; } catch (e) {
          if (!/http-404/.test(e.message)) throw e;
        }
      }
      const boundary = `bd${Math.random().toString(16).slice(2)}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] })}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${text}\r\n--${boundary}--`;
      const res = await call(`${UPLOAD}?uploadType=multipart&fields=id`, { method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
      return (await res.json()).id;
    },
  };
}
