import { call } from '../db.js';
import { escHtml, escAttr, usd, qty as qtyFmt, dateRu, todayISO, num, errorText } from '../format.js';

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
  table.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-adjust]');
    if (!btn) return;
    openAdjust(app, btn.dataset.adjust).catch((e) => app.toast(errorText(e), 'error'));
  });
  paint('');
}

async function openAdjust(app, name) {
  const item = app.state.stock.find((row) => String(row.name).toLowerCase() === String(name).toLowerCase());
  const current = item ? Number(item.qty) : 0;
  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="preview">
      <div class="preview-top">
        <span>Сейчас на складе</span>
        <b>${qtyFmt(current)} шт.</b>
      </div>
      <div class="preview-rate" id="adj-preview">Введите фактический остаток</div>
    </div>
    <div class="card form-section" style="margin-bottom:0">
      <div class="grid-2">
        <label class="field"><span>Дата</span><input id="adj-date" type="date" value="${todayISO()}"></label>
        <label class="field"><span>Фактический остаток, шт.</span><input id="adj-qty" type="number" min="0" step="1" inputmode="numeric" value="${escAttr(String(current))}"></label>
      </div>
      <label class="field"><span>Причина</span><input id="adj-reason" type="text" maxlength="200" placeholder="Инвентаризация, порча, ошибка…"></label>
    </div>
    <div class="card form-section" style="margin:10px 0 0">
      <div class="card-title">История корректировок</div>
      <div id="adj-history" class="rate-note">Загрузка…</div>
    </div>`;

  const qtyInput = wrapper.querySelector('#adj-qty');
  const preview = wrapper.querySelector('#adj-preview');
  const historyEl = wrapper.querySelector('#adj-history');
  const dateInput = wrapper.querySelector('#adj-date');
  const reasonInput = wrapper.querySelector('#adj-reason');

  function updatePreview() {
    const actual = num(qtyInput.value);
    const delta = actual - current;
    if (!Number.isFinite(actual) || actual < 0) {
      preview.textContent = 'Остаток должен быть ≥ 0';
      return;
    }
    preview.textContent =
      Math.abs(delta) < 0.005
        ? 'Остаток не изменится'
        : `Изменение: ${delta > 0 ? '+' : ''}${qtyFmt(delta)} шт. Склад будет пересчитан.`;
  }

  qtyInput.addEventListener('input', updatePreview);
  updatePreview();

  try {
    const rows = await call('stock.adjustments', { name });
    historyEl.innerHTML = rows.length
      ? rows
          .slice(0, 5)
          .map(
            (r) =>
              `<div class="history-row"><span>${escHtml(dateRu(r.date))} · ${escHtml(
                r.reason || 'Инвентаризация'
              )}</span><b>${r.qty_delta > 0 ? '+' : ''}${qtyFmt(r.qty_delta)} шт.</b></div>`
          )
          .join('')
      : 'Корректировок ещё не было';
  } catch (_) {
    historyEl.textContent = 'История недоступна';
  }

  let modal = null;
  let saveBtn = null;

  async function save() {
    const actual = Number(qtyInput.value);
    if (!Number.isFinite(actual) || actual < 0) {
      app.toast('Остаток должен быть числом ≥ 0', 'error');
      qtyInput.focus();
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      const result = await call('stock.adjust', {
        name,
        date: dateInput.value || todayISO(),
        actualQty: actual,
        reason: reasonInput.value.trim()
      });
      await app.refresh();
      if (modal) await modal.close();
      app.toast(
        `Остаток скорректирован: ${result.delta > 0 ? '+' : ''}${qtyFmt(result.delta)} шт.`
      );
    } catch (e) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
      app.toast(errorText(e), 'error');
    }
  }

  modal = app.modal({
    title: 'Инвентаризация',
    subtitle: name,
    body: wrapper,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: () => modal && modal.close() },
      { label: 'Сохранить', className: 'btn-primary', onClick: save }
    ]
  });
  saveBtn = modal.dialog.querySelector('.modal-foot .btn-primary');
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
      <div class="stock-name"><span>${escHtml(item.name)}</span><button class="icon-btn" type="button" data-adjust="${escAttr(
        item.name
      )}" title="Инвентаризация" aria-label="Инвентаризация">⚖️</button></div>
      <div class="stock-qty ${cls}" title="${escAttr(title)}">${qtyFmt(qtyValue)} шт.</div>
      <div class="stock-meta">
        <span>Средняя <b>${usd(item.avg_price_usd)}</b></span>
        <span>Сумма <b>${usd(item.total_usd)}</b></span>
      </div>
      <div class="stock-avg">${usd(item.avg_price_usd)}</div>
      <div class="stock-sum">${usd(item.total_usd)}</div>
    </div>`;
}
