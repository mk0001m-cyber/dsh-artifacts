/**
 * Чистая логика зарплаты (этап 2).
 *
 * Здесь нет SQL и DOM: только месяцы, парсинг ввода и формула v6.1.
 * Это позволяет прогонять сценарии из runSalaryTest без браузера.
 */

import { round2, num } from './money.js';

export const MONTH_NAMES = [
  'январь', 'февраль', 'март', 'апрель', 'май', 'июнь',
  'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'
];

export const SLIP_SCHEMA_VERSION = 3;

/** «сентябрь 2026», «сент 2026» → «сентябрь 2026»; неоднозначное — null. */
export function parseMonthLabel(str) {
  const m = String(str == null ? '' : str)
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .match(/^([а-яё]{3,})\s+(\d{4})$/);
  if (!m) return null;
  const matches = MONTH_NAMES.filter((name) => name === m[1] || name.startsWith(m[1]));
  if (matches.length !== 1) return null;
  return matches[0] + ' ' + m[2];
}

export function parseDay(iso) {
  const m = String(iso == null ? '' : iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return new Date(NaN);
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function dayString(date) {
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${mm}-${dd}`;
}

export function addDays(iso, days) {
  const d = parseDay(iso);
  if (Number.isNaN(d.getTime())) return iso;
  d.setDate(d.getDate() + days);
  return dayString(d);
}

export function monthLabel(date) {
  return MONTH_NAMES[date.getMonth()] + ' ' + date.getFullYear();
}

/** Месяцы от месяца start до месяца end включительно. */
export function monthsBetween(startIso, endIso) {
  const start = parseDay(startIso);
  const end = parseDay(endIso);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return [];
  const current = new Date(start.getFullYear(), start.getMonth(), 1);
  const last = new Date(end.getFullYear(), end.getMonth(), 1);
  const out = [];
  let guard = 0;
  while (current <= last && guard < 1200) {
    out.push(monthLabel(current));
    current.setMonth(current.getMonth() + 1);
    guard++;
  }
  return out;
}

export function dateRu(iso) {
  const m = String(iso == null ? '' : iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!m) return String(iso == null ? '' : iso);
  return `${m[3]}.${m[2]}.${m[1]}`;
}

/** Разбор ввода диалога: дополнительные месяцы и аванс. */
export function parseSalaryInputs(extraMonthsRaw, paidRaw) {
  const extraMonths = [];
  const invalidMonths = [];
  if (extraMonthsRaw && String(extraMonthsRaw).trim()) {
    String(extraMonthsRaw)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean)
      .forEach((part) => {
        const label = parseMonthLabel(part);
        if (label) extraMonths.push(label);
        else invalidMonths.push(part);
      });
  }

  let paidAmount = 0;
  const payRaw = String(paidRaw == null ? '' : paidRaw).trim().replace(/\s/g, '').replace(/,/g, '.');
  if (payRaw) {
    const n = Number(payRaw);
    if (!Number.isFinite(n) || n < 0) {
      throw new Error(
        `Некорректная сумма выплаты: «${paidRaw}». Укажите число ≥ 0 или оставьте поле пустым.`
      );
    }
    paidAmount = round2(n);
  }

  return {
    extraMonths: [...new Set(extraMonths)],
    invalidMonths,
    paidAmount
  };
}

/**
 * Формула v6.1.
 * @param {object} g { start, end, orders, purchases, periodMonths }
 * @param {string[]} extraMonths
 * @param {number} paidAmount
 * @param {Set<string>} paidMonths
 * @param {{rentPerMonth:number, carryFlag:boolean, carryValue:number}} cfg
 */
export function computeSalary(g, extraMonths, paidAmount, paidMonths, cfg) {
  let rentMonths = g.periodMonths.filter((month) => !paidMonths.has(month));
  const extraNew = extraMonths.filter(
    (month) => !paidMonths.has(month) && !rentMonths.includes(month)
  );
  const extraSkipped = extraMonths.filter(
    (month) => paidMonths.has(month) || rentMonths.includes(month)
  );
  rentMonths = rentMonths.concat(extraNew);

  const rentPerMonth = num(cfg.rentPerMonth, 4000);
  const rentAmount = round2(rentMonths.length * rentPerMonth);

  const remniTotal = round2(g.orders.reduce((sum, o) => sum + num(o.remniSum), 0));
  const otherWorks = round2(
    g.orders.reduce((sum, o) => sum + num(o.workSum), 0) - remniTotal
  );
  const donorTotal = round2(g.orders.reduce((sum, o) => sum + num(o.donorSum), 0));
  const purchasePeriod = round2(g.purchases.reduce((sum, p) => sum + num(p.fullRub), 0));
  const carryIn = cfg.carryFlag ? round2(num(cfg.carryValue, 0)) : 0;
  const purchaseFull = round2(purchasePeriod + carryIn);
  const hasPurchase = purchaseFull > 0;

  let shareJ = round2((remniTotal - purchaseFull) / 2);
  let carryOut = 0;
  if (cfg.carryFlag && shareJ < 0) {
    carryOut = round2(purchaseFull - remniTotal);
    shareJ = 0;
  }

  const accrued = round2(otherWorks + donorTotal + shareJ);
  const totalFinal = round2(accrued - rentAmount - paidAmount);

  return {
    remniTotal,
    otherWorks,
    donorTotal,
    purchasePeriod,
    purchaseFull,
    carryIn,
    carryOut,
    hasPurchase,
    shareJ,
    accrued,
    paidAmount,
    totalFinal,
    rentPerMonth,
    rentAmount,
    rentMonths,
    extraSkipped
  };
}

/** JSON квитка схемы 3 — тот же набор полей, что в Code.gs. */
export function buildSlip(g, calc) {
  const days = Math.round((parseDay(g.end) - parseDay(g.start)) / 86400000) + 1;

  const orders = g.orders.map((o) => {
    const works = round2(num(o.workSum) - num(o.remniSum));
    return {
      date: dateRu(o.date),
      auto: o.auto,
      workSum: works,
      remniSum: round2(o.remniSum),
      donorSum: round2(o.donorSum),
      works: (o.works || []).map((w) => ({ name: w.name, cost: round2(w.cost) })),
      total: round2(works + num(o.donorSum))
    };
  });

  const purchases = g.purchases.map((p) => ({
    date: dateRu(p.date),
    name: p.name,
    qty: p.qty,
    totalRub: round2(p.fullRub),
    myShare: round2(p.fullRub / 2)
  }));

  const ordersTotal = round2(orders.reduce((sum, o) => sum + o.total, 0));
  const avgOrder = g.orders.length
    ? round2(g.orders.reduce((sum, o) => sum + num(o.total), 0) / g.orders.length)
    : 0;

  return {
    schema: SLIP_SCHEMA_VERSION,
    empty: false,
    live: false,

    period: `${dateRu(g.start)} - ${dateRu(g.end)}`,
    startDate: dateRu(g.start),
    endDate: dateRu(g.end),
    days,

    orders,
    purchases,

    remniRevenue: calc.remniTotal,
    purchaseFull: calc.purchaseFull,
    purchasePeriod: calc.purchasePeriod,
    carryIn: calc.carryIn,
    carryOut: calc.carryOut,
    hasPurchase: calc.hasPurchase,
    shareJ: calc.shareJ,
    jAmount: calc.shareJ,
    worksTotal: calc.otherWorks,
    donorTotal: calc.donorTotal,
    ordersTotal,

    subtotal: calc.accrued,
    accrued: calc.accrued,
    rentMonths: calc.rentMonths,
    rentAmount: calc.rentAmount,
    rentPerMonth: calc.rentPerMonth,
    paidAmount: calc.paidAmount,
    totalFinal: calc.totalFinal,
    calcTotal: calc.totalFinal,
    remaining: calc.totalFinal,

    orderCount: g.orders.length,
    avgOrder,
    prev: null
  };
}

/** Отпечаток для сверки предпросмотра и фиксации. */
export function fingerprint(g, calc) {
  return [g.start, g.end, g.orders.length, g.purchases.length, calc.accrued, calc.totalFinal].join('|');
}
