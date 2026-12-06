import { call } from '../db.js';
import { escHtml, money, dateRu, dateTimeRu, num, plural, todayISO, errorText } from '../format.js';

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
        <div class="card-title">Архив месяцев</div>
        <div id="archive-list" class="archive-list">
          <div class="empty" style="padding:14px">Загрузка…</div>
        </div>
        <div class="rate-note">
          Архивные заказы исчезают из списка заказов, но остаются в аналитике и зарплате прошлых периодов.
          Архивировать можно только месяц, который уже закрыт расчётом зарплаты.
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
        <div class="card-title">Экспорт для Excel</div>
        <div class="data-actions">
          <button class="btn btn-ghost btn-block" id="export-orders-csv" type="button">📄 Заказы · CSV</button>
          <button class="btn btn-ghost btn-block" id="export-stock-csv" type="button">📦 Склад · CSV</button>
          <button class="btn btn-ghost btn-block" id="export-salary-csv" type="button">💰 Зарплаты · CSV</button>
        </div>
        <div class="rate-note">CSV с разделителем «;» и BOM — открывается в Excel.</div>
      </section>

      <section class="card">
        <div class="card-title">Резервные копии</div>
        <div id="backup-status" class="backup-status">Загрузка…</div>
        <div id="snapshot-list" class="snapshot-list"></div>
        <div class="data-actions" style="margin-top:10px">
          <button class="btn btn-ghost btn-block" id="check-update" type="button">🔄 Проверить обновление</button>
          <button class="btn btn-ghost btn-block" id="persist-storage" type="button">🔒 Постоянное хранилище</button>
        </div>
        <div class="rate-note">
          Авто-копия создаётся раз в день в хранилище браузера, хранятся последние 7 дней.
          «Скачать базу» — внешняя копия на телефон/компьютер.
        </div>
      </section>

      <section class="card">
        <div class="card-title">О приложении</div>
        <div class="data-note" style="margin-top:0">
          <b>Гаражный учёт · этап 4</b><br>
          Заказы, склад, закупки, справочники, курс, зарплата, квитки, дашборд, ABC-анализ,
          архив месяцев и быстрый мобильный ввод заказа. Квиток можно распечатать, скачать HTML-файлом
          или отправить текстом.<br><br>
          Технологии: SQLite (wa-sqlite, asyncify) в Web Worker, файл базы в OPFS, vanilla JS без фреймворков.
          Версия ${escHtml(app.version)}.<br><br>
          <b>Android:</b> для установки PWA лучше использовать Chrome. В Firefox установленное приложение
          может показывать пустую страницу при нажатии системной кнопки «Назад» — это известная ошибка Firefox,
          а не приложения. В Chrome навигация проверена и работает.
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

  const archiveList = root.querySelector('#archive-list');

  function renderArchive(months) {
    if (!months.length) {
      archiveList.innerHTML = '<div class="empty" style="padding:14px">Заказов пока нет</div>';
      return;
    }
    archiveList.innerHTML = months
      .map((m) => {
        const actions = [];
        if (m.active > 0) {
          actions.push(
            `<button class="btn btn-sm btn-ghost" type="button" data-action="archive" data-key="${escHtml(
              m.key
            )}" ${m.canArchive ? '' : 'disabled'} title="${escHtml(m.reason || '')}">В архив</button>`
          );
        }
        if (m.archived > 0) {
          actions.push(
            `<button class="btn btn-sm btn-ghost" type="button" data-action="restore" data-key="${escHtml(
              m.key
            )}">Вернуть</button>`
          );
        }
        const meta = `${m.total} ${plural(m.total, 'заказ', 'заказа', 'заказов')}${
          m.archived ? ` · в архиве ${m.archived}` : ''
        }`;
        return `<div class="archive-row">
          <div class="archive-info">
            <div class="archive-month">${escHtml(m.label)}</div>
            <div class="archive-meta">${escHtml(meta)}</div>
            ${m.active > 0 && !m.canArchive && m.reason ? `<div class="archive-reason">${escHtml(m.reason)}</div>` : ''}
          </div>
          <div class="archive-actions">${actions.join('')}</div>
        </div>`;
      })
      .join('');
  }

  async function loadArchive() {
    try {
      const months = await call('archive.months');
      renderArchive(months);
    } catch (e) {
      archiveList.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    }
  }

  archiveList.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-action]');
    if (!btn || btn.disabled) return;
    const key = btn.dataset.key;
    const row = btn.closest('.archive-row');
    const label = row ? row.querySelector('.archive-month').textContent.trim() : key;
    const action = btn.dataset.action;

    if (action === 'archive') {
      const ok = await app.confirm(
        'Архивировать месяц?',
        `${label}\nЗаказы исчезнут из списка заказов, но останутся в аналитике. Позже их можно вернуть.`,
        { confirmLabel: 'В архив', danger: false }
      );
      if (!ok) return;
      btn.disabled = true;
      try {
        const result = await call('archive.archive', { key });
        await app.refresh();
        app.toast(`В архив: ${result.count} ${plural(result.count, 'заказ', 'заказа', 'заказов')}`);
      } catch (e) {
        btn.disabled = false;
        app.toast(errorText(e), 'error');
      }
    } else if (action === 'restore') {
      const ok = await app.confirm(
        'Вернуть из архива?',
        `${label}\nЗаказы снова появятся в списке заказов.`,
        { confirmLabel: 'Вернуть', danger: false }
      );
      if (!ok) return;
      btn.disabled = true;
      try {
        const result = await call('archive.restore', { key });
        await app.refresh();
        app.toast(`Возвращено: ${result.count} ${plural(result.count, 'заказ', 'заказа', 'заказов')}`);
      } catch (e) {
        btn.disabled = false;
        app.toast(errorText(e), 'error');
      }
    }
  });

  loadArchive();

  const backupStatusEl = root.querySelector('#backup-status');
  const snapshotListEl = root.querySelector('#snapshot-list');
  const persistBtn = root.querySelector('#persist-storage');

  function daysSince(iso) {
    if (!iso) return Infinity;
    const d = new Date(iso + 'T00:00:00');
    return Number.isNaN(d.getTime()) ? Infinity : Math.floor((Date.now() - d.getTime()) / 86400000);
  }

  function renderBackupStatus(status) {
    const exportDays = daysSince(status.lastExport);
    const exportWarn = !status.lastExport || exportDays > 7;
    backupStatusEl.innerHTML = `
      <div>Внешняя копия: <b class="${exportWarn ? 'backup-warn' : ''}">${
        status.lastExport ? dateRu(status.lastExport) : 'не скачивалась'
      }</b>${exportWarn ? ' — давно не делали копию' : ''}</div>
      <div>Авто-копия: <b>${status.lastAuto ? dateRu(status.lastAuto) : 'ещё не создана'}</b> · ${status.snapshots.length} шт.</div>
      <div>Постоянное хранилище: <b>${status.persisted ? 'включено' : 'не включено'}</b></div>`;
    if (status.persisted) {
      persistBtn.textContent = '🔒 Хранилище постоянное';
      persistBtn.disabled = true;
    } else {
      persistBtn.textContent = '🔒 Включить постоянное хранилище';
      persistBtn.disabled = false;
    }
    snapshotListEl.innerHTML = status.snapshots.length
      ? status.snapshots
          .map(
            (s) => `<div class="snapshot-row">
              <div class="snapshot-info">
                <b>${escHtml(dateRu(s.date))}</b>
                <span>${escHtml(formatBytes(s.bytes))}</span>
              </div>
              <div class="snapshot-actions">
                <button class="btn btn-sm btn-ghost" type="button" data-snap="download" data-name="${escHtml(s.name)}">Скачать</button>
                <button class="btn btn-sm btn-ghost" type="button" data-snap="restore" data-name="${escHtml(s.name)}">Восстановить</button>
              </div>
            </div>`
          )
          .join('')
      : '<div class="empty" style="padding:10px 0">Авто-копий пока нет</div>';
  }

  async function loadBackupStatus() {
    try {
      renderBackupStatus(await call('backup.status'));
    } catch (e) {
      backupStatusEl.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    }
  }

  snapshotListEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-snap]');
    if (!btn || btn.disabled) return;
    const name = btn.dataset.name;
    if (btn.dataset.snap === 'download') {
      btn.disabled = true;
      try {
        const buffer = await call('backup.snapshot', { name });
        const blob = new Blob([buffer], { type: 'application/x-sqlite3' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 15000);
        app.toast('Авто-копия скачана');
      } catch (e) {
        app.toast(errorText(e), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (btn.dataset.snap === 'restore') {
      const ok = await app.confirm(
        'Восстановить авто-копию?',
        `База будет заменена копией от ${dateRu(name.slice(7, 17))}.\nТекущие данные сначала сохранятся в новую авто-копию.`,
        { confirmLabel: 'Восстановить', danger: true }
      );
      if (!ok) return;
      btn.disabled = true;
      try {
        await call('backup.restore', { name });
        app.toast('Авто-копия восстановлена. Перезагрузка…');
        setTimeout(() => location.reload(), 700);
      } catch (e) {
        btn.disabled = false;
        app.toast(errorText(e), 'error');
      }
    }
  });

  persistBtn.addEventListener('click', async () => {
    if (!navigator.storage || typeof navigator.storage.persist !== 'function') {
      app.toast('Браузер не поддерживает постоянное хранилище', 'error');
      return;
    }
    try {
      const ok = await navigator.storage.persist();
      app.toast(ok ? 'Постоянное хранилище включено' : 'Браузер не разрешил постоянное хранилище');
      await loadBackupStatus();
    } catch (e) {
      app.toast(errorText(e), 'error');
    }
  });

  root.querySelector('#check-update').addEventListener('click', async () => {
    if (!('serviceWorker' in navigator)) {
      app.toast('Service worker недоступен', 'error');
      return;
    }
    try {
      const reg = await navigator.serviceWorker.getRegistration();
      if (!reg) {
        app.toast('Service worker не зарегистрирован', 'error');
        return;
      }
      await reg.update();
      app.toast('Проверка обновления запущена');
    } catch (e) {
      app.toast(errorText(e), 'error');
    }
  });

  loadBackupStatus();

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
      await loadBackupStatus();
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

  root.querySelector('#export-orders-csv').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const orders = await call('orders.export');
      downloadCsv(
        `zakazy-${todayISO()}.csv`,
        ['Дата', 'Автомобиль', 'Работы, ₽', 'Патроны, ₽', 'Доноры, ₽', 'Итого, ₽', 'Курс', 'Архив'],
        orders.map((o) => [
          o.date,
          o.auto,
          csvNum(o.works_sum),
          csvNum(o.items_rub),
          csvNum(o.donor_sum),
          csvNum(o.total),
          csvNum(o.rate),
          o.archived ? 'да' : 'нет'
        ])
      );
      app.toast('CSV заказов скачан');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelector('#export-stock-csv').addEventListener('click', (event) => {
    const btn = event.currentTarget;
    try {
      downloadCsv(
        `sklad-${todayISO()}.csv`,
        ['Название', 'Остаток, шт.', 'Средняя, $', 'Сумма, $'],
        app.state.stock.map((s) => [s.name, csvNum(s.qty), csvNum(s.avg_price_usd), csvNum(s.total_usd)])
      );
      app.toast('CSV склада скачан');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      btn.disabled = false;
    }
  });

  root.querySelector('#export-salary-csv').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const receipts = await call('salary.receipts');
      downloadCsv(
        `zarplaty-${todayISO()}.csv`,
        ['Период', 'Начислено, ₽', 'Аренда, ₽', 'Выплачено, ₽', 'К выплате, ₽', 'Создан'],
        receipts.map((r) => [
          `${r.period_start} - ${r.period_end}`,
          csvNum(r.accrued),
          csvNum(r.rent_amount),
          csvNum(r.paid_amount),
          csvNum(r.total_final),
          r.created_at || ''
        ])
      );
      app.toast('CSV зарплат скачан');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      btn.disabled = false;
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

function csvNum(value) {
  const n = Number(value);
  return Number.isFinite(n) ? String(n).replace('.', ',') : '';
}

function csvCell(value) {
  let text = String(value == null ? '' : value);
  if (/^[=+@]/.test(text)) text = "'" + text;
  return '"' + text.replace(/"/g, '""') + '"';
}

function downloadCsv(name, headers, rows) {
  const lines = [headers, ...rows].map((row) => row.map(csvCell).join(';'));
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 15000);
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
