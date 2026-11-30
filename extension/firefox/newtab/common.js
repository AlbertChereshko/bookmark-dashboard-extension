// Общие мелочи страницы: значок закладки и склонение числительных.
import { api, isFirefox } from '../lib/compat.js';
import { el } from './dom.js';
import { letterOf, textOn, tileColor } from '../lib/dashboard.js';

/** Значок: в Chrome — favicon браузера, в Firefox API для закладок нет, поэтому буква на цветном фоне. */
export function fav(b) {
  const bg = tileColor(b);
  const box = el('span', { class: 'fav', style: `background:${bg};color:${textOn(bg)}`, 'aria-hidden': 'true' }, letterOf(b));
  if (isFirefox || !/^https?:/i.test(b.url) || !api.runtime?.getURL) return box;
  // Буква видна сразу; настоящий значок подменяет её, когда загрузится (нет значка — остаётся буква).
  const img = new Image(28, 28);
  img.alt = '';
  img.addEventListener('load', () => { box.textContent = ''; box.style.background = ''; box.style.color = ''; box.classList.add('has-img'); box.append(img); }, { once: true });
  img.src = `${api.runtime.getURL('/_favicon/')}?pageUrl=${encodeURIComponent(b.url)}&size=32`;
  return box;
}

/** Число закладок с правильным окончанием: «1 закладку», «2 закладки», «5 закладок». */
export function plural(n) {
  const m = n % 100, k = n % 10;
  const word = m >= 11 && m <= 14 ? 'закладок' : k === 1 ? 'закладку' : k >= 2 && k <= 4 ? 'закладки' : 'закладок';
  return `${n} ${word}`;
}

/** Число со словом: pl(2, ['день', 'дня', 'дней']) → «2 дня». */
export const pl = (n, [one, few, many]) => {
  const m = n % 100, k = n % 10;
  return `${n} ${m >= 11 && m <= 14 ? many : k === 1 ? one : k >= 2 && k <= 4 ? few : many}`;
};
