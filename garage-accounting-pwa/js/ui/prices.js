import { call } from '../db.js';
import { escHtml, escAttr, money, usd, num, errorText } from '../format.js';

const TYPES = {
  patron: {
    title: 'Прайс патронов',
    subtitle: 'Цена в долларах за штуку',
    field: 'price_usd',
    method: 'prices.patrons.upsert',
    remove: 'prices.patrons.remove',
    format: (v) => usd(v)
  },
  work: {
    title: 'Прайс работ',
    subtitle: 'Цена работы в рублях',
    field: 'price',
    method: 'prices.works.upsert',
    remove: 'prices.works.remove',
    format: (v) => money(v)
  }
};

export async function render(root, app) {
  root.innerHTML = `
    <div id="prices-content">
      <div class="view-head">
        <div>
          <h2>Справочники</h2>
          <p>Работы-чипсы (₽) и прайс патронов ($)</p>
        </div>
      </div>
      <section class="card price-card">
        <div class="card-title">
          🔧 Работы-чипсы
          <button class="btn btn-primary btn-sm" style="margin-left:auto" type="button" data-add="work">+ Позиция</button>
        </div>
        <div class="rate-note" style="margin-top:-2px">
          Эти работы появляются чипсами при добавлении заказа. Нажмите на чипс — название и сумма подставятся в заказ.
        </div>
        <div class="chips" id="work-chips-preview"></div>
        <div class="search"><span>🔍</span><input type="search" id="search-works" placeholder="Поиск…" autocomplete="off"></div>
        <div class="price-list" id="list-works"></div>
      </section>
      <section class="card price-card">
        <div class="card-title">
          💵 Прайс патронов
          <button class="btn btn-primary btn-sm" style="margin-left:auto" type="button" data-add="patron">+ Позиция</button>
        </div>
        <div class="search"><span>🔍</span><input type="search" id="search-patrons" placeholder="Поиск…" autocomplete="off"></div>
        <div class="price-list" id="list-patrons"></div>
      </section>
    </div>
  `;

  const content = root.querySelector('#prices-content');

  const lists = {
    patron: { root: root.querySelector('#list-patrons'), items: app.state.patrons },
    work: { root: root.querySelector('#list-works'), items: app.state.works }
  };

  const workChipsPreview = root.querySelector('#work-chips-preview');
  workChipsPreview.innerHTML = app.state.works.length
    ? app.state.works
        .map(
          (work) =>
            `<span class="chip chip-static">${escHtml(work.name)} · ${money(work.price)}</span>`
        )
        .join('')
    : '<span class="rate-note">Пока нет работ — добавьте первую, и она появится чипсом в заказе.</span>';

  function paint(type) {
    const entry = lists[type];
    const search = root.querySelector(type === 'patron' ? '#search-patrons' : '#search-works');
    const q = String(search.value || '').trim().toLowerCase();
    const items = entry.items.filter((item) => !q || String(item.name).toLowerCase().includes(q));
    if (!items.length) {
      entry.root.innerHTML = `<div class="empty">${
        entry.items.length ? 'Ничего не найдено' : 'Нет позиций — добавьте первую.'
      }</div>`;
      return;
    }
    entry.root.innerHTML = items.map((item) => rowHtml(type, item)).join('');
  }

  for (const type of Object.keys(lists)) {
    paint(type);
    root
      .querySelector(type === 'patron' ? '#search-patrons' : '#search-works')
      .addEventListener('input', () => paint(type));
  }

  content.addEventListener('click', async (event) => {
    const addBtn = event.target.closest('[data-add]');
    if (addBtn) {
      openPriceForm(app, addBtn.dataset.add, null);
      return;
    }
    const actionBtn = event.target.closest('[data-action]');
    if (!actionBtn) return;
    const row = actionBtn.closest('[data-id]');
    if (!row) return;
    const type = row.dataset.type;
    const id = Number(row.dataset.id);
    const item = lists[type].items.find((x) => x.id === id);
    if (!item) return;
    if (actionBtn.dataset.action === 'edit') {
      openPriceForm(app, type, item);
    } else if (actionBtn.dataset.action === 'delete') {
      await removePrice(app, type, item);
    }
  });
}

function rowHtml(type, item) {
  const price = type === 'patron' ? item.price_usd : item.price;
  return `
    <div class="price-row" data-id="${item.id}" data-type="${type}">
      <div class="price-name">${escHtml(item.name)}</div>
      <div class="price-value">${escHtml(TYPES[type].format(price))}</div>
      <div class="price-actions">
        <button class="icon-btn" type="button" data-action="edit" aria-label="Изменить">✏️</button>
        <button class="icon-btn danger" type="button" data-action="delete" aria-label="Удалить">🗑️</button>
      </div>
    </div>`;
}

async function removePrice(app, type, item) {
  const cfg = TYPES[type];
  const ok = await app.confirm(
    'Удалить позицию?',
    `${item.name}\nПрайс изменится, но уже сохранённые заказы и склад останутся как есть.`
  );
  if (!ok) return;
  try {
    await call(cfg.remove, { id: item.id });
    await app.refresh();
    app.toast('Позиция удалена');
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
}

function openPriceForm(app, type, item) {
  const cfg = TYPES[type];
  const editing = !!item;
  const current = item ? num(type === 'patron' ? item.price_usd : item.price) : '';

  const wrapper = document.createElement('div');
  wrapper.innerHTML = `
    <div class="card form-section" style="margin-bottom:0">
      <label class="field" style="margin-bottom:10px">
        <span>Название</span>
        <input id="price-name" type="text" autocomplete="off" placeholder="${
          type === 'patron' ? 'Например, Патрон 9×19' : 'Например, Замена масла'
        }" value="${escAttr(item ? item.name : '')}">
      </label>
      <label class="field">
        <span>${type === 'patron' ? 'Цена, USD' : 'Цена, ₽'}</span>
        <input id="price-value" type="number" min="0" step="0.01" inputmode="decimal" placeholder="0.00" value="${
          current === '' ? '' : escAttr(String(current))
        }">
      </label>
    </div>`;

  let modal = null;
  let saveBtn = null;

  async function save() {
    const name = wrapper.querySelector('#price-name').value.trim();
    const price = Number(wrapper.querySelector('#price-value').value);
    if (!name) {
      app.toast('Укажите название', 'error');
      wrapper.querySelector('#price-name').focus();
      return;
    }
    if (!Number.isFinite(price) || price < 0) {
      app.toast('Укажите корректную цену', 'error');
      wrapper.querySelector('#price-value').focus();
      return;
    }
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      const payload = { name };
      payload[cfg.field] = price;
      if (editing) payload.id = item.id;
      await call(cfg.method, payload);
      await app.refresh();
      if (modal) await modal.close();
      app.toast(editing ? 'Позиция обновлена' : 'Позиция добавлена');
    } catch (e) {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = 'Сохранить';
      }
      app.toast(errorText(e), 'error');
    }
  }

  modal = app.modal({
    title: editing ? 'Изменить позицию' : 'Новая позиция',
    subtitle: cfg.subtitle,
    body: wrapper,
    actions: [
      { label: 'Отмена', className: 'btn-ghost', onClick: () => modal && modal.close() },
      { label: 'Сохранить', className: 'btn-primary', onClick: save }
    ]
  });

  saveBtn = modal.dialog.querySelector('.modal-foot .btn-primary');
  requestAnimationFrame(() => wrapper.querySelector('#price-name').focus());
}
