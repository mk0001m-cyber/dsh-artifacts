import { call } from '../db.js';
import { escHtml, escAttr, errorText } from '../format.js';

export async function renderDashboard(body, app) {
  let current = { type: 'all' };
  let lastData = null;
  let selectsBuilt = false;
  let busy = false;

  body.innerHTML = `
    <div class="dash-head">
      <div>
        <div class="section-title">Аналитика</div>
        <h3>Дашборд</h3>
        <p class="muted">Только моя доля · <span id="dash-period">Вся история</span></p>
      </div>
      <div class="period-chips" id="dash-chips">
        <button class="p-chip active" type="button" data-type="all">Всё</button>
        <button class="p-chip" type="button" data-type="year">Год</button>
        <button class="p-chip" type="button" data-type="month">Месяц</button>
        <select id="dash-year" class="p-select hidden"></select>
        <select id="dash-month" class="p-select hidden"></select>
        <button class="p-chip refresh" type="button" id="dash-refresh" title="Обновить">⟳</button>
      </div>
    </div>
    <div class="rate-note" style="margin:-4px 2px 10px">
      Моя доля = ремни 50% + остальные работы 100% + доноры. Это до вычета закупок, аренды и аванса;
      точная сумма к выплате — в «Отчёте».
    </div>
    <div id="dash-compare"></div>
    <div id="dash-body"><div class="empty"><div class="spinner"></div>Загрузка аналитики…</div></div>
  `;

  const chips = body.querySelector('#dash-chips');
  const yearSel = body.querySelector('#dash-year');
  const monthSel = body.querySelector('#dash-month');
  const periodEl = body.querySelector('#dash-period');
  const compareEl = body.querySelector('#dash-compare');
  const dashBody = body.querySelector('#dash-body');

  function formatMoney(n) {
    return Math.round(Number(n) || 0).toLocaleString('ru-RU');
  }

  function capitalize(s) {
    const text = String(s || '');
    return text ? text.charAt(0).toUpperCase() + text.slice(1) : text;
  }

  function buildSelects(months) {
    const years = [];
    months.forEach((m) => {
      if (!years.includes(m.year)) years.push(m.year);
    });
    yearSel.innerHTML = years
      .sort((a, b) => b - a)
      .map((y) => `<option value="${y}">${y} год</option>`)
      .join('');
    monthSel.innerHTML = months
      .map((m) => `<option value="${m.month}">${escHtml(capitalize(m.label))}</option>`)
      .join('');
    selectsBuilt = true;
  }

  function updateSelectorUI() {
    chips.querySelectorAll('[data-type]').forEach((chip) => {
      chip.classList.toggle('active', chip.dataset.type === current.type);
    });
    yearSel.classList.toggle('hidden', current.type !== 'year' && current.type !== 'month');
    monthSel.classList.toggle('hidden', current.type !== 'month');
    if (current.year != null) yearSel.value = String(current.year);
    if (current.month != null) monthSel.value = String(current.month);
    if (!current || current.type === 'all') {
      periodEl.textContent = 'Вся история';
    } else if (current.type === 'year') {
      periodEl.textContent = current.year + ' год';
    } else {
      const selected = monthSel.options[monthSel.selectedIndex];
      periodEl.textContent = selected ? selected.text : 'Месяц';
    }
  }

  function setType(type) {
    current = { type };
    if (lastData && lastData.monthsAvailable && lastData.monthsAvailable.length) {
      const latest = lastData.monthsAvailable[0];
      if (type === 'year') current = { type: 'year', year: latest.year };
      if (type === 'month') current = { type: 'month', year: latest.year, month: latest.month };
    }
    load();
  }

  chips.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-type]');
    if (chip) setType(chip.dataset.type);
  });

  yearSel.addEventListener('change', () => {
    const year = Number(yearSel.value);
    if (current.type === 'month') current = { type: 'month', year, month: Number(monthSel.value) };
    else current = { type: 'year', year };
    load();
  });

  monthSel.addEventListener('change', () => {
    current = {
      type: 'month',
      year: Number(yearSel.value),
      month: Number(monthSel.value)
    };
    load();
  });

  body.querySelector('#dash-refresh').addEventListener('click', () => load());

  async function load() {
    if (busy) return;
    busy = true;
    body.querySelector('#dash-refresh').disabled = true;
    dashBody.innerHTML = `<div class="empty"><div class="spinner"></div>Загрузка аналитики…</div>`;
    try {
      const data = await call('dashboard.stats', { period: current });
      lastData = data;
      if (!selectsBuilt && data.monthsAvailable && data.monthsAvailable.length) {
        buildSelects(data.monthsAvailable);
      }
      if (data.period) current = data.period;
      updateSelectorUI();
      render(data);
    } catch (e) {
      dashBody.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
      compareEl.innerHTML = '';
    } finally {
      busy = false;
      body.querySelector('#dash-refresh').disabled = false;
    }
  }

  function deltaPct(cur, prev) {
    if (prev == null || !prev) return '';
    const pct = ((cur - prev) / prev) * 100;
    const cls = pct >= 0 ? 'up' : 'down';
    const sign = pct >= 0 ? '▲ +' : '▼ −';
    return `<span class="delta ${cls}">${sign}${Math.abs(pct).toFixed(0)}%</span>`;
  }

  function deltaAbs(cur, prev) {
    if (prev == null) return '';
    const d = cur - prev;
    if (!d) return '<span class="delta neutral">без изменений</span>';
    return `<span class="delta ${d > 0 ? 'up' : 'down'}">${d > 0 ? '▲ +' : '▼ −'}${Math.abs(d)}</span>`;
  }

  function render(data) {
    const compare = data.compare;
    if (compare) {
      const pct = compare.totalRevenue
        ? ((data.totalRevenue - compare.totalRevenue) / compare.totalRevenue) * 100
        : 0;
      compareEl.innerHTML = `<div class="compare-banner">
        📊 В сравнении с <b>${escHtml(compare.label)}</b>:
        моя доля <span class="${pct >= 0 ? 'up' : 'down'}">${pct >= 0 ? '+' : '−'}${Math.abs(pct).toFixed(0)}%</span>
        <b>${formatMoney(data.totalRevenue)} ₽</b> против <b>${formatMoney(compare.totalRevenue)} ₽</b>
        · заказов: <b>${data.totalOrders}</b> против <b>${compare.totalOrders}</b>
      </div>`;
    } else {
      compareEl.innerHTML = '';
    }

    const cmpAvg = compare ? compare.totalRevenue / Math.max(compare.totalOrders, 1) : null;
    dashBody.innerHTML = `
      <div class="dash-kpis">
        <div class="dash-kpi revenue"><div class="l">Моя доля</div><div class="v">${formatMoney(
          data.totalRevenue
        )} <small>₽</small></div><div class="d">${
          compare ? deltaPct(data.totalRevenue, compare.totalRevenue) + ' <span class="muted">к ' + escHtml(compare.label) + '</span>' : ''
        }</div></div>
        <div class="dash-kpi orders"><div class="l">Заказы</div><div class="v">${data.totalOrders}</div><div class="d">${
          compare ? deltaAbs(data.totalOrders, compare.totalOrders) + ' <span class="muted">к ' + escHtml(compare.label) + '</span>' : ''
        }</div></div>
        <div class="dash-kpi works"><div class="l">Выполнено работ</div><div class="v">${data.totalWorks}</div><div class="d"></div></div>
        <div class="dash-kpi avg"><div class="l">Средняя доля</div><div class="v">${formatMoney(
          data.avgOrder
        )} <small>₽</small></div><div class="d">${compare ? deltaPct(data.avgOrder, cmpAvg) : ''}</div></div>
      </div>

      <div class="dash-grid">
        <section class="card dash-card wide">
          <div class="card-title">📈 Моя доля по месяцам</div>
          <div class="bar-chart" id="dash-chart"></div>
        </section>
        <section class="card dash-card">
          <div class="card-title">💠 Источники моей доли</div>
          <div class="donut-wrap">
            <div class="donut" id="dash-donut"><div class="donut-center" id="dash-donut-total"></div></div>
            <ul class="legend" id="dash-legend"></ul>
          </div>
          <div class="rate-note">Патроны не входят в мою долю — их маржа показана отдельно ниже.</div>
        </section>
      </div>

      <div class="dash-grid">
        <section class="card dash-card">
          <div class="card-title">🏆 Топ автомобилей по моей доле</div>
          <ul class="top-list" id="dash-top-auto"></ul>
        </section>
        <section class="card dash-card">
          <div class="card-title">🔧 Топ работ по моей доле</div>
          <ul class="top-list" id="dash-top-works"></ul>
        </section>
      </div>

      <div class="dash-grid">
        <section class="card dash-card wide">
          <div class="card-title">🎯 Маржа по патронам <span class="muted small">справочно, не в моей доле</span></div>
          <div id="dash-margin"></div>
        </section>
        <section class="card dash-card">
          <div class="card-title">📦 ABC склада <span class="muted small">по списаниям</span></div>
          <div id="dash-abc"></div>
        </section>
      </div>

      <div id="dash-stock" class="stock-strip"></div>
    `;

    renderChart(data.monthlyData);
    renderBreakdown(data.revenueBreakdown);
    renderTopList('dash-top-auto', data.topAuto, () => '');
    renderTopList('dash-top-works', data.topWorks, (item) => item.count + ' раз');
    renderMargin(data.patronMargin);
    renderABC(data.stockABC);
    renderStock(data.stock);
  }

  function renderChart(rows) {
    const container = body.querySelector('#dash-chart');
    if (!rows || !rows.length) {
      container.innerHTML = '<div class="empty-chart">Нет данных за выбранный период</div>';
      return;
    }
    const max = Math.max(...rows.map((r) => r.revenue), 1);
    container.innerHTML = '';
    rows.forEach((row, index) => {
      const wrapper = document.createElement('div');
      wrapper.className = 'bar-wrapper';
      wrapper.innerHTML =
        `<div class="bar-track"><div class="bar" style="height:0%" title="${escAttr(
          capitalize(row.label) + ': ' + formatMoney(row.revenue) + ' ₽'
        )}"><div class="bar-value">${formatMoney(row.revenue)}</div></div></div>` +
        `<div class="bar-label">${escHtml(capitalize(row.label))}</div>`;
      container.appendChild(wrapper);
      setTimeout(() => {
        const bar = wrapper.querySelector('.bar');
        if (bar) bar.style.height = (row.revenue / max) * 100 + '%';
      }, index * 40 + 60);
    });
  }

  function renderBreakdown(breakdown) {
    const b = breakdown || {};
    const total = (b.works || 0) + (b.donor || 0);
    const donut = body.querySelector('#dash-donut');
    const totalEl = body.querySelector('#dash-donut-total');
    const legend = body.querySelector('#dash-legend');
    if (!total) {
      donut.style.background = 'var(--surface-3)';
      totalEl.textContent = '—';
      legend.innerHTML = '<li class="muted" style="border:none">Нет данных</li>';
      return;
    }
    const pW = (b.works / total) * 100;
    donut.style.background = `conic-gradient(var(--primary) 0 ${pW}%, var(--amber) ${pW}% 100%)`;
    totalEl.textContent = formatMoney(total) + ' ₽';
    const rows = [
      ['Работы (моя доля)', b.works, 'var(--primary)'],
      ['Доноры', b.donor, 'var(--amber)']
    ];
    legend.innerHTML = rows
      .map(
        (r) =>
          `<li><span class="dot" style="background:${r[2]}"></span>${r[0]}<b>${formatMoney(
            r[1]
          )} ₽ · ${Math.round((r[1] / total) * 100)}%</b></li>`
      )
      .join('');
  }

  function renderTopList(id, rows, subFn) {
    const list = body.querySelector('#' + id);
    if (!rows || !rows.length) {
      list.innerHTML = '<li class="muted" style="border:none">Нет данных</li>';
      return;
    }
    list.innerHTML = rows
      .map((item, index) => {
        const rankClass = index === 0 ? 'gold' : index === 1 ? 'silver' : index === 2 ? 'bronze' : '';
        return `<li>
          <div class="top-name">
            <div class="top-rank ${rankClass}">${index + 1}</div>
            <div class="top-text">
              <div class="top-title">${escHtml(item.name)}</div>
              ${subFn(item) ? `<div class="top-sub">${escHtml(subFn(item))}</div>` : ''}
            </div>
          </div>
          <div class="top-revenue">${formatMoney(item.revenue)} ₽</div>
        </li>`;
      })
      .join('');
  }

  function renderMargin(rows) {
    const wrap = body.querySelector('#dash-margin');
    if (!rows || !rows.length) {
      wrap.innerHTML = '<div class="empty" style="padding:18px">Нет продаж патронов за период</div>';
      return;
    }
    wrap.innerHTML = `<div class="table-wrap"><table class="mini-table">
      <thead><tr><th>Патрон</th><th class="num">Выручка</th><th class="num">Себест-ть</th><th class="num">Маржа</th><th class="num">%</th></tr></thead>
      <tbody>${rows
        .map(
          (r) =>
            `<tr><td>${escHtml(r.name)}</td><td class="num">${formatMoney(r.revenue)} ₽</td>` +
            `<td class="num">${formatMoney(r.cost)} ₽</td>` +
            `<td class="num ${r.margin >= 0 ? 'm-pos' : 'm-neg'}">${r.margin >= 0 ? '+' : '−'}${formatMoney(
              Math.abs(r.margin)
            )} ₽</td>` +
            `<td class="num ${r.marginPct >= 0 ? 'm-pos' : 'm-neg'}">${r.marginPct}%</td></tr>`
        )
        .join('')}</tbody>
    </table></div>`;
  }

  function renderABC(rows) {
    const wrap = body.querySelector('#dash-abc');
    if (!rows || !rows.length) {
      wrap.innerHTML = '<div class="empty" style="padding:18px">Нет списаний за период</div>';
      return;
    }
    wrap.innerHTML = rows
      .map(
        (r) =>
          `<div class="abc-row" title="${escAttr(r.name + ' — доля ' + r.share + '%')}">
            <span class="abc-badge ${r.cls}">${r.cls}</span>
            <span class="abc-name">${escHtml(r.name)}</span>
            <span class="abc-meta">${escHtml(r.qty)} шт · ~${escHtml(r.avgPerMonth)}/мес · ${r.share}%</span>
          </div>`
      )
      .join('');
  }

  function renderStock(stock) {
    const strip = body.querySelector('#dash-stock');
    if (!stock) {
      strip.classList.add('hidden');
      return;
    }
    strip.classList.remove('hidden');
    strip.innerHTML =
      `📦 Склад: <b>$${formatMoney(stock.valueUsd)}</b>` +
      (stock.lowCount
        ? ` · <span class="low">⚠️ ${stock.lowCount} поз. заканчивается</span>`
        : ' · <span style="color:var(--green)">всё в наличии</span>');
  }

  await load();
}
