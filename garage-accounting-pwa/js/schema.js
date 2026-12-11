/**
 * Схема БД, этап 1.
 *
 * ВАЖНО: PRAGMA foreign_keys включается на КАЖДОМ открытии соединения
 * (см. db-worker.js), иначе ON DELETE CASCADE не сработает.
 */

export const SCHEMA_VERSION = 8;

export const DEFAULT_SETTINGS = {
  rent_per_month: '4000',
  usd_rate: '92',
  usd_rate_date: '',
  // Флаг переноса непокрытой закупки (этап 2).
  carry_uncovered_purchase: '0',
  // Непокрытый остаток закупки, перенесённый на следующий расчёт.
  purchase_carry: '0',
  // Даты резервного копирования (локальная дата YYYY-MM-DD).
  last_auto_backup: '',
  last_export: '',
  // Неделя (YYYY-MM-DD, понедельник), за которую отчёт отправлен начальству.
  last_weekly_report: ''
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

/**
 * Миграция v1 → v2: зарплата и квитки.
 * slip_json хранит полный квиток схемы 3; отдельные поля — для списка и фильтров.
 */
export const DDL_V2 = `
CREATE TABLE IF NOT EXISTS salary_calcs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period_start TEXT NOT NULL,
  period_end TEXT NOT NULL,
  remni REAL NOT NULL DEFAULT 0,
  other_works REAL NOT NULL DEFAULT 0,
  donor_total REAL NOT NULL DEFAULT 0,
  purchase_period REAL NOT NULL DEFAULT 0,
  carry_in REAL NOT NULL DEFAULT 0,
  purchase_full REAL NOT NULL DEFAULT 0,
  share_j REAL NOT NULL DEFAULT 0,
  accrued REAL NOT NULL DEFAULT 0,
  rent_amount REAL NOT NULL DEFAULT 0,
  rent_per_month REAL NOT NULL DEFAULT 0,
  paid_amount REAL NOT NULL DEFAULT 0,
  total_final REAL NOT NULL DEFAULT 0,
  carry_out REAL NOT NULL DEFAULT 0,
  order_count INTEGER NOT NULL DEFAULT 0,
  purchase_count INTEGER NOT NULL DEFAULT 0,
  schema_version INTEGER NOT NULL DEFAULT 3,
  slip_json TEXT NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS salary_rent_months (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  calc_id INTEGER NOT NULL REFERENCES salary_calcs(id) ON DELETE CASCADE,
  month TEXT NOT NULL,
  UNIQUE(calc_id, month)
);

CREATE INDEX IF NOT EXISTS ix_salary_calcs_end ON salary_calcs(period_end);
CREATE INDEX IF NOT EXISTS ix_salary_rent_month ON salary_rent_months(month);
`;

/**
 * Миграция v2 → v3: инвентаризация склада.
 * qty_delta — изменение остатка на дату; history остаётся для аудита.
 */
export const DDL_V3 = `
CREATE TABLE IF NOT EXISTS stock_adjustments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  date TEXT NOT NULL,
  name TEXT NOT NULL,
  qty_delta REAL NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_stock_adjustments_name ON stock_adjustments(name);
CREATE INDEX IF NOT EXISTS ix_stock_adjustments_date ON stock_adjustments(date);
`;

/**
 * Миграция v3 → v4: год выпуска автомобиля и фотографии заказа.
 * Фото хранятся BLOB в SQLite, поэтому попадают в garage.db и авто-копии.
 */
export const DDL_V4 = `
ALTER TABLE orders ADD COLUMN car_year INTEGER;

CREATE TABLE IF NOT EXISTS order_photos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'extra' CHECK (kind IN ('main', 'extra')),
  mime TEXT NOT NULL DEFAULT 'image/jpeg',
  bytes INTEGER NOT NULL DEFAULT 0,
  data BLOB NOT NULL,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS ix_order_photos_order ON order_photos(order_id);
`;

/**
 * Миграция v4 → v5: журнал выгруженных отчётов для начальства.
 */
export const DDL_V5 = `
CREATE TABLE IF NOT EXISTS report_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  period TEXT NOT NULL,
  total REAL NOT NULL,
  order_count INTEGER NOT NULL DEFAULT 0,
  method TEXT NOT NULL DEFAULT '',
  sent_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_report_log_sent ON report_log(sent_at);
`;

/**
 * Миграция v5 → v6: корзина (deleted_at) и журнал изменений.
 */
export const DDL_V6 = `
ALTER TABLE orders ADD COLUMN deleted_at TEXT;
ALTER TABLE purchases ADD COLUMN deleted_at TEXT;

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  entity TEXT NOT NULL,
  entity_id INTEGER NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS ix_audit_log_created ON audit_log(created_at);
CREATE INDEX IF NOT EXISTS ix_orders_deleted ON orders(deleted_at);
CREATE INDEX IF NOT EXISTS ix_purchases_deleted ON purchases(deleted_at);
`;

/**
 * Миграция v6 → v7: миниатюры фото для быстрых превью на телефоне.
 */
export const DDL_V7 = `
ALTER TABLE order_photos ADD COLUMN thumb BLOB;
`;

/**
 * Миграция v7 → v8: статусы заказов.
 */
export const DDL_V8 = `
ALTER TABLE orders ADD COLUMN status TEXT NOT NULL DEFAULT 'new';
`;
