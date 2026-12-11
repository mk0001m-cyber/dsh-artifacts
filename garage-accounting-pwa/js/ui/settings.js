import { call } from '../db.js';
import { escHtml, money, dateRu, dateTimeRu, num, plural, todayISO, errorText } from '../format.js';
import {
  connectDrive,
  disconnectDrive,
  getDriveConfig,
  saveDriveConfig,
  getDriveStatus,
  pushDrive,
  pullDrive,
  findDriveFile,
  autoDriveSync,
  renderDriveIndicator,
  getDriveLog,
  clearDriveLog,
  inspectDrive
} from '../drive.js';
import {
  isPinEnabled,
  setPin,
  verifyPin,
  disablePin,
  lockPin,
  getPinTimeout,
  setPinTimeout,
  isBiometricRegistered,
  biometricAvailable,
  registerBiometric,
  removeBiometric,
  hasRecoveryCode,
  setRecoveryCode
} from '../pin.js';
import { getMaxConfig, saveMaxConfig, isMaxConfigured, sendMax } from '../max.js';

export async function render(root, app) {
  const settings = app.state.settings;
  const rent = num(settings.rent_per_month, 4000);
  const carryFlag = String(settings.carry_uncovered_purchase || '0') === '1';
  const carryValue = num(settings.purchase_carry, 0);
  const drive = getDriveConfig();

  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Настройки</h2>
        <p>Аренда, перенос закупки и резервная копия</p>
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
          <button class="btn btn-ghost btn-block" id="snapshot-now" type="button">💾 Создать копию сейчас</button>
          <button class="btn btn-ghost btn-block" id="verify-backups" type="button">🔍 Проверить резервные копии</button>
        </div>
        <div id="backup-verify" class="backup-verify"></div>
        <div class="rate-note">
          Авто-копия создаётся раз в день в хранилище браузера, хранятся последние 7 дней.
          «Скачать базу» — внешняя копия на телефон/компьютер.
        </div>
      </section>

      <section class="card">
        <div class="card-title">Google Drive</div>
        <div class="rate-note" style="margin-top:0">
          Синхронизация файла <b>garage.db</b> между ПК и телефоном через ваш Google Drive.
          Работайте на одном устройстве за раз — конфликтов не будет. Файл создаётся этим приложением.
        </div>
        <label class="field" style="margin-top:10px">
          <span>OAuth Client ID</span>
          <input id="drive-client" type="text" autocomplete="off" spellcheck="false"
                 placeholder="xxxxx.apps.googleusercontent.com"
                 value="${escHtml(drive.clientId)}">
        </label>
        <button class="btn btn-ghost btn-block" id="drive-save-client" type="button" style="margin-top:8px">Сохранить Client ID</button>
        <div id="drive-status" class="backup-status" style="margin-top:10px">Проверка…</div>
        <button class="btn btn-ghost btn-block" id="drive-compare" type="button" style="margin-top:8px">🔍 Сравнить с Drive</button>
        <div id="drive-compare-result" class="backup-verify"></div>
        <label class="check-row">
          <input type="checkbox" id="drive-auto" ${drive.auto ? 'checked' : ''}>
          Автосинхронизация после изменений
        </label>
        <div class="data-actions" style="margin-top:8px">
          <button class="btn btn-primary btn-block" id="drive-connect" type="button">Подключить Google</button>
          <button class="btn btn-ghost btn-block" id="drive-push" type="button">⬆ Загрузить в Drive</button>
          <button class="btn btn-ghost btn-block" id="drive-pull" type="button">⬇ Скачать из Drive</button>
          <button class="btn btn-ghost btn-block" id="drive-disconnect" type="button">Отключить Google</button>
        </div>
        <details class="drive-help">
          <summary>Журнал синхронизаций</summary>
          <div id="drive-log" class="drive-log"></div>
          <button class="btn btn-ghost btn-sm" id="drive-log-clear" type="button">Очистить журнал</button>
        </details>
        <details class="drive-help">
          <summary>Как настроить Google Drive</summary>
          <div class="rate-note">
            1. Открой <b>console.cloud.google.com</b> → создай проект.<br>
            2. Включи <b>Google Drive API</b>.<br>
            3. OAuth consent screen → External → добавь свой Google-аккаунт в Test users,
            в Data access добавь scope <b>.../auth/drive.file</b>.<br>
            4. Credentials → Create credentials → OAuth client ID → Web application.<br>
            5. Authorized JavaScript origins: <b>${escHtml(location.origin)}</b>.<br>
            6. Скопируй Client ID сюда и нажми «Подключить Google».<br><br>
            Приложение запрашивает только доступ к файлам, которые создало само
            (<code>drive.file</code>). Данные хранятся в вашем Google Drive.
          </div>
        </details>
      </section>

      <section class="card">
        <div class="card-title">MAX</div>
        <div class="rate-note" style="margin-top:0">
          Отправка отчёта и уведомлений в мессенджер MAX. Токен бота хранится не в приложении,
          а в небольшом прокси Cloudflare Worker. Укажите адрес прокси и секрет.
        </div>
        <label class="field" style="margin-top:10px">
          <span>URL прокси Worker</span>
          <input id="max-url" type="url" autocomplete="off" placeholder="https://....workers.dev" value="${escHtml(
            getMaxConfig().proxyUrl
          )}">
        </label>
        <label class="field" style="margin-top:8px">
          <span>Секрет прокси</span>
          <input id="max-secret" type="password" autocomplete="off" value="${escHtml(
            getMaxConfig().secret
          )}">
        </label>
        <div class="data-actions" style="margin-top:10px">
          <button class="btn btn-primary btn-block" id="max-save" type="button">Сохранить MAX</button>
          <button class="btn btn-ghost btn-block" id="max-test" type="button">Отправить тест</button>
        </div>
        <div id="max-status" class="backup-status" style="margin-top:10px"></div>
        <details class="drive-help">
          <summary>Как подключить MAX</summary>
          <div class="rate-note">
            1. Создайте бота MAX и получите токен.<br>
            2. Создайте Cloudflare Worker и вставьте код из файла <b>max-worker.js</b>
            (доступен рядом с приложением).<br>
            3. Задайте переменные <b>MAX_TOKEN</b>, <b>MAX_SECRET</b>, <b>MAX_CHAT_ID</b>.<br>
            4. Добавьте Cron Trigger <b>0 3 * * 4,5</b> для напоминаний в четверг/пятницу.<br>
            5. Вставьте адрес Worker и тот же секрет сюда.
          </div>
        </details>
      </section>

      <section class="card">
        <div class="card-title">Безопасность</div>
        <div id="pin-status" class="backup-status">Проверка…</div>
        <label class="field" style="margin-top:10px">
          <span>Автоблокировка</span>
          <select id="pin-timeout">
            <option value="-1">Не блокировать</option>
            <option value="0">При сворачивании</option>
            <option value="1">Через 1 минуту</option>
            <option value="5">Через 5 минут</option>
            <option value="15">Через 15 минут</option>
            <option value="30">Через 30 минут</option>
          </select>
        </label>
        <label class="field" style="margin-top:10px">
          <span>Текущий PIN (если включён)</span>
          <input id="pin-current" type="password" inputmode="numeric" maxlength="6" autocomplete="off">
        </label>
        <div class="grid-2">
          <label class="field"><span>Новый PIN</span><input id="pin-new" type="password" inputmode="numeric" maxlength="6" autocomplete="off" placeholder="4–6 цифр"></label>
          <label class="field"><span>Повторите PIN</span><input id="pin-confirm" type="password" inputmode="numeric" maxlength="6" autocomplete="off"></label>
        </div>
        <div class="data-actions" style="margin-top:10px">
          <button class="btn btn-primary btn-block" id="pin-save" type="button">Включить PIN</button>
          <button class="btn btn-ghost btn-block" id="pin-biometric" type="button">Включить биометрию</button>
          <button class="btn btn-ghost btn-block" id="pin-recovery" type="button">Создать резервный код</button>
          <button class="btn btn-ghost btn-block" id="pin-disable" type="button">Отключить PIN</button>
          <button class="btn btn-ghost btn-block" id="pin-lock" type="button">🔒 Заблокировать сейчас</button>
        </div>
        <div class="rate-note">
          PIN запрашивается при открытии приложения и хранится только на этом устройстве.
          Это блокировка интерфейса, а не шифрование базы. Если PIN забыт, восстановить его нельзя —
          понадобится очистка данных сайта; заранее скачайте базу или включите Google Drive.
        </div>
      </section>

      <section class="card">
        <div class="card-title">Корзина</div>
        <div id="trash-list" class="trash-list"><div class="empty" style="padding:12px 0">Загрузка…</div></div>
        <div class="rate-note">Удалённые заказы и закупки можно восстановить. Склад пересчитывается автоматически.</div>
      </section>

      <section class="card">
        <div class="card-title">Журнал изменений</div>
        <div id="audit-list" class="audit-list"><div class="empty" style="padding:12px 0">Загрузка…</div></div>
      </section>

      <section class="card">
        <div class="card-title">О приложении</div>
        <div class="data-note" style="margin-top:0">
          <b>Гаражный учёт · этап 4</b><br>
          Заказы, склад, закупки, справочники, курс USD в закупках, зарплата, квитки, дашборд, ABC-анализ,
          архив месяцев, фото автомобиля, год выпуска и быстрый мобильный ввод заказа. Квиток можно распечатать,
          скачать HTML-файлом или отправить текстом.<br><br>
          Технологии: SQLite (wa-sqlite, asyncify) в Web Worker, файл базы в OPFS, vanilla JS без фреймворков.
          Версия ${escHtml(app.version)}.<br><br>
          <b>Android:</b> для установки PWA лучше использовать Chrome. В Firefox установленное приложение
          может показывать пустую страницу при нажатии системной кнопки «Назад» — это известная ошибка Firefox,
          а не приложения. В Chrome навигация проверена и работает.
        </div>
        <div class="rate-note">Без Google Drive данные не уходят в сеть: всё считается на устройстве. При включённом Drive файл базы загружается в ваш Google Drive.</div>
      </section>
    </div>
  `;

  const rentInput = root.querySelector('#set-rent');
  const carryInput = root.querySelector('#set-carry');
  const driveClientInput = root.querySelector('#drive-client');
  const driveAutoInput = root.querySelector('#drive-auto');
  const driveStatusEl = root.querySelector('#drive-status');
  const driveConnectBtn = root.querySelector('#drive-connect');
  const drivePushBtn = root.querySelector('#drive-push');
  const drivePullBtn = root.querySelector('#drive-pull');
  const driveDisconnectBtn = root.querySelector('#drive-disconnect');
  const driveLogEl = root.querySelector('#drive-log');
  const driveCompareBtn = root.querySelector('#drive-compare');
  const driveCompareEl = root.querySelector('#drive-compare-result');

  function renderDriveLog() {
    const log = getDriveLog();
    if (!log.length) {
      driveLogEl.innerHTML = '<div class="rate-note">Пока нет записей.</div>';
      return;
    }
    const labels = {
      upload: '⬆ Загружено',
      'force-upload': '⬆ Загружено (принудительно)',
      download: '⬇ Скачано',
      conflict: '⚠ Конфликт'
    };
    driveLogEl.innerHTML = log
      .slice(0, 12)
      .map((entry) => {
        const meta = [];
        if (entry.bytes) meta.push(formatBytes(entry.bytes));
        if (entry.automatic) meta.push('авто');
        return `<div class="drive-log-row ${entry.action === 'conflict' ? 'bad' : ''}">
          <b>${escHtml(labels[entry.action] || entry.action)}</b>
          <span>${escHtml(dateTimeRu(entry.at))}${meta.length ? ' · ' + escHtml(meta.join(' · ')) : ''}</span>
          ${entry.message ? `<small>${escHtml(entry.message)}</small>` : ''}
        </div>`;
      })
      .join('');
  }

  driveCompareBtn.addEventListener('click', async () => {
    driveCompareBtn.disabled = true;
    driveCompareBtn.textContent = 'Сравнение…';
    driveCompareEl.innerHTML = '<div class="rate-note">Читаем локальную базу и копию Drive…</div>';
    try {
      const [local, remoteResult] = await Promise.all([
        call('backup.stats'),
        inspectDrive()
      ]);
      const remote = remoteResult.remote;
      if (!remote) {
        driveCompareEl.innerHTML =
          '<div class="verify-row bad"><b>В Drive нет файла</b><span>Загрузите базу кнопкой «Загрузить в Drive».</span></div>';
        return;
      }
      const fmt = (s) =>
        `<div class="verify-row"><b>${s.title}</b><span>заказов: ${s.orders} · фото: ${s.photos} · закупок: ${s.purchases} · ${formatBytes(
          s.bytes
        )}${s.lastOrder ? ' · последний заказ: ' + escHtml(dateRu(s.lastOrder)) : ''}${
          s.modifiedTime ? ' · изменён: ' + escHtml(dateTimeRu(s.modifiedTime)) : ''
        }</span></div>`;
      const diff =
        local.orders !== remote.orders || local.photos !== remote.photos
          ? `<div class="verify-row bad"><b>Базы различаются</b><span>${
              remote.photos > local.photos
                ? 'В Drive больше фото — вероятно, на устройстве старая копия.'
                : local.photos > remote.photos
                  ? 'В локальной базе больше фото — загрузите её в Drive.'
                  : 'Количество заказов отличается — сравните даты.'
            }</span></div>`
          : '<div class="verify-row ok"><b>Базы совпадают по заказам и фото</b></div>';
      driveCompareEl.innerHTML = fmt({ ...local, title: 'Локально' }) +
        fmt({ ...remote, title: 'Google Drive', modifiedTime: remoteResult.file.modifiedTime }) +
        diff;
    } catch (e) {
      driveCompareEl.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    } finally {
      driveCompareBtn.disabled = !getDriveStatus().connected;
      driveCompareBtn.textContent = '🔍 Сравнить с Drive';
    }
  });

  async function renderDriveStatus() {
    renderDriveLog();
    const status = getDriveStatus();
    driveConnectBtn.disabled = !status.clientId;
    drivePushBtn.disabled = !status.connected;
    drivePullBtn.disabled = !status.connected;
    driveDisconnectBtn.disabled = !status.connected;
    driveCompareBtn.disabled = !status.connected;
    if (!status.clientId) {
      driveStatusEl.textContent = 'Укажите OAuth Client ID и сохраните.';
      return;
    }
    if (!status.connected) {
      driveStatusEl.textContent = 'Не подключено к Google.';
      return;
    }
    if (status.state && status.state.state === 'conflict') {
      driveStatusEl.textContent =
        '⚠️ В Google Drive более новая база. Скачайте её или загрузите свою кнопкой ниже.';
      return;
    }
    let line = 'Подключено к Google.';
    if (status.lastSync) {
      line += ` Последняя синхронизация: ${dateTimeRu(status.lastSync)}.`;
    }
    if (status.dirty) line += ' Есть изменения, ждут загрузки.';
    driveStatusEl.textContent = line;
    try {
      const file = await findDriveFile();
      if (file) {
        driveStatusEl.textContent += ` В Drive: garage.db, изменён ${dateTimeRu(file.modifiedTime)}.`;
      } else {
        driveStatusEl.textContent += ' В Drive файла пока нет.';
      }
    } catch (_) {
      /* статус не критичен */
    }
  }

  root.querySelector('#drive-save-client').addEventListener('click', async () => {
    const clientId = driveClientInput.value.trim();
    if (!clientId) {
      app.toast('Укажите OAuth Client ID', 'error');
      return;
    }
    saveDriveConfig({ clientId, auto: driveAutoInput.checked });
    renderDriveIndicator();
    await renderDriveStatus();
    app.toast('Client ID сохранён');
  });

  driveAutoInput.addEventListener('change', async () => {
    saveDriveConfig({ auto: driveAutoInput.checked });
    app.toast(driveAutoInput.checked ? 'Автосинхронизация включена' : 'Автосинхронизация выключена');
  });

  driveConnectBtn.addEventListener('click', async () => {
    const clientId = driveClientInput.value.trim();
    if (!clientId) {
      app.toast('Укажите OAuth Client ID', 'error');
      return;
    }
    saveDriveConfig({ clientId, auto: driveAutoInput.checked });
    driveConnectBtn.disabled = true;
    driveConnectBtn.textContent = 'Подключение…';
    try {
      await connectDrive(clientId);
      driveConnectBtn.textContent = 'Подключить Google';
      const remoteResult = await inspectDrive().catch((e) => {
        throw e;
      });
      const remote = remoteResult.remote;
      const remoteFile = remoteResult.file;
      const local = await call('backup.stats');
      const lastSync = getDriveStatus().lastSync;
      const remoteNewer =
        !lastSync || (remoteFile && remoteFile.modifiedTime && remoteFile.modifiedTime > lastSync);
      const remoteHasMore =
        remote && (remote.photos > local.photos || remote.orders > local.orders);
      if (!remote) {
        await pushDrive();
        app.toast('База загружена в Google Drive');
      } else if (remoteNewer || remoteHasMore) {
        const download = await app.confirm(
          'Копия в Google Drive отличается',
          `В Drive: ${remote.orders} заказов, ${remote.photos} фото. Локально: ${local.orders} заказов, ${local.photos} фото.\n\nСкачать копию из Drive? Текущая локальная база будет заменена.`,
          { confirmLabel: 'Скачать из Drive', danger: true }
        );
        if (download) {
          await pullDrive();
          location.reload();
          return;
        }
        app.toast('Оставлена локальная база. Сравнить можно кнопкой «Сравнить с Drive».');
      }
      if (getDriveStatus().lastSync && !remoteNewer) {
        const sync = await autoDriveSync().catch(() => null);
        if (sync && sync.reload) {
          location.reload();
          return;
        }
      }
      await renderDriveStatus();
      app.toast('Google Drive подключён');
    } catch (e) {
      app.toast(errorText(e), 'error');
      driveConnectBtn.disabled = false;
      driveConnectBtn.textContent = 'Подключить Google';
    }
  });

  driveDisconnectBtn.addEventListener('click', async () => {
    disconnectDrive();
    await renderDriveStatus();
    app.toast('Google Drive отключён');
  });

  root.querySelector('#drive-log-clear').addEventListener('click', () => {
    clearDriveLog();
    renderDriveLog();
    app.toast('Журнал синхронизаций очищен');
  });

  drivePushBtn.addEventListener('click', async () => {
    const ok = await app.confirm(
      'Загрузить базу в Google Drive?',
      'Файл garage.db в Drive будет заменён текущей базой с этого устройства.',
      { confirmLabel: 'Загрузить', danger: false }
    );
    if (!ok) return;
    drivePushBtn.disabled = true;
    drivePushBtn.textContent = 'Загрузка…';
    try {
      let result;
      try {
        result = await pushDrive();
      } catch (e) {
        if (!e || e.code !== 'drive-conflict') throw e;
        const force = await app.confirm(
          'В Google Drive более новая база',
          'Загрузить текущую базу и заменить копию в Drive? Изменения из Drive будут потеряны.',
          { confirmLabel: 'Загрузить мою', danger: true }
        );
        if (!force) {
          await renderDriveStatus();
          return;
        }
        result = await pushDrive({ force: true });
      }
      await renderDriveStatus();
      app.toast(`База загружена в Drive (${formatBytes(result.bytes)})`);
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      drivePushBtn.disabled = false;
      drivePushBtn.textContent = '⬆ Загрузить в Drive';
    }
  });

  drivePullBtn.addEventListener('click', async () => {
    const ok = await app.confirm(
      'Скачать базу из Google Drive?',
      `Текущая база на этом устройстве (${app.state.orders.length} заказов) будет заменена копией из Drive. Перед заменой она сохранится как garage.db.bak.`,
      { confirmLabel: 'Скачать', danger: true }
    );
    if (!ok) return;
    drivePullBtn.disabled = true;
    drivePullBtn.textContent = 'Скачивание…';
    try {
      await pullDrive();
      location.reload();
    } catch (e) {
      drivePullBtn.disabled = false;
      drivePullBtn.textContent = '⬇ Скачать из Drive';
      app.toast(errorText(e), 'error');
    }
  });

  const maxUrlInput = root.querySelector('#max-url');
  const maxSecretInput = root.querySelector('#max-secret');
  const maxStatusEl = root.querySelector('#max-status');
  const maxTestBtn = root.querySelector('#max-test');

  function renderMaxStatus() {
    const configured = isMaxConfigured();
    maxStatusEl.textContent = configured
      ? 'MAX настроен: можно отправлять отчёт и уведомления.'
      : 'MAX не настроен.';
    maxTestBtn.disabled = !configured;
  }

  root.querySelector('#max-save').addEventListener('click', () => {
    saveMaxConfig({ proxyUrl: maxUrlInput.value, secret: maxSecretInput.value });
    renderMaxStatus();
    app.toast('Настройки MAX сохранены');
  });

  maxTestBtn.addEventListener('click', async () => {
    maxTestBtn.disabled = true;
    maxTestBtn.textContent = 'Отправка…';
    try {
      await sendMax('Гаражный учёт: проверка связи с MAX.');
      app.toast('Тестовое сообщение отправлено в MAX');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      maxTestBtn.disabled = false;
      maxTestBtn.textContent = 'Отправить тест';
    }
  });

  renderMaxStatus();

  const pinStatusEl = root.querySelector('#pin-status');
  const pinCurrent = root.querySelector('#pin-current');
  const pinNew = root.querySelector('#pin-new');
  const pinConfirm = root.querySelector('#pin-confirm');
  const pinSaveBtn = root.querySelector('#pin-save');
  const pinDisableBtn = root.querySelector('#pin-disable');
  const pinLockBtn = root.querySelector('#pin-lock');
  const pinTimeoutInput = root.querySelector('#pin-timeout');
  const pinBioBtn = root.querySelector('#pin-biometric');
  const pinRecoveryBtn = root.querySelector('#pin-recovery');

  function paintPinState() {
    const enabled = isPinEnabled();
    const bio = isBiometricRegistered();
    pinStatusEl.textContent = enabled
      ? `PIN включён.${bio ? ' Биометрия подключена.' : ''}${
          hasRecoveryCode() ? ' Резервный код задан.' : ''
        }`
      : 'PIN не установлен.';
    pinTimeoutInput.value = String(getPinTimeout());
    pinCurrent.disabled = !enabled;
    pinCurrent.value = '';
    pinNew.value = '';
    pinConfirm.value = '';
    pinSaveBtn.textContent = enabled ? 'Сменить PIN' : 'Включить PIN';
    pinDisableBtn.disabled = !enabled;
    pinLockBtn.disabled = !enabled;
    pinBioBtn.disabled = !enabled;
    pinBioBtn.textContent = bio ? 'Отключить биометрию' : 'Включить биометрию';
    pinRecoveryBtn.disabled = !enabled;
    pinRecoveryBtn.textContent = hasRecoveryCode()
      ? 'Новый резервный код'
      : 'Создать резервный код';
  }

  async function checkCurrentPin() {
    if (!isPinEnabled()) return true;
    if (!/^\d{4,6}$/.test(pinCurrent.value.trim())) {
      app.toast('Введите текущий PIN', 'error');
      pinCurrent.focus();
      return false;
    }
    const ok = await verifyPin(pinCurrent.value.trim());
    if (!ok) {
      app.toast('Неверный текущий PIN', 'error');
      pinCurrent.value = '';
      pinCurrent.focus();
      return false;
    }
    return true;
  }

  pinSaveBtn.addEventListener('click', async () => {
    const next = pinNew.value.trim();
    if (!/^\d{4,6}$/.test(next)) {
      app.toast('PIN — 4–6 цифр', 'error');
      pinNew.focus();
      return;
    }
    if (next !== pinConfirm.value.trim()) {
      app.toast('PIN и подтверждение не совпадают', 'error');
      pinConfirm.focus();
      return;
    }
    if (!(await checkCurrentPin())) return;
    pinSaveBtn.disabled = true;
    try {
      await setPin(next);
      paintPinState();
      app.toast('PIN включён. Он понадобится при следующем открытии.');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      pinSaveBtn.disabled = false;
    }
  });

  pinTimeoutInput.addEventListener('change', () => {
    setPinTimeout(pinTimeoutInput.value);
    app.toast('Настройка автоблокировки сохранена');
  });

  pinBioBtn.addEventListener('click', async () => {
    if (!isPinEnabled()) return;
    pinBioBtn.disabled = true;
    try {
      if (isBiometricRegistered()) {
        removeBiometric();
        paintPinState();
        app.toast('Биометрия отключена');
        return;
      }
      if (!(await biometricAvailable())) {
        app.toast('Биометрия на этом устройстве недоступна', 'error');
        return;
      }
      await registerBiometric();
      paintPinState();
      app.toast('Биометрия включена — теперь можно входить по отпечатку/Face ID');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      pinBioBtn.disabled = !isPinEnabled();
    }
  });

  pinRecoveryBtn.addEventListener('click', async () => {
    if (!isPinEnabled()) return;
    pinRecoveryBtn.disabled = true;
    try {
      const code = await setRecoveryCode();
      await app.alert('Резервный код', [
        'Сохраните этот код в надёжном месте. Он показывается один раз.',
        `Код: ${code}`,
        'С его помощью можно отключить PIN, если код забыт.'
      ]);
      paintPinState();
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      pinRecoveryBtn.disabled = !isPinEnabled();
    }
  });

  pinDisableBtn.addEventListener('click', async () => {
    if (!isPinEnabled()) return;
    if (!(await checkCurrentPin())) return;
    pinDisableBtn.disabled = true;
    try {
      disablePin();
      paintPinState();
      app.toast('PIN отключён');
    } finally {
      pinDisableBtn.disabled = !isPinEnabled();
    }
  });

  pinLockBtn.addEventListener('click', () => {
    if (!isPinEnabled()) return;
    lockPin();
    location.reload();
  });

  const trashListEl = root.querySelector('#trash-list');
  const auditListEl = root.querySelector('#audit-list');

  async function loadTrash() {
    try {
      const trash = await call('trash.list');
      if (!trash.orders.length && !trash.purchases.length) {
        trashListEl.innerHTML = '<div class="rate-note">Корзина пуста.</div>';
        return;
      }
      const rows = [
        ...trash.orders.map(
          (o) => `<div class="trash-row">
            <div><b>Заказ · ${escHtml(o.auto)}</b><span>${escHtml(dateRu(o.date))} · работы ${money(
              o.worksSum
            )}${o.photoCount ? ` · фото ${o.photoCount}` : ''}</span></div>
            <div class="trash-actions">
              <button class="btn btn-sm btn-ghost" type="button" data-trash="restore" data-kind="order" data-id="${o.id}">Восстановить</button>
              <button class="btn btn-sm btn-ghost" type="button" data-trash="purge" data-kind="order" data-id="${o.id}">Удалить</button>
            </div>
          </div>`
        ),
        ...trash.purchases.map(
          (p) => `<div class="trash-row">
            <div><b>Закупка · ${escHtml(p.name)}</b><span>${escHtml(dateRu(p.date))} · ${escHtml(
              String(p.qty)
            )} шт. · ${money(p.fullRub)}</span></div>
            <div class="trash-actions">
              <button class="btn btn-sm btn-ghost" type="button" data-trash="restore" data-kind="purchase" data-id="${p.id}">Восстановить</button>
              <button class="btn btn-sm btn-ghost" type="button" data-trash="purge" data-kind="purchase" data-id="${p.id}">Удалить</button>
            </div>
          </div>`
        )
      ];
      trashListEl.innerHTML = rows.join('');
    } catch (e) {
      trashListEl.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    }
  }

  trashListEl.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-trash]');
    if (!btn) return;
    const kind = btn.dataset.kind;
    const id = Number(btn.dataset.id);
    const action = btn.dataset.trash;
    if (action === 'purge') {
      const ok = await app.confirm(
        'Удалить навсегда?',
        'Запись исчезнет из корзины без возможности восстановления.',
        { confirmLabel: 'Удалить навсегда', danger: true }
      );
      if (!ok) return;
    }
    btn.disabled = true;
    try {
      await call(action === 'purge' ? 'trash.purge' : 'trash.restore', { kind, id });
      await app.refresh();
      app.toast(action === 'purge' ? 'Удалено навсегда' : 'Запись восстановлена');
    } catch (e) {
      btn.disabled = false;
      app.toast(errorText(e), 'error');
    }
  });

  async function loadAudit() {
    try {
      const rows = await call('audit.list', { limit: 60 });
      if (!rows.length) {
        auditListEl.innerHTML = '<div class="rate-note">Пока нет записей.</div>';
        return;
      }
      const entities = { order: 'Заказ', purchase: 'Закупка' };
      const actions = {
        create: 'создан',
        update: 'изменён',
        delete: 'в корзину',
        restore: 'восстановлен',
        purge: 'удалён навсегда'
      };
      auditListEl.innerHTML = rows
        .map(
          (r) => `<div class="audit-row">
            <b>${escHtml(entities[r.entity] || r.entity)} #${r.entityId} · ${escHtml(
              actions[r.action] || r.action
            )}</b>
            <span>${escHtml(dateTimeRu(r.createdAt))}${r.details ? ' · ' + escHtml(r.details) : ''}</span>
          </div>`
        )
        .join('');
    } catch (e) {
      auditListEl.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    }
  }

  loadTrash();
  loadAudit();

  paintPinState();
  renderDriveStatus();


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
  const verifyBtn = root.querySelector('#verify-backups');
  const verifyBox = root.querySelector('#backup-verify');
  const snapshotNowBtn = root.querySelector('#snapshot-now');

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

  snapshotNowBtn.addEventListener('click', async () => {
    snapshotNowBtn.disabled = true;
    snapshotNowBtn.textContent = 'Создаём…';
    try {
      await call('backup.snapshotNow');
      await loadBackupStatus();
      app.toast('Свежая резервная копия создана');
    } catch (e) {
      app.toast(errorText(e), 'error');
    } finally {
      snapshotNowBtn.disabled = false;
      snapshotNowBtn.textContent = '💾 Создать копию сейчас';
    }
  });

  verifyBtn.addEventListener('click', async () => {
    verifyBtn.disabled = true;
    verifyBtn.textContent = 'Проверка…';
    verifyBox.innerHTML = '<div class="rate-note">Проверяем текущую базу и авто-копии…</div>';
    try {
      const result = await call('backup.verify');
      const rows = [
        `<div class="verify-row ${result.current.ok ? 'ok' : 'bad'}">
          <b>Текущая база</b>
          <span>${result.current.ok ? 'OK' : 'ОШИБКА'} · заказов: ${result.current.orders} · последний: ${
            result.current.lastOrder ? dateRu(result.current.lastOrder) : '—'
          }</span>
        </div>`,
        ...result.snapshots.map(
          (s) => `<div class="verify-row ${s.ok ? 'ok' : 'bad'}">
            <b>${escHtml(s.date)}</b>
            <span>${
              s.ok
                ? `OK · заказов: ${s.orders} · последний: ${s.lastOrder ? dateRu(s.lastOrder) : '—'} · ${formatBytes(s.bytes)}`
                : `ОШИБКА: ${escHtml(s.error || 'не читается')}`
            }</span>
          </div>`
        )
      ];
      verifyBox.innerHTML = rows.join('');
      app.toast(
        result.ok ? 'Все резервные копии в порядке' : 'Есть проблемные копии — показаны в списке',
        result.ok ? 'ok' : 'error'
      );
    } catch (e) {
      verifyBox.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
      app.toast(errorText(e), 'error');
    } finally {
      verifyBtn.disabled = false;
      verifyBtn.textContent = '🔍 Проверить резервные копии';
    }
  });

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
    importBtn.disabled = true;
    importBtn.textContent = 'Проверка…';
    try {
      const buffer = await file.arrayBuffer();
      const info = await call('backup.inspect', { buffer });
      const ok = await app.confirm(
        'Импортировать базу?',
        `Файл «${file.name}» содержит:\nзаказов: ${info.orders}, последний: ${
          info.lastOrder ? dateRu(info.lastOrder) : '—'
        }, версия схемы: ${info.version}, размер: ${formatBytes(info.bytes)}.\n\nВсе текущие данные будут заменены. Текущая база сохранится как garage.db.bak.`,
        { confirmLabel: 'Импортировать', danger: true }
      );
      if (!ok) {
        fileInput.value = '';
        importBtn.disabled = false;
        importBtn.textContent = '⬆ Импорт базы';
        return;
      }
      importBtn.textContent = 'Импорт…';
      await call('backup.import', { buffer }, [buffer]);
      app.toast('База импортирована. Перезагрузка…');
      setTimeout(() => location.reload(), 700);
    } catch (e) {
      fileInput.value = '';
      importBtn.disabled = false;
      importBtn.textContent = '⬆ Импорт базы';
      app.toast(errorText(e), 'error');
    }
  });

  root.querySelector('#export-orders-csv').addEventListener('click', async (event) => {
    const btn = event.currentTarget;
    btn.disabled = true;
    try {
      const orders = await call('orders.export');
      downloadCsv(
        `zakazy-${todayISO()}.csv`,
        ['Дата', 'Автомобиль', 'Год', 'Работы (детали)', 'Патроны, ₽', 'Доноры, ₽', 'Итого, ₽', 'Архив'],
        orders.map((o) => [
          dateRu(o.date),
          o.auto,
          o.car_year || '',
          (o.works || []).map((w) => `${w.name} — ${csvNum(w.cost)}`).join('; '),
          csvNum(o.items_rub),
          csvNum(o.donor_sum),
          csvNum(o.total),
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
          `${dateRu(r.period_start)} - ${dateRu(r.period_end)}`,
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
