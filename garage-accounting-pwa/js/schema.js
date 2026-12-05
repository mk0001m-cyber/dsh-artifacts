/**
 * Схема БД, этап 1.
 *
 * ВАЖНО: PRAGMA foreign_keys включается на КАЖДОМ открытии соединения
 * (см. db-worker.js), иначе ON DELETE CASCADE не сработает.
 */

export const SCHEMA_VERSION = 1;

export const DEFAULT_SETTINGS = {
  rent_per_month: '4000',
  usd_rate: '92',
  usd_rate_date: '',
  // Флаг переноса непокрытой закупки. На этапе 1 только хранится:
  // его будет использовать расчёт зарплаты (этап 2).
  carry_uncovered_purchase: '0'
};

export const DDL = `
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS price_patrons (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  price_usd REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS price_works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  price REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  auto TEXT NOT NULL,
  donor_sum REAL DEFAULT 0,
  rate REAL NOT NULL,
  archived INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS order_works (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  cost REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  price_usd REAL NOT NULL,
  total_rub REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS stock (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE,
  qty REAL NOT NULL DEFAULT 0,
  avg_price_usd REAL NOT NULL DEFAULT 0,
  total_usd REAL NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS purchases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  qty REAL NOT NULL,
  price_usd REAL NOT NULL,
  total_usd REAL NOT NULL,
  my_share_rub REAL NOT NULL,
  rate REAL NOT NULL
);

CREATE TABLE IF NOT EXISTS rate_history (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL UNIQUE,
  rate REAL NOT NULL
);

/*
  Регистронезависимость названий.
  SQLite COLLATE NOCASE сворачивает только латиницу A–Z: «Патрон» и «патрон»
  для него разные строки. Поэтому сравнение названий склада и прайсов
  делается в JS (js/names.js, foldName), а здесь остаётся обычный BINARY UNIQUE.
*/

CREATE INDEX IF NOT EXISTS ix_order_works_order ON order_works(order_id);
CREATE INDEX IF NOT EXISTS ix_order_items_order ON order_items(order_id);
CREATE INDEX IF NOT EXISTS ix_orders_date ON orders(date);
CREATE INDEX IF NOT EXISTS ix_purchases_date ON purchases(date);
`;
