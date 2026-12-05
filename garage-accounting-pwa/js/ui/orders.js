import { call } from '../db.js';
import { escHtml, errorText, money, usd, dateRu, plural } from '../format.js';
import { openOrderForm } from './order-form.js';

export async function render(root, app) {
  const orders = app.state.orders;
  const countText = `${orders.length} ${plural(orders.length, 'заказ', 'заказа', 'заказов')}`;

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Заказы</h2>
        <p>${countText} · работы, патроны и доноры</p>
      </div>
      <div class="row" style="gap:8px">
        <button class="btn btn-ghost" id="quick-order" type="button">⚡ Быстрый</button>
        <button class="btn btn-primary" id="add-order" type="button">+ Заказ</button>
      </div>
    </div>
    <div id="orders-list" class="order-list"></div>
  `;

  const list = root.querySelector('#orders-list');
  const addBtn = root.querySelector('#add-order');
  const quickBtn = root.querySelector('#quick-order');

  if (!orders.length) {
    list.innerHTML = `
      <div class="empty">
        <b>Заказов пока нет</b>
        Добавьте первый — патроны автоматически спишутся со склада.
        <div><button class="btn btn-primary" id="empty-add" type="button">+ Добавить заказ</button></div>
      </div>`;
    list.querySelector('#empty-add').addEventListener('click', () => openForm(app));
  } else {
    list.innerHTML = orders.map(orderCard).join('');
  }

  addBtn.addEventListener('click', () => openForm(app));
  quickBtn.addEventListener('click', () => {
    openOrderForm(app, null, { quick: true }).catch((e) => app.toast(errorText(e), 'error'));
  });

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('[data-id]');
    if (!card) return;
    const id = Number(card.dataset.id);
    const order = app.state.orders.find((o) => o.id === id);
    if (!order) return;
    if (btn.dataset.action === 'edit') {
      openForm(app, order);
    } else if (btn.dataset.action === 'delete') {
      await removeOrder(app, order);
    }
  });
}

function orderCard(order) {
  const donor = order.donor_sum > 0 ? money(order.donor_sum) : '—';
  const rate = Number(order.rate).toLocaleString('ru-RU', { maximumFractionDigits: 4 });
  const itemsNote = order.items_count
    ? `${usd(order.items_usd)} · ${order.items_count} поз.`
    : 'нет патронов';
  return `
    <article class="order-card" data-id="${order.id}">
      <div class="order-top">
        <div>
          <div class="order-date">${escHtml(dateRu(order.date))}</div>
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
      <div class="order-actions">
        <button class="btn btn-ghost btn-sm" type="button" data-action="edit">Изменить</button>
        <button class="btn btn-danger btn-sm" type="button" data-action="delete">Удалить</button>
      </div>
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
