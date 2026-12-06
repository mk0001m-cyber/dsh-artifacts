import { call } from './db.js';
import { escHtml, errorText } from './format.js';
import { openOrderForm } from './ui/order-form.js';
import * as ordersView from './ui/orders.js';
import * as stockView from './ui/stock.js';
import * as purchasesView from './ui/purchases.js';
import * as moneyView from './ui/money.js';
import * as pricesView from './ui/prices.js';
import * as settingsView from './ui/settings.js';

const APP_VERSION = '1.3.4 · этап 4';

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
  if (wantQuick) {
    history.replaceState({ tab: 'orders', root: true }, '', '#orders');
    history.pushState({ tab: 'orders', guard: true }, '', '#orders');
  } else {
    history.replaceState({ tab: app.active, root: true }, '', location.href);
    history.pushState({ tab: app.active, guard: true }, '', location.href);
  }
  document.getElementById('boot').classList.add('hidden');
  document.getElementById('app').classList.remove('hidden');
  await renderActive();
  if (wantQuick) {
    openOrderForm(app, null, { quick: true }).catch((e) => toast(errorText(e), 'error'));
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
    const state = event.state;
    if (state && state.root) {
      try {
        window.close();
      } catch (_) {
        /* браузер может запретить закрытие */
      }
      setTimeout(() => {
        if (!document.hidden) {
          toast('Нажмите «Назад» ещё раз, чтобы выйти');
        }
      }, 80);
    }
  });

  boot().catch((e) => {
    console.error(e);
    showFatal(e);
  });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    window.addEventListener('load', () => {
      navigator.serviceWorker.register('./sw.js').catch((e) => {
        console.warn('Service worker не зарегистрирован:', e);
      });
    });
  }
});
