// Авто-категоризация: чистая логика правил (без DOM и API браузера).
// Правило: { id, categoryId, type: 'domain' | 'keyword', value }.
import { INBOX_ID } from './schema.js';
import { categoryIdOf, cleanName, hostOf } from './dashboard.js';

/** Приводит ввод к виду для правила: домен без схемы, пути и «www.», ключевое слово — в нижнем регистре. */
export function normalizeRuleValue(type, raw) {
  let v = String(raw ?? '').trim().toLocaleLowerCase('ru');
  if (type === 'domain') {
    v = v.replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/^www\./, '').split(/[/?#]/)[0].replace(/:\d+$/, '');
    if (!/^[^\s.]+(\.[^\s.]+)+$/.test(v) && v !== 'localhost') return '';
    return v;
  }
  return cleanName(v).slice(0, 40);
}

/** Домен подходит, если совпадает с адресом закладки или он его родитель (docs.github.com → github.com). */
function domainMatches(host, value) {
  return host === value || host.endsWith(`.${value}`);
}

/**
 * Какая категория подходит закладке. Сначала правила по домену (длиннее — конкретнее),
 * затем ключевые слова в названии, адресе и папке (по порядку правил).
 * Возвращает { categoryId, rule } или null. Правила на удалённые категории пропускаются.
 */
export function suggestCategory(bookmark, config) {
  const alive = (r) => config.categories.some((c) => c.id === r.categoryId);
  const host = hostOf(bookmark.url);
  const byDomain = config.rules
    .filter((r) => r.type === 'domain' && alive(r) && host && domainMatches(host, r.value))
    .sort((a, b) => b.value.length - a.value.length)[0];
  if (byDomain) return { categoryId: byDomain.categoryId, rule: byDomain };

  const hay = [bookmark.title, bookmark.url, (bookmark.path ?? []).join(' ')].join(' ').toLocaleLowerCase('ru');
  const byWord = config.rules.find((r) => r.type === 'keyword' && alive(r) && r.value && hay.includes(r.value));
  return byWord ? { categoryId: byWord.categoryId, rule: byWord } : null;
}

/**
 * Разбор «Входящих»: для закладок без ручной категории, у которых есть подходящее правило.
 * Ничего не меняет — только предлагает: [{ bookmark, categoryId, rule }].
 */
export function planInbox(bookmarks, config) {
  const plan = [];
  for (const bookmark of bookmarks) {
    if (categoryIdOf(bookmark, config) !== INBOX_ID) continue;
    const s = suggestCategory(bookmark, config);
    if (s && s.categoryId !== INBOX_ID) plan.push({ bookmark, ...s });
  }
  return plan;
}

/** Применяет подтверждённые пункты плана [{ bookmark, categoryId }] одним новым конфигом. */
export function applyPlan(config, items) {
  const next = structuredClone(config);
  for (const { bookmark, categoryId } of items) {
    if (!next.categories.some((c) => c.id === categoryId)) continue;
    if (categoryId === INBOX_ID) delete next.assignments[bookmark.id];
    else next.assignments[bookmark.id] = categoryId;
  }
  return next;
}

function newRuleId(config) {
  let id;
  do id = `r${Math.random().toString(36).slice(2, 8)}`; while (config.rules.some((r) => r.id === id));
  return id;
}

// Весь конфиг без назначений лежит в одном ключе storage.sync (лимит 8 КБ на ключ, ошибка записи молча глотается),
// поэтому лимит считаем по размеру, с запасом на служебные поля.
export const MAX_CONFIG_BYTES = 6000;
const configBytes = (config) => {
  const { assignments, urlAssignments, ...rest } = config;
  return new TextEncoder().encode(JSON.stringify(rest)).length;
};
export const MIN_KEYWORD = 3;

/** Добавляет правило. Дубль (тот же тип и значение) переносится в новую категорию, а не плодится. */
export function addRule(config, categoryId, type, rawValue) {
  if (type !== 'domain' && type !== 'keyword') throw new Error('Неизвестный тип правила');
  if (categoryId === INBOX_ID || !config.categories.some((c) => c.id === categoryId)) throw new Error('Категория не найдена');
  const value = normalizeRuleValue(type, rawValue);
  if (!value) throw new Error(type === 'domain' ? 'Введите домен, например github.com' : 'Введите слово');
  if (type === 'keyword' && value.length < MIN_KEYWORD) throw new Error(`Слово не короче ${MIN_KEYWORD} символов`);
  const next = structuredClone(config);
  const same = next.rules.find((r) => r.type === type && r.value === value);
  if (same) same.categoryId = categoryId;
  else {
    next.rules.push({ id: newRuleId(next), categoryId, type, value });
    if (configBytes(next) > MAX_CONFIG_BYTES) throw new Error('Правил слишком много: настройки перестанут синхронизироваться. Удалите ненужные правила.');
  }
  return next;
}

export function removeRule(config, ruleId) {
  const next = structuredClone(config);
  next.rules = next.rules.filter((r) => r.id !== ruleId);
  return next;
}
