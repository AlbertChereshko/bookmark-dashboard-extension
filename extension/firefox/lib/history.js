// Чтение истории браузера. Разрешение `history` необязательное: просим при включении предложений.
// Общий модуль для предложений (этап 5) и аналитики (этап 6).
import { api } from './compat.js';

export const hasPermission = async (name) => {
  try { return await api.permissions.contains({ permissions: [name] }); } catch { return false; }
};

export const requestPermission = async (name) => {
  try { return await api.permissions.request({ permissions: [name] }); } catch { return false; }
};

/** Страницы, на которые заходили с момента since: [{ url, title, visitCount, lastVisitTime }]. */
export const readHistory = (since) => api.history.search({ text: '', startTime: since, maxResults: 5000 });

/** Времена заходов на страницу (мс). */
export async function readVisits(url) {
  const v = await api.history.getVisits({ url });
  return v.map((x) => x.visitTime);
}
