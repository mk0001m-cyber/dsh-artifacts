import { call } from './db.js';
import { escHtml, errorText, todayISO } from './format.js';
import { openOrderForm } from './ui/order-form.js';
import { markDriveDirty, scheduleDrivePush, autoDriveSync, renderDriveIndicator } from './drive.js';
import {
  isPinEnabled,
  isPinUnlocked,
  verifyPin,
  markPinUnlocked,
  lockPin,
  touchPin,
  isPinIdleExpired,
  getPinTimeout,
  getPinBlockRemaining,
  recordPinFailure,
  clearPinFailures,
  isBiometricRegistered,
  verifyBiometric,
  hasRecoveryCode,
  verifyRecoveryCode,
  disablePin
} from './pin.js';
import * as ordersView from './ui/orders.js';
import * as stockView from './ui/stock.js';
import * as purchasesView from './ui/purchases.js';
import * as moneyView from './ui/money.js';
import * as pricesView from './ui/prices.js';
import * as settingsView from './ui/settings.js';

const APP_VERSION = '1.16.0 · этап 4';

const views = {
  orders: ordersView,
  stock: stockView,
  purchases: purchasesView,
  money: moneyView,
  prices: pricesView,
  settings: settingsView
};

const app = {
  state: null,
  active: 'orders',
  version: APP_VERSION,
  navigate,
  refresh,
  toast,
  alert,
  confirm,
  modal: openModal
};

/* ------------------------------------------------------------------ */
/*  Модальные окна                                                    */
/* ------------------------------------------------------------------ */

let modalEntry = false;
let suppressPop = 0;
let resolveModalClose = null;
let activeModalClose = null;

function openModal({ title, subtitle = '', body = '', actions = [], wide = false, onClose = null }) {
  const root = document.getElementById('modal-root');
  const hadModal = !!root.querySelector('.modal-overlay');
  root.innerHTML = '';
  const overlay = document.createElement('div');
  overlay.className = 'modal-overlay';
  overlay.innerHTML = `
    <div class="modal ${wide ? 'modal-wide' : ''}" role="dialog" aria-modal="true">
      <div class="modal-head">
        <div>
          <h3>${escHtml(title)}</h3>
          ${subtitle ? `<p class="modal-sub">${escHtml(subtitle)}</p>` : ''}
        </div>
        <button class="icon-btn modal-close" type="button" aria-label="Закрыть">✕</button>
      </div>
      <div class="modal-body"></div>
      <div class="modal-foot"></div>
    </div>`;
  const dialog = overlay.querySelector('.modal');
  const bodyEl = overlay.querySelector('.modal-body');
  if (typeof body === 'string') bodyEl.innerHTML = body;
  else if (body) bodyEl.appendChild(body);

  const foot = overlay.querySelector('.modal-foot');
  for (const action of actions) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn ' + (action.className || 'btn-ghost');
    btn.textContent = action.label;
    btn.addEventListener('click', () => action.onClick && action.onClick());
    if (action.disabled) btn.disabled = true;
    foot.appendChild(btn);
  }
  if (!actions.length) foot.remove();

  root.appendChild(overlay);
  document.body.classList.add('modal-open');

  if (!hadModal && !modalEntry) {
    history.pushState(
      Object.assign({}, history.state, { tab: app.active, modal: true }),
      '',
      '#' + app.active
    );
    modalEntry = true;
  }

  function close(fromHistory = false) {
    if (closed) return Promise.resolve();
    closed = true;
    overlay.remove();
    document.body.classList.remove('modal-open');
    document.removeEventListener('keydown', onKey);
    const shouldPop = modalEntry && !fromHistory;
    modalEntry = false;
    activeModalClose = null;
    if (onClose) onClose();
    if (shouldPop) {
      suppressPop += 1;
      const done = new Promise((resolve) => {
        resolveModalClose = resolve;
      });
      history.back();
      return done;
    }
    if (resolveModalClose) {
      resolveModalClose();
      resolveModalClose = null;
    }
    return Promise.resolve();
  }

  let closed = false;
  activeModalClose = () => close(true);

  function onKey(e) {
    if (e.key === 'Escape') close();
  }

  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });
  overlay.querySelector('.modal-close').addEventListener('click', () => close());
  document.addEventListener('keydown', onKey);

  requestAnimationFrame(() => {
    const first = bodyEl.querySelector('input:not([type=hidden]), select, textarea, button');
    if (first) first.focus();
  });

  return { close, body: bodyEl, dialog };
}

function alert(title, lines) {
  const items = (lines || []).map((line) => `<li>${escHtml(line)}</li>`).join('');
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      resolve();
    };
    const modal = openModal({
      title,
      body: `<ul class="warn-list">${items}</ul>`,
      actions: [
        {
          label: 'Понятно',
          className: 'btn-primary',
          onClick: () => {
            modal.close();
            finish();
          }
        }
      ],
      onClose: finish
    });
  });
}

function confirm(title, message, { confirmLabel = 'Удалить', danger = true } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    const modal = openModal({
      title,
      body: `<p class="confirm-text">${escHtml(message)}</p>`,
      actions: [
        {
          label: 'Отмена',
          className: 'btn-ghost',
          onClick: () => {
            finish(false);
            modal.close();
          }
        },
        {
          label: confirmLabel,
          className: danger ? 'btn-danger' : 'btn-primary',
          onClick: () => {
            finish(true);
            modal.close();
          }
        }
      ],
      onClose: () => finish(false)
    });
  });
}

/* ------------------------------------------------------------------ */
/*  Тосты                                                             */
/* ------------------------------------------------------------------ */

function toast(message, kind = 'ok') {
  const root = document.getElementById('toast-root');
  const el = document.createElement('div');
  el.className = 'toast toast-' + (kind === 'error' ? 'error' : kind === 'warn' ? 'warn' : 'ok');
  el.textContent = message;
  root.appendChild(el);
  requestAnimationFrame(() => el.classList.add('show'));
  setTimeout(() => {
    el.classList.remove('show');
    setTimeout(() => el.remove(), 300);
  }, 3800);
}

/* ------------------------------------------------------------------ */
/*  Вкладки                                                           */
/* ------------------------------------------------------------------ */

function updateTabs() {
  document.querySelectorAll('.tab[data-tab]').forEach((btn) => {
    const active = btn.dataset.tab === app.active;
    btn.classList.toggle('active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });
}

async function renderActive() {
  const root = document.getElementById('view');
  root.innerHTML = '';
  const view = views[app.active];
  if (!view) return;
  try {
    await view.render(root, app);
  } catch (e) {
    console.error(e);
    root.innerHTML = `<div class="empty error-box"><b>Не удалось показать раздел</b><br>${escHtml(
      errorText(e)
    )}</div>`;
  }
}

async function navigate(name) {
  if (!views[name]) return;
  if (location.hash === '#' + name) {
    await renderActive();
    return;
  }
  location.hash = name;
}

async function renderFromHash() {
  const name = (location.hash || '').slice(1);
  if (!views[name]) {
    if (name) history.replaceState(null, '', '#orders');
    if (app.active === 'orders') {
      await renderActive();
      window.scrollTo({ top: 0, behavior: 'auto' });
      return;
    }
    app.active = 'orders';
    updateTabs();
    await renderActive();
    window.scrollTo({ top: 0, behavior: 'auto' });
    return;
  }
  if (name === app.active) return;
  app.active = name;
  updateTabs();
  await renderActive();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

async function refresh() {
  app.state = await call('init');
  await renderActive();
  if (appReady) {
    markDriveDirty();
    scheduleDrivePush();
    renderDriveIndicator();
  }
}

/* ------------------------------------------------------------------ */
/*  Запуск                                                            */
/* ------------------------------------------------------------------ */

function preflight() {
  if (!window.isSecureContext) {
    return 'Приложение открыто не по HTTPS. Браузер не даст доступ к OPFS — откройте страницу по https:// или через localhost.';
  }
  if (!navigator.storage || typeof navigator.storage.getDirectory !== 'function') {
    return 'Браузер не поддерживает Origin Private File System (OPFS). Нужен Chrome/Edge 108+, Safari 16.4+ или Firefox 111+.';
  }
  if (!navigator.locks) {
    return 'Браузер не поддерживает Web Locks — обновите его.';
  }
  return null;
}

function showFatal(error) {
  document.getElementById('boot').classList.add('hidden');
  document.getElementById('app').classList.add('hidden');
  const box = document.getElementById('fatal');
  box.classList.remove('hidden');
  document.getElementById('fatal-message').textContent = errorText(error);
}

function mondayISO(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d);
  date.setDate(date.getDate() - ((date.getDay() + 6) % 7));
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function maybeWeeklyReminder() {
  const today = todayISO();
  const day = new Date(`${today}T12:00:00`).getDay();
  if (day !== 4 && day !== 5) return;
  if (app.state.settings.last_weekly_report === mondayISO(today)) return;
  toast(
    day === 5
      ? 'Пятница: пора отправить отчёт начальству — Деньги → Отчёт'
      : 'Завтра пятница: подготовьте отчёт начальству — Деньги → Отчёт'
  );
}

let deferredInstallPrompt = null;

function setupInstallBanner() {
  const banner = document.getElementById('install-banner');
  const apply = document.getElementById('install-apply');
  const dismiss = document.getElementById('install-dismiss');
  if (!banner || !apply || !dismiss) return;

  const installed =
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;
  let dismissedAt = 0;
  try {
    dismissedAt = Number(localStorage.getItem('garage.installDismissed') || 0);
  } catch (_) {
    dismissedAt = 0;
  }
  const recentlyDismissed = dismissedAt && Date.now() - dismissedAt < 14 * 86400000;
  if (installed) return;

  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    if (recentlyDismissed) return;
    deferredInstallPrompt = event;
    const update = document.getElementById('update-banner');
    if (!update || update.classList.contains('hidden')) banner.classList.remove('hidden');
  });

  apply.addEventListener('click', async () => {
    if (!deferredInstallPrompt) return;
    apply.disabled = true;
    try {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice.catch(() => null);
      deferredInstallPrompt = null;
      banner.classList.add('hidden');
      if (choice && choice.outcome === 'accepted') {
        try {
          localStorage.removeItem('garage.installDismissed');
        } catch (_) {
          /* ignore */
        }
      }
    } finally {
      apply.disabled = false;
    }
  });

  dismiss.addEventListener('click', () => {
    banner.classList.add('hidden');
    try {
      localStorage.setItem('garage.installDismissed', String(Date.now()));
    } catch (_) {
      /* ignore */
    }
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    banner.classList.add('hidden');
    try {
      localStorage.removeItem('garage.installDismissed');
    } catch (_) {
      /* ignore */
    }
  });
}

function setupNetworkStatus() {
  const dot = document.getElementById('net-indicator');
  const banner = document.getElementById('offline-banner');
  const update = () => {
    const offline = navigator.onLine === false;
    if (dot) {
      dot.classList.toggle('online', !offline);
      dot.classList.toggle('offline', offline);
      dot.title = offline ? 'Офлайн-режим' : 'Онлайн';
      dot.setAttribute('aria-label', offline ? 'Офлайн-режим' : 'Онлайн');
    }
    if (banner) banner.classList.toggle('hidden', !offline);
    if (!offline) scheduleDrivePush();
  };
  window.addEventListener('online', update);
  window.addEventListener('offline', update);
  update();
}

function showLock(onUnlock) {
  const screen = document.getElementById('lock-screen');
  const input = document.getElementById('lock-pin');
  const button = document.getElementById('lock-submit');
  const error = document.getElementById('lock-error');
  const bioButton = document.getElementById('lock-bio');
  const forgotButton = document.getElementById('lock-forgot');
  const recoveryBox = document.getElementById('lock-recovery-box');
  const recoveryInput = document.getElementById('lock-recovery');
  const recoveryButton = document.getElementById('lock-recovery-submit');
  if (!screen || !input || !button) {
    onUnlock();
    return;
  }
  screen.classList.remove('hidden');
  input.value = '';
  error.textContent = '';
  if (bioButton) bioButton.classList.toggle('hidden', !isBiometricRegistered());
  if (recoveryBox) recoveryBox.classList.add('hidden');
  setTimeout(() => input.focus(), 60);

  const unlock = () => {
    markPinUnlocked();
    clearPinFailures();
    screen.classList.add('hidden');
    input.value = '';
    onUnlock();
  };

  const submit = async () => {
    const remaining = getPinBlockRemaining();
    if (remaining > 0) {
      error.textContent = `Слишком много попыток. Подождите ${remaining} с.`;
      return;
    }
    const pin = input.value.trim();
    if (!/^\d{4,6}$/.test(pin)) {
      error.textContent = 'Введите 4–6 цифр';
      return;
    }
    button.disabled = true;
    button.textContent = 'Проверка…';
    error.textContent = '';
    try {
      const ok = await verifyPin(pin);
      if (ok) {
        unlock();
        return;
      }
      const wait = recordPinFailure();
      error.textContent = wait
        ? `Слишком много попыток. Подождите ${wait} с.`
        : 'Неверный PIN';
      input.value = '';
      input.focus();
    } catch (e) {
      error.textContent = errorText(e);
    } finally {
      button.disabled = false;
      button.textContent = 'Открыть';
    }
  };

  button.onclick = submit;
  input.onkeydown = (event) => {
    if (event.key === 'Enter') submit();
  };

  if (bioButton) {
    bioButton.onclick = async () => {
      bioButton.disabled = true;
      error.textContent = '';
      try {
        const ok = await verifyBiometric();
        if (ok) unlock();
      } catch (e) {
        if (!e || e.name !== 'NotAllowedError') error.textContent = errorText(e);
      } finally {
        bioButton.disabled = false;
      }
    };
  }

  if (forgotButton) {
    forgotButton.onclick = () => {
      if (!hasRecoveryCode()) {
        error.textContent = 'Резервный код не настроен. Можно очистить данные сайта, но база будет потеряна.';
        return;
      }
      recoveryBox.classList.remove('hidden');
      error.textContent = '';
      recoveryInput.focus();
    };
  }

  if (recoveryButton) {
    recoveryButton.onclick = async () => {
      if (!(await verifyRecoveryCode(recoveryInput.value))) {
        error.textContent = 'Неверный резервный код';
        recoveryInput.value = '';
        recoveryInput.focus();
        return;
      }
      disablePin();
      screen.classList.add('hidden');
      toast('PIN отключён по резервному коду. Задайте новый в настройках.');
      onUnlock();
    };
    recoveryInput.onkeydown = (event) => {
      if (event.key === 'Enter') recoveryButton.click();
    };
  }
}

function setupPinAutoLock() {
  let hiddenAt = 0;
  const activity = () => {
    if (isPinUnlocked()) touchPin();
  };
  for (const event of ['click', 'keydown', 'touchstart', 'scroll']) {
    document.addEventListener(event, activity, { passive: true, capture: true });
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      document.body.classList.add('app-hidden');
      return;
    }
    document.body.classList.remove('app-hidden');
    if (!isPinEnabled() || !isPinUnlocked()) return;
    const timeout = getPinTimeout();
    if (
      timeout === 0 ||
      (timeout > 0 && hiddenAt && Date.now() - hiddenAt >= timeout * 60000)
    ) {
      lockPin();
      location.reload();
    }
  });
  setInterval(() => {
    if (!isPinEnabled() || !isPinUnlocked()) return;
    if (isPinIdleExpired()) {
      lockPin();
      location.reload();
    }
  }, 15000);
}

let appStarted = false;

function startApp() {
  if (appStarted) return;
  appStarted = true;
  boot().catch((e) => {
    console.error(e);
    showFatal(e);
  });
}

let appReady = false;

async function boot() {
  const problem = preflight();
  if (problem) throw new Error(problem);

  const initPromise = call('init');
  const timeout = new Promise((_, reject) => {
    setTimeout(() => reject(new Error('База не открылась за 30 секунд. Проверьте, что браузер не в приватном режиме, и обновите страницу.')), 30000);
  });
  app.state = await Promise.race([initPromise, timeout]);

  const initial = (location.hash || '#orders').slice(1);
  const wantQuick = initial === 'quick';
  app.active = views[initial] ? initial : 'orders';
  updateTabs();
  document.getElementById('boot').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  await renderActive();
  requestPersist();
  maybeBackup();
  maybeWeeklyReminder();
  appReady = true;
  renderDriveIndicator();
  autoDriveSync()
    .then((result) => {
      if (result && result.reload) location.reload();
      else if (result && result.action === 'conflict') {
        toast('Google Drive: в облаке более новая база. Откройте Настройки → Google Drive.');
      }
    })
    .catch(() => {
      /* без сети или токена — локальная работа продолжается */
    });
  if (wantQuick) {
    history.replaceState(null, '', '#orders');
    openOrderForm(app, null, { quick: true }).catch((e) => toast(errorText(e), 'error'));
  }
}

/* ------------------------------------------------------------------ */
/*  Обновление PWA и постоянное хранилище                             */
/* ------------------------------------------------------------------ */

let swRegistration = null;
let updateShown = false;
let refreshing = false;
const hadController = 'serviceWorker' in navigator && !!navigator.serviceWorker.controller;

function showUpdateBanner() {
  if (updateShown) return;
  updateShown = true;
  const el = document.getElementById('update-banner');
  if (el) el.classList.remove('hidden');
  const install = document.getElementById('install-banner');
  if (install) install.classList.add('hidden');
}

function requestPersist() {
  if (navigator.storage && typeof navigator.storage.persist === 'function') {
    navigator.storage.persist().catch(() => {});
  }
}

function daysSince(iso) {
  if (!iso) return Infinity;
  const d = new Date(iso + 'T00:00:00');
  if (Number.isNaN(d.getTime())) return Infinity;
  return Math.floor((Date.now() - d.getTime()) / 86400000);
}

function maybeBackup() {
  call('backup.auto')
    .then((status) => {
      const hasData = (app.state.orders || []).length + (app.state.purchases || []).length > 0;
      if (!hasData) return;
      if (daysSince(status.lastExport) < 7) return;
      const today = todayISO();
      if (localStorage.getItem('garage.backupReminder') === today) return;
      localStorage.setItem('garage.backupReminder', today);
      toast('Резервная копия давно не скачивалась. Настройки → Скачать базу.', 'warn');
    })
    .catch(() => {});
}

async function setupUpdates() {
  if (!('serviceWorker' in navigator) || location.protocol === 'file:') return;
  try {
    const reg = await navigator.serviceWorker.register('./sw.js');
    swRegistration = reg;
    if (reg.waiting && hadController) showUpdateBanner();
    reg.addEventListener('updatefound', () => {
      const worker = reg.installing;
      if (!worker) return;
      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner();
        }
      });
    });
    reg.update().catch(() => {});
  } catch (e) {
    console.warn('Service worker не зарегистрирован:', e);
  }
}

document.addEventListener('DOMContentLoaded', () => {
  document.getElementById('tabbar').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab[data-tab]');
    if (!btn) return;
    navigate(btn.dataset.tab).catch((err) => toast(errorText(err), 'error'));
  });

  document.getElementById('fatal-reload').addEventListener('click', () => location.reload());

  window.addEventListener('hashchange', () => {
    renderFromHash().catch((err) => toast(errorText(err), 'error'));
  });

  window.addEventListener('popstate', () => {
    if (suppressPop > 0) {
      suppressPop -= 1;
      if (resolveModalClose) {
        resolveModalClose();
        resolveModalClose = null;
      }
      return;
    }
    if (activeModalClose) {
      activeModalClose();
      return;
    }
  });

  setupInstallBanner();
  setupNetworkStatus();
  setupPinAutoLock();

  if (isPinEnabled() && !isPinUnlocked()) showLock(startApp);
  else startApp();

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!refreshing && hadController) showUpdateBanner();
    });
    const applyBtn = document.getElementById('update-apply');
    if (applyBtn) {
      applyBtn.addEventListener('click', () => {
        refreshing = true;
        if (swRegistration && swRegistration.waiting) {
          swRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
        setTimeout(() => location.reload(), 200);
      });
    }
  }
  window.addEventListener('load', setupUpdates);
});
