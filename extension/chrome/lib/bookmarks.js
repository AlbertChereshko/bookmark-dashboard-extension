import { api } from './compat.js';

/**
 * Превращает дерево закладок браузера в плоский список.
 * Чистая функция (тестируется без браузера).
 * Результат: { id, title, url, path: ['Панель закладок', 'Работа'], dateAdded }
 */
export function flattenTree(nodes, path = []) {
  const out = [];
  for (const node of nodes ?? []) {
    if (node.url) {
      out.push({ id: node.id, title: node.title || node.url, url: node.url, path, dateAdded: node.dateAdded ?? 0 });
    } else if (node.children) {
      // корневой узел без названия в путь не включаем
      const next = node.title ? [...path, node.title] : path;
      out.push(...flattenTree(node.children, next));
    }
  }
  return out;
}

export async function readBookmarks() {
  return flattenTree(await api.bookmarks.getTree());
}
