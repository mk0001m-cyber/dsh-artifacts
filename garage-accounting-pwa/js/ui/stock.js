import { escHtml, escAttr, usd, qty as qtyFmt } from '../format.js';

export async function render(root, app) {
  const stock = app.state.stock;
  const totalUsd = stock.reduce((sum, item) => sum + Number(item.total_usd || 0), 0);
  const lowCount = stock.filter((item) => Number(item.qty) <= 2).length;

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Склад</h2>
        <p>${stock.length} позиций · ${lowCount ? `${lowCount} на исходе` : 'остатки в норме'}</p>
      </div>
      <button class="btn btn-primary" id="stock-buy" type="button">+ Закупка</button>
    </div>
    <div class="search">
      <span>🔍</span>
      <input type="search" id="stock-search" placeholder="Поиск по названию…" autocomplete="off">
    </div>
    <div class="card" style="padding:0; overflow:hidden;">
      <div class="stock-head">
        <div>Название</div><div>Остаток</div><div class="h-avg">Средняя $</div><div class="h-sum">Сумма $</div>
      </div>
      <div class="stock-table" id="stock-table"></div>
      <div class="stock-total" id="stock-total"><span>Итого на складе</span><b>${usd(totalUsd)}</b></div>
    </div>
  `;

  const table = root.querySelector('#stock-table');
  const totalEl = root.querySelector('#stock-total');
  const search = root.querySelector('#stock-search');

  root.querySelector('#stock-buy').addEventListener('click', () => {
    app.navigate('purchases').catch(() => {});
  });

  function paint(filter) {
    const q = String(filter || '').trim().toLowerCase();
    const rows = stock.filter((item) => !q || String(item.name).toLowerCase().includes(q));
    if (!rows.length) {
      table.innerHTML = `<div class="empty">${
        stock.length ? 'Ничего не найдено' : 'Склад пуст. Добавьте закупку.'
      }</div>`;
      totalEl.classList.add('hidden');
      return;
    }
    totalEl.classList.remove('hidden');
    const sum = rows.reduce((acc, item) => acc + Number(item.total_usd || 0), 0);
    totalEl.innerHTML = `<span>Итого на складе${q ? ' (поиск)' : ''}</span><b>${usd(sum)}</b>`;
    table.innerHTML = rows.map(stockRow).join('');
  }

  search.addEventListener('input', () => paint(search.value));
  paint('');
}

function stockRow(item) {
  const qtyValue = Number(item.qty);
  const cls = qtyValue < 0 ? 'negative' : qtyValue <= 2 ? 'low' : '';
  const title =
    qtyValue < 0
      ? 'Отрицательный остаток: списано больше, чем было на складе'
      : 'Остаток на складе';
  return `
    <div class="stock-row">
      <div class="stock-name">${escHtml(item.name)}</div>
      <div class="stock-qty ${cls}" title="${escAttr(title)}">${qtyFmt(qtyValue)} шт.</div>
      <div class="stock-meta">
        <span>Средняя <b>${usd(item.avg_price_usd)}</b></span>
        <span>Сумма <b>${usd(item.total_usd)}</b></span>
      </div>
      <div class="stock-avg">${usd(item.avg_price_usd)}</div>
      <div class="stock-sum">${usd(item.total_usd)}</div>
    </div>`;
}
