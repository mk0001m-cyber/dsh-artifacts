/**
 * db-worker.js — единственное место, где живут SQLite и бизнес-логика.
 *
 * wa-sqlite (asyncify-сборка) + OPFSAnyContextVFS: база лежит в OPFS
 * в подпапке garage-accounting/garage.db, чтобы не пересечься с другими
 * приложениями на том же origin (GitHub Pages общий).
 */

import SQLiteESMFactory from '../vendor/wa-sqlite/dist/wa-sqlite-async.js';
import * as SQLite from '../vendor/wa-sqlite/src/sqlite-api.js';
import { OPFSAnyContextVFS } from '../vendor/wa-sqlite/src/OPFSAnyContextVFS.js';
import { SCHEMA_VERSION, DEFAULT_SETTINGS, DDL, DDL_V2, DDL_V3, DDL_V4, DDL_V5, DDL_V6, DDL_V7, DDL_V8 } from './schema.js';
import { round2, num } from './money.js';
import { foldName } from './names.js';
import {
  parseSalaryInputs,
  computeSalary,
  buildSlip,
  fingerprint,
  addDays,
  monthsBetween,
  dateRu,
  parseDay,
  monthLabel,
  SLIP_SCHEMA_VERSION
} from './salary.js';
import { buildDashboardData } from './stats.js';

const DB_DIR = 'garage-accounting';
const DB_FILE = 'garage.db';
const DB_PATH = DB_DIR + '/' + DB_FILE;
const VFS_NAME = 'garage-opfs';
const MAX_PHOTO_BYTES = 2.5 * 1024 * 1024;
const MAX_EXTRA_PHOTOS = 6;

/* ------------------------------------------------------------------ */
/*  Открытие БД                                                       */
/* ------------------------------------------------------------------ */

let module = null;
let sqlite3 = null;
let vfs = null;
let db = null;
let bootPromise = null;

async function ensureDb() {
  if (db) return;
  if (!bootPromise) {
    bootPromise = boot().catch((e) => {
      bootPromise = null;
      throw e;
    });
  }
  await bootPromise;
}

async function boot() {
  if (!sqlite3) {
    module = await SQLiteESMFactory();
    sqlite3 = SQLite.Factory(module);
    vfs = await OPFSAnyContextVFS.create(VFS_NAME, module, {
      lockPolicy: 'shared+hint'
    });
    sqlite3.vfs_register(vfs, true);
  }
  await open();
}

async function open() {
  db = await sqlite3.open_v2(
    DB_PATH,
    SQLite.SQLITE_OPEN_READWRITE | SQLite.SQLITE_OPEN_CREATE,
    VFS_NAME
  );
  await run('PRAGMA foreign_keys = ON');
  await run('PRAGMA busy_timeout = 5000');
  await migrate();
}

async function closeDb() {
  if (db) {
    const current = db;
    db = null;
    await sqlite3.close(current);
  }
  bootPromise = null;
}

async function migrate() {
  const version = Number(await scalar('PRAGMA user_version')) || 0;
  if (version > SCHEMA_VERSION) {
    throw new Error('База создана более новой версией приложения. Обновите приложение.');
  }
  if (version < 1) {
    await run('BEGIN');
    try {
      await run(DDL);
      await run('PRAGMA user_version = 1');
      for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
        await run('INSERT OR IGNORE INTO settings(key, value) VALUES(?, ?)', [key, value]);
      }
      // Начальный курс больше не записываем: единственный источник — закупки.
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 2) {
    await run('BEGIN');
    try {
      await run(DDL_V2);
      await run('PRAGMA user_version = 2');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 3) {
    await run('BEGIN');
    try {
      await run(DDL_V3);
      await run('PRAGMA user_version = 3');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 4) {
    await run('BEGIN');
    try {
      await run(DDL_V4);
      await run('PRAGMA user_version = 4');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 5) {
    await run('BEGIN');
    try {
      await run(DDL_V5);
      await run('PRAGMA user_version = 5');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 6) {
    await run('BEGIN');
    try {
      await run(DDL_V6);
      await run('PRAGMA user_version = 6');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 7) {
    await run('BEGIN');
    try {
      await run(DDL_V7);
      await run('PRAGMA user_version = 7');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  if (version < 8) {
    await run('BEGIN');
    try {
      await run(DDL_V8);
      await run('PRAGMA user_version = 8');
      await run('COMMIT');
    } catch (e) {
      try {
        await run('ROLLBACK');
      } catch (_) {
        /* ignore */
      }
      throw e;
    }
  }
  // Новые ключи настроек появляются и в уже существующей базе.
  for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
    await run('INSERT OR IGNORE INTO settings(key, value) VALUES(?, ?)', [key, value]);
  }
}

/* ------------------------------------------------------------------ */
/*  Низкоуровневые помощники                                          */
/* ------------------------------------------------------------------ */

async function run(sql, params = []) {
  for await (const stmt of sqlite3.statements(db, sql)) {
    if (params && params.length) sqlite3.bind_collection(stmt, params);
    let rc = await sqlite3.step(stmt);
    while (rc === SQLite.SQLITE_ROW) rc = await sqlite3.step(stmt);
    if (rc !== SQLite.SQLITE_DONE) throw new Error('SQL: неожиданный код ' + rc);
  }
}

async function all(sql, params = []) {
  return allOn(db, sql, params);
}

async function allOn(connection, sql, params = []) {
  const rows = [];
  for await (const stmt of sqlite3.statements(connection, sql)) {
    if (params && params.length) sqlite3.bind_collection(stmt, params);
    const names = sqlite3.column_names(stmt).slice();
    let rc = await sqlite3.step(stmt);
    while (rc === SQLite.SQLITE_ROW) {
      const values = sqlite3.row(stmt);
      const obj = {};
      for (let i = 0; i < names.length; i++) obj[names[i]] = values[i];
      rows.push(obj);
      rc = await sqlite3.step(stmt);
    }
    if (rc !== SQLite.SQLITE_DONE) throw new Error('SQL: неожиданный код ' + rc);
  }
  return rows;
}

async function one(sql, params = []) {
  const rows = await all(sql, params);
  return rows.length ? rows[0] : null;
}

async function scalar(sql, params = []) {
  const row = await one(sql, params);
  if (!row) return null;
  const values = Object.values(row);
  return values.length ? values[0] : null;
}

async function tx(fn) {
  await run('BEGIN IMMEDIATE');
  try {
    const result = await fn();
    await run('COMMIT');
    return result;
  } catch (e) {
    try {
      await run('ROLLBACK');
    } catch (_) {
      /* ignore */
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/*  Даты и курс                                                       */
/* ------------------------------------------------------------------ */

function todayISO() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

function dayFromDate(d) {
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

/** 'YYYY-MM-DD' (локальная дата) или сегодня; мусор не превращается в валидную дату. */
function normalizeDay(value) {
  if (value instanceof Date && !Number.isNaN(value.getTime())) return dayFromDate(value);
  const m = String(value == null ? '' : value).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return todayISO();
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const d = new Date(y, mo - 1, da);
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return todayISO();
  return `${m[1]}-${m[2]}-${m[3]}`;
}

async function getSettings() {
  const map = Object.assign({}, DEFAULT_SETTINGS);
  const rows = await all('SELECT key, value FROM settings');
  for (const row of rows) map[row.key] = row.value;
  return map;
}

async function getSetting(key, fallback) {
  const row = await one('SELECT value FROM settings WHERE key = ?', [key]);
  return row ? row.value : fallback;
}

async function setSetting(key, value) {
  await run('INSERT OR REPLACE INTO settings(key, value) VALUES(?, ?)', [key, String(value)]);
}

async function audit(entity, entityId, action, details = '') {
  await run(
    'INSERT INTO audit_log(entity, entity_id, action, details, created_at) VALUES(?, ?, ?, ?, ?)',
    [entity, Number(entityId) || 0, action, String(details || '').slice(0, 500), new Date().toISOString()]
  );
}

async function listAudit(limit = 60) {
  const max = Math.min(200, Math.max(1, Number(limit) || 60));
  const rows = await all(
    'SELECT id, entity, entity_id, action, details, created_at FROM audit_log ORDER BY id DESC LIMIT ?',
    [max]
  );
  return rows.map((r) => ({
    id: r.id,
    entity: r.entity,
    entityId: Number(r.entity_id),
    action: r.action,
    details: r.details,
    createdAt: r.created_at
  }));
}

/**
 * Курс берётся только из закупок: последняя закупка на дату или раньше,
 * иначе первая известная закупка, иначе 92.
 */
async function getRateForDate(value) {
  const day = normalizeDay(value);
  const before = await one(
    'SELECT rate FROM purchases WHERE deleted_at IS NULL AND date <= ? ORDER BY date DESC, id DESC LIMIT 1',
    [day]
  );
  if (before) return Number(before.rate) || 92;
  const first = await one(
    'SELECT rate FROM purchases WHERE deleted_at IS NULL ORDER BY date ASC, id ASC LIMIT 1'
  );
  if (first) return Number(first.rate) || 92;
  return Number(DEFAULT_SETTINGS.usd_rate) || 92;
}

async function getCurrentRate() {
  const last = await one(
    'SELECT rate FROM purchases WHERE deleted_at IS NULL ORDER BY date DESC, id DESC LIMIT 1'
  );
  return last ? Number(last.rate) || 92 : 92;
}

/* ------------------------------------------------------------------ */
/*  Склад                                                             */
/* ------------------------------------------------------------------ */

async function findStock(name) {
  const key = foldName(name);
  const rows = await all('SELECT id, name, qty, avg_price_usd, total_usd FROM stock');
  return rows.find((row) => foldName(row.name) === key) || null;
}

async function patronPrice(name) {
  const key = foldName(name);
  const rows = await all('SELECT name, price_usd FROM price_patrons');
  const row = rows.find((item) => foldName(item.name) === key);
  return row ? Number(row.price_usd) : null;
}

async function listStock() {
  const rows = await all('SELECT id, name, qty, avg_price_usd, total_usd FROM stock');
  return rows
    .map((r) => ({
      id: r.id,
      name: r.name,
      qty: Number(r.qty),
      avg_price_usd: Number(r.avg_price_usd),
      total_usd: Number(r.total_usd),
      low: Number(r.qty) <= 2
    }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

/** Пополнение склада со средневзвешенной ценой (формула из StockService.add). */
async function addStock(name, qty, price) {
  const clean = String(name).trim();
  const row = await findStock(clean);
  const q = Number(qty);
  const p = Number(price);
  if (row) {
    const oldQty = Number(row.qty) || 0;
    const oldAvg = Number(row.avg_price_usd) || 0;
    const newQty = oldQty + q;
    const newAvg = newQty > 0 ? round2((oldQty * oldAvg + q * p) / newQty) : round2(p);
    await run('UPDATE stock SET qty = ?, avg_price_usd = ?, total_usd = ? WHERE id = ?', [
      newQty,
      newAvg,
      round2(newQty * newAvg),
      row.id
    ]);
  } else {
    await run(
      'INSERT INTO stock(name, qty, avg_price_usd, total_usd) VALUES(?, ?, ?, ?)',
      [clean, q, round2(p), round2(q * p)]
    );
  }
}

/**
 * Списание. Средняя цена не меняется — меняется только остаток.
 * Если строки нет, создаём её с отрицательным остатком (вариант B):
 * «минус» виден на складе, а возврат по заказу симметричен списанию.
 */
async function writeOffStock(name, qty) {
  const row = await findStock(name);
  if (!row) {
    const price = await patronPrice(name);
    const avg = round2(price == null ? 0 : price);
    await run('INSERT INTO stock(name, qty, avg_price_usd, total_usd) VALUES(?, ?, ?, ?)', [
      String(name).trim(),
      -qty,
      avg,
      round2(-qty * avg)
    ]);
    return price == null ? 'missing-noprice' : 'missing';
  }
  const oldQty = Number(row.qty) || 0;
  const avg = Number(row.avg_price_usd) || 0;
  const newQty = oldQty - Number(qty);
  await run('UPDATE stock SET qty = ?, total_usd = ? WHERE id = ?', [
    newQty,
    round2(newQty * avg),
    row.id
  ]);
  return newQty < 0 ? 'insufficient' : 'ok';
}

/** Возврат по текущей средней; если строки нет — по цене из прайса. */
async function returnStock(name, qty) {
  const row = await findStock(name);
  if (row) {
    const avg = Number(row.avg_price_usd) || 0;
    const newQty = (Number(row.qty) || 0) + Number(qty);
    await run('UPDATE stock SET qty = ?, total_usd = ? WHERE id = ?', [
      newQty,
      round2(newQty * avg),
      row.id
    ]);
    return [];
  }
  const price = await patronPrice(name);
  const avg = round2(price == null ? 0 : price);
  await run('INSERT INTO stock(name, qty, avg_price_usd, total_usd) VALUES(?, ?, ?, ?)', [
    String(name).trim(),
    qty,
    avg,
    round2(qty * avg)
  ]);
  return avg ? [] : [`${String(name).trim()} — возвращено без цены, проверьте среднюю на «Складе»`];
}

function aggregateItems(items) {
  const map = new Map();
  for (const item of items || []) {
    const name = String(item && item.name ? item.name : '').trim();
    const qty = num(item && item.qty);
    if (!name || qty <= 0) continue;
    const key = foldName(name);
    if (!map.has(key)) map.set(key, { name, qty: 0 });
    map.get(key).qty += qty;
  }
  return map;
}

/** Старые → новые позиции. Возвращает предупреждения (не блокируют сохранение). */
async function applyStockDelta(oldItems, newItems) {
  const warnings = [];
  const oldMap = aggregateItems(oldItems);
  const newMap = aggregateItems(newItems);
  const keys = new Set([...oldMap.keys(), ...newMap.keys()]);
  for (const key of keys) {
    const oldQty = oldMap.has(key) ? oldMap.get(key).qty : 0;
    const newQty = newMap.has(key) ? newMap.get(key).qty : 0;
    const delta = newQty - oldQty;
    if (!delta) continue;
    const display = (newMap.get(key) || oldMap.get(key)).name;
    if (delta > 0) {
      const result = await writeOffStock(display, delta);
      if (result === 'missing') {
        warnings.push(`${display} — нет на складе, создан отрицательный остаток`);
      } else if (result === 'missing-noprice') {
        warnings.push(`${display} — нет на складе и нет цены в прайсе, средняя 0`);
      } else if (result === 'insufficient') {
        warnings.push(`${display} — остаток ушёл в минус, проверьте склад`);
      }
    } else {
      const more = await returnStock(display, -delta);
      warnings.push(...more);
    }
  }
  return warnings;
}

/* ------------------------------------------------------------------ */
/*  Заказы                                                            */
/* ------------------------------------------------------------------ */

async function listOrders(mode = 'active') {
  const where =
    mode === 'all'
      ? 'o.deleted_at IS NULL'
      : mode === 'archived'
        ? 'o.deleted_at IS NULL AND o.archived = 1'
        : 'o.deleted_at IS NULL AND o.archived = 0';
  const rows = await all(`
    SELECT o.id, o.date, o.auto, o.car_year, o.donor_sum, o.rate, o.archived, o.status, o.created_at,
      COALESCE((SELECT SUM(w.cost) FROM order_works w WHERE w.order_id = o.id), 0) AS works_sum,
      COALESCE((SELECT SUM(i.total_rub) FROM order_items i WHERE i.order_id = o.id), 0) AS items_rub,
      COALESCE((SELECT SUM(i.qty * i.price_usd) FROM order_items i WHERE i.order_id = o.id), 0) AS items_usd,
      (SELECT COUNT(*) FROM order_items i WHERE i.order_id = o.id) AS items_count,
      (SELECT COUNT(*) FROM order_photos p WHERE p.order_id = o.id) AS photo_count,
      (SELECT p.id FROM order_photos p WHERE p.order_id = o.id AND p.kind = 'main' ORDER BY p.id LIMIT 1) AS main_photo_id
    FROM orders o
    WHERE ${where}
    ORDER BY o.date DESC, o.id DESC
  `);
  const workRows = await all('SELECT order_id, name, cost FROM order_works ORDER BY order_id, id');
  const worksByOrder = new Map();
  for (const work of workRows) {
    if (!worksByOrder.has(work.order_id)) worksByOrder.set(work.order_id, []);
    worksByOrder.get(work.order_id).push({ name: work.name, cost: round2(work.cost) });
  }
  return rows.map((o) => {
    const works = round2(o.works_sum);
    const itemsRub = round2(o.items_rub);
    const donor = round2(o.donor_sum);
    return {
      id: o.id,
      date: o.date,
      auto: o.auto,
      car_year: o.car_year == null ? null : Number(o.car_year),
      status: o.status || 'new',
      donor_sum: donor,
      rate: Number(o.rate),
      archived: Number(o.archived) || 0,
      photo_count: Number(o.photo_count) || 0,
      main_photo_id: o.main_photo_id == null ? null : Number(o.main_photo_id),
      works: worksByOrder.get(o.id) || [],
      works_sum: works,
      items_rub: itemsRub,
      items_usd: round2(o.items_usd),
      items_count: Number(o.items_count) || 0,
      total: round2(works + itemsRub + donor)
    };
  });
}

async function getOrderItems(orderId) {
  return all('SELECT name, qty, price_usd FROM order_items WHERE order_id = ? ORDER BY id', [
    orderId
  ]);
}

async function markWeeklyReport(week) {
  const value = String(week || '');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Некорректная неделя отчёта');
  await setSetting('last_weekly_report', value);
  return { value };
}

async function logReport(payload) {
  const p = payload || {};
  const period = String(p.period || '').trim();
  if (!period) throw new Error('Не указан период отчёта');
  const total = round2(Number(p.total) || 0);
  const orderCount = Math.max(0, Number(p.orderCount) || 0);
  const method = String(p.method || '').trim().slice(0, 30);
  const sentAt = new Date().toISOString();
  await run(
    'INSERT INTO report_log(period, total, order_count, method, sent_at) VALUES(?, ?, ?, ?, ?)',
    [period, total, orderCount, method, sentAt]
  );
  return { id: Number(await scalar('SELECT last_insert_rowid() AS id')), period, total, orderCount, method, sentAt };
}

async function listReports(limit = 30) {
  const max = Math.min(100, Math.max(1, Number(limit) || 30));
  const rows = await all(
    'SELECT id, period, total, order_count, method, sent_at FROM report_log ORDER BY id DESC LIMIT ?',
    [max]
  );
  return rows.map((r) => ({
    id: r.id,
    period: r.period,
    total: Number(r.total),
    orderCount: Number(r.order_count),
    method: r.method,
    sentAt: r.sent_at
  }));
}

async function listTrash() {
  const orders = await all(
    `SELECT o.id, o.date, o.auto, o.car_year, o.deleted_at,
       COALESCE((SELECT SUM(w.cost) FROM order_works w WHERE w.order_id = o.id), 0) AS works_sum,
       (SELECT COUNT(*) FROM order_photos p WHERE p.order_id = o.id) AS photo_count
     FROM orders o WHERE o.deleted_at IS NOT NULL ORDER BY o.deleted_at DESC, o.id DESC`
  );
  const purchases = await all(
    `SELECT id, date, name, qty, total_usd, rate, deleted_at
     FROM purchases WHERE deleted_at IS NOT NULL ORDER BY deleted_at DESC, id DESC`
  );
  return {
    orders: orders.map((o) => ({
      id: o.id,
      date: o.date,
      auto: o.auto,
      carYear: o.car_year,
      worksSum: round2(o.works_sum),
      photoCount: Number(o.photo_count) || 0,
      deletedAt: o.deleted_at
    })),
    purchases: purchases.map((p) => ({
      id: p.id,
      date: p.date,
      name: p.name,
      qty: Number(p.qty),
      fullRub: round2(Number(p.total_usd) * Number(p.rate)),
      deletedAt: p.deleted_at
    }))
  };
}

async function restoreTrash(kind, id) {
  const type = String(kind || '');
  const numericId = Number(id);
  if (!numericId) throw new Error('Некорректная запись');
  return tx(async () => {
    if (type === 'order') {
      const row = await one('SELECT id, date, auto FROM orders WHERE id = ? AND deleted_at IS NOT NULL', [
        numericId
      ]);
      if (!row) throw new Error('Заказ в корзине не найден');
      await run('UPDATE orders SET deleted_at = NULL WHERE id = ?', [numericId]);
      await rebuildStock();
      await audit('order', numericId, 'restore', `${row.date} · ${row.auto}`);
      return { kind: type, id: numericId };
    }
    if (type === 'purchase') {
      const row = await one(
        'SELECT id, date, name FROM purchases WHERE id = ? AND deleted_at IS NOT NULL',
        [numericId]
      );
      if (!row) throw new Error('Закупка в корзине не найдена');
      await run('UPDATE purchases SET deleted_at = NULL WHERE id = ?', [numericId]);
      await rebuildStock();
      await audit('purchase', numericId, 'restore', `${row.date} · ${row.name}`);
      return { kind: type, id: numericId };
    }
    throw new Error('Неизвестный тип записи');
  });
}

async function purgeTrash(kind, id) {
  const type = String(kind || '');
  const numericId = Number(id);
  if (!numericId) throw new Error('Некорректная запись');
  return tx(async () => {
    if (type === 'order') {
      const row = await one('SELECT id, date, auto FROM orders WHERE id = ? AND deleted_at IS NOT NULL', [
        numericId
      ]);
      if (!row) throw new Error('Заказ в корзине не найден');
      await run('DELETE FROM orders WHERE id = ?', [numericId]);
      await rebuildStock();
      await audit('order', numericId, 'purge', `${row.date} · ${row.auto}`);
      return { kind: type, id: numericId };
    }
    if (type === 'purchase') {
      const row = await one(
        'SELECT id, date, name FROM purchases WHERE id = ? AND deleted_at IS NOT NULL',
        [numericId]
      );
      if (!row) throw new Error('Закупка в корзине не найдена');
      await run('DELETE FROM purchases WHERE id = ?', [numericId]);
      await rebuildStock();
      await audit('purchase', numericId, 'purge', `${row.date} · ${row.name}`);
      return { kind: type, id: numericId };
    }
    throw new Error('Неизвестный тип записи');
  });
}

async function getOrder(orderId) {
  const order = await one(
    'SELECT id, date, auto, car_year, donor_sum, rate, status, created_at FROM orders WHERE id = ? AND deleted_at IS NULL',
    [orderId]
  );
  if (!order) throw new Error('Заказ не найден');
  const works = await all('SELECT name, cost FROM order_works WHERE order_id = ? ORDER BY id', [
    orderId
  ]);
  const items = await all(
    'SELECT name, qty, price_usd, total_rub FROM order_items WHERE order_id = ? ORDER BY id',
    [orderId]
  );
  const photos = await all(
    `SELECT id, kind, mime, bytes, created_at FROM order_photos
     WHERE order_id = ? ORDER BY CASE kind WHEN 'main' THEN 0 ELSE 1 END, id`,
    [orderId]
  );
  return {
    id: order.id,
    date: order.date,
    auto: order.auto,
    car_year: order.car_year == null ? null : Number(order.car_year),
    donor_sum: Number(order.donor_sum),
    rate: Number(order.rate),
    status: order.status || 'new',
    created_at: order.created_at,
    works: works.map((w) => ({ name: w.name, cost: Number(w.cost) })),
    items: items.map((i) => ({
      name: i.name,
      qty: Number(i.qty),
      price_usd: Number(i.price_usd),
      total_rub: Number(i.total_rub)
    })),
    photos: photos.map((p) => ({
      id: p.id,
      kind: p.kind,
      mime: p.mime,
      bytes: Number(p.bytes) || 0,
      created_at: p.created_at
    }))
  };
}

async function getOrderPhoto(photoId) {
  const row = await one(
    'SELECT id, order_id, kind, mime, bytes, data FROM order_photos WHERE id = ?',
    [Number(photoId)]
  );
  if (!row) throw new Error('Фото не найдено');
  let data = row.data;
  if (data instanceof ArrayBuffer) {
    data = new Uint8Array(data);
  } else if (!(data instanceof Uint8Array)) {
    data = new Uint8Array(data || []);
  }
  return {
    id: Number(row.id),
    order_id: Number(row.order_id),
    kind: row.kind,
    mime: row.mime,
    bytes: Number(row.bytes) || data.byteLength,
    data: data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
  };
}

async function getOrderThumb(photoId) {
  const row = await one('SELECT id, thumb FROM order_photos WHERE id = ?', [Number(photoId)]);
  if (!row) throw new Error('Фото не найдено');
  let data = row.thumb;
  if (data instanceof ArrayBuffer) data = new Uint8Array(data);
  else if (!(data instanceof Uint8Array)) data = new Uint8Array(data || []);
  return {
    id: Number(row.id),
    data: data.byteLength ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) : null
  };
}

async function setOrderThumb(payload) {
  const p = payload || {};
  const id = Number(p.id);
  const row = await one('SELECT id FROM order_photos WHERE id = ?', [id]);
  if (!row) throw new Error('Фото не найдено');
  const { bytes } = normalizePhoto({ data: p.data, mime: 'image/jpeg' });
  await run('UPDATE order_photos SET thumb = ? WHERE id = ?', [bytes, id]);
  return { id, bytes: bytes.byteLength };
}

async function addOrderPhotoToOrder(payload) {
  const p = payload || {};
  const orderId = Number(p.orderId);
  const kind = p.kind === 'main' ? 'main' : 'extra';
  const exists = await one('SELECT id FROM orders WHERE id = ? AND deleted_at IS NULL', [orderId]);
  if (!exists) throw new Error('Заказ не найден');
  return tx(async () => {
    if (kind === 'extra') {
      const count = Number(
        await scalar("SELECT COUNT(*) FROM order_photos WHERE order_id = ? AND kind = 'extra'", [orderId])
      );
      if (count >= MAX_EXTRA_PHOTOS) {
        throw new Error(`Можно добавить не больше ${MAX_EXTRA_PHOTOS} дополнительных фото`);
      }
    } else {
      await run("DELETE FROM order_photos WHERE order_id = ? AND kind = 'main'", [orderId]);
    }
    await addOrderPhoto(orderId, kind, p);
    const id = Number(await scalar('SELECT last_insert_rowid() AS id'));
    return { id, orderId, kind };
  });
}

async function removeOrderPhoto(photoId) {
  const row = await one('SELECT id, order_id FROM order_photos WHERE id = ?', [Number(photoId)]);
  if (!row) throw new Error('Фото не найдено');
  await run('DELETE FROM order_photos WHERE id = ?', [row.id]);
  return { id: row.id, orderId: row.order_id };
}

function normalizeOrderPayload(payload) {
  const p = payload || {};
  const date = normalizeDay(p.date);
  const auto = String(p.auto == null ? '' : p.auto).trim();
  if (!auto) throw new Error('Укажите автомобиль');

  let carYear = null;
  const yearRaw = p.carYear != null ? p.carYear : p.car_year;
  if (yearRaw != null && String(yearRaw).trim() !== '') {
    const year = Number(yearRaw);
    if (!Number.isInteger(year) || year < 1900 || year > new Date().getFullYear() + 1) {
      throw new Error('Укажите корректный год выпуска');
    }
    carYear = year;
  }

  const works = [];
  for (const raw of p.works || []) {
    const name = String(raw && raw.name ? raw.name : '').trim();
    if (!name) continue;
    const cost = Number(raw.cost);
    if (!Number.isFinite(cost) || cost < 0) {
      throw new Error(`Некорректная стоимость работы «${name}»`);
    }
    works.push({ name, cost });
  }
  if (!works.length) throw new Error('Добавьте хотя бы одну работу');

  const items = [];
  for (const raw of p.items || []) {
    const name = String(raw && raw.name ? raw.name : '').trim();
    if (!name) continue;
    const qty = Number(raw.qty);
    const price = Number(raw.price_usd != null ? raw.price_usd : raw.price);
    if (!(qty > 0)) throw new Error(`Некорректное количество патрона «${name}»`);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`Некорректная цена патрона «${name}»`);
    }
    items.push({ name, qty, price_usd: price });
  }

  let donorSum = Number(p.donorSum != null ? p.donorSum : p.donor_sum || 0);
  if (!Number.isFinite(donorSum) || donorSum < 0) {
    throw new Error('Некорректная сумма доноров');
  }
  donorSum = round2(donorSum);

  return {
    date,
    auto,
    carYear,
    works,
    items,
    donorSum,
    mainPhoto: p.mainPhoto || null,
    extraPhotos: Array.isArray(p.extraPhotos) ? p.extraPhotos : []
  };
}

function normalizePhoto(photo) {
  if (!photo) throw new Error('Пустое фото');
  let bytes = photo.data != null ? photo.data : photo;
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array) || !bytes.byteLength) {
    throw new Error('Некорректный файл фото');
  }
  if (bytes.byteLength > MAX_PHOTO_BYTES) {
    throw new Error('Фото слишком большое — выберите файл меньше 2,5 МБ');
  }
  const mime = String(photo.mime || 'image/jpeg').toLowerCase();
  if (!/^image\/(jpeg|png|webp)$/.test(mime)) {
    throw new Error('Поддерживаются только JPEG, PNG и WebP');
  }
  return { bytes, mime };
}

async function addOrderPhoto(orderId, kind, photo) {
  const { bytes, mime } = normalizePhoto(photo);
  let thumb = null;
  if (photo && photo.thumb) {
    try {
      thumb = normalizePhoto({ data: photo.thumb, mime: 'image/jpeg' }).bytes;
    } catch (_) {
      thumb = null;
    }
  }
  await run(
    'INSERT INTO order_photos(order_id, kind, mime, bytes, data, thumb) VALUES(?, ?, ?, ?, ?, ?)',
    [orderId, kind, mime, bytes.byteLength, bytes, thumb]
  );
}

async function saveOrderPhotos(orderId, p) {
  if (p.mainPhoto) {
    await run("DELETE FROM order_photos WHERE order_id = ? AND kind = 'main'", [orderId]);
    await addOrderPhoto(orderId, 'main', p.mainPhoto);
  }
  const extras = Array.isArray(p.extraPhotos) ? p.extraPhotos.slice(0, MAX_EXTRA_PHOTOS) : [];
  for (const photo of extras) await addOrderPhoto(orderId, 'extra', photo);
}

async function createOrder(payload) {
  const p = normalizeOrderPayload(payload);
  return tx(async () => {
    const rate = await getRateForDate(p.date);
    await run('INSERT INTO orders(date, auto, car_year, donor_sum, rate) VALUES(?, ?, ?, ?, ?)', [
      p.date,
      p.auto,
      p.carYear,
      p.donorSum,
      rate
    ]);
    const id = Number(await scalar('SELECT last_insert_rowid() AS id'));
    for (const work of p.works) {
      await run('INSERT INTO order_works(order_id, name, cost) VALUES(?, ?, ?)', [
        id,
        work.name,
        work.cost
      ]);
    }
    for (const item of p.items) {
      const totalRub = round2(item.qty * item.price_usd * rate);
      await run(
        'INSERT INTO order_items(order_id, name, qty, price_usd, total_rub) VALUES(?, ?, ?, ?, ?)',
        [id, item.name, item.qty, item.price_usd, totalRub]
      );
    }
    await saveOrderPhotos(id, p);
    const warnings = await applyStockDelta([], p.items);
    await audit('order', id, 'create', `${p.date} · ${p.auto}`);
    return { id, rate, warnings };
  });
}

async function updateOrder(orderId, payload) {
  const p = normalizeOrderPayload(payload);
  const existing = await one('SELECT id FROM orders WHERE id = ?', [orderId]);
  if (!existing) throw new Error('Заказ не найден');
  return tx(async () => {
    const oldItems = await getOrderItems(orderId);
    const rate = await getRateForDate(p.date);
    await run('UPDATE orders SET date = ?, auto = ?, car_year = ?, donor_sum = ?, rate = ? WHERE id = ?', [
      p.date,
      p.auto,
      p.carYear,
      p.donorSum,
      rate,
      orderId
    ]);
    await run('DELETE FROM order_works WHERE order_id = ?', [orderId]);
    await run('DELETE FROM order_items WHERE order_id = ?', [orderId]);
    for (const work of p.works) {
      await run('INSERT INTO order_works(order_id, name, cost) VALUES(?, ?, ?)', [
        orderId,
        work.name,
        work.cost
      ]);
    }
    for (const item of p.items) {
      const totalRub = round2(item.qty * item.price_usd * rate);
      await run(
        'INSERT INTO order_items(order_id, name, qty, price_usd, total_rub) VALUES(?, ?, ?, ?, ?)',
        [orderId, item.name, item.qty, item.price_usd, totalRub]
      );
    }
    const warnings = await applyStockDelta(oldItems, p.items);
    await audit('order', orderId, 'update', `${p.date} · ${p.auto}`);
    return { id: orderId, rate, warnings };
  });
}

async function setOrderStatus(payload) {
  const p = payload || {};
  const id = Number(p.id);
  const status = String(p.status || '');
  if (!['new', 'ready', 'issued'].includes(status)) throw new Error('Некорректный статус');
  const row = await one('SELECT id, date, auto FROM orders WHERE id = ? AND deleted_at IS NULL', [id]);
  if (!row) throw new Error('Заказ не найден');
  await run('UPDATE orders SET status = ? WHERE id = ?', [status, id]);
  const labels = { new: 'в работе', ready: 'готов', issued: 'выдан' };
  await audit('order', id, 'status', `${row.date} · ${row.auto} → ${labels[status]}`);
  return { id, status };
}

async function deleteOrder(orderId) {  const existing = await one('SELECT id, date, auto FROM orders WHERE id = ? AND deleted_at IS NULL', [
    orderId
  ]);
  if (!existing) throw new Error('Заказ не найден');
  return tx(async () => {
    await run('UPDATE orders SET deleted_at = ? WHERE id = ?', [
      new Date().toISOString(),
      orderId
    ]);
    await rebuildStock();
    await audit('order', orderId, 'delete', `${existing.date} · ${existing.auto} → корзина`);
    return { warnings: [] };
  });
}

/* ------------------------------------------------------------------ */
/*  Закупки                                                           */
/* ------------------------------------------------------------------ */

async function listPurchases() {
  const rows = await all(
    'SELECT id, date, name, qty, price_usd, total_usd, my_share_rub, rate FROM purchases WHERE deleted_at IS NULL ORDER BY date DESC, id DESC'
  );
  return rows.map((p) => ({
    id: p.id,
    date: p.date,
    name: p.name,
    qty: Number(p.qty),
    price_usd: Number(p.price_usd),
    total_usd: Number(p.total_usd),
    my_share_rub: Number(p.my_share_rub),
    rate: Number(p.rate),
    full_rub: round2(Number(p.total_usd) * Number(p.rate))
  }));
}

async function createPurchases(payload) {
  const p = payload || {};
  const date = normalizeDay(p.date);
  const positions = [];
  for (const raw of p.positions || []) {
    const name = String(raw && raw.name ? raw.name : '').trim();
    if (!name) continue;
    const qty = Number(raw.qty);
    const price = Number(raw.price_usd != null ? raw.price_usd : raw.price);
    if (!(qty > 0)) throw new Error(`Некорректное количество «${name}»`);
    if (!Number.isFinite(price) || price < 0) {
      throw new Error(`Некорректная цена «${name}»`);
    }
    positions.push({ name, qty, price });
  }
  if (!positions.length) throw new Error('Добавьте хотя бы одну позицию');
  const explicitRate = Number(p.rate);
  if (p.rate != null && p.rate !== '' && (!Number.isFinite(explicitRate) || explicitRate <= 0)) {
    throw new Error('Укажите корректный курс (число больше 0)');
  }

  return tx(async () => {
    const rate = explicitRate > 0 ? explicitRate : await getRateForDate(date);
    for (const pos of positions) {
      const total = round2(pos.qty * pos.price);
      const myShare = round2((total * rate) / 2);
      await run(
        'INSERT INTO purchases(date, name, qty, price_usd, total_usd, my_share_rub, rate) VALUES(?, ?, ?, ?, ?, ?, ?)',
        [date, pos.name, pos.qty, pos.price, total, myShare, rate]
      );
      const purchaseId = Number(await scalar('SELECT last_insert_rowid() AS id'));
      await audit('purchase', purchaseId, 'create', `${date} · ${pos.name}`);
      await addStock(pos.name, pos.qty, pos.price);
    }
    return { count: positions.length, rate };
  });
}

/**
 * Полный пересчёт склада по истории: закупки → списания по заказам.
 * Нужен после изменения/удаления закупки, иначе средневзвешенная цена
 * и остатки становятся несогласованными.
 */
async function rebuildStock() {
  const purchases = await all(
    'SELECT id, date, name, qty, price_usd FROM purchases WHERE deleted_at IS NULL ORDER BY date, id'
  );
  const orderItems = await all(
    `SELECT o.id AS order_id, o.date, oi.id AS item_id, oi.name, oi.qty
     FROM order_items oi JOIN orders o ON o.id = oi.order_id
     WHERE o.deleted_at IS NULL
     ORDER BY o.date, o.id, oi.id`
  );
  const adjustments = await all(
    'SELECT id, date, name, qty_delta FROM stock_adjustments ORDER BY date, id'
  ).catch(() => []);
  const patrons = await all('SELECT name, price_usd FROM price_patrons');
  const patronPriceMap = new Map();
  for (const p of patrons) patronPriceMap.set(foldName(p.name), Number(p.price_usd) || 0);

  const events = [];
  for (const p of purchases) {
    events.push({
      date: p.date,
      kind: 0,
      id: Number(p.id),
      name: p.name,
      qty: Number(p.qty),
      price: Number(p.price_usd),
      delta: 0
    });
  }
  for (const i of orderItems) {
    events.push({
      date: i.date,
      kind: 1,
      id: Number(i.order_id) * 100000 + Number(i.item_id),
      name: i.name,
      qty: Number(i.qty),
      price: 0,
      delta: 0
    });
  }
  for (const a of adjustments) {
    events.push({
      date: a.date,
      kind: 2,
      id: Number(a.id),
      name: a.name,
      qty: 0,
      price: 0,
      delta: Number(a.qty_delta)
    });
  }
  events.sort(
    (a, b) => a.date.localeCompare(b.date) || a.kind - b.kind || a.id - b.id
  );

  const stock = new Map();
  for (const ev of events) {
    const key = foldName(ev.name);
    if (!key) continue;
    let row = stock.get(key);
    if (ev.kind === 0) {
      const oldQty = row ? row.qty : 0;
      const oldAvg = row ? row.avg : 0;
      const newQty = oldQty + ev.qty;
      const newAvg = newQty > 0 ? round2((oldQty * oldAvg + ev.qty * ev.price) / newQty) : round2(ev.price);
      stock.set(key, { name: row ? row.name : ev.name, qty: newQty, avg: newAvg });
    } else {
      if (!row) {
        row = { name: ev.name, qty: 0, avg: patronPriceMap.get(key) || 0 };
        stock.set(key, row);
      }
      if (ev.kind === 1) row.qty -= ev.qty;
      else row.qty += ev.delta;
    }
  }

  await run('DELETE FROM stock');
  for (const row of stock.values()) {
    const qty = Number(row.qty) || 0;
    const avg = Number(row.avg) || 0;
    await run('INSERT INTO stock(name, qty, avg_price_usd, total_usd) VALUES(?, ?, ?, ?)', [
      row.name,
      qty,
      avg,
      round2(qty * avg)
    ]);
  }
}

async function getPurchase(id) {
  const row = await one(
    'SELECT id, date, name, qty, price_usd, total_usd, my_share_rub, rate FROM purchases WHERE id = ? AND deleted_at IS NULL',
    [id]
  );
  return row || null;
}

function salaryPeriodWarning(dates) {
  return getLastSalaryEnd().then((lastEnd) => {
    if (!lastEnd) return [];
    const hit = dates.some((date) => date && date <= lastEnd);
    return hit
      ? ['Закупка входит в уже рассчитанный период зарплаты — прошлые квитки не изменятся.']
      : [];
  });
}

async function updatePurchase(id, payload) {
  const p = payload || {};
  const existing = await getPurchase(Number(id));
  if (!existing) throw new Error('Закупка не найдена');
  const date = normalizeDay(p.date);
  const name = String(p.name || '').trim();
  const qty = Number(p.qty);
  const price = Number(p.price_usd != null ? p.price_usd : p.price);
  if (!name) throw new Error('Укажите название патрона');
  if (!(qty > 0)) throw new Error('Количество должно быть больше 0');
  if (!Number.isFinite(price) || price < 0) throw new Error('Укажите корректную цену');
  const explicitRate = Number(p.rate);
  if (p.rate != null && p.rate !== '' && (!Number.isFinite(explicitRate) || explicitRate <= 0)) {
    throw new Error('Укажите корректный курс (число больше 0)');
  }

  const warnings = await salaryPeriodWarning([existing.date, date]);
  return tx(async () => {
    const rate = explicitRate > 0 ? explicitRate : await getRateForDate(date);
    const total = round2(qty * price);
    const myShare = round2((total * rate) / 2);
    await run(
      'UPDATE purchases SET date = ?, name = ?, qty = ?, price_usd = ?, total_usd = ?, my_share_rub = ?, rate = ? WHERE id = ?',
      [date, name, qty, price, total, myShare, rate, existing.id]
    );
    await rebuildStock();
    await audit('purchase', existing.id, 'update', `${date} · ${name}`);
    return { id: existing.id, rate, warnings };
  });
}

async function removePurchase(id) {
  const existing = await getPurchase(Number(id));
  if (!existing) throw new Error('Закупка не найдена');
  const warnings = await salaryPeriodWarning([existing.date]);
  return tx(async () => {
    await run('UPDATE purchases SET deleted_at = ? WHERE id = ?', [
      new Date().toISOString(),
      existing.id
    ]);
    await rebuildStock();
    await audit('purchase', existing.id, 'delete', `${existing.date} · ${existing.name} → корзина`);
    return { warnings };
  });
}

async function listStockAdjustments(name) {
  const rows = await all(
    'SELECT id, date, name, qty_delta, reason, created_at FROM stock_adjustments ORDER BY date DESC, id DESC'
  );
  const key = name ? foldName(name) : null;
  return rows
    .filter((row) => !key || foldName(row.name) === key)
    .map((row) => ({
      id: row.id,
      date: row.date,
      name: row.name,
      qty_delta: Number(row.qty_delta),
      reason: row.reason,
      created_at: row.created_at
    }));
}

async function adjustStock(payload) {
  const p = payload || {};
  const name = String(p.name || '').trim();
  if (!name) throw new Error('Укажите название позиции');
  const date = normalizeDay(p.date || todayISO());
  const actual = Number(p.actualQty);
  if (!Number.isFinite(actual) || actual < 0) {
    throw new Error('Фактический остаток должен быть числом ≥ 0');
  }
  const reason = String(p.reason || '').trim().slice(0, 200) || 'Инвентаризация';
  return tx(async () => {
    const row = await findStock(name);
    const before = row ? Number(row.qty) || 0 : 0;
    const delta = round2(actual - before);
    if (!delta) throw new Error('Фактический остаток не отличается от текущего');
    await run(
      'INSERT INTO stock_adjustments(date, name, qty_delta, reason, created_at) VALUES(?, ?, ?, ?, ?)',
      [date, name, delta, reason, new Date().toISOString()]
    );
    await rebuildStock();
    return { name, before, after: actual, delta, date, reason };
  });
}

/* ------------------------------------------------------------------ */
/*  Зарплата и квитки (этап 2)                                        */
/* ------------------------------------------------------------------ */

async function getSalarySettings() {
  const rentRaw = Number(await getSetting('rent_per_month', DEFAULT_SETTINGS.rent_per_month));
  const rentPerMonth = !Number.isFinite(rentRaw) || rentRaw <= 0 ? 4000 : rentRaw;
  const carryFlag = String(await getSetting('carry_uncovered_purchase', '0')) === '1';
  const carryRaw = Number(await getSetting('purchase_carry', '0'));
  const carryValue = carryFlag && Number.isFinite(carryRaw) && carryRaw > 0 ? carryRaw : 0;
  return { rentPerMonth, carryFlag, carryValue };
}

async function getLastSalaryEnd() {
  const row = await one('SELECT MAX(period_end) AS d FROM salary_calcs');
  return row && row.d ? String(row.d) : null;
}

async function getEarliestDataDate() {
  const order = await one('SELECT MIN(date) AS d FROM orders WHERE archived = 0 AND deleted_at IS NULL');
  const purchase = await one('SELECT MIN(date) AS d FROM purchases WHERE deleted_at IS NULL');
  const a = order && order.d ? String(order.d) : null;
  const b = purchase && purchase.d ? String(purchase.d) : null;
  if (!a) return b;
  if (!b) return a;
  return a < b ? a : b;
}

async function getPaidRentMonths() {
  const rows = await all('SELECT DISTINCT month FROM salary_rent_months');
  return new Set(rows.map((r) => r.month));
}

/** Данные периода: заказы и закупки от start до последней даты. */
async function gatherSalary() {
  const lastEnd = await getLastSalaryEnd();
  const start = lastEnd ? addDays(lastEnd, 1) : await getEarliestDataDate();
  if (!start) return { empty: true, lastEnd };

  const orderRows = await all(
    `
    SELECT o.id, o.date, o.auto, o.donor_sum,
      COALESCE((SELECT SUM(w.cost) FROM order_works w WHERE w.order_id = o.id), 0) AS works_sum
    FROM orders o
    WHERE o.archived = 0 AND o.deleted_at IS NULL AND o.date >= ?
    ORDER BY o.date, o.id
  `,
    [start]
  );

  const workRows = await all(
    `
    SELECT w.order_id, w.name, w.cost
    FROM order_works w
    JOIN orders o ON o.id = w.order_id
    WHERE o.archived = 0 AND o.deleted_at IS NULL AND o.date >= ?
  `,
    [start]
  );

  const purchaseRows = await all(
    `SELECT id, date, name, qty, price_usd, total_usd, rate
     FROM purchases WHERE date >= ? AND deleted_at IS NULL ORDER BY date, id`,
    [start]
  );

  if (!orderRows.length && !purchaseRows.length) return { empty: true, lastEnd };

  let end = orderRows.length ? orderRows[orderRows.length - 1].date : null;
  if (purchaseRows.length) {
    const purchaseEnd = purchaseRows[purchaseRows.length - 1].date;
    if (!end || purchaseEnd > end) end = purchaseEnd;
  }
  if (!end || end < start) end = start;

  const remniByOrder = new Map();
  const worksByOrder = new Map();
  for (const work of workRows) {
    if (!worksByOrder.has(work.order_id)) worksByOrder.set(work.order_id, []);
    worksByOrder.get(work.order_id).push({ name: work.name, cost: round2(work.cost) });
    if (foldName(work.name) === 'ремни') {
      remniByOrder.set(work.order_id, (remniByOrder.get(work.order_id) || 0) + Number(work.cost));
    }
  }

  const orders = orderRows.map((o) => {
    const workSum = round2(o.works_sum);
    const remniSum = round2(remniByOrder.get(o.id) || 0);
    const donorSum = round2(o.donor_sum);
    return {
      id: o.id,
      date: o.date,
      auto: o.auto,
      workSum,
      remniSum,
      donorSum,
      works: worksByOrder.get(o.id) || [],
      total: round2(workSum + donorSum)
    };
  });

  const purchases = purchaseRows.map((p) => ({
    id: p.id,
    date: p.date,
    name: p.name,
    qty: Number(p.qty),
    price_usd: Number(p.price_usd),
    total_usd: Number(p.total_usd),
    rate: Number(p.rate),
    fullRub: round2(Number(p.total_usd) * Number(p.rate))
  }));

  return {
    empty: false,
    lastEnd,
    start,
    end,
    orders,
    purchases,
    periodMonths: monthsBetween(start, end)
  };
}

function salaryMeta(g, calc, inputs) {
  return {
    period: `${dateRu(g.start)} - ${dateRu(g.end)}`,
    periodMonths: g.periodMonths,
    rentMonths: calc.rentMonths,
    extraSkipped: calc.extraSkipped,
    invalidMonths: inputs.invalidMonths,
    carryIn: calc.carryIn,
    carryOut: calc.carryOut,
    orderCount: g.orders.length,
    purchaseCount: g.purchases.length,
    fingerprint: fingerprint(g, calc)
  };
}

async function salaryPreview(extraMonthsRaw, paidRaw) {
  const g = await gatherSalary();
  if (g.empty) return { empty: true, lastCalcDate: g.lastEnd || null };

  const inputs = parseSalaryInputs(extraMonthsRaw, paidRaw);
  const cfg = await getSalarySettings();
  const paidMonths = await getPaidRentMonths();
  const calc = computeSalary(g, inputs.extraMonths, inputs.paidAmount, paidMonths, cfg);
  const slip = buildSlip(g, calc);
  slip.live = true;
  return { empty: false, slip, meta: salaryMeta(g, calc, inputs) };
}

async function salaryCommit(extraMonthsRaw, paidRaw, expectedFingerprint) {
  return tx(async () => {
    const g = await gatherSalary();
    if (g.empty) return { ok: false, reason: 'empty', lastCalcDate: g.lastEnd || null };

    const inputs = parseSalaryInputs(extraMonthsRaw, paidRaw);
    const cfg = await getSalarySettings();
    const paidMonths = await getPaidRentMonths();
    const calc = computeSalary(g, inputs.extraMonths, inputs.paidAmount, paidMonths, cfg);
    const fresh = fingerprint(g, calc);
    const meta = salaryMeta(g, calc, inputs);
    const slip = buildSlip(g, calc);

    // Данные изменились, пока висел предпросмотр: не пишем молча другое число.
    if (expectedFingerprint && expectedFingerprint !== fresh) {
      slip.live = true;
      return { ok: false, reason: 'changed', slip, meta };
    }

    const createdAt = new Date().toISOString();
    await run(
      `INSERT INTO salary_calcs(
         period_start, period_end, remni, other_works, donor_total, purchase_period,
         carry_in, purchase_full, share_j, accrued, rent_amount, rent_per_month,
         paid_amount, total_final, carry_out, order_count, purchase_count,
         schema_version, slip_json, created_at
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        g.start,
        g.end,
        calc.remniTotal,
        calc.otherWorks,
        calc.donorTotal,
        calc.purchasePeriod,
        calc.carryIn,
        calc.purchaseFull,
        calc.shareJ,
        calc.accrued,
        calc.rentAmount,
        calc.rentPerMonth,
        calc.paidAmount,
        calc.totalFinal,
        calc.carryOut,
        g.orders.length,
        g.purchases.length,
        SLIP_SCHEMA_VERSION,
        JSON.stringify(slip),
        createdAt
      ]
    );
    const id = Number(await scalar('SELECT last_insert_rowid() AS id'));
    for (const month of calc.rentMonths) {
      await run('INSERT INTO salary_rent_months(calc_id, month) VALUES(?, ?)', [id, month]);
    }
    await setSetting('purchase_carry', String(calc.carryOut));

    return {
      ok: true,
      id,
      period: slip.period,
      totalFinal: calc.totalFinal,
      accrued: calc.accrued,
      rentAmount: calc.rentAmount,
      paidAmount: calc.paidAmount,
      remniTotal: calc.remniTotal,
      purchaseFull: calc.purchaseFull,
      shareJ: calc.shareJ,
      carryOut: calc.carryOut,
      extraSkipped: calc.extraSkipped
    };
  });
}

async function salaryUndo() {
  return tx(async () => {
    const last = await one('SELECT * FROM salary_calcs ORDER BY id DESC LIMIT 1');
    if (!last) throw new Error('Расчётов ещё нет — отменять нечего');
    const cfg = await getSalarySettings();
    // Возвращаем перенос, который был на входе этого расчёта.
    await setSetting('purchase_carry', cfg.carryFlag ? String(Number(last.carry_in) || 0) : '0');
    await run('DELETE FROM salary_calcs WHERE id = ?', [last.id]);
    return {
      id: last.id,
      period: `${dateRu(last.period_start)} - ${dateRu(last.period_end)}`,
      totalFinal: Number(last.total_final) || 0
    };
  });
}

async function listReceipts() {
  const rows = await all(`
    SELECT id, period_start, period_end, total_final, accrued, rent_amount, paid_amount,
           order_count, purchase_count, carry_in, carry_out, created_at, schema_version
    FROM salary_calcs
    ORDER BY id DESC
  `);
  return rows.map((r) => ({
    id: r.id,
    period: `${dateRu(r.period_start)} - ${dateRu(r.period_end)}`,
    period_start: r.period_start,
    period_end: r.period_end,
    total_final: Number(r.total_final) || 0,
    accrued: Number(r.accrued) || 0,
    rent_amount: Number(r.rent_amount) || 0,
    paid_amount: Number(r.paid_amount) || 0,
    order_count: Number(r.order_count) || 0,
    purchase_count: Number(r.purchase_count) || 0,
    carry_in: Number(r.carry_in) || 0,
    carry_out: Number(r.carry_out) || 0,
    created_at: r.created_at,
    schema_version: Number(r.schema_version) || 0
  }));
}

/** Приведение квитка любой версии к схеме 3 (как normalizeSlip в Code.gs). */
function normalizeSlip(input) {
  const d = input && typeof input === 'object' ? input : {};
  const n = (v) => {
    const x = Number(v);
    return Number.isFinite(x) ? x : 0;
  };

  if (d.schema == null) {
    if (d.purchaseFull == null) d.purchaseFull = n(d.purchaseTotal) * 2;
    if (d.shareJ == null) d.shareJ = n(d.patronShare != null ? d.patronShare : d.jAmount);
    if (d.accrued == null) d.accrued = n(d.subtotal);
    if (d.totalFinal == null) d.totalFinal = n(d.calcTotal != null ? d.calcTotal : d.remaining);
    d.schema = 2;
  }

  d.tooNew = Number(d.schema) > SLIP_SCHEMA_VERSION;
  d.remniRevenue = n(d.remniRevenue);
  d.purchaseFull = n(d.purchaseFull);
  d.purchasePeriod = d.purchasePeriod != null ? n(d.purchasePeriod) : d.purchaseFull;
  d.carryIn = n(d.carryIn);
  d.carryOut = n(d.carryOut);
  d.hasPurchase = d.hasPurchase != null ? !!d.hasPurchase : d.purchaseFull > 0;
  d.shareJ = n(d.shareJ);
  d.jAmount = d.shareJ;
  d.worksTotal = n(d.worksTotal);
  d.donorTotal = n(d.donorTotal);
  d.accrued = n(d.accrued);
  d.subtotal = d.accrued;
  d.rentAmount = n(d.rentAmount);
  d.rentPerMonth = n(d.rentPerMonth);
  d.paidAmount = n(d.paidAmount);
  d.totalFinal = n(d.totalFinal);
  d.calcTotal = d.totalFinal;
  d.remaining = d.totalFinal;
  d.orders = Array.isArray(d.orders) ? d.orders : [];
  d.purchases = Array.isArray(d.purchases) ? d.purchases : [];
  d.rentMonths = Array.isArray(d.rentMonths) ? d.rentMonths : [];
  d.orderCount = d.orderCount != null ? n(d.orderCount) : d.orders.length;
  if (d.ordersTotal == null) {
    d.ordersTotal = d.orders.reduce((sum, o) => sum + n(o.total), 0);
  }
  d.purchases.forEach((p) => {
    if (p.totalRub == null) p.totalRub = n(p.myShare) * 2;
  });
  return d;
}

async function getReceipt(id) {
  const row = await one(
    'SELECT id, slip_json, created_at, schema_version FROM salary_calcs WHERE id = ?',
    [id]
  );
  if (!row) throw new Error('Квиток не найден');

  let slip;
  try {
    slip = normalizeSlip(JSON.parse(row.slip_json));
  } catch (e) {
    throw new Error('Данные квитка повреждены');
  }

  const prevRow = await one(
    'SELECT slip_json FROM salary_calcs WHERE id < ? ORDER BY id DESC LIMIT 1',
    [id]
  );
  if (prevRow) {
    try {
      const prev = normalizeSlip(JSON.parse(prevRow.slip_json));
      slip.prev = { period: prev.period, totalFinal: prev.totalFinal };
    } catch (_) {
      /* предыдущий квиток битый — текущий всё равно показываем */
    }
  }

  return { id: row.id, created_at: row.created_at, slip };
}

async function setCarryFlag(value) {
  const on = !!value;
  await tx(async () => {
    await setSetting('carry_uncovered_purchase', on ? '1' : '0');
    if (!on) await setSetting('purchase_carry', '0');
  });
  return { value: on };
}

/* ------------------------------------------------------------------ */
/*  Дашборд и ABC (этап 3)                                            */
/* ------------------------------------------------------------------ */

async function getDashboardData(period) {
  const orders = await all(
    'SELECT id, date, auto, donor_sum FROM orders WHERE deleted_at IS NULL ORDER BY date, id'
  );
  const works = await all(
    'SELECT w.order_id, w.name, w.cost FROM order_works w JOIN orders o ON o.id = w.order_id WHERE o.deleted_at IS NULL'
  );
  const items = await all(
    'SELECT i.order_id, i.name, i.qty, i.total_rub FROM order_items i JOIN orders o ON o.id = i.order_id WHERE o.deleted_at IS NULL'
  );
  const stock = await listStock();
  const rate = await getCurrentRate();
  return buildDashboardData({
    orders,
    works,
    items,
    stock,
    rate,
    period: period || { type: 'all' }
  });
}

/* ------------------------------------------------------------------ */
/*  Архив месяцев (этап 4)                                            */
/* ------------------------------------------------------------------ */

function isMonthKey(value) {
  return /^\d{4}-\d{2}$/.test(String(value || ''));
}

async function listArchiveMonths() {
  const rows = await all(
    'SELECT date, archived FROM orders WHERE deleted_at IS NULL ORDER BY date'
  );
  const lastEnd = await getLastSalaryEnd();
  const map = new Map();

  for (const row of rows) {
    const key = String(row.date || '').slice(0, 7);
    if (!isMonthKey(key)) continue;
    if (!map.has(key)) {
      map.set(key, {
        key,
        label: monthLabel(parseDay(key + '-01')),
        total: 0,
        active: 0,
        archived: 0,
        maxDate: ''
      });
    }
    const item = map.get(key);
    item.total += 1;
    if (Number(row.archived)) item.archived += 1;
    else item.active += 1;
    if (row.date > item.maxDate) item.maxDate = row.date;
  }

  return [...map.values()]
    .sort((a, b) => b.key.localeCompare(a.key))
    .map((item) => {
      let reason = '';
      if (!item.active) reason = 'Месяц уже в архиве';
      else if (!lastEnd) reason = 'Сначала рассчитайте зарплату';
      else if (item.maxDate > lastEnd) reason = 'Есть заказы после последнего расчёта';
      return {
        ...item,
        lastCalcEnd: lastEnd,
        canArchive: item.active > 0 && !!lastEnd && item.maxDate <= lastEnd,
        reason
      };
    });
}

async function archiveMonth(key) {
  if (!isMonthKey(key)) throw new Error('Некорректный месяц');
  const orders = await all(
    'SELECT date, archived FROM orders WHERE substr(date, 1, 7) = ? AND deleted_at IS NULL',
    [key]
  );
  if (!orders.length) throw new Error('В этом месяце нет заказов');
  const active = orders.filter((order) => !Number(order.archived));
  if (!active.length) throw new Error('Месяц уже в архиве');

  const lastEnd = await getLastSalaryEnd();
  if (!lastEnd) throw new Error('Сначала рассчитайте зарплату за этот месяц');
  const maxDate = active.reduce((max, order) => (order.date > max ? order.date : max), '');
  if (maxDate > lastEnd) {
    throw new Error('В месяце есть заказы после последнего расчёта. Сначала рассчитайте зарплату.');
  }

  await run(
    'UPDATE orders SET archived = 1 WHERE substr(date, 1, 7) = ? AND deleted_at IS NULL',
    [key]
  );
  return { key, count: active.length };
}

async function unarchiveMonth(key) {
  if (!isMonthKey(key)) throw new Error('Некорректный месяц');
  const orders = await all(
    'SELECT id FROM orders WHERE substr(date, 1, 7) = ? AND archived = 1 AND deleted_at IS NULL',
    [key]
  );
  if (!orders.length) throw new Error('В этом месяце нет архивных заказов');
  await run(
    'UPDATE orders SET archived = 0 WHERE substr(date, 1, 7) = ? AND archived = 1 AND deleted_at IS NULL',
    [key]
  );
  return { key, count: orders.length };
}

/* ------------------------------------------------------------------ */
/*  Прайсы                                                            */
/* ------------------------------------------------------------------ */

async function listPatrons() {
  const rows = await all('SELECT id, name, price_usd FROM price_patrons');
  return rows
    .map((r) => ({ id: r.id, name: r.name, price_usd: Number(r.price_usd) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

async function listWorks() {
  const rows = await all('SELECT id, name, price FROM price_works');
  return rows
    .map((r) => ({ id: r.id, name: r.name, price: Number(r.price) }))
    .sort((a, b) => a.name.localeCompare(b.name, 'ru'));
}

async function upsertPatron(payload) {
  const name = String((payload && payload.name) || '').trim();
  const price = Number(payload && payload.price_usd);
  const editId = payload && payload.id ? Number(payload.id) : 0;
  if (!name) throw new Error('Укажите название');
  if (!Number.isFinite(price) || price < 0) throw new Error('Укажите корректную цену');

  const rows = await all('SELECT id, name FROM price_patrons');
  const key = foldName(name);

  if (editId) {
    if (!rows.some((row) => row.id === editId)) throw new Error('Позиция не найдена');
    if (rows.some((row) => row.id !== editId && foldName(row.name) === key)) {
      throw new Error('Позиция с таким названием уже есть');
    }
    await run('UPDATE price_patrons SET name = ?, price_usd = ? WHERE id = ?', [
      name,
      price,
      editId
    ]);
    return { id: editId };
  }

  const existing = rows.find((row) => foldName(row.name) === key);
  if (existing) {
    await run('UPDATE price_patrons SET price_usd = ? WHERE id = ?', [price, existing.id]);
    return { id: existing.id };
  }
  await run('INSERT INTO price_patrons(name, price_usd) VALUES(?, ?)', [name, price]);
  return { id: Number(await scalar('SELECT last_insert_rowid() AS id')) };
}

async function upsertWork(payload) {
  const name = String((payload && payload.name) || '').trim();
  const price = Number(payload && payload.price);
  const editId = payload && payload.id ? Number(payload.id) : 0;
  if (!name) throw new Error('Укажите название');
  if (!Number.isFinite(price) || price < 0) throw new Error('Укажите корректную цену');

  const rows = await all('SELECT id, name FROM price_works');
  const key = foldName(name);

  if (editId) {
    if (!rows.some((row) => row.id === editId)) throw new Error('Позиция не найдена');
    if (rows.some((row) => row.id !== editId && foldName(row.name) === key)) {
      throw new Error('Позиция с таким названием уже есть');
    }
    await run('UPDATE price_works SET name = ?, price = ? WHERE id = ?', [name, price, editId]);
    return { id: editId };
  }

  const existing = rows.find((row) => foldName(row.name) === key);
  if (existing) {
    await run('UPDATE price_works SET price = ? WHERE id = ?', [price, existing.id]);
    return { id: existing.id };
  }
  await run('INSERT INTO price_works(name, price) VALUES(?, ?)', [name, price]);
  return { id: Number(await scalar('SELECT last_insert_rowid() AS id')) };
}

async function removePatron(id) {
  await run('DELETE FROM price_patrons WHERE id = ?', [id]);
  return { ok: true };
}

async function removeWork(id) {
  await run('DELETE FROM price_works WHERE id = ?', [id]);
  return { ok: true };
}

/* ------------------------------------------------------------------ */
/*  Настройки                                                         */
/* ------------------------------------------------------------------ */

async function setRent(value) {
  const rent = Number(value);
  if (!Number.isFinite(rent) || rent < 0) {
    throw new Error('Укажите корректную аренду (число ≥ 0)');
  }
  await setSetting('rent_per_month', String(rent));
  return { rent };
}

/* ------------------------------------------------------------------ */
/*  Бэкап: экспорт / импорт                                           */
/* ------------------------------------------------------------------ */

function hasSqliteHeader(bytes) {
  const magic = [0x53, 0x51, 0x4c, 0x69, 0x74, 0x65, 0x20, 0x66, 0x6f, 0x72, 0x6d, 0x61, 0x74, 0x20, 0x33, 0x00];
  if (!bytes || bytes.length < magic.length) return false;
  for (let i = 0; i < magic.length; i++) if (bytes[i] !== magic[i]) return false;
  return true;
}

async function opfsDir(create) {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(DB_DIR, { create });
}

async function exportDb() {
  await ensureDb();
  await closeDb();
  try {
    const dir = await opfsDir(false);
    const handle = await dir.getFileHandle(DB_FILE);
    const file = await handle.getFile();
    return await file.arrayBuffer();
  } finally {
    await open();
  }
}

async function importDb(buffer) {
  const bytes = new Uint8Array(buffer);
  if (!hasSqliteHeader(bytes)) {
    throw new Error('Это не файл базы SQLite (garage.db).');
  }
  await ensureDb();
  await closeDb();
  let backup = null;
  try {
    const dir = await opfsDir(true);
    try {
      const oldHandle = await dir.getFileHandle(DB_FILE);
      backup = new Uint8Array(await (await oldHandle.getFile()).arrayBuffer());
    } catch (_) {
      backup = null;
    }
    if (backup) {
      try {
        const snapDir = await backupDir(true);
        const snapHandle = await snapDir.getFileHandle(`garage-${localDateISO()}.db`, {
          create: true
        });
        const snapWriter = await snapHandle.createWritable();
        await snapWriter.write(backup);
        await snapWriter.close();
        await setSetting('last_auto_backup', localDateISO());
      } catch (_) {
        /* резервная копия перед импортом — дополнительная страховка */
      }
    }
    for (const suffix of ['-journal', '-wal', '-shm']) {
      try {
        await dir.removeEntry(DB_FILE + suffix);
      } catch (_) {
        /* файла может не быть */
      }
    }
    const handle = await dir.getFileHandle(DB_FILE, { create: true });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();

    await open();
    const check = await all('PRAGMA integrity_check');
    const ok = check.length > 0 && String(Object.values(check[0])[0]).toLowerCase() === 'ok';
    if (!ok) throw new Error('Проверка целостности импортированной базы не прошла.');
    return { ok: true, bytes: bytes.length };
  } catch (e) {
    try {
      if (backup) {
        const dir = await opfsDir(true);
        const handle = await dir.getFileHandle(DB_FILE, { create: true });
        const writable = await handle.createWritable();
        await writable.write(backup);
        await writable.close();
        await open();
      }
    } catch (_) {
      /* восстановление — best effort */
    }
    throw e;
  }
}

/* ------------------------------------------------------------------ */
/*  Авто-копии в OPFS                                                 */
/* ------------------------------------------------------------------ */

const BACKUP_DIR = 'backups';
const SNAPSHOT_LIMIT = 7;

function localDateISO(d = new Date()) {
  return (
    d.getFullYear() +
    '-' +
    String(d.getMonth() + 1).padStart(2, '0') +
    '-' +
    String(d.getDate()).padStart(2, '0')
  );
}

async function backupDir(create) {
  const root = await navigator.storage.getDirectory();
  const dir = await root.getDirectoryHandle(DB_DIR, { create });
  return dir.getDirectoryHandle(BACKUP_DIR, { create });
}

async function listSnapshots() {
  let dir;
  try {
    dir = await backupDir(false);
  } catch (_) {
    return [];
  }
  const out = [];
  for await (const [name, handle] of dir.entries()) {
    if (!/^garage-\d{4}-\d{2}-\d{2}\.db$/.test(name)) continue;
    try {
      const file = await handle.getFile();
      out.push({ name, date: name.slice(7, 17), bytes: file.size });
    } catch (_) {
      /* пропускаем нечитаемый файл */
    }
  }
  return out.sort((a, b) => b.name.localeCompare(a.name));
}

async function writeSnapshot(name) {
  const bytes = await exportDb();
  const dir = await backupDir(true);
  const handle = await dir.getFileHandle(name, { create: true });
  const writable = await handle.createWritable();
  await writable.write(bytes);
  await writable.close();
  await setSetting('last_auto_backup', localDateISO());
}

async function autoBackup() {
  await ensureDb();
  const today = localDateISO();
  const name = `garage-${today}.db`;
  let snapshots = await listSnapshots();
  let created = false;
  if (!snapshots.some((s) => s.name === name)) {
    await writeSnapshot(name);
    created = true;
  } else {
    await setSetting('last_auto_backup', today);
  }
  const all = await listSnapshots();
  for (const old of all.slice(SNAPSHOT_LIMIT)) {
    try {
      const dir = await backupDir(false);
      await dir.removeEntry(old.name);
    } catch (_) {
      /* не мешаем основной работе */
    }
  }
  snapshots = await listSnapshots();
  return { created, lastAuto: today, snapshots };
}

async function backupStatus() {
  await ensureDb();
  let persisted = false;
  try {
    persisted = await navigator.storage.persisted();
  } catch (_) {
    persisted = false;
  }
  return {
    lastAuto: await getSetting('last_auto_backup', ''),
    lastExport: await getSetting('last_export', ''),
    snapshots: await listSnapshots(),
    persisted
  };
}

async function readSnapshot(name) {
  if (!/^garage-\d{4}-\d{2}-\d{2}\.db$/.test(String(name || ''))) {
    throw new Error('Некорректное имя авто-копии');
  }
  const dir = await backupDir(false);
  const handle = await dir.getFileHandle(name);
  return (await handle.getFile()).arrayBuffer();
}

/**
 * Проверяет SQLite-файл, не заменяя текущую базу: пишет временную копию,
 * открывает её отдельным read-only соединением и делает integrity_check.
 */
async function verifyDatabaseBuffer(buffer) {
  await ensureDb();
  let bytes = buffer;
  if (bytes instanceof ArrayBuffer) bytes = new Uint8Array(bytes);
  if (!(bytes instanceof Uint8Array) || !hasSqliteHeader(bytes)) {
    throw new Error('Это не файл базы SQLite (garage.db)');
  }
  const name = `verify-${Date.now()}-${Math.random().toString(16).slice(2)}.db`;
  const path = `${DB_DIR}/${name}`;
  const dir = await opfsDir(true);
  let handle = null;
  let connection = null;
  try {
    handle = await dir.getFileHandle(name, { create: true });
    const writable = await handle.createWritable();
    await writable.write(bytes);
    await writable.close();
    connection = await sqlite3.open_v2(path, SQLite.SQLITE_OPEN_READONLY, VFS_NAME);
    const check = await allOn(connection, 'PRAGMA integrity_check');
    const integrity = check.length ? String(Object.values(check[0])[0]).toLowerCase() : '';
    if (integrity !== 'ok') throw new Error('Проверка целостности не прошла');
    const version = Number(Object.values((await allOn(connection, 'PRAGMA user_version'))[0])[0]) || 0;
    const orders = Number(Object.values((await allOn(connection, 'SELECT COUNT(*) AS n FROM orders'))[0])[0]) || 0;
    const works = Number(Object.values((await allOn(connection, 'SELECT COUNT(*) AS n FROM order_works'))[0])[0]) || 0;
    const patrons = Number(
      Object.values((await allOn(connection, 'SELECT COUNT(*) AS n FROM price_patrons'))[0])[0]
    ) || 0;
    const photos = Number(
      Object.values((await allOn(connection, 'SELECT COUNT(*) AS n FROM order_photos'))[0])[0]
    ) || 0;
    const purchases = Number(
      Object.values((await allOn(connection, 'SELECT COUNT(*) AS n FROM purchases'))[0])[0]
    ) || 0;
    const last = Object.values((await allOn(connection, 'SELECT MAX(date) AS d FROM orders'))[0])[0];
    return {
      ok: true,
      version,
      orders,
      works,
      patrons,
      photos,
      purchases,
      lastOrder: last || '',
      bytes: bytes.byteLength
    };
  } finally {
    if (connection) {
      try {
        await sqlite3.close(connection);
      } catch (_) {
        /* ignore */
      }
    }
    if (handle) {
      try {
        await dir.removeEntry(name);
      } catch (_) {
        /* ignore */
      }
    }
  }
}

async function backupStats() {
  const buffer = await exportDb();
  return verifyDatabaseBuffer(buffer);
}

async function verifyBackups() {
  await ensureDb();
  const currentCheck = await all('PRAGMA integrity_check');
  const currentOk =
    currentCheck.length && String(Object.values(currentCheck[0])[0]).toLowerCase() === 'ok';
  const current = {
    ok: !!currentOk,
    version: Number(await scalar('PRAGMA user_version')) || 0,
    orders: Number(await scalar('SELECT COUNT(*) FROM orders')) || 0,
    works: Number(await scalar('SELECT COUNT(*) FROM order_works')) || 0,
    patrons: Number(await scalar('SELECT COUNT(*) FROM price_patrons')) || 0,
    lastOrder: (await scalar('SELECT MAX(date) FROM orders')) || ''
  };

  const snapshots = await listSnapshots();
  const results = [];
  for (const snapshot of snapshots) {
    try {
      const buffer = await readSnapshot(snapshot.name);
      const info = await verifyDatabaseBuffer(buffer);
      results.push({ ...snapshot, ...info, ok: true });
    } catch (e) {
      results.push({ ...snapshot, ok: false, error: String(e.message || e) });
    }
  }
  return {
    ok: current.ok && results.every((row) => row.ok),
    current,
    snapshots: results
  };
}

async function restoreSnapshot(name) {
  const bytes = await readSnapshot(name);
  // Перед заменой обязательно сохраняем текущее состояние, даже если
  // сегодняшняя авто-копия уже существует.
  await writeSnapshot(`garage-${localDateISO()}.db`);
  return importDb(bytes);
}

/* ------------------------------------------------------------------ */
/*  Сборка состояния для UI                                           */
/* ------------------------------------------------------------------ */

async function bootstrap() {
  await ensureDb();
  const settings = await getSettings();
  const orders = await listOrders();
  const stock = await listStock();
  const purchases = await listPurchases();
  const patrons = await listPatrons();
  const works = await listWorks();
  const lastSalaryRow = await one(
    'SELECT id, period_start, period_end, total_final, created_at, carry_out FROM salary_calcs ORDER BY id DESC LIMIT 1'
  );
  const salary = lastSalaryRow
    ? {
        id: lastSalaryRow.id,
        period: `${dateRu(lastSalaryRow.period_start)} - ${dateRu(lastSalaryRow.period_end)}`,
        period_start: lastSalaryRow.period_start,
        period_end: lastSalaryRow.period_end,
        total_final: Number(lastSalaryRow.total_final) || 0,
        created_at: lastSalaryRow.created_at,
        carry_out: Number(lastSalaryRow.carry_out) || 0
      }
    : null;
  const version = Number(await scalar('PRAGMA user_version')) || 0;
  return { settings, orders, stock, purchases, patrons, works, salary, version, dbPath: DB_PATH };
}

/* ------------------------------------------------------------------ */
/*  RPC                                                               */
/* ------------------------------------------------------------------ */

const handlers = {
  init: () => bootstrap(),

  'rate.forDate': (p) => getRateForDate(p && p.date).then((rate) => ({ rate })),

  'orders.list': () => listOrders(),
  'orders.listArchived': () => listOrders('archived'),
  'orders.export': () => listOrders('all'),
  'weekly.markSent': (p) => markWeeklyReport(p && p.week),
  'reports.log': (p) => logReport(p),
  'reports.list': (p) => listReports(p && p.limit),
  'trash.list': () => listTrash(),
  'trash.restore': (p) => restoreTrash(p && p.kind, p && p.id),
  'trash.purge': (p) => purgeTrash(p && p.kind, p && p.id),
  'audit.list': (p) => listAudit(p && p.limit),
  'orders.get': (p) => getOrder(Number(p && p.id)),
  'orders.create': (p) => createOrder(p),
  'orders.update': (p) => updateOrder(Number(p && p.id), p),
  'orders.remove': (p) => deleteOrder(Number(p && p.id)),
  'orders.setStatus': (p) => setOrderStatus(p),
  'order_photos.get': (p) => getOrderPhoto(p && p.id),
  'order_photos.thumb': (p) => getOrderThumb(p && p.id),
  'order_photos.setThumb': (p) => setOrderThumb(p),
  'order_photos.add': (p) => addOrderPhotoToOrder(p),
  'order_photos.remove': (p) => removeOrderPhoto(p && p.id),

  'stock.list': () => listStock(),
  'stock.adjust': (p) => adjustStock(p),
  'stock.adjustments': (p) => listStockAdjustments(p && p.name),

  'purchases.list': () => listPurchases(),
  'purchases.create': (p) => createPurchases(p),
  'purchases.update': (p) => updatePurchase(p && p.id, p),
  'purchases.remove': (p) => removePurchase(p && p.id),

  'salary.preview': (p) => salaryPreview(p && p.extraMonths, p && p.paid),
  'salary.commit': (p) =>
    salaryCommit(p && p.extraMonths, p && p.paid, p && p.fingerprint),
  'salary.undo': () => salaryUndo(),
  'salary.receipts': () => listReceipts(),
  'salary.receipt': (p) => getReceipt(Number(p && p.id)),

  'dashboard.stats': (p) => getDashboardData(p && p.period),

  'archive.months': () => listArchiveMonths(),
  'archive.archive': (p) => archiveMonth(p && p.key),
  'archive.restore': (p) => unarchiveMonth(p && p.key),

  'prices.patrons.list': () => listPatrons(),
  'prices.patrons.upsert': (p) => upsertPatron(p),
  'prices.patrons.remove': (p) => removePatron(Number(p && p.id)),
  'prices.works.list': () => listWorks(),
  'prices.works.upsert': (p) => upsertWork(p),
  'prices.works.remove': (p) => removeWork(Number(p && p.id)),

  'settings.setRent': (p) => setRent(p && p.value),
  'settings.setCarryFlag': (p) => setCarryFlag(p && p.value),

  'backup.export': async () => {
    const buffer = await exportDb();
    await setSetting('last_export', localDateISO());
    return buffer;
  },
  'backup.import': (p) => importDb(p && p.buffer),
  'backup.auto': () => autoBackup(),
  'backup.snapshotNow': async () => {
    await ensureDb();
    await writeSnapshot(`garage-${localDateISO()}.db`);
    return backupStatus();
  },
  'backup.status': () => backupStatus(),
  'backup.verify': () => verifyBackups(),
  'backup.inspect': (p) => verifyDatabaseBuffer(p && p.buffer),
  'backup.stats': () => backupStats(),
  'backup.snapshot': (p) => readSnapshot(p && p.name),
  'backup.restore': (p) => restoreSnapshot(p && p.name)
};

/**
 * Все операции на одном соединении SQLite выполняются строго по очереди.
 * Без этого быстрый переход между экранами (например, предпросмотр зарплаты
 * ещё считается, а пользователь уже открыл дашборд) запускает два запроса
 * одновременно и SQLite отдаёт «disk I/O error».
 */
let operationQueue = Promise.resolve();

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const id = data.id;

  const task = async () => {
    try {
      const handler = handlers[data.method];
      if (!handler) throw new Error('Неизвестный метод: ' + data.method);
      const result = await handler(data.args || {});
      const transfer = result instanceof ArrayBuffer ? [result] : [];
      self.postMessage({ id, ok: true, result }, transfer);
    } catch (e) {
      self.postMessage({
        id,
        ok: false,
        error: { message: (e && e.message) || String(e) }
      });
    }
  };

  operationQueue = operationQueue.then(task, task);
});
