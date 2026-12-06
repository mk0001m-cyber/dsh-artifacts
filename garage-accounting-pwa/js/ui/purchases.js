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
        Добавьте позиции — они появятся на складе по средневзвешенной цене.
        <div><button class="btn btn-primary" id="empty-purchase" type="button">+ Добавить закупку</button></div>
      </div>`;
    list.querySelector('#empty-purchase').addEventListener('click', () => openPurchaseForm(app));
  } else {
    list.innerHTML = purchases.map(purchaseCard).join('');
  }

  root.querySelector('#add-purchase').addEventListener('click', () => openPurchaseForm(app));
}

function purchaseCard(p) {
  return `
    <article class="purchase-card">
      <div class="purchase-top">
        <div class="purchase-name">${escHtml(p.name)}</div>
        <div class="purchase-date">${escHtml(dateRu(p.date))}</div>
      </div>
      <div class="purchase-math">
        <span>${qtyFmt(p.qty)} × ${usd(p.price_usd)} = <b>${usd(p.total_usd)}</b></span>
        <span>Курс: <b>${escHtml(formatRate(p.rate))} ₽</b></span>
        <span class="share">Моя доля 50%: ${money(p.my_share_rub)}</span>
      </div>
    </article>`;
}

function formatRate(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) : '—';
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
  let rate = num(app.state.settings.usd_rate, 92);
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
        <label class="field"><span>Курс на дату</span><input id="pf-rate" value="${escAttr(
          formatRate(rate)
        )}" disabled></label>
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
    rateInput.value = formatRate(rate);
    note.textContent = `Курс на ${dateRu(dateInput.value)}: ${formatRate(rate)} ₽. Моя доля = сумма × курс ÷ 2.`;
  }

  async function refreshRate() {
    const token = ++rateSeq;
    try {
      const result = await call('rate.forDate', { date: dateInput.value || todayISO() });
      if (token !== rateSeq) return;
      rate = num(result && result.rate, rate);
    } catch (_) {
      /* оставляем значение по умолчанию; воркер всё равно пересчитает */
    }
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
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      const result = await call('purchases.create', {
        date: dateInput.value || todayISO(),
        positions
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
