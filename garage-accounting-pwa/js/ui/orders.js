import { call } from '../db.js';
import { escHtml, errorText, money, usd, dateRu, plural } from '../format.js';
import { monthLabel, parseDay } from '../salary.js';
import { openOrderForm } from './order-form.js';

export async function render(root, app) {
  const activeOrders = app.state.orders;
  let mode = 'active';
  let archived = null;
  let archiveLoading = false;
  let search = '';
  let month = '';

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Заказы</h2>
        <p id="orders-count">${countText(activeOrders.length, 'active')}</p>
      </div>
      <button class="btn btn-primary" id="add-order" type="button">+ Заказ</button>
    </div>
    <div class="segmented" id="orders-mode">
      <button class="seg-btn active" type="button" data-mode="active">Активные</button>
      <button class="seg-btn" type="button" data-mode="archive">Архив</button>
    </div>
    <div class="orders-filters">
      <div class="search">
        <span>🔍</span>
        <input type="search" id="orders-search" placeholder="Поиск по автомобилю…" autocomplete="off">
      </div>
      <select id="orders-month" aria-label="Месяц"></select>
    </div>
    <div id="orders-list" class="order-list"></div>
  `;

  const list = root.querySelector('#orders-list');
  const countEl = root.querySelector('#orders-count');
  const searchInput = root.querySelector('#orders-search');
  const monthSelect = root.querySelector('#orders-month');
  const modeBox = root.querySelector('#orders-mode');

  const current = () => (mode === 'archive' ? archived || [] : activeOrders);

  function updateCount(visible) {
    const all = current();
    if (mode === 'archive') {
      countEl.textContent = archiveLoading
        ? 'Загружаем архив…'
        : `${all.length} ${plural(all.length, 'заказ', 'заказа', 'заказов')} в архиве · только просмотр`;
      return;
    }
    const text = `${all.length} ${plural(all.length, 'заказ', 'заказа', 'заказов')} · работы, патроны и доноры`;
    countEl.textContent =
      visible != null && visible !== all.length ? `${text} · показано ${visible}` : text;
  }

  function rebuildMonths() {
    const keys = [...new Set(current().map((o) => String(o.date).slice(0, 7)))]
      .filter(Boolean)
      .sort()
      .reverse();
    if (month && !keys.includes(month)) month = '';
    monthSelect.innerHTML =
      '<option value="">Все месяцы</option>' +
      keys
        .map((key) => {
          const label = monthLabel(parseDay(key + '-01'));
          return `<option value="${escHtml(key)}">${escHtml(
            label.charAt(0).toUpperCase() + label.slice(1)
          )}</option>`;
        })
        .join('');
    monthSelect.value = month;
  }

  function paint() {
    const q = search.trim().toLowerCase();
    const rows = current().filter((order) => {
      if (month && String(order.date).slice(0, 7) !== month) return false;
      if (q && !String(order.auto).toLowerCase().includes(q)) return false;
      return true;
    });
    updateCount(rows.length);

    if (archiveLoading) {
      list.innerHTML = '<div class="empty">Загружаем архив…</div>';
      return;
    }
    if (!rows.length) {
      if (!current().length) {
        list.innerHTML =
          mode === 'archive'
            ? '<div class="empty"><b>В архиве пока нет заказов</b>Архивные месяцы появятся здесь после «Настройки → Архив месяцев».</div>'
            : '<div class="empty"><b>Заказов пока нет</b>Нажмите «+ Заказ» — патроны автоматически спишутся со склада.</div>';
      } else {
        list.innerHTML = '<div class="empty"><b>Ничего не найдено</b>Измените поиск или месяц.</div>';
      }
      return;
    }
    list.innerHTML = rows.map((order) => orderCard(order, mode === 'archive')).join('');
  }

  async function setMode(next) {
    if (next === mode) return;
    mode = next;
    modeBox.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.mode === mode);
    });
    if (mode === 'archive' && archived === null) {
      archiveLoading = true;
      paint();
      try {
        archived = await call('orders.listArchived');
      } catch (e) {
        app.toast(errorText(e), 'error');
        archived = [];
      }
      archiveLoading = false;
    }
    rebuildMonths();
    paint();
  }

  modeBox.addEventListener('click', (event) => {
    const btn = event.target.closest('[data-mode]');
    if (btn) setMode(btn.dataset.mode).catch((e) => app.toast(errorText(e), 'error'));
  });

  searchInput.addEventListener('input', () => {
    search = searchInput.value;
    paint();
  });

  monthSelect.addEventListener('change', () => {
    month = monthSelect.value;
    paint();
  });

  root.querySelector('#add-order').addEventListener('click', () => openForm(app));

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('[data-id]');
    if (!card) return;
    if (mode === 'archive') return;
    const id = Number(card.dataset.id);
    const order = activeOrders.find((o) => o.id === id);
    if (!order) return;
    if (btn.dataset.action === 'edit') {
      openForm(app, order);
    } else if (btn.dataset.action === 'delete') {
      await removeOrder(app, order);
    } else if (btn.dataset.action === 'repeat') {
      openOrderForm(app, null, { template: order }).catch((e) => app.toast(errorText(e), 'error'));
    }
  });

  rebuildMonths();
  paint();
}

function countText(count, mode) {
  return mode === 'archive'
    ? `${count} в архиве`
    : `${count} ${plural(count, 'заказ', 'заказа', 'заказов')} · работы, патроны и доноры`;
}

function orderCard(order, archivedView) {
  const donor = order.donor_sum > 0 ? money(order.donor_sum) : '—';
  const rate = Number(order.rate).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
  const itemsNote = order.items_count
    ? `${usd(order.items_usd)} · ${order.items_count} поз.`
    : 'нет патронов';
  return `
    <article class="order-card${archivedView ? ' archived' : ''}" data-id="${order.id}">
      <div class="order-top">
        <div>
          <div class="order-date">${escHtml(dateRu(order.date))}${archivedView ? ' · архив' : ''}</div>
          <div class="order-auto">${escHtml(order.auto)}</div>
        </div>
        <span class="order-rate" title="Курс USD на дату заказа">1 $ = ${escHtml(rate)} ₽</span>
      </div>
      <div class="order-sums">
        <div class="order-sum"><span>Работы</span><b>${money(order.works_sum)}</b></div>
        <div class="order-sum"><span>Патроны</span><b>${money(order.items_rub)}</b><small>${escHtml(itemsNote)}</small></div>
        <div class="order-sum"><span>Доноры</span><b>${donor}</b></div>
        <div class="order-total"><span>Итого</span><b>${money(order.total)}</b></div>
      </div>
      ${
        archivedView
          ? '<div class="order-archive-note">Только просмотр · вернуть месяц можно в настройках</div>'
          : `<div class="order-actions">
              <button class="btn btn-ghost btn-sm" type="button" data-action="repeat">Повторить</button>
              <button class="btn btn-ghost btn-sm" type="button" data-action="edit">Изменить</button>
              <button class="btn btn-danger btn-sm" type="button" data-action="delete">Удалить</button>
            </div>`
      }
    </article>`;
}

async function openForm(app, order) {
  try {
    await openOrderForm(app, order ? order.id : null);
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
}

async function removeOrder(app, order) {
  const lastSalary = app.state.salary;
  const inCalc = lastSalary && order.date <= lastSalary.period_end;
  const calcNote = inCalc
    ? `\n\n⚠️ Заказ входит в уже рассчитанный период (последний расчёт по ${dateRu(
        lastSalary.period_end
      )}). После удаления итоги зарплаты автоматически не пересчитаются — отмените расчёт и пересчитайте.`
    : '';
  const ok = await app.confirm(
    'Удалить заказ?',
    `${dateRu(order.date)} · ${order.auto}\nПатроны вернутся на склад. Действие необратимо.${calcNote}`
  );
  if (!ok) return;
  try {
    const result = await call('orders.remove', { id: order.id });
    await app.refresh();
    app.toast('Заказ удалён');
    if (result && result.warnings && result.warnings.length) {
      await app.alert('Склад: обратите внимание', result.warnings);
    }
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
}
