import { call } from '../db.js';
import { escHtml, errorText, money, usd, dateRu, plural } from '../format.js';
import { monthLabel, parseDay } from '../salary.js';
import { compressImage, makeThumbnail, MAX_EXTRA_PHOTOS } from '../photos.js';
import { isMaxConfigured, sendMax } from '../max.js';
import { openOrderForm } from './order-form.js';

export async function render(root, app) {
  const activeOrders = app.state.orders;
  let mode = 'active';
  let archived = null;
  let archiveLoading = false;
  let search = '';
  let month = '';
  let statusFilter = '';
  let photosOnly = false;
  let donorsOnly = false;
  let minSum = '';
  let maxSum = '';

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
        <input type="search" id="orders-search" placeholder="Поиск по автомобилю или работе…" autocomplete="off">
      </div>
      <select id="orders-month" aria-label="Месяц"></select>
      <select id="orders-status" aria-label="Статус">
        <option value="">Все статусы</option>
        <option value="new">В работе</option>
        <option value="ready">Готов</option>
        <option value="issued">Выдан</option>
      </select>
    </div>
    <details class="orders-more">
      <summary>Ещё фильтры</summary>
      <div class="orders-more-body">
        <label class="check-row"><input type="checkbox" id="orders-photos-only"> Только с фото</label>
        <label class="check-row"><input type="checkbox" id="orders-donors-only"> Только с донорами</label>
        <div class="grid-2">
          <label class="field"><span>Сумма от, ₽</span><input id="orders-min" type="number" inputmode="numeric" min="0" step="1"></label>
          <label class="field"><span>Сумма до, ₽</span><input id="orders-max" type="number" inputmode="numeric" min="0" step="1"></label>
        </div>
      </div>
    </details>
    <div id="orders-list" class="order-list"></div>
  `;

  const list = root.querySelector('#orders-list');
  const countEl = root.querySelector('#orders-count');
  const searchInput = root.querySelector('#orders-search');
  const monthSelect = root.querySelector('#orders-month');
  const statusSelect = root.querySelector('#orders-status');
  const photosOnlyInput = root.querySelector('#orders-photos-only');
  const donorsOnlyInput = root.querySelector('#orders-donors-only');
  const minSumInput = root.querySelector('#orders-min');
  const maxSumInput = root.querySelector('#orders-max');
  const modeBox = root.querySelector('#orders-mode');

  let thumbObserver = null;
  let thumbUrls = [];

  function clearThumbs() {
    if (thumbObserver) {
      thumbObserver.disconnect();
      thumbObserver = null;
    }
    for (const url of thumbUrls) URL.revokeObjectURL(url);
    thumbUrls = [];
  }

  async function loadThumb(button) {
    if (button.dataset.loaded || button.dataset.loading) return;
    button.dataset.loading = '1';
    try {
      let thumb = await call('order_photos.thumb', { id: Number(button.dataset.photoId) });
      let blob = null;
      if (thumb && thumb.data) {
        blob = new Blob([thumb.data], { type: 'image/jpeg' });
      } else {
        const photo = await call('order_photos.get', { id: Number(button.dataset.photoId) });
        blob = new Blob([photo.data], { type: photo.mime || 'image/jpeg' });
        makeThumbnail(blob)
          .then(async (small) => {
            const buffer = await small.arrayBuffer();
            await call('order_photos.setThumb', { id: Number(button.dataset.photoId), data: buffer }, [
              buffer
            ]);
          })
          .catch(() => {});
      }
      if (!button.isConnected) return;
      const url = URL.createObjectURL(blob);
      thumbUrls.push(url);
      const img = document.createElement('img');
      img.src = url;
      img.alt = 'Фото автомобиля';
      img.decoding = 'async';
      img.onerror = () => {
        delete button.dataset.loaded;
        button.innerHTML = '<span>📷</span>';
        button.title = 'Фото не загрузилось. Нажмите, чтобы открыть.';
      };
      button.innerHTML = '';
      button.appendChild(img);
      button.dataset.loaded = '1';
    } catch (_) {
      delete button.dataset.loaded;
      button.innerHTML = '<span>📷</span>';
      button.title = 'Фото не загрузилось. Нажмите, чтобы открыть.';
    } finally {
      delete button.dataset.loading;
    }
  }

  function setupThumbs() {
    const buttons = [...list.querySelectorAll('[data-photo-id]')];
    if (!buttons.length) return;
    /* Первые карточки грузим сразу: на телефоне ленивая загрузка иногда
       не срабатывает до прокрутки, и превью остаётся пустым. */
    buttons.slice(0, 5).forEach((button) => loadThumb(button));
    if (!('IntersectionObserver' in window)) {
      buttons.slice(5).forEach((button) => loadThumb(button));
      return;
    }
    thumbObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            thumbObserver.unobserve(entry.target);
            loadThumb(entry.target);
          }
        }
      },
      { rootMargin: '400px' }
    );
    buttons.slice(5).forEach((button) => thumbObserver.observe(button));
  }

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
      if (statusFilter && (order.status || 'new') !== statusFilter) return false;
      if (photosOnly && !(Number(order.photo_count) > 0)) return false;
      if (donorsOnly && !(Number(order.donor_sum) > 0)) return false;
      if (minSum !== '' && Number(order.total) < Number(minSum)) return false;
      if (maxSum !== '' && Number(order.total) > Number(maxSum)) return false;
      if (q) {
        const haystack = [order.auto, ...(order.works || []).map((work) => work.name)]
          .join(' ')
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      return true;
    });
    updateCount(rows.length);

    if (archiveLoading) {
      clearThumbs();
      list.innerHTML = '<div class="empty">Загружаем архив…</div>';
      return;
    }
    if (!rows.length) {
      clearThumbs();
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
    clearThumbs();
    list.innerHTML = rows.map((order) => orderCard(order, mode === 'archive')).join('');
    setupThumbs();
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

  statusSelect.addEventListener('change', () => {
    statusFilter = statusSelect.value;
    paint();
  });

  photosOnlyInput.addEventListener('change', () => {
    photosOnly = photosOnlyInput.checked;
    paint();
  });
  donorsOnlyInput.addEventListener('change', () => {
    donorsOnly = donorsOnlyInput.checked;
    paint();
  });
  minSumInput.addEventListener('input', () => {
    minSum = minSumInput.value;
    paint();
  });
  maxSumInput.addEventListener('input', () => {
    maxSum = maxSumInput.value;
    paint();
  });

  root.querySelector('#add-order').addEventListener('click', () => openForm(app));

  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn) return;
    const card = btn.closest('[data-id]');
    if (!card) return;
    const id = Number(card.dataset.id);
    const order = current().find((o) => o.id === id);
    if (!order) return;
    if (btn.dataset.action === 'photos') {
      if (btn.classList.contains('order-photo')) loadThumb(btn);
      openPhotos(app, order);
      return;
    }
    if (btn.dataset.action === 'max') {
      btn.disabled = true;
      try {
        await sendMax(
          `Гаражный учёт: автомобиль ${order.auto} готов к выдаче (${dateRu(order.date)}).`
        );
        app.toast('Уведомление о готовности отправлено в MAX');
      } catch (e) {
        app.toast(errorText(e), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (btn.dataset.action === 'status') {
      const next = btn.dataset.status;
      btn.disabled = true;
      try {
        await call('orders.setStatus', { id: order.id, status: next });
        if (next === 'ready' && isMaxConfigured()) {
          sendMax(
            `Гаражный учёт: автомобиль ${order.auto} готов к выдаче (${dateRu(order.date)}).`
          ).catch((e) => app.toast('Статус сохранён, но MAX: ' + errorText(e), 'error'));
        }
        await app.refresh();
        app.toast(next === 'ready' ? 'Заказ готов' : 'Заказ выдан');
      } catch (e) {
        btn.disabled = false;
        app.toast(errorText(e), 'error');
      }
      return;
    }
    if (mode === 'archive') return;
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

function statusLabel(status) {
  return status === 'ready' ? 'Готов' : status === 'issued' ? 'Выдан' : 'В работе';
}

function orderCard(order, archivedView) {
  const donor = order.donor_sum > 0 ? money(order.donor_sum) : '—';
  const itemsNote = order.items_count
    ? `${usd(order.items_usd)} · ${order.items_count} поз.`
    : 'нет патронов';
  const year = order.car_year ? ` · ${order.car_year}` : '';
  const photoCount = Number(order.photo_count) || 0;
  const status = order.status || 'new';
  const nextStatus = status === 'new' ? 'ready' : status === 'ready' ? 'issued' : '';
  const statusButton = nextStatus
    ? `<button class="btn btn-ghost btn-sm" type="button" data-action="status" data-status="${nextStatus}">${
        nextStatus === 'ready' ? 'Готов' : 'Выдан'
      }</button>`
    : '';
  const mainPhoto = order.main_photo_id
    ? `<button class="order-photo" type="button" data-action="photos" data-photo-id="${order.main_photo_id}" aria-label="Открыть фото"><span>📷</span></button>`
    : '';
  const photoButton = `<button class="btn btn-ghost btn-sm" type="button" data-action="photos">📷 ${
    photoCount || 'Фото'
  }</button>`;
  const maxButton = isMaxConfigured()
    ? '<button class="btn btn-ghost btn-sm" type="button" data-action="max">MAX: готово</button>'
    : '';
  return `
    <article class="order-card${archivedView ? ' archived' : ''}" data-id="${order.id}">
      <div class="order-top">
        ${mainPhoto}
        <div>
          <div class="order-date">${escHtml(dateRu(order.date))}${archivedView ? ' · архив' : ''} · <span class="status-badge status-${status}">${statusLabel(
            status
          )}</span></div>
          <div class="order-auto">${escHtml(order.auto)}${escHtml(year)}</div>
        </div>
      </div>
      <div class="order-works">
        <div class="order-works-title">Работы</div>
        ${
          order.works && order.works.length
            ? `<ul class="order-works-list">${order.works
                .map(
                  (work) =>
                    `<li><span>${escHtml(work.name)}</span><b>${money(work.cost)}</b></li>`
                )
                .join('')}</ul>`
            : '<div class="order-works-empty">Работ нет</div>'
        }
      </div>
      <div class="order-sums">
        <div class="order-sum"><span>Патроны</span><b>${money(order.items_rub)}</b><small>${escHtml(itemsNote)}</small></div>
        <div class="order-sum"><span>Доноры</span><b>${donor}</b></div>
        <div class="order-total"><span>Итого</span><b>${money(order.total)}</b></div>
      </div>
      ${
        archivedView
          ? `<div class="order-archive-note">Только просмотр${photoCount ? ` · фото: ${photoCount}` : ''} · вернуть месяц можно в настройках</div>
             ${photoCount ? `<div class="order-actions">${photoButton}</div>` : ''}`
          : `<div class="order-actions">
              ${photoButton}
              ${statusButton}
              ${maxButton}
              <button class="btn btn-ghost btn-sm" type="button" data-action="repeat">Повторить</button>
              <button class="btn btn-ghost btn-sm" type="button" data-action="edit">Изменить</button>
              <button class="btn btn-danger btn-sm" type="button" data-action="delete">Удалить</button>
            </div>`
      }
    </article>`;
}

async function openPhotos(app, order) {
  try {
    const body = document.createElement('div');
    const gallery = document.createElement('div');
    gallery.className = 'photo-gallery';
    body.appendChild(gallery);

    let urls = [];
    let loadSeq = 0;
    let uploading = false;
    function clearUrls() {
      for (const url of urls) URL.revokeObjectURL(url);
      urls = [];
    }

    async function loadGallery() {
      const seq = ++loadSeq;
      const full = await call('orders.get', { id: order.id });
      if (seq !== loadSeq) return full;
      clearUrls();
      gallery.innerHTML = '';
      if (!full.photos.length) {
        gallery.innerHTML = '<div class="empty">Фото пока нет</div>';
      }
      for (const photo of full.photos) {
        const data = await call('order_photos.get', { id: photo.id });
        if (seq !== loadSeq) return full;
        const blob = new Blob([data.data], { type: data.mime || 'image/jpeg' });
        const url = URL.createObjectURL(blob);
        urls.push(url);
        const fig = document.createElement('figure');
        const img = document.createElement('img');
        img.src = url;
        img.alt = photo.kind === 'main' ? 'Главное фото' : 'Дополнительное фото';
        img.loading = 'lazy';
        const cap = document.createElement('div');
        cap.className = 'photo-caption';
        cap.textContent =
          photo.kind === 'main'
            ? 'Главное фото автомобиля'
            : `Дополнительное фото · ${Math.round((Number(photo.bytes) || 0) / 1024)} КБ`;
        fig.append(img, cap);
        if (!order.archived) {
          const del = document.createElement('button');
          del.type = 'button';
          del.className = 'btn btn-ghost btn-sm';
          del.dataset.removePhoto = String(photo.id);
          del.textContent = 'Удалить фото';
          fig.appendChild(del);
        }
        gallery.appendChild(fig);
      }
      return full;
    }

    if (!order.archived) {
      const controls = document.createElement('div');
      controls.className = 'card form-section';
      controls.innerHTML = `
        <div class="card-title">Добавить фото</div>
        <input id="photo-main-input" type="file" accept="image/*" class="hidden">
        <label class="btn btn-ghost btn-block" for="photo-main-input">📷 Заменить главное фото</label>
        <input id="photo-extra-input" type="file" accept="image/*" multiple class="hidden">
        <label class="btn btn-ghost btn-block" for="photo-extra-input">📷 Добавить дополнительное (до ${MAX_EXTRA_PHOTOS})</label>
        <div class="rate-note">Фото сжимаются до 1400 px и сохраняются в базе.</div>`;
      body.appendChild(controls);

      async function upload(input, kind) {
        if (uploading) return;
        const files = [...(input.files || [])];
        if (!files.length) return;
        uploading = true;
        input.disabled = true;
        try {
          for (const file of kind === 'main' ? files.slice(0, 1) : files) {
            const blob = await compressImage(file);
            const thumb = await makeThumbnail(blob);
            const buffer = await blob.arrayBuffer();
            const thumbBuffer = await thumb.arrayBuffer();
            await call(
              'order_photos.add',
              {
                orderId: order.id,
                kind,
                data: buffer,
                mime: blob.type || 'image/jpeg',
                thumb: thumbBuffer
              },
              [buffer, thumbBuffer]
            );
          }
          await app.refresh();
          await loadGallery();
        } catch (e) {
          app.toast(errorText(e), 'error');
        } finally {
          uploading = false;
          input.disabled = false;
          input.value = '';
        }
      }

      controls.querySelector('#photo-main-input').addEventListener('change', (e) => {
        upload(e.currentTarget, 'main');
      });
      controls.querySelector('#photo-extra-input').addEventListener('change', (e) => {
        upload(e.currentTarget, 'extra');
      });

      gallery.addEventListener('click', async (e) => {
        const del = e.target.closest('[data-remove-photo]');
        if (!del) return;
        del.disabled = true;
        try {
          await call('order_photos.remove', { id: Number(del.dataset.removePhoto) });
          await app.refresh();
          await loadGallery();
        } catch (err) {
          del.disabled = false;
          app.toast(errorText(err), 'error');
        }
      });
    }

    let modal = null;
    modal = app.modal({
      title: 'Фото автомобиля',
      subtitle: `${order.auto}${order.car_year ? ` · ${order.car_year}` : ''} · ${dateRu(order.date)}`,
      body,
      wide: true,
      actions: [
        { label: 'Закрыть', className: 'btn-primary', onClick: () => modal && modal.close() }
      ],
      onClose: clearUrls
    });
    await loadGallery();
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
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
    'Переместить заказ в корзину?',
    `${dateRu(order.date)} · ${order.auto}\nЗаказ можно восстановить в «Настройки → Корзина». Патроны вернутся на склад.${calcNote}`,
    { confirmLabel: 'В корзину' }
  );
  if (!ok) return;
  try {
    const result = await call('orders.remove', { id: order.id });
    await app.refresh();
    app.toast('Заказ перемещён в корзину');
    if (result && result.warnings && result.warnings.length) {
      await app.alert('Склад: обратите внимание', result.warnings);
    }
  } catch (e) {
    app.toast(errorText(e), 'error');
  }
}
