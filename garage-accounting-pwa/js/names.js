/**
 * Единое правило сравнения названий: trim + lower-case.
 *
 * SQLite COLLATE NOCASE сворачивает только ASCII (A–Z), поэтому
 * «Патрон» и «патрон» для него разные строки. Все сравнения названий
 * на складе и в прайсах делаются здесь, в JS, где toLowerCase()
 * корректно работает с кириллицей.
 */
export function foldName(value) {
  return String(value == null ? '' : value).trim().toLowerCase();
}
