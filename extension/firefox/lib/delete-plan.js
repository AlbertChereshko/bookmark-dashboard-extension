// Чистые части удаления закладок на дашборде (без DOM): склонение, тексты подтверждения, итоги.
export const deleteWord = (n) => { const m = n % 100; const d = n % 10; return m > 10 && m < 15 ? 'закладок' : d === 1 ? 'закладку' : d >= 2 && d <= 4 ? 'закладки' : 'закладок'; };

/** Текст подтверждения массового удаления: до трёх названий и «и ещё N». */
export function confirmText(list) {
  const names = list.slice(0, 3).map((b) => b.title).join(', ');
  return {
    title: `Убрать ${list.length} ${deleteWord(list.length)} в корзину?`,
    warn: `${names}${list.length > 3 ? ` и ещё ${list.length - 3}` : ''}. Они уйдут из закладок браузера, но останутся в корзине на странице «Уборка»: оттуда их можно вернуть.`,
  };
}

/** Итог «Вернуть»: сколько вернулось из скольких. */
export const undoText = (back, total) => (back === total ? `Возвращено: ${back}` : `Возвращено ${back} из ${total}, остальные есть в корзине («Уборка»)`);

/** Из настроек убираются назначения категорий для исчезнувших закладок; null — менять нечего. */
export function dropAssignments(config, ids) {
  const has = ids.filter((id) => id in (config.assignments ?? {}));
  if (!has.length) return null;
  const next = structuredClone(config);
  for (const id of has) delete next.assignments[id];
  return next;
}
