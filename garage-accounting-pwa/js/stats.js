/**
 * Чистая аналитика дашборда (этап 3).
 * Повторяет StatsService.getDashboardData: период all/year/month,
 * выручка, топы, источники, маржа по патронам и ABC склада.
 */

import { round2, num } from './money.js';
import { foldName } from './names.js';
import { parseDay, monthLabel } from './salary.js';

function addTo(map, key, value) {
  map.set(key, (map.get(key) || 0) + value);
}

/**
 * @param {object} input
 * @param {Array} input.orders [{id,date,auto,donor_sum}]
 * @param {Array} input.works [{order_id,name,cost}]
 * @param {Array} input.items [{order_id,name,qty,total_rub}]
 * @param {Array} input.stock [{name,qty,avg_price_usd,total_usd}]
 * @param {number} input.rate текущий курс USD
 * @param {object} input.period {type:'all'|'year'|'month', year, month}
 */
export function buildDashboardData(input) {
  const orders = input.orders || [];
  const works = input.works || [];
  const items = input.items || [];
  const stock = input.stock || [];
  const rate = num(input.rate, 92);

  const worksByOrder = new Map();
  for (const w of works) {
    if (!worksByOrder.has(w.order_id)) worksByOrder.set(w.order_id, []);
    worksByOrder.get(w.order_id).push(w);
  }
  const itemsByOrder = new Map();
  for (const it of items) {
    if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
    itemsByOrder.get(it.order_id).push(it);
  }

  const months = new Map(); // 'YYYY-MM' -> bucket
  for (const order of orders) {
    const d = parseDay(order.date);
    if (Number.isNaN(d.getTime())) continue;
    const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    let bucket = months.get(key);
    if (!bucket) {
      bucket = {
        key,
        label: monthLabel(d),
        ts: new Date(d.getFullYear(), d.getMonth(), 1).getTime(),
        year: d.getFullYear(),
        month: d.getMonth(),
        revenue: 0,
        orders: 0,
        works: 0,
        worksRev: 0,
        donorRev: 0,
        autoRevenue: new Map(),
        workRevenue: new Map(),
        patrons: new Map()
      };
      months.set(key, bucket);
    }

    let orderRevenue = 0;
    for (const w of worksByOrder.get(order.id) || []) {
      const cost = num(w.cost);
      const myShare = foldName(w.name) === 'ремни' ? round2(cost / 2) : round2(cost);
      bucket.works += 1;
      bucket.worksRev += myShare;
      orderRevenue += myShare;
      const name = String(w.name == null ? '' : w.name).trim();
      if (!bucket.workRevenue.has(name)) bucket.workRevenue.set(name, { revenue: 0, count: 0 });
      const wr = bucket.workRevenue.get(name);
      wr.revenue += myShare;
      wr.count += 1;
    }
    for (const it of itemsByOrder.get(order.id) || []) {
      // Патроны не входят в мою долю: это не личный заработок.
      // Оставляем их только для справочной маржи и ABC склада.
      const revenue = num(it.total_rub);
      const qty = num(it.qty);
      const key = foldName(it.name);
      if (!bucket.patrons.has(key)) {
        bucket.patrons.set(key, { name: String(it.name || '').trim(), qty: 0, revenue: 0 });
      }
      const p = bucket.patrons.get(key);
      p.qty += qty;
      p.revenue += revenue;
    }
    const donor = num(order.donor_sum);
    bucket.donorRev += donor;
    orderRevenue += donor;

    bucket.revenue += orderRevenue;
    bucket.orders += 1;
    addTo(bucket.autoRevenue, String(order.auto == null ? '' : order.auto).trim(), orderRevenue);
  }

  const buckets = [...months.values()].sort((a, b) => a.ts - b.ts);
  const monthsAvailable = buckets
    .slice()
    .sort((a, b) => b.ts - a.ts)
    .map((b) => ({ label: b.label, year: b.year, month: b.month }));

  const requested = input.period || {};
  let p = { type: requested.type === 'year' || requested.type === 'month' ? requested.type : 'all' };
  if (p.type !== 'all') {
    let year = Number(requested.year);
    let month = Number(requested.month);
    const latest = monthsAvailable[0];
    if (!Number.isFinite(year) || year <= 0) year = latest ? latest.year : null;
    if (p.type === 'month' && (!Number.isFinite(month) || month < 0)) {
      month = latest && latest.year === year ? latest.month : latest ? latest.month : null;
    }
    if (year != null) {
      p.year = year;
      if (p.type === 'month') {
        if (month != null) p.month = month;
        else p = { type: 'all' };
      }
    } else {
      p = { type: 'all' };
    }
  }

  const inPeriod = (b) => {
    if (p.type === 'all') return true;
    if (p.type === 'year') return b.year === p.year;
    return b.year === p.year && b.month === p.month;
  };

  const ctx = {
    totalRevenue: 0,
    totalOrders: 0,
    totalWorks: 0,
    worksRev: 0,
    donorRev: 0,
    autoRevenue: new Map(),
    workRevenue: new Map(),
    patrons: new Map(),
    monthlyRevenue: []
  };

  for (const b of buckets) {
    if (!inPeriod(b)) continue;
    ctx.totalRevenue += b.revenue;
    ctx.totalOrders += b.orders;
    ctx.totalWorks += b.works;
    ctx.worksRev += b.worksRev;
    ctx.donorRev += b.donorRev;
    ctx.monthlyRevenue.push({ label: b.label, ts: b.ts, revenue: round2(b.revenue) });
    for (const [name, value] of b.autoRevenue) addTo(ctx.autoRevenue, name, value);
    for (const [name, value] of b.workRevenue) {
      if (!ctx.workRevenue.has(name)) ctx.workRevenue.set(name, { revenue: 0, count: 0 });
      const wr = ctx.workRevenue.get(name);
      wr.revenue += value.revenue;
      wr.count += value.count;
    }
    for (const [key, value] of b.patrons) {
      if (!ctx.patrons.has(key)) ctx.patrons.set(key, { name: value.name, qty: 0, revenue: 0 });
      const pat = ctx.patrons.get(key);
      pat.qty += value.qty;
      pat.revenue += value.revenue;
    }
  }
  ctx.monthlyRevenue.sort((a, b) => a.ts - b.ts);

  const totalRevenue = round2(ctx.totalRevenue);
  const totalOrders = ctx.totalOrders;
  const avgOrder = totalOrders > 0 ? round2(totalRevenue / totalOrders) : 0;

  const topAuto = [...ctx.autoRevenue.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([name, revenue]) => ({ name, revenue: round2(revenue) }));

  const topWorks = [...ctx.workRevenue.entries()]
    .sort((a, b) => b[1].revenue - a[1].revenue)
    .slice(0, 7)
    .map(([name, value]) => ({ name, revenue: round2(value.revenue), count: value.count }));

  const revenueBreakdown = {
    works: round2(ctx.worksRev),
    donor: round2(ctx.donorRev)
  };

  const yearBuckets = (year) => buckets.filter((b) => b.year === year);

  let compare = null;
  if (p.type === 'month') {
    const d = new Date(p.year, p.month, 1);
    d.setMonth(d.getMonth() - 1);
    const prev = buckets.find((b) => b.year === d.getFullYear() && b.month === d.getMonth());
    if (prev && prev.orders > 0) {
      compare = { label: prev.label, totalRevenue: round2(prev.revenue), totalOrders: prev.orders };
    }
  } else if (p.type === 'year') {
    const prev = yearBuckets(p.year - 1);
    const revenue = prev.reduce((sum, b) => sum + b.revenue, 0);
    const ordersCount = prev.reduce((sum, b) => sum + b.orders, 0);
    if (ordersCount > 0) {
      compare = { label: String(p.year - 1), totalRevenue: round2(revenue), totalOrders: ordersCount };
    }
  }

  const avgPrice = new Map();
  let stockValue = 0;
  let lowCount = 0;
  for (const s of stock) {
    const key = foldName(s.name);
    avgPrice.set(key, num(s.avg_price_usd));
    stockValue += num(s.total_usd);
    if (num(s.qty) <= 2) lowCount += 1;
  }

  const patronMargin = [...ctx.patrons.entries()]
    .map(([key, pat]) => {
      const cost = round2(pat.qty * num(avgPrice.get(key)) * rate);
      const margin = round2(pat.revenue - cost);
      return {
        name: pat.name,
        qty: pat.qty,
        revenue: round2(pat.revenue),
        cost,
        margin,
        marginPct: pat.revenue > 0 ? Math.round((margin / pat.revenue) * 100) : 0
      };
    })
    .filter((row) => row.revenue > 0)
    .sort((a, b) => b.revenue - a.revenue)
    .slice(0, 10);

  const totalQty = [...ctx.patrons.values()].reduce((sum, p) => sum + p.qty, 0);
  const monthsCount = Math.max(1, months.size);
  const stockABC = [];
  if (totalQty > 0) {
    let cumulative = 0;
    const rows = [...ctx.patrons.values()]
      .map((p) => ({
        name: p.name,
        qty: p.qty,
        avgPerMonth: round2(p.qty / monthsCount),
        share: Math.round((p.qty / totalQty) * 100)
      }))
      .sort((a, b) => b.qty - a.qty);
    for (const row of rows) {
      cumulative += row.qty;
      const cumShare = (cumulative / totalQty) * 100;
      row.cls = cumShare <= 80 ? 'A' : cumShare <= 95 ? 'B' : 'C';
      stockABC.push(row);
    }
    stockABC.splice(12);
  }

  return {
    period: p,
    totalRevenue,
    totalOrders,
    totalWorks: ctx.totalWorks,
    avgOrder,
    topAuto,
    topWorks,
    monthlyData: ctx.monthlyRevenue,
    revenueBreakdown,
    monthsAvailable,
    compare,
    patronMargin,
    stockABC,
    stock: {
      valueUsd: round2(stockValue),
      lowCount
    }
  };
}
