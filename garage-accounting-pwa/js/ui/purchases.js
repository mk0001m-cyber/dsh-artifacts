import { call } from '../db.js';
import {
  escHtml,
  escAttr,
  money,
  usd,
  qty as qtyFmt,
  dateRu,
  todayISO,
  num,
  errorText
} from '../format.js';

export async function render(root, app) {
  const purchases = app.state.purchases;
  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Закупки</h2>
        <p>${purchases.length} позиций · склад пополняется автоматически</p>
      </div>
      <button class="btn btn-primary" id="add-purchase" type="button">+ Закупка</button>
    </div>
    <div id="purchase-list" class="purchase-list"></div>
  `;

  const list = root.querySelector('#purchase-list');
  if (!purchases.length) {
    list.innerHTML = `
      <div class="empty">
        <b>Закупок пока нет</b>
        Нажмите «+ Закупка» — позиции появятся на складе по средневзвешенной цене.
      </div>`;
  } else {
    list.innerHTML = purchases.map(purchaseCard).join('');
  }

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('[data-id]');
    const purchase = card && app.state.purchases.find((p) => p.id === Number(card.dataset.id));
    if (!purchase) return;
    if (btn.dataset.action === 'edit') {
      openPurchaseEdit(app, purchase);
    } else if (btn.dataset.action === 'delete') {
      await removePurchaseItem(app, purchase);
    }
  });

  root.querySelector('#add-purchase').addEventListener('click', () => openPurchaseForm(app));
}

function purchaseCard(p) {
  return `
    <article class="purchase-card" data-id="${p.id}">
      <div class="purchase-top">
        <div class="purchase-name">${escHtml(p.name)}</div>
        <div class="purchase-date">${escHtml(dateRu(p.date))}</div>
      </div>
      <div class="purchase-math">
        <span>${qtyFmt(p.qty)} × ${usd(p.price_usd)} = <b>${usd(p.total_usd)}</b></span>
        <span>Курс: <b>${escHtml(formatRate(p.rate))} ₽</b></span>
        <span class="share">Моя доля 50%: ${money(p.my_share_rub)}</span>
      </div>
      <div class="purchase-actions">
        <button class="btn btn-sm btn-ghost" type="button" data-action="edit">Изменить</button>
        <button class="btn btn-sm btn-ghost" type="button" data-action="delete">Удалить</button>
      </div>
    </article>`;
}

function formatRate(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) : '—';
}

async function removePurchaseItem(app, purchase) {
  const ok = await app.confirm(
    'Переместить закупку в корзину?',
    `${purchase.name}\n${dateRu(purchase.date)} · ${qtyFmt(purchase.qty)} × ${usd(purchase.price_usd)}\nЗакупку можно восстановить в «Настройки → Корзина». Склад будет пересчитан.`,
    { confirmLabel: 'В корзину', danger: true }
  );
  if (!ok) return;
  try {
    const result = await call('purchases.remove', { id: purchase.id });
    await app.refresh();
    app.toast('Закупка перемещена в корзину');
    if (result && result.warnings && result.warnings.length) {
      await app.alert('Обратите внимание', result.warnings);
    }
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
}

function openPurchaseEdit(app, purchase) {
  let rate = num(purchase.rate);
  let rateSeq = 0;

  const wrapper = document.createElement('div');
  wrapper.className = 'purchase-edit';
  wrapper.innerHTML = `
    <div class="preview">
      <div class="preview-top">
        <span>Сумма позиции</span>
        <b class="preview-total" id="pe-total">0 ₽</b>
      </div>
      <div class="preview-rate" id="pe-rate"></div>
    </div>
    <div class="card form-section" style="margin-bottom:0">
      <div class="grid-2">
        <label class="field"><span>Дата</span><input id="pe-date" type="date" value="${escAttr(purchase.date)}"></label>
        <label class="field"><span>Курс, ₽ за 1 $</span><input id="pe-rate-input" type="number" min="0.01" step="0.01" inputmode="decimal" value="${escAttr(formatRate(rate))}"></label>
      </div>
      <label class="field"><span>Название</span><input id="pe-name" type="text" autocomplete="off" value="${escAttr(purchase.name)}"></label>
      <div class="grid-2">
        <label class="field"><span>Количество</span><input id="pe-qty" type="number" min="1" step="1" inputmode="numeric" value="${escAttr(String(purchase.qty))}"></label>
        <label class="field"><span>Цена, USD</span><input id="pe-price" type="number" min="0" step="0.01" inputmode="decimal" value="${escAttr(String(purchase.price_usd))}"></label>
      </div>
    </div>`;

  const dateInput = wrapper.querySelector('#pe-date');
  const nameInput = wrapper.querySelector('#pe-name');
  const qtyInput = wrapper.querySelector('#pe-qty');
  const priceInput = wrapper.querySelector('#pe-price');
  const rateInput = wrapper.querySelector('#pe-rate-input');
  const rateNote = wrapper.querySelector('#pe-rate');
  const totalEl = wrapper.querySelector('#pe-total');

  function updatePreview() {
    const qty = num(qtyInput.value);
    const price = num(priceInput.value);
    const total = qty * price;
    totalEl.textContent = money(total * rate);
    rateNote.textContent = `Курс на ${dateRu(dateInput.value)}: ${formatRate(rate)} ₽. Склад и зарплата будут пересчитаны.`;
  }

  async function refreshRate() {
    const token = ++rateSeq;
    try {
      const result = await call('rate.forDate', { date: dateInput.value || todayISO() });
      if (token !== rateSeq) return;
      rate = num(result && result.rate, rate);
    } catch (_) {
      /* воркер всё равно пересчитает */
    }
    rateInput.value = formatRate(rate);
    updatePreview();
  }

  dateInput.addEventListener('change', refreshRate);
  qtyInput.addEventListener('input', updatePreview);
  priceInput.addEventListener('input', updatePreview);
  rateInput.addEventListener('input', () => {
    const value = Number(rateInput.value);
    if (Number.isFinite(value) && value > 0) rate = value;
    updatePreview();
  });

  let modal = null;
  let saveBtn = null;

  async function save() {
    const name = nameInput.value.trim();
    const qty = Number(qtyInput.value);
    const price = Number(priceInput.value);
    if (!name) {
      app.toast('Укажите название', 'error');
      nameInput.focus();
      return;
    }
    if (!(qty > 0)) {
      app.toast('Количество должно быть больше 0', 'error');
      qtyInput.focus();
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      app.toast('Укажите корректную цену', 'error');
      priceInput.focus();
      return;
    }
    if (!(rate > 0)) {
      app.toast('Укажите корректный курс', 'error');
      rateInput.focus();
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      const result = await call('purchases.update', {
        id: purchase.id,
        date: dateInput.value || todayISO(),
        name,
        qty,
        price_usd: price,
        rate
      });
      await app.refresh();
      if (modal) await modal.close();
      app.toast('Закупка изменена');
      if (result && result.warnings && result.warnings.length) {
        await app.alert('Обратите внимание', result.warnings);
      }
    } catch (e) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
      app.toast(errorText(e), 'error');
    }
  }

  modal = app.modal({
    title: 'Изменить закупку',
    subtitle: 'Склад будет пересчитан по истории',
    body: wrapper,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: () => modal && modal.close() },
      { label: 'Сохранить', className: 'btn-primary', onClick: save }
    ]
  });
  saveBtn = modal.dialog.querySelector('.modal-foot .btn-primary');
  updatePreview();
}

async function openPurchaseForm(app) {
  const DRAFT_KEY = 'garage.purchaseDraft.v1';
  let draft = null;
  try {
    draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
  } catch (_) {
    draft = null;
  }
  const draftRestored = !!draft;
  let rate = num(
    draft && draft.rate != null ? draft.rate : app.state.purchases && app.state.purchases[0] && app.state.purchases[0].rate,
    92
  );
  let rateSeq = 0;

  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="preview">
      <div class="preview-top">
        <span>Общая сумма закупки</span>
        <b class="preview-total" id="pf-total">$0.00</b>
      </div>
      <div class="preview-grid">
        <div><small>Позиций</small><b id="pf-count">0</b></div>
        <div><small>В рублях</small><b id="pf-rub">0 ₽</b></div>
        <div><small>Моя доля 50%</small><b id="pf-share">0 ₽</b></div>
      </div>
      <div class="preview-rate" id="pf-note"></div>
    </div>

    <div class="card form-section">
      <div class="card-title">Дата закупки <span class="rate-badge" id="pf-badge">1 $ = ${escHtml(
        formatRate(rate)
      )} ₽</span></div>
      <div class="grid-2">
        <label class="field"><span>Дата</span><input id="pf-date" type="date" value="${escAttr(
          draft?.date || todayISO()
        )}"></label>
        <label class="field"><span>Курс, ₽ за 1 $</span><input id="pf-rate" type="number" min="0.01" step="0.01" inputmode="decimal" value="${escAttr(
          formatRate(rate)
        )}"></label>
      </div>
    </div>

    <div class="card form-section">
      <div class="card-title">Позиции закупки</div>
      <div id="pf-positions"></div>
      <button class="btn-add" id="pf-add" type="button">+ Позиция</button>
      <datalist id="pf-patrons"></datalist>
    </div>`;

  const positionsBox = wrapper.querySelector('#pf-positions');
  const dateInput = wrapper.querySelector('#pf-date');
  const badge = wrapper.querySelector('#pf-badge');
  const rateInput = wrapper.querySelector('#pf-rate');
  const note = wrapper.querySelector('#pf-note');
  const patronDatalist = wrapper.querySelector('#pf-patrons');

  patronDatalist.innerHTML = app.state.patrons
    .map((p) => `<option value="${escAttr(p.name)}"></option>`)
    .join('');

  function addPosition(name = '', qtyValue = 1, price = '') {
    const row = document.createElement('div');
    row.className = 'purchase-row';
    row.innerHTML = `
      <input class="p-name" list="pf-patrons" autocomplete="off" placeholder="Название патрона" value="${escAttr(name)}">
      <input class="p-qty" type="number" min="1" step="1" inputmode="numeric" placeholder="шт" value="${escAttr(
        String(qtyValue)
      )}">
      <input class="p-price" type="number" min="0" step="0.01" inputmode="decimal" placeholder="$" value="${
        price === '' || price == null ? '' : escAttr(String(price))
      }">
      <button class="icon-btn danger" type="button" data-remove aria-label="Удалить позицию">✕</button>
      <div class="purchase-meta"><span class="p-line">$0.00</span><span class="p-rub">≈ 0 ₽</span></div>`;
    positionsBox.appendChild(row);

    const nameInput = row.querySelector('.p-name');
    const qtyInput = row.querySelector('.p-qty');
    const priceInput = row.querySelector('.p-price');

    nameInput.addEventListener('input', updatePreview);
    qtyInput.addEventListener('input', updatePreview);
    priceInput.addEventListener('input', updatePreview);
    row.querySelector('[data-remove]').addEventListener('click', () => {
      row.remove();
      if (!positionsBox.children.length) addPosition();
      updatePreview();
    });

    updateLine(row);
    return row;
  }

  function collectPositions() {
    return [...positionsBox.querySelectorAll('.purchase-row')]
      .map((row) => {
        const name = row.querySelector('.p-name').value.trim();
        if (!name) return null;
        const q = Number(row.querySelector('.p-qty').value);
        const p = Number(row.querySelector('.p-price').value);
        return {
          name,
          qty: Number.isFinite(q) ? q : 0,
          price_usd: Number.isFinite(p) ? p : 0
        };
      })
      .filter(Boolean);
  }

  function updateLine(row) {
    const q = num(row.querySelector('.p-qty').value);
    const p = num(row.querySelector('.p-price').value);
    row.querySelector('.p-line').textContent = usd(q * p);
    row.querySelector('.p-rub').textContent = '≈ ' + money(q * p * rate);
  }

  function updatePreview() {
    for (const row of positionsBox.querySelectorAll('.purchase-row')) updateLine(row);
    const positions = collectPositions();
    const totalUsd = positions.reduce((sum, p) => sum + num(p.qty) * num(p.price_usd), 0);
    const totalRub = totalUsd * rate;
    wrapper.querySelector('#pf-count').textContent = String(positions.length);
    wrapper.querySelector('#pf-total').textContent = usd(totalUsd);
    wrapper.querySelector('#pf-rub').textContent = money(totalRub);
    wrapper.querySelector('#pf-share').textContent = money(totalRub / 2);
    badge.textContent = `1 $ = ${formatRate(rate)} ₽`;
    note.textContent = `Курс на ${dateRu(dateInput.value)}: ${formatRate(rate)} ₽. Моя доля = сумма × курс ÷ 2.`;
  }

  rateInput.addEventListener('input', () => {
    const value = Number(rateInput.value);
    if (Number.isFinite(value) && value > 0) rate = value;
    updatePreview();
  });

  async function refreshRate() {
    const token = ++rateSeq;
    try {
      const result = await call('rate.forDate', { date: dateInput.value || todayISO() });
      if (token !== rateSeq) return;
      rate = num(result && result.rate, rate);
    } catch (_) {
      /* оставляем значение по умолчанию; воркер всё равно пересчитает */
    }
    rateInput.value = formatRate(rate);
    updatePreview();
  }

  dateInput.addEventListener('change', refreshRate);
  wrapper.querySelector('#pf-add').addEventListener('click', () => {
    addPosition();
    updatePreview();
  });

  const initialPositions =
    draft && Array.isArray(draft.positions) && draft.positions.length ? draft.positions : [null];
  for (const p of initialPositions) {
    if (p) addPosition(p.name || '', p.qty == null ? 1 : p.qty, p.price_usd == null ? '' : p.price_usd);
    else addPosition();
  }
  updatePreview();

  function saveDraft() {
    const data = {
      date: dateInput.value,
      rate,
      positions: [...positionsBox.querySelectorAll('.purchase-row')].map((row) => ({
        name: row.querySelector('.p-name').value,
        qty: row.querySelector('.p-qty').value,
        price_usd: row.querySelector('.p-price').value
      }))
    };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    } catch (_) {
      /* ignore */
    }
  }

  function clearDraft() {
    try {
      localStorage.removeItem(DRAFT_KEY);
    } catch (_) {
      /* ignore */
    }
  }

  wrapper.addEventListener('input', saveDraft);
  wrapper.addEventListener('change', saveDraft);
  wrapper.addEventListener('click', saveDraft);

  let modal = null;
  let saveBtn = null;

  async function save() {
    const positions = collectPositions();
    if (!positions.length) {
      app.toast('Добавьте хотя бы одну позицию', 'error');
      return;
    }
    for (const p of positions) {
      if (!(p.qty > 0)) {
        app.toast(`Укажите количество для «${p.name}»`, 'error');
        return;
      }
      if (p.price_usd < 0) {
        app.toast(`Укажите корректную цену для «${p.name}»`, 'error');
        return;
      }
    }
    if (!(rate > 0)) {
      app.toast('Укажите корректный курс', 'error');
      rateInput.focus();
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      const result = await call('purchases.create', {
        date: dateInput.value || todayISO(),
        positions,
        rate
      });
      clearDraft();
      await app.refresh();
      if (modal) await modal.close();
      app.toast(`Добавлено позиций: ${result.count} · курс ${formatRate(result.rate)} ₽`);
    } catch (e) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
      app.toast(errorText(e), 'error');
    }
  }

  modal = app.modal({
    title: 'Закупка патронов',
    subtitle: draftRestored ? 'Черновик восстановлен' : 'Склад пополнится со средневзвешенной ценой',
    body: wrapper,
    wide: true,
    actions: [
      {
        label: 'Отмена',
        className: 'btn-ghost',
        onClick: () => {
          clearDraft();
          if (modal) modal.close();
        }
      },
      { label: 'Сохранить', className: 'btn-primary', onClick: save }
    ]
  });

  saveBtn = modal.dialog.querySelector('.modal-foot .btn-primary');
  if (draftRestored) app.toast('Черновик закупки восстановлен');
  refreshRate();
}
