// Стартовый набор категорий: чистая логика (без DOM и API браузера).
// Встроенный словарь популярных сайтов и слов. Из него в набор попадают только те категории и правила,
// которые реально совпали с закладками из «Входящих»: ничего лишнего пользователю не навязываем.
import { INBOX_ID } from './schema.js';
import { CATEGORY_COLORS, addCategory, categoryIdOf } from './dashboard.js';
import { addRule, suggestCategory } from './autocat.js';

export const MIN_HITS = 2;        // категория предлагается, если в неё попало не меньше стольких закладок
export const MAX_CATEGORIES = 8;
const MAX_RULES_PER_CATEGORY = 6;

// key — служебный, name — как увидит пользователь.
export const DICTIONARY = [
  { key: 'dev', name: 'Разработка',
    domains: ['github.com', 'gitlab.com', 'stackoverflow.com', 'developer.mozilla.org', 'npmjs.com', 'habr.com', 'pypi.org', 'docs.python.org', 'codepen.io', 'dev.to', 'learn.microsoft.com', 'w3schools.com', 'bitbucket.org', 'hub.docker.com'],
    keywords: ['github', 'documentation', 'документация', 'programming', 'программирование'] },
  { key: 'learn', name: 'Учёба',
    domains: ['coursera.org', 'udemy.com', 'stepik.org', 'khanacademy.org', 'edx.org', 'duolingo.com', 'skillbox.ru', 'geekbrains.ru', 'wikipedia.org', 'prometheus.org.ua', 'brilliant.org'],
    keywords: ['курс', 'урок', 'обучение', 'tutorial', 'lesson', 'course'] },
  { key: 'news', name: 'Новости',
    domains: ['bbc.com', 'cnn.com', 'reuters.com', 'nytimes.com', 'theguardian.com', 'lenta.ru', 'meduza.io', 'rbc.ru', 'ukr.net', 'pravda.com.ua', 'nv.ua', 'unian.ua', 'korrespondent.net', 'tsn.ua', 'bbc.co.uk', 'dw.com'],
    keywords: ['новости', 'news'] },
  { key: 'video', name: 'Видео и музыка',
    domains: ['youtube.com', 'youtu.be', 'twitch.tv', 'netflix.com', 'vimeo.com', 'spotify.com', 'soundcloud.com', 'kinopoisk.ru', 'ivi.ru', 'music.youtube.com', 'deezer.com'],
    keywords: ['видео', 'музыка'] },
  { key: 'social', name: 'Соцсети',
    domains: ['facebook.com', 'instagram.com', 'twitter.com', 'x.com', 'linkedin.com', 'vk.com', 'reddit.com', 'discord.com', 't.me', 'telegram.org', 'web.telegram.org', 'threads.net', 'tiktok.com'],
    keywords: [] },
  { key: 'shop', name: 'Покупки',
    domains: ['amazon.com', 'ebay.com', 'aliexpress.com', 'ozon.ru', 'wildberries.ru', 'rozetka.com.ua', 'olx.ua', 'prom.ua', 'allegro.pl', 'etsy.com', 'temu.com'],
    keywords: ['магазин', 'купить'] },
  { key: 'money', name: 'Финансы',
    domains: ['paypal.com', 'wise.com', 'monobank.ua', 'privatbank.ua', 'binance.com', 'tinkoff.ru', 'sberbank.ru', 'revolut.com', 'tradingview.com', 'coinmarketcap.com', 'investing.com'],
    keywords: ['банк', 'bank', 'finance', 'финансы', 'crypto'] },
  { key: 'work', name: 'Работа и документы',
    domains: ['mail.google.com', 'gmail.com', 'outlook.com', 'outlook.office.com', 'drive.google.com', 'docs.google.com', 'sheets.google.com', 'calendar.google.com', 'notion.so', 'dropbox.com', 'trello.com', 'slack.com', 'atlassian.net', 'asana.com', 'linear.app', 'zoom.us', 'office.com'],
    keywords: ['календарь', 'calendar'] },
  { key: 'design', name: 'Дизайн',
    domains: ['figma.com', 'behance.net', 'dribbble.com', 'canva.com', 'pinterest.com', 'unsplash.com', 'fonts.google.com', 'coolors.co'],
    keywords: ['дизайн'] },
  { key: 'tools', name: 'Инструменты и ИИ',
    domains: ['openai.com', 'chatgpt.com', 'claude.ai', 'anthropic.com', 'deepl.com', 'translate.google.com', 'speedtest.net', 'perplexity.ai', 'gemini.google.com', 'huggingface.co'],
    keywords: [] },
  { key: 'travel', name: 'Путешествия и карты',
    domains: ['booking.com', 'airbnb.com', 'tripadvisor.com', 'skyscanner.net', 'aviasales.ru', 'maps.google.com', 'maps.app.goo.gl', 'ryanair.com', 'uz.gov.ua'],
    keywords: ['отель', 'hotel', 'travel', 'билеты'] },
];

const norm = (s) => s.trim().toLocaleLowerCase('ru');

/** Временный конфиг со всем словарём: чтобы отбор шёл тем же кодом, что и обычный разбор «Входящих». */
function dictionaryConfig() {
  const categories = DICTIONARY.map((d, i) => ({ id: d.key, name: d.name, color: CATEGORY_COLORS[i % CATEGORY_COLORS.length], order: i + 1 }));
  const rules = [];
  for (const d of DICTIONARY) {
    for (const v of d.domains) rules.push({ id: `${d.key}:d:${v}`, categoryId: d.key, type: 'domain', value: v });
    for (const v of d.keywords) rules.push({ id: `${d.key}:k:${v}`, categoryId: d.key, type: 'keyword', value: norm(v) });
  }
  return { categories, rules, assignments: {}, settings: {} };
}

/**
 * Что можно предложить по закладкам из «Входящих»:
 * [{ key, name, color, count, rules: [{ type, value, hits }], samples: [название], existingId }].
 * Категория с тем же названием у пользователя уже есть — используем её (existingId), новую не заводим.
 */
export function planStarter(bookmarks, config) {
  const dict = dictionaryConfig();
  const byKey = new Map();
  for (const b of bookmarks) {
    if (categoryIdOf(b, config) !== INBOX_ID) continue;
    const hit = suggestCategory(b, dict);
    if (!hit) continue;
    if (!byKey.has(hit.categoryId)) byKey.set(hit.categoryId, { count: 0, rules: new Map(), samples: [] });
    const g = byKey.get(hit.categoryId);
    g.count += 1;
    g.rules.set(hit.rule.id, (g.rules.get(hit.rule.id) ?? 0) + 1);
    if (g.samples.length < 3) g.samples.push(b.title);
  }
  const items = [];
  for (const cat of dict.categories) {
    const g = byKey.get(cat.id);
    if (!g || g.count < MIN_HITS) continue;
    const rules = [...g.rules]
      .map(([id, hits]) => { const r = dict.rules.find((x) => x.id === id); return { type: r.type, value: r.value, hits }; })
      .sort((a, b) => b.hits - a.hits || a.value.localeCompare(b.value))
      .slice(0, MAX_RULES_PER_CATEGORY);
    const existing = config.categories.find((c) => c.id !== INBOX_ID && norm(c.name) === norm(cat.name));
    items.push({ key: cat.id, name: cat.name, color: cat.color, count: g.count, rules, samples: g.samples, existingId: existing?.id ?? null });
  }
  return items.sort((a, b) => b.count - a.count).slice(0, MAX_CATEGORIES);
}

/** Нужен ли стартовый набор: своих категорий ещё нет (есть только «Входящие»). */
export const needsStarter = (config) => config.categories.every((c) => c.id === INBOX_ID);

/**
 * Применяет выбранные пункты: создаёт категории (или берёт существующие) и добавляет правила.
 * Возвращает { config, categories, rules, skipped }: skipped — правила, которые не влезли в лимит настроек.
 */
export function applyStarter(config, items) {
  let next = config;
  let categories = 0;
  let rules = 0;
  let skipped = 0;
  for (const item of items) {
    let id = item.existingId && next.categories.some((c) => c.id === item.existingId) ? item.existingId : null;
    if (!id) {
      const r = addCategory(next, item.name, item.color);
      next = r.config;
      id = r.category.id;
      categories += 1;
    }
    for (const rule of item.rules) {
      // чужое правило с тем же значением (другая категория) не перетираем
      if (next.rules.some((r) => r.type === rule.type && r.value === rule.value && r.categoryId !== id)) { skipped += 1; continue; }
      try { next = addRule(next, id, rule.type, rule.value); rules += 1; } catch { skipped += 1; }
    }
  }
  return { config: next, categories, rules, skipped };
}
