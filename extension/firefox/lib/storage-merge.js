// Чистая логика хранения (без API браузера, тестируется в node).
// Схема: в sync лежит маленькая часть конфига (без assignments), назначения закладок — только в local
// (лимит sync 8 КБ на ключ, ~300 назначений). Копия маленькой части дублируется в local на случай, когда sync
// недоступен или полон; при чтении берётся более свежая копия по `updatedAt`.

/** Делит конфиг на [малая часть, назначения по id, назначения по адресу]. */
export function splitConfig(config) {
  const { assignments, urlAssignments, ...rest } = config;
  return [rest, assignments ?? {}, urlAssignments ?? {}];
}

/** Из двух конвертов {config, updatedAt} выбирает более свежий (равные — первый). */
export function pickNewest(a, b) {
  if (!a?.config) return b?.config ? b : null;
  if (!b?.config) return a;
  return (b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? b : a;
}

/**
 * Собирает конфиг из прочитанного. Старый формат (assignments внутри config из sync) подхватывается,
 * если отдельных назначений в local ещё нет.
 */
export function joinConfig(envelope, localAssignments, localUrlAssignments) {
  const base = envelope?.config ? { ...envelope.config } : {};
  if (localAssignments && typeof localAssignments === 'object') base.assignments = localAssignments;
  if (localUrlAssignments && typeof localUrlAssignments === 'object') base.urlAssignments = localUrlAssignments;
  return base;
}
