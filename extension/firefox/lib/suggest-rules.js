// Что не предлагаем и сколько. Все правила отбора страниц из истории — только в этом файле.

export const DEFAULT_MIN_VISITS = 5;   // не меньше заходов за окно
export const DEFAULT_MIN_DAYS = 3;     // в разные дни, а не за один вечер
export const WINDOW_DAYS = 30;         // сколько дней истории смотрим
export const MAX_SUGGESTIONS = 20;     // сколько предложений держим одновременно
export const SNOOZE_DAYS = 7;          // «Позже»

// Соцсети и мессенджеры: заходы туда — не повод для закладки.
export const BLOCKED_HOSTS = [
  'facebook.com', 'instagram.com', 'x.com', 'twitter.com', 'tiktok.com', 'vk.com', 'ok.ru',
  'linkedin.com', 'reddit.com', 'pinterest.com', 'threads.net', 't.me', 'web.telegram.org',
  'web.whatsapp.com', 'discord.com', 'messenger.com',
];

// Поисковики: главная и страницы результатов.
const SEARCH_HOSTS = /(^|\.)(google\.[a-z.]+|bing\.com|duckduckgo\.com|yandex\.[a-z]+|ya\.ru|yahoo\.com|baidu\.com|ecosia\.org|brave\.com)$/;
const SEARCH_PARAMS = ['q', 'text', 'query', 'p', 'wd'];

/** Оценка страницы для порядка в списке: заходы × дни. */
export const score = (c) => c.visits * c.days;

const matchesHost = (host, base) => host === base || host.endsWith(`.${base}`);

/** Страница не подходит для предложения (не сайт, свой компьютер, поиск, соцсеть, исключённый сайт). */
export function isExcluded(url, dismissedHosts = []) {
  let u;
  try { u = new URL(url); } catch { return true; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return true;
  const host = u.hostname.replace(/^www\./, '').toLowerCase();
  if (!host.includes('.') || host.endsWith('.local') || host.endsWith('.localhost')) return true; // localhost, имена без точки
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host) || host.includes(':') || host.startsWith('[')) return true; // IP-адреса
  if (BLOCKED_HOSTS.some((b) => matchesHost(host, b))) return true;
  if (dismissedHosts.some((d) => matchesHost(host, d))) return true;
  if (SEARCH_HOSTS.test(host)) {
    if (u.pathname === '/' || /search/i.test(u.pathname) || SEARCH_PARAMS.some((p) => u.searchParams.has(p))) return true;
  }
  return false;
}
