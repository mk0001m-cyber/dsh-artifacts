import { call } from '../db.js';
import { escHtml, money, dateRu, dateTimeRu, num, errorText } from '../format.js';

export async function render(root, app) {
  const settings = app.state.settings;
  const rent = num(settings.rent_per_month, 4000);
  const rate = num(settings.usd_rate, 92);
  const rateDate = settings.usd_rate_date || '';
  const rates = app.state.rates || [];
  const shownRates = rates.slice(0, 30);
  const carryFlag = String(settings.carry_uncovered_purchase || '0') === '1';
  const carryValue = num(settings.purchase_carry, 0);

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Настройки</h2>
        <p>Курс, аренда, перенос закупки и резервная копия</p>
      </div>
    </div>

    <div class="settings-grid">
      <section class="card">
        <div class="card-title">Аренда гаража</div>
        <label class="field">
          <span>Аренда в месяц, ₽</span>
          <input id="set-rent" type="number" min="0" step="100" inputmode="decimal" value="${escHtml(String(rent))}">
        </label>
        <div class="rate-note">По умолчанию 4000 ₽/мес. Используется в расчёте зарплаты: месяцы периода, которые ещё не оплачены.</div>
        <div style="margin-top:10px"><button class="btn btn-primary btn-block" id="save-rent" type="button">Сохранить аренду</button></div>
      </section>

      <section class="card">
        <div class="card-title">Перенос закупки</div>
        <label class="check-row" style="margin-top:0;padding-top:0;border-top:0">
          <input type="checkbox" id="set-carry" ${carryFlag ? 'checked' : ''}>
          Переносить непокрытую закупку
        </label>
        <div class="rate-note">
          Если закупка за период больше суммы ремней, непокрытый остаток перейдёт на следующий расчёт
          и будет вычтен из его ремней. Если выключено — остаток уходит в минус текущего периода.
          ${
            carryFlag
              ? `Сейчас перенесено: <b>${money(carryValue)}</b>.`
              : 'Сейчас перенос выключен.'
          }
        </div>
      </section>

      <section class="card">
        <div class="card-title">Курс USD <span class="rate-badge">на дату</span></div>
        <label class="field">
          <span>Текущий курс, ₽ за 1 $</span>
          <input id="set-rate" type="number" min="0.01" step="0.01" inputmode="decimal" value="${escHtml(String(rate))}">
        </label>
        <div class="rate-note">
          ${
            rateDate
              ? `Установлен ${escHtml(dateTimeRu(rateDate))}`
              : 'Курс по умолчанию — ещё не менялся'
          }.
          При сохранении запись появится в истории на сегодня; заказы задним числом берут курс из истории.
        </div>
        <div style="margin-top:10px"><button class="btn btn-primary btn-block" id="save-rate" type="button">Сохранить курс</button></div>

        <div class="section-title" style="margin-top:16px">История курса</div>
        <div class="history">
          ${
            shownRates.length
              ? shownRates
                  .map(
                    (r) =>
                      `<div class="history-row"><span>${escHtml(dateRu(r.date))}</span><b>${escHtml(
                        formatRate(r.rate)
                      )} ₽</b></div>`
                  )
                  .join('')
              : '<div class="empty" style="padding:16px">История пуста — заполнится при сохранении курса.</div>'
          }
        </div>
        ${
          rates.length > shownRates.length
            ? `<div class="rate-note">Показаны последние ${shownRates.length} из ${rates.length} записей (максимум 400).</div>`
            : ''
        }
      </section>

      <section class="card">
        <div class="card-title">Данные</div>
        <div class="data-actions">
          <button class="btn btn-ghost btn-block" id="export-db" type="button">⬇ Скачать базу (garage.db)</button>
          <button class="btn btn-ghost btn-block" id="import-db" type="button">⬆ Импорт базы</button>
          <input id="import-file" type="file" accept=".db,application/x-sqlite3,application/octet-stream" class="hidden">
        </div>
        <div class="data-note">
          База лежит в <b>OPFS</b> этого браузера, файл <b>garage.db</b>. Очистка данных сайта, режим инкогнито
          или переустановка браузера её удалят — делайте экспорт перед такими действиями.<br>
          Импорт заменяет все данные и перезагружает приложение. Перед заменой текущая база сохраняется как
          <b>garage.db.bak</b>.
        </div>
        <div class="rate-note" id="storage-note"></div>
      </section>

      <section class="card">
        <div class="card-title">О приложении</div>
        <div class="data-note" style="margin-top:0">
          <b>Гаражный учёт · этап 3</b><br>
          Заказы, склад со средневзвешенной ценой, закупки, справочники, история курса, зарплата, квитки,
          дашборд и ABC-анализ. Архивирование месяцев и отдельная мобильная форма — следующий этап.<br><br>
          Технологии: SQLite (wa-sqlite, asyncify) в Web Worker, файл базы в OPFS, vanilla JS без фреймворков.
          Версия ${escHtml(app.version)}.
        </div>
        <div class="rate-note">Данные не уходят в сеть: всё считается на устройстве.</div>
      </section>
    </div>
  `;

  const rentInput = root.querySelector('#set-rent');
  const rateInput = root.querySelector('#set-rate');
  const carryInput = root.querySelector('#set-carry');

  carryInput.addEventListener('change', async () => {
    carryInput.disabled = true;
    try {
      const result = await call('settings.setCarryFlag', { value: carryInput.checked });
      await app.refresh();
      app.toast(result.value ? 'Перенос закупки включён' : 'Перенос закупки выключен');
    } catch (e) {
      carryInput.checked = !carryInput.checked;
      carryInput.disabled = false;
      app.toast(errorText(e), 'error');
    }
  });

  root.querySelector('#save-rent').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const value = Number(rentInput.value);
    if (!Number.isFinite(value) || value < 0) {
      app.toast('Аренда должна быть числом ≥ 0', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Сохранение…';
    try {
      await call('settings.setRent', { value });
      await app.refresh();
      app.toast('Аренда обновлена');
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Сохранить аренду';
      app.toast(errorText(e), 'error');
    }
  });

  root.querySelector('#save-rate').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    const value = Number(rateInput.value);
    if (!Number.isFinite(value) || value <= 0) {
      app.toast('Курс должен быть числом больше 0', 'error');
      return;
    }
    btn.disabled = true;
    btn.textContent = 'Сохранение…';
    try {
      const result = await call('settings.setRate', { value });
      await app.refresh();
      app.toast(`Курс обновлён: 1 $ = ${formatRate(result.rate)} ₽`);
    } catch (e) {
      btn.disabled = false;
      btn.textContent = 'Сохранить курс';
      app.toast(errorText(e), 'error');
    }
  });

  root.querySelector('#export-db').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    btn.textContent = 'Готовим файл…';
    try {
      const buffer = await call('backup.export');
      const blob = new Blob([buffer], { type: 'application/x-sqlite3' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'garage.db';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 15000);
      app.toast('Файл garage.db скачан');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = '⬇ Скачать базу (garage.db)';
    }
  });

  const fileInput = root.querySelector('#import-file');
  const importBtn = root.querySelector('#import-db');

  importBtn.addEventListener('click', () => fileInput.click());

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    const ok = await app.confirm(
      'Импортировать базу?',
      `Файл «${file.name}» заменит все текущие данные: заказы, склад, закупки, прайсы и курс.\nТекущая база будет сохранена как garage.db.bak.`,
      { confirmLabel: 'Импортировать', danger: true }
    );
    if (!ok) {
      fileInput.value = '';
      return;
    }
    importBtn.disabled = true;
    importBtn.textContent = 'Импорт…';
    try {
      const buffer = await file.arrayBuffer();
      await call('backup.import', { buffer }, [buffer]);
      app.toast('База импортирована. Перезагрузка…');
      setTimeout(() => location.reload(), 700);
    } catch (e) {
      fileInput.value = '';
      importBtn.disabled = false;
      importBtn.textContent = '⬆ Импорт базы';
      app.toast(errorText(e), 'error');
      try {
        await app.refresh();
      } catch (_) {
        /* состояние покажет следующая загрузка */
      }
    }
  });

  if (navigator.storage && navigator.storage.estimate) {
    navigator.storage
      .estimate()
      .then(({ usage, quota }) => {
        const note = root.querySelector('#storage-note');
        if (note) note.textContent = `Занято ${formatBytes(usage)} из ${formatBytes(quota)} квоты браузера.`;
      })
      .catch(() => {});
  }
}

function formatRate(value) {
  const n = Number(value);
  return Number.isFinite(n) ? n.toLocaleString('ru-RU', { maximumFractionDigits: 4 }) : '—';
}

function formatBytes(value) {
  const n = Number(value) || 0;
  if (!n) return '0 Б';
  const units = ['Б', 'КБ', 'МБ', 'ГБ'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(i ? 1 : 0)} ${units[i]}`;
}
