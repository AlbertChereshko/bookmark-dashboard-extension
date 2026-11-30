// Схема конфигурации и миграции. Конфиг — маленький JSON (лезет в storage.sync, лимит 100 КБ).
export const SCHEMA_VERSION = 1;

export const INBOX_ID = 'inbox';

export function defaultConfig() {
  return {
    schemaVersion: SCHEMA_VERSION,
    // category: { id, name, color, order }
    categories: [{ id: INBOX_ID, name: 'Входящие', color: '#8e8e93', order: 0 }],
    // rule: { id, categoryId, type: 'domain' | 'keyword', value }
    rules: [],
    // bookmarkId -> categoryId (ручное назначение, не зависит от папок браузера)
    assignments: {},
    // нормализованный адрес -> categoryId: то же назначение, но переносимое между браузерами
    urlAssignments: {},
    settings: {
      theme: 'auto', trackTime: false,
      // предложения из истории: выключены, пока пользователь сам не включит и не выдаст доступ к истории
      suggestEnabled: false, suggestEveryDays: 3, suggestMinVisits: 5, suggestMinDays: 3, suggestNotify: false,
    },
  };
}

// MIGRATIONS[n] переводит конфиг версии n в версию n+1.
const MIGRATIONS = {};

/** Приводит любые сохранённые данные к актуальной схеме. Не мутирует вход. */
export function migrate(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) return defaultConfig();
  let cfg = structuredClone(data);
  let v = Number.isInteger(cfg.schemaVersion) ? cfg.schemaVersion : 0;
  if (v > SCHEMA_VERSION) {
    throw new Error(`Конфиг версии ${v} новее поддерживаемой ${SCHEMA_VERSION}`);
  }
  while (v < SCHEMA_VERSION) {
    cfg = MIGRATIONS[v] ? MIGRATIONS[v](cfg) : cfg;
    v += 1;
    cfg.schemaVersion = v;
  }
  return fillDefaults(cfg);
}

function fillDefaults(cfg) {
  const d = defaultConfig();
  const out = { ...d, ...cfg };
  out.settings = { ...d.settings, ...(cfg.settings ?? {}) };
  out.assignments = cfg.assignments && typeof cfg.assignments === 'object' ? cfg.assignments : {};
  out.urlAssignments = cfg.urlAssignments && typeof cfg.urlAssignments === 'object' && !Array.isArray(cfg.urlAssignments) ? cfg.urlAssignments : {};
  out.rules = Array.isArray(cfg.rules) ? cfg.rules : [];
  out.categories = Array.isArray(cfg.categories) ? cfg.categories : d.categories;
  if (!out.categories.some((c) => c.id === INBOX_ID)) out.categories.unshift(d.categories[0]);
  return out;
}
