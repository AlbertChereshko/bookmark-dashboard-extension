// Диалоги «Разобрать «Входящие»» (по правилам) и «Подобрать категории по вашим закладкам» (стартовый набор).
// deps: { state, commit(config), announce(text), showError(err) }
import { el } from './dom.js';
import { fav, pl, plural } from './common.js';
import { applyStarter, planStarter } from '../lib/starter.js';
import { applyPlan, planInbox } from '../lib/autocat.js';
import { INBOX_ID } from '../lib/schema.js';
import { categoryIdOf, hostOf, textOn } from '../lib/dashboard.js';

const $ = (id) => document.getElementById(id);

export function createInboxDialogs({ state, commit, announce, showError }) {
  const reviewDlg = $('review');
  let reviewPlan = [];

  function openReview() {
    reviewPlan = planInbox(state.bookmarks, state.config);
    if (!reviewPlan.length) return;
    $('review-sub').textContent = `Для ${plural(reviewPlan.length)} нашлась категория по вашим правилам. Ничего не изменится, пока вы не нажмёте «Применить».`;
    $('review-list').replaceChildren(...reviewPlan.map((p, i) => {
      const cat = state.config.categories.find((c) => c.id === p.categoryId);
      const why = p.rule.type === 'domain' ? `домен ${p.rule.value}` : `слово «${p.rule.value}»`;
      return el('label', { class: 'review-row' },
        el('input', { type: 'checkbox', checked: true, 'data-i': String(i), onchange: updateReviewCount }),
        fav(p.bookmark),
        el('span', { class: 'what' }, el('b', {}, p.bookmark.title), el('small', {}, `${hostOf(p.bookmark.url)} · ${why}`)),
        el('span', { class: 'to' }, el('span', { class: 'dot', style: `background:${cat.color}` }), cat.name));
    }));
    updateReviewCount();
    reviewDlg.showModal();
  }

  function reviewChosen() {
    return [...$('review-list').querySelectorAll('input:checked')].map((i) => reviewPlan[Number(i.dataset.i)]);
  }
  function updateReviewCount() {
    const n = reviewChosen().length;
    $('review-count').textContent = `Выбрано ${n} из ${reviewPlan.length}`;
    $('review-apply').textContent = `Применить (${n})`;
    $('review-apply').disabled = n === 0;
  }
  $('review-cancel').addEventListener('click', () => reviewDlg.close());
  $('review-apply').addEventListener('click', () => {
    const chosen = reviewChosen();
    reviewDlg.close();
    if (chosen.length) commit(applyPlan(state.config, chosen));
  });

  /* ---------- стартовый набор категорий ---------- */

  const starterDlg = $('starter');
  let starterPlan = [];
  const ruleText = (r) => (r.type === 'domain' ? r.value : `слово «${r.value}»`);

  function openStarter() {
    starterPlan = planStarter(state.bookmarks, state.config);
    const inbox = state.bookmarks.filter((b) => categoryIdOf(b, state.config) === INBOX_ID).length;
    $('starter-sub').textContent = starterPlan.length
      ? `Среди ${inbox} закладок во «Входящих» нашли ${pl(starterPlan.length, ['тему', 'темы', 'тем'])}. Правила строятся только по сайтам, которые у вас есть. Ничего не создаётся, пока вы не нажмёте «Создать и разобрать».`
      : 'Подходящих тем не нашли: во «Входящих» мало закладок с известных сайтов. Категории можно создать вручную кнопкой «Новая категория» слева.';
    $('starter-list').replaceChildren(...starterPlan.map((p, i) => el('label', { class: 'review-row' },
      el('input', { type: 'checkbox', checked: true, 'data-i': String(i), 'aria-label': p.name, onchange: updateStarterCount }),
      el('span', { class: 'fav', style: `background:${p.color};color:${textOn(p.color)}`, 'aria-hidden': 'true' }, p.name[0]),
      el('span', { class: 'what' }, el('b', {}, p.name),
        el('small', {}, p.rules.slice(0, 3).map(ruleText).join(', ') + (p.rules.length > 3 ? ` и ещё ${p.rules.length - 3}` : '') + (p.existingId ? ' · правила добавим в вашу категорию' : ''))),
      el('span', { class: 'to' }, pl(p.count, ['закладка', 'закладки', 'закладок'])))));
    $('starter-apply').hidden = !starterPlan.length;
    updateStarterCount();
    starterDlg.showModal();
  }

  const starterChosen = () => [...$('starter-list').querySelectorAll('input:checked')].map((i) => starterPlan[Number(i.dataset.i)]);
  function updateStarterCount() {
    const chosen = starterChosen();
    const rules = chosen.reduce((n, p) => n + p.rules.length, 0);
    $('starter-count').textContent = starterPlan.length ? `Категорий: ${chosen.length}, правил: ${rules}` : '';
    $('starter-apply').textContent = `Создать и разобрать (${chosen.length})`;
    $('starter-apply').disabled = chosen.length === 0;
  }
  $('starter-cancel').addEventListener('click', () => starterDlg.close());
  $('starter-apply').addEventListener('click', async () => {
    const chosen = starterChosen();
    starterDlg.close();
    if (!chosen.length) return;
    try {
      const res = applyStarter(state.config, chosen);
      await commit(res.config);
      if (res.skipped) announce(`Часть правил не добавлена: ${res.skipped}`);
      openReview(); // сразу предлагаем разобрать «Входящие» по новым правилам
    } catch (err) {
      showError(err);
    }
  });

  return { openReview, openStarter };
}
