import { call } from '../db.js';
import {
  escHtml,
  escAttr,
  money,
  qty as qtyFmt,
  dateRu,
  todayISO,
  num,
  errorText
} from '../format.js';
import { carBrands, modelsFor, splitAuto, composeAuto } from '../car-models.js';
import { compressImage, makeThumbnail, MAX_EXTRA_PHOTOS } from '../photos.js';

/**
 * Форма заказа (создание и редактирование).
 * @param {object} app
 * @param {number|null} orderId
 */
export async function openOrderForm(app, orderId = null, options = {}) {
  const editing = orderId != null;
  const quick = !!options.quick;
  const order = editing ? await call('orders.get', { id: orderId }) : null;
  const template = !editing && options.template ? options.template : null;
  const templateFull = template ? await call('orders.get', { id: template.id }) : null;
  const source = order || templateFull || template;
  const DRAFT_KEY = 'garage.orderDraft.v1';
  let draft = null;
  if (!editing && !template) {
    try {
      draft = JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null');
    } catch (_) {
      draft = null;
    }
  }
  const draftRestored = !!draft;

  const orders = app.state.orders;
  const brands = carBrands(orders);
  const brandList = new Map(brands.map((b) => [b.toLowerCase(), b]));

  const workPriceMap = new Map();
  for (const w of app.state.works) workPriceMap.set(String(w.name).trim().toLowerCase(), num(w.price));

  const patronPriceMap = new Map();
  for (const p of app.state.patrons) {
    patronPriceMap.set(String(p.name).trim().toLowerCase(), num(p.price_usd));
  }

  const stockMap = new Map();
  for (const s of app.state.stock) stockMap.set(String(s.name).trim().toLowerCase(), s);

  let rate = num(order && order.rate, 92);
  let rateSeq = 0;

  const initialAuto = source ? splitAuto(source.auto, brands) : { brand: draft?.brand || '', model: draft?.model || '' };
  const initialYear = source && source.car_year ? String(source.car_year) : draft?.carYear || '';

  const wrapper = document.createElement('div');
  wrapper.className = 'order-form';
  wrapper.innerHTML = `
    <div class="preview">
      <div class="preview-top">
        <span>Итого к оплате</span>
        <b class="preview-total" id="of-total">0 ₽</b>
      </div>
      <div class="preview-grid">
        <div><small>Патроны</small><b id="of-items-sum">0 ₽</b></div>
        <div><small>Доноры</small><b id="of-donors-sum">0 ₽</b></div>
      </div>
    </div>

    <div class="card form-section">
      <div class="card-title">Дата и автомобиль</div>
      <div class="grid-2">
        <label class="field"><span>Дата</span><input id="of-date" type="date" value="${escAttr(
          editing ? order.date : template ? todayISO() : draft?.date || todayISO()
        )}"></label>
        <label class="field"><span>Год выпуска</span><input id="of-year" type="number" min="1900" max="${
          new Date().getFullYear() + 1
        }" step="1" inputmode="numeric" placeholder="например, 2012" value="${escAttr(initialYear)}"></label>
      </div>
      <div class="grid-2" style="margin-top:10px">
        <label class="field"><span>Марка</span><input id="of-brand" list="of-brand-list" autocomplete="off" placeholder="Марка" value="${escAttr(
          initialAuto.brand
        )}"></label>
        <label class="field"><span>Модель</span><input id="of-model" list="of-model-list" autocomplete="off" placeholder="Модель" value="${escAttr(
          initialAuto.model
        )}"></label>
      </div>
      <datalist id="of-brand-list"></datalist>
      <datalist id="of-model-list"></datalist>
    </div>

    ${
      editing
        ? ''
        : `<div class="card form-section">
      <div class="card-title">Фото автомобиля</div>
      <input id="of-main-photo" type="file" accept="image/*" class="hidden">
      <label class="btn btn-ghost btn-block" for="of-main-photo">📷 Главное фото</label>
      <div id="of-main-preview" class="photo-preview"></div>
      <div class="card-title" style="margin-top:14px">Дополнительные фото</div>
      <input id="of-extra-photos" type="file" accept="image/*" multiple class="hidden">
      <label class="btn btn-ghost btn-block" for="of-extra-photos">📷 Добавить фото (до ${MAX_EXTRA_PHOTOS})</label>
      <div id="of-extra-preview" class="photo-preview"></div>
      <div class="rate-note">Фото сжимаются до 1400 px и сохраняются в базе. Если закрыть форму без сохранения, выбранные фото не сохранятся.</div>
    </div>`
    }

    <div class="card form-section">
      <div class="card-title">Работы</div>
      <div class="chips" id="of-chips"></div>
      <div id="of-works"></div>
      <button class="btn-add" id="of-add-work" type="button">+ Работа</button>
      <datalist id="of-work-list"></datalist>
    </div>

    <div class="card form-section">
      <div class="card-title">Патроны</div>
      <div id="of-items"></div>
      <button class="btn-add" id="of-add-item" type="button">+ Патрон</button>
      <datalist id="of-patron-list"></datalist>
      <label class="check-row"><input type="checkbox" id="of-donor-on" ${
        source ? (num(source.donor_sum) > 0 ? 'checked' : '') : draft?.donorOn ? 'checked' : ''
      }> Доноры</label>
      <div class="donor-input">
        <label class="field"><span>Сумма доноров, ₽</span><input id="of-donor-sum" type="number" min="0" step="0.01" inputmode="decimal" value="${escAttr(
          String(source ? num(source.donor_sum) : draft?.donorSum != null ? num(draft.donorSum) : 0)
        )}"></label>
      </div>
    </div>`;

  const dateInput = wrapper.querySelector('#of-date');
  const brandInput = wrapper.querySelector('#of-brand');
  const modelInput = wrapper.querySelector('#of-model');
  const brandDatalist = wrapper.querySelector('#of-brand-list');
  const modelDatalist = wrapper.querySelector('#of-model-list');
  const workRows = wrapper.querySelector('#of-works');
  const itemRows = wrapper.querySelector('#of-items');
  const chips = wrapper.querySelector('#of-chips');
  const workDatalist = wrapper.querySelector('#of-work-list');
  const patronDatalist = wrapper.querySelector('#of-patron-list');
  const donorOn = wrapper.querySelector('#of-donor-on');
  const donorSum = wrapper.querySelector('#of-donor-sum');
  const yearInput = wrapper.querySelector('#of-year');
  const mainPhotoInput = wrapper.querySelector('#of-main-photo');
  const extraPhotosInput = wrapper.querySelector('#of-extra-photos');
  const mainPreview = wrapper.querySelector('#of-main-preview');
  const extraPreview = wrapper.querySelector('#of-extra-preview');

  let mainPhotoBlob = null;
  let mainPhotoThumb = null;
  const extraPhotoBlobs = [];
  const extraPhotoThumbs = [];
  let photoUrls = [];
  let mainPhotoBusy = false;
  let extraPhotosBusy = false;

  function clearPhotoUrls() {
    for (const url of photoUrls) URL.revokeObjectURL(url);
    photoUrls = [];
  }

  function thumb(blob, alt, removeAttr) {
    const url = URL.createObjectURL(blob);
    photoUrls.push(url);
    const box = document.createElement('div');
    box.className = 'photo-thumb';
    const img = document.createElement('img');
    img.src = url;
    img.alt = alt;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'photo-remove';
    remove.setAttribute(removeAttr, '');
    remove.setAttribute('aria-label', 'Удалить фото');
    remove.textContent = '✕';
    box.append(img, remove);
    return box;
  }

  function renderPhotos() {
    clearPhotoUrls();
    if (mainPreview) {
      mainPreview.innerHTML = '';
      if (mainPhotoBlob) mainPreview.appendChild(thumb(mainPhotoBlob, 'Главное фото', 'data-remove-main'));
    }
    if (extraPreview) {
      extraPreview.innerHTML = '';
      extraPhotoBlobs.forEach((blob, index) => {
        const box = thumb(blob, `Дополнительное фото ${index + 1}`, 'data-remove-extra');
        box.dataset.index = String(index);
        extraPreview.appendChild(box);
      });
    }
  }

  if (mainPreview) {
    mainPreview.addEventListener('click', (event) => {
      if (!event.target.closest('[data-remove-main]')) return;
      mainPhotoBlob = null;
      mainPhotoThumb = null;
      renderPhotos();
    });
  }
  if (extraPreview) {
    extraPreview.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-remove-extra]');
      if (!btn) return;
      const index = Number(btn.closest('.photo-thumb').dataset.index);
      extraPhotoBlobs.splice(index, 1);
      extraPhotoThumbs.splice(index, 1);
      renderPhotos();
    });
  }

  if (mainPhotoInput) {
    mainPhotoInput.addEventListener('change', async () => {
      if (mainPhotoBusy) return;
      const file = mainPhotoInput.files && mainPhotoInput.files[0];
      if (!file) return;
      mainPhotoBusy = true;
      mainPhotoInput.disabled = true;
      try {
        mainPhotoBlob = await compressImage(file);
        mainPhotoThumb = await makeThumbnail(mainPhotoBlob);
        renderPhotos();
      } catch (e) {
        app.toast(errorText(e), 'error');
      } finally {
        mainPhotoBusy = false;
        mainPhotoInput.disabled = false;
        mainPhotoInput.value = '';
      }
    });
  }

  if (extraPhotosInput) {
    extraPhotosInput.addEventListener('change', async () => {
      if (extraPhotosBusy) return;
      const files = [...(extraPhotosInput.files || [])];
      if (!files.length) return;
      extraPhotosBusy = true;
      extraPhotosInput.disabled = true;
      let skipped = 0;
      try {
        for (const file of files) {
          if (extraPhotoBlobs.length >= MAX_EXTRA_PHOTOS) {
            skipped += 1;
            continue;
          }
          extraPhotoBlobs.push(await compressImage(file));
          extraPhotoThumbs.push(await makeThumbnail(extraPhotoBlobs[extraPhotoBlobs.length - 1]));
        }
        renderPhotos();
        if (skipped) app.toast(`Можно добавить не больше ${MAX_EXTRA_PHOTOS} дополнительных фото`, 'error');
      } catch (e) {
        app.toast(errorText(e), 'error');
      } finally {
        extraPhotosBusy = false;
        extraPhotosInput.disabled = false;
        extraPhotosInput.value = '';
      }
    });
  }

  brandDatalist.innerHTML = brands
    .map((b) => `<option value="${escAttr(b)}"></option>`)
    .join('');
  workDatalist.innerHTML = app.state.works
    .map((w) => `<option value="${escAttr(w.name)}"></option>`)
    .join('');
  patronDatalist.innerHTML = app.state.patrons
    .map((p) => `<option value="${escAttr(p.name)}"></option>`)
    .join('');

  let lastBrand = initialAuto.brand;

  function fillModels(brand) {
    const models = modelsFor(brand, orders);
    modelDatalist.innerHTML = models.map((m) => `<option value="${escAttr(m)}"></option>`).join('');
    modelInput.placeholder = models.length ? 'Модель' : 'Модель (вручную)';
  }

  function fillBrands() {
    brandDatalist.innerHTML = brands
      .map((b) => `<option value="${escAttr(b)}"></option>`)
      .join('');
  }

  fillModels(initialAuto.brand);
  fillBrands();

  /* ----- работы ----- */

  function addWorkRow(name = '', cost = '') {
    const row = document.createElement('div');
    row.className = 'work-row';
    row.innerHTML = `
      <input class="work-name" list="of-work-list" autocomplete="off" placeholder="Название работы" value="${escAttr(
        name
      )}">
      <input class="work-cost" type="number" min="0" step="0.01" inputmode="decimal" placeholder="₽" value="${
        cost === '' || cost == null ? '' : escAttr(String(cost))
      }">
      <button class="icon-btn danger" type="button" data-remove aria-label="Удалить работу">✕</button>`;
    workRows.appendChild(row);

    const nameInput = row.querySelector('.work-name');
    const costInput = row.querySelector('.work-cost');

    nameInput.addEventListener('change', () => {
      const selected = nameInput.value.trim();
      const found = workPriceMap.get(selected.toLowerCase());
      if (found != null) costInput.value = String(found);
      syncChips();
      updatePreview();
    });
    costInput.addEventListener('input', updatePreview);
    row.querySelector('[data-remove]').addEventListener('click', () => {
      row.remove();
      if (!workRows.children.length) addWorkRow();
      syncChips();
      updatePreview();
    });
    return row;
  }

  function workRowNames() {
    return [...workRows.querySelectorAll('.work-row')]
      .map((row) => row.querySelector('.work-name').value.trim().toLowerCase())
      .filter(Boolean);
  }

  function syncChips() {
    const names = new Set(workRowNames());
    chips.querySelectorAll('.chip').forEach((chip) => {
      chip.classList.toggle('selected', names.has(String(chip.dataset.work || '').toLowerCase()));
    });
  }

  function renderChips() {
    const popular = app.state.works;
    chips.innerHTML = popular
      .map(
        (w) =>
          `<button class="chip" type="button" data-work="${escAttr(w.name)}">${escHtml(w.name)}</button>`
      )
      .join('');
    syncChips();
  }

  chips.addEventListener('click', (event) => {
    const chip = event.target.closest('[data-work]');
    if (!chip) return;
    const name = String(chip.dataset.work || '').trim();
    const low = name.toLowerCase();
    const rows = [...workRows.querySelectorAll('.work-row')];
    const existing = rows.find(
      (row) => row.querySelector('.work-name').value.trim().toLowerCase() === low
    );
    if (existing) {
      existing.remove();
    } else {
      const empty = rows.find((row) => !row.querySelector('.work-name').value.trim());
      if (empty) {
        empty.querySelector('.work-name').value = name;
        empty.querySelector('.work-cost').value = String(workPriceMap.get(low) ?? '');
      } else {
        addWorkRow(name, workPriceMap.get(low) ?? '');
      }
    }
    if (!workRows.children.length) addWorkRow();
    syncChips();
    updatePreview();
  });

  wrapper.querySelector('#of-add-work').addEventListener('click', () => {
    addWorkRow();
    updatePreview();
  });

  /* ----- патроны ----- */

  function updateItemMeta(row) {
    const name = row.querySelector('.item-name').value.trim();
    const stock = stockMap.get(name.toLowerCase());
    const badge = row.querySelector('.item-stock');
    if (!name) {
      badge.textContent = '';
      badge.className = 'item-stock';
    } else if (stock) {
      const value = num(stock.qty);
      badge.textContent = `${qtyFmt(value)} шт.`;
      badge.className = 'item-stock ' + (value < 0 ? 'low' : value <= 2 ? 'warn' : 'ok');
      badge.title = value < 0 ? 'Отрицательный остаток: списано больше, чем было' : 'Остаток на складе';
    } else {
      badge.textContent = 'нет на складе';
      badge.className = 'item-stock low';
      badge.title = 'При сохранении остаток уйдёт в минус';
    }
    const q = num(row.querySelector('.item-qty').value);
    const p = num(row.querySelector('.item-price').value);
    row.querySelector('.item-rub').textContent = '≈ ' + money(q * p * rate);
  }

  function addItemRow(name = '', qtyValue = 1, price = '') {
    const row = document.createElement('div');
    row.className = 'item-row';
    row.innerHTML = `
      <input class="item-name" list="of-patron-list" autocomplete="off" placeholder="Патрон" value="${escAttr(
        name
      )}">
      <input class="item-qty" type="number" min="1" step="1" inputmode="numeric" placeholder="шт" value="${escAttr(
        String(qtyValue)
      )}">
      <input class="item-price" type="number" min="0" step="0.01" inputmode="decimal" placeholder="$" value="${
        price === '' || price == null ? '' : escAttr(String(price))
      }">
      <button class="icon-btn danger" type="button" data-remove aria-label="Удалить патрон">✕</button>
      <div class="item-meta"><span class="item-stock"></span><span class="item-rub">≈ 0 ₽</span></div>`;
    itemRows.appendChild(row);

    const nameInput = row.querySelector('.item-name');
    const qtyInput = row.querySelector('.item-qty');
    const priceInput = row.querySelector('.item-price');

    nameInput.addEventListener('change', () => {
      const selected = nameInput.value.trim();
      const found = patronPriceMap.get(selected.toLowerCase());
      if (found != null) priceInput.value = String(found);
      updateItemMeta(row);
      updatePreview();
    });
    qtyInput.addEventListener('input', () => {
      updateItemMeta(row);
      updatePreview();
    });
    priceInput.addEventListener('input', () => {
      updateItemMeta(row);
      updatePreview();
    });
    row.querySelector('[data-remove]').addEventListener('click', () => {
      row.remove();
      if (!itemRows.children.length) addItemRow();
      updatePreview();
    });

    updateItemMeta(row);
    return row;
  }

  wrapper.querySelector('#of-add-item').addEventListener('click', () => {
    addItemRow();
    updatePreview();
  });

  /* ----- доноры ----- */

  function syncDonor() {
    donorSum.disabled = !donorOn.checked;
    if (donorOn.checked && donorSum.value === '') donorSum.value = '0';
    updatePreview();
  }
  donorOn.checked = source ? num(source.donor_sum) > 0 : !!draft?.donorOn;
  donorSum.disabled = !donorOn.checked;
  donorOn.addEventListener('change', syncDonor);
  donorSum.addEventListener('input', updatePreview);

  /* ----- авто ----- */

  brandInput.addEventListener('change', () => {
    const value = brandInput.value.trim();
    const canonical = brandList.get(value.toLowerCase()) || value;
    if (canonical !== value) brandInput.value = canonical;
    if (canonical !== lastBrand) {
      modelInput.value = '';
      lastBrand = canonical;
    }
    fillModels(canonical);
    updatePreview();
  });

  /* ----- предпросмотр ----- */

  function collectWorks() {
    return [...workRows.querySelectorAll('.work-row')]
      .map((row) => {
        const name = row.querySelector('.work-name').value.trim();
        if (!name) return null;
        const cost = Number(row.querySelector('.work-cost').value);
        return { name, cost: Number.isFinite(cost) ? cost : 0 };
      })
      .filter(Boolean);
  }

  function collectItems() {
    return [...itemRows.querySelectorAll('.item-row')]
      .map((row) => {
        const name = row.querySelector('.item-name').value.trim();
        if (!name) return null;
        const q = Number(row.querySelector('.item-qty').value);
        const p = Number(row.querySelector('.item-price').value);
        return {
          name,
          qty: Number.isFinite(q) ? q : 0,
          price_usd: Number.isFinite(p) ? p : 0
        };
      })
      .filter(Boolean);
  }

  function updatePreview() {
    const works = collectWorks();
    const items = collectItems();
    const worksTotal = works.reduce((sum, w) => sum + num(w.cost), 0);
    const itemsUsd = items.reduce((sum, item) => sum + num(item.qty) * num(item.price_usd), 0);
    const itemsRub = itemsUsd * rate;
    const donor = donorOn.checked ? num(donorSum.value) : 0;
    const total = worksTotal + itemsRub + donor;

    wrapper.querySelector('#of-items-sum').textContent = money(itemsRub);
    wrapper.querySelector('#of-donors-sum').textContent = money(donor);
    wrapper.querySelector('#of-total').textContent = money(total);
    for (const row of itemRows.querySelectorAll('.item-row')) {
      const q = num(row.querySelector('.item-qty').value);
      const p = num(row.querySelector('.item-price').value);
      row.querySelector('.item-rub').textContent = '≈ ' + money(q * p * rate);
    }
  }

  async function refreshRate() {
    const token = ++rateSeq;
    const date = dateInput.value || todayISO();
    try {
      const result = await call('rate.forDate', { date });
      if (token !== rateSeq) return;
      rate = num(result && result.rate, rate);
    } catch (_) {
      /* оставляем текущий курс — сохранение всё равно пересчитает его в воркере */
    }
    updatePreview();
  }

  dateInput.addEventListener('change', () => {
    updatePreview();
    refreshRate();
  });

  /* ----- начальное заполнение ----- */

  renderChips();

  const initialWorks =
    source && source.works.length
      ? source.works
      : draft && Array.isArray(draft.works) && draft.works.length
        ? draft.works
        : [{ name: '', cost: '' }];
  for (const work of initialWorks) addWorkRow(work.name || '', work.cost == null ? '' : work.cost);

  const initialItems =
    source && source.items.length
      ? source.items
      : draft && Array.isArray(draft.items) && draft.items.length
        ? draft.items
        : [{ name: '', qty: 1, price_usd: '' }];
  for (const item of initialItems) {
    addItemRow(item.name || '', item.qty == null ? 1 : item.qty, item.price_usd == null ? '' : item.price_usd);
  }

  syncChips();
  updatePreview();

  /* ----- модальное окно и сохранение ----- */

  function saveDraft() {
    if (editing) return;
    const data = {
      date: dateInput.value,
      brand: brandInput.value,
      model: modelInput.value,
      carYear: yearInput.value,
      works: [...workRows.querySelectorAll('.work-row')].map((row) => ({
        name: row.querySelector('.work-name').value,
        cost: row.querySelector('.work-cost').value
      })),
      items: [...itemRows.querySelectorAll('.item-row')].map((row) => ({
        name: row.querySelector('.item-name').value,
        qty: row.querySelector('.item-qty').value,
        price_usd: row.querySelector('.item-price').value
      })),
      donorOn: donorOn.checked,
      donorSum: donorSum.value
    };
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify(data));
    } catch (_) {
      /* переполнение localStorage не должно мешать вводу */
    }
  }

  function clearDraft() {
    if (editing) return;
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
  let saving = false;

  async function save(andAnother = false) {
    if (saving) return;
    const works = collectWorks();
    if (!works.length) {
      app.toast('Добавьте хотя бы одну работу', 'error');
      return;
    }
    const auto = composeAuto(brandInput.value, modelInput.value);
    if (!auto) {
      app.toast('Укажите марку автомобиля', 'error');
      brandInput.focus();
      return;
    }
    const items = collectItems();
    for (const item of items) {
      if (!(item.qty > 0)) {
        app.toast(`Укажите количество для «${item.name}»`, 'error');
        return;
      }
      if (item.price_usd < 0) {
        app.toast(`Укажите корректную цену для «${item.name}»`, 'error');
        return;
      }
    }
    const donorValue = donorOn.checked ? num(donorSum.value) : 0;
    if (donorOn.checked && donorValue < 0) {
      app.toast('Сумма доноров не может быть отрицательной', 'error');
      return;
    }

    const payload = {
      date: dateInput.value || todayISO(),
      auto,
      carYear: yearInput.value ? Number(yearInput.value) : null,
      works,
      items,
      donorSum: donorValue
    };

    const lastSalary = app.state.salary;
    const salaryWarning =
      lastSalary && payload.date <= lastSalary.period_end
        ? `Заказ от ${dateRu(payload.date)} входит в уже рассчитанный период (последний расчёт по ${dateRu(
            lastSalary.period_end
          )}) — в зарплату он НЕ попадёт. Отмените последний расчёт и пересчитайте.`
        : null;

    const footerButtons = modal
      ? [...modal.dialog.querySelectorAll('.modal-foot .btn')]
      : saveBtn
        ? [saveBtn]
        : [];
    saving = true;
    footerButtons.forEach((btn) => {
      btn.disabled = true;
    });
    if (saveBtn) {
      saveBtn.textContent = 'Сохранение…';
    }
    try {
      let transfer = [];
      if (!editing) {
        const mainBuffer = mainPhotoBlob ? await mainPhotoBlob.arrayBuffer() : null;
        const mainThumbBuffer = mainPhotoThumb ? await mainPhotoThumb.arrayBuffer() : null;
        const extraBuffers = [];
        const extraThumbBuffers = [];
        for (let i = 0; i < extraPhotoBlobs.length; i += 1) {
          extraBuffers.push(await extraPhotoBlobs[i].arrayBuffer());
          extraThumbBuffers.push(
            extraPhotoThumbs[i] ? await extraPhotoThumbs[i].arrayBuffer() : null
          );
        }
        payload.mainPhoto = mainBuffer
          ? {
              data: mainBuffer,
              mime: mainPhotoBlob.type || 'image/jpeg',
              thumb: mainThumbBuffer
            }
          : null;
        payload.extraPhotos = extraBuffers.map((data, index) => ({
          data,
          mime: extraPhotoBlobs[index].type || 'image/jpeg',
          thumb: extraThumbBuffers[index]
        }));
        transfer = [mainBuffer, mainThumbBuffer, ...extraBuffers, ...extraThumbBuffers].filter(Boolean);
      }
      const result = editing
        ? await call('orders.update', Object.assign({ id: orderId }, payload))
        : await call('orders.create', payload, transfer);
      if (!editing) clearDraft();
      await app.refresh();
      if (modal) await modal.close();
      app.toast(editing ? 'Заказ обновлён' : 'Заказ добавлен');
      const messages = [...((result && result.warnings) || [])];
      if (salaryWarning) messages.push(salaryWarning);
      if (messages.length) {
        await app.alert('Обратите внимание', messages);
      }
      if (quick && andAnother) {
        await openOrderForm(app, null, { quick: true });
      } else if (andAnother && !editing) {
        await openOrderForm(app, null, {});
      }
    } catch (e) {
      saving = false;
      footerButtons.forEach((btn) => {
        btn.disabled = false;
      });
      if (saveBtn) saveBtn.textContent = 'Сохранить';
      app.toast(errorText(e), 'error');
    }
  }

  const actions = [
    {
      label: 'Отмена',
      className: 'btn-ghost',
      onClick: () => {
        clearDraft();
        if (modal) modal.close();
      }
    },
    { label: 'Сохранить', className: 'btn-primary', onClick: () => save(false) }
  ];
  if (!editing) {
    actions.push({
      label: 'Сохранить и ещё',
      className: 'btn-success',
      onClick: () => save(true)
    });
  }

  modal = app.modal({
    title: editing
      ? 'Редактирование заказа'
      : template
        ? 'Повторить заказ'
        : quick
          ? 'Быстрый заказ'
          : 'Новый заказ',
    subtitle: editing
      ? 'Изменения пересчитают склад по дельте'
      : template
        ? 'Данные скопированы; при сохранении создастся новый заказ'
        : quick
          ? 'После сохранения форма откроется снова для следующего заказа'
          : 'Патроны спишутся со склада по средней цене',
    body: wrapper,
    wide: true,
    onClose: clearPhotoUrls,
    actions
  });

  saveBtn = modal.dialog.querySelector('.modal-foot .btn-primary');
  if (draftRestored) app.toast('Черновик заказа восстановлен');
  refreshRate();
}
