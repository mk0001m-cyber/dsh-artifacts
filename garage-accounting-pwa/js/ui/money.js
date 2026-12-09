import { call } from '../db.js';
import {
  escHtml,
  money,
  num,
  dateRu,
  dateTimeRu,
  todayISO,
  errorText
} from '../format.js';
import { renderDashboard } from './dashboard.js';
import { isMaxConfigured, sendMax } from '../max.js';

/** Работы заказа строками: названия и суммы; без общего итога. */
function worksCell(order) {
  const works = Array.isArray(order.works) ? order.works : [];
  if (!works.length) return '<span class="works-empty">—</span>';
  return `<div class="works-detail">${works
    .map((w) => {
      const remni = String(w.name).trim().toLowerCase() === 'ремни';
      return `<div class="works-detail-row${remni ? ' works-detail-remni' : ''}"${
        remni ? ' title="Ремни учтены отдельно в доле"' : ''
      }><span>${escHtml(w.name)}</span><b>${money(w.cost)}</b></div>`;
    })
    .join('')}</div>`;
}

export async function render(root, app) {
  root.innerHTML = `
    <div class="view-head">
      <div>
        <h2>Деньги</h2>
        <p>Зарплата, квитки и аналитика</p>
      </div>
      <button class="btn btn-ghost" id="money-refresh" type="button">Обновить</button>
    </div>
    <div class="segmented" id="money-seg" role="tablist">
      <button class="seg-btn active" type="button" data-seg="salary" role="tab">Расчёт</button>
      <button class="seg-btn" type="button" data-seg="receipts" role="tab">Квитки</button>
      <button class="seg-btn" type="button" data-seg="dashboard" role="tab">Аналитика</button>
      <button class="seg-btn" type="button" data-seg="boss" role="tab">Отчёт</button>
    </div>
    <div id="weekly-reminder"></div>
    <div id="money-body"></div>
  `;

  const body = root.querySelector('#money-body');
  const segRoot = root.querySelector('#money-seg');
  const reminderBox = root.querySelector('#weekly-reminder');

  async function showSeg(seg) {
    segRoot.querySelectorAll('[data-seg]').forEach((b) => {
      b.classList.toggle('active', b.dataset.seg === seg);
    });
    await showSegment(seg, body, app);
  }

  root.querySelector('#money-refresh').addEventListener('click', async (e) => {
    const btn = e.currentTarget;
    btn.disabled = true;
    try {
      await app.refresh();
    } finally {
      btn.disabled = false;
    }
  });

  segRoot.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-seg]');
    if (!btn) return;
    await showSeg(btn.dataset.seg);
  });

  renderWeeklyReminder(reminderBox, app, () => showSeg('boss'));
  await showSeg('salary');
}

function addDaysISO(iso, delta) {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + delta);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate()
  ).padStart(2, '0')}`;
}

function mondayOf(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  const day = new Date(y, m - 1, d).getDay();
  return addDaysISO(iso, -((day + 6) % 7));
}

function renderWeeklyReminder(box, app, openReport) {
  if (!box) return;
  const today = todayISO();
  const weekday = new Date(`${today}T12:00:00`).getDay();
  const isThursday = weekday === 4;
  const isFriday = weekday === 5;
  const sentWeek = app.state.settings.last_weekly_report || '';
  box.innerHTML = '';
  if ((!isThursday && !isFriday) || sentWeek === mondayOf(today)) return;
  const text = isFriday
    ? 'Сегодня пятница — пора отправить отчёт начальству.'
    : 'Завтра пятница — подготовьте отчёт начальству.';
  box.innerHTML = `
    <div class="weekly-reminder" id="weekly-reminder-card">
      <div class="weekly-reminder-text">
        <b>${isFriday ? 'Пятница: отчёт' : 'Напоминание: пятница'}</b>
        <span>${text}</span>
      </div>
      <button class="btn btn-primary btn-sm" id="weekly-reminder-open" type="button">Открыть отчёт</button>
    </div>`;
  box.querySelector('#weekly-reminder-open').addEventListener('click', openReport);
  box.querySelector('#weekly-reminder-card').addEventListener('click', (e) => {
    if (e.target.closest('button')) return;
    openReport();
  });
}

async function showSegment(seg, body, app) {
  body.innerHTML = '';
  if (seg === 'dashboard') await renderDashboard(body, app);
  else if (seg === 'receipts') await renderReceipts(body, app);
  else if (seg === 'boss') await renderBossReport(body, app);
  else await renderSalary(body, app);
}

/* ------------------------------------------------------------------ */
/*  Отчёт для начальства: только моя доля                             */
/* ------------------------------------------------------------------ */

function round2(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function isRemniName(name) {
  return String(name || '').trim().toLowerCase() === 'ремни';
}

function signedMoney(value) {
  const amount = round2(value);
  return `${amount < 0 ? '−' : '+'}${money(Math.abs(amount))}`;
}

function buildBossData(slip, source) {
  const orders = (slip.orders || []).map((order) => {
    let works = (order.works || []).map((work) => ({
      name: work.name,
      remni: isRemniName(work.name),
      myShare: isRemniName(work.name) ? round2(Number(work.cost) / 2) : round2(work.cost)
    }));
    if (!works.length && (order.workSum || order.remniSum)) {
      works = [
        {
          name: 'Работы',
          remni: false,
          myShare: round2(Number(order.workSum) + Number(order.remniSum) / 2)
        }
      ];
    }
    const worksShare = round2(works.reduce((sum, work) => sum + work.myShare, 0));
    const donor = round2(order.donorSum);
    return {
      date: order.date,
      auto: order.auto,
      works,
      worksShare,
      donor,
      accrued: round2(worksShare + donor)
    };
  });
  return { slip, source, orders };
}

function bossReportText(report) {
  const slip = report.slip;
  const lines = [`За период: ${slip.period}`, ''];
  for (const order of report.orders) {
    lines.push(`${order.date} · ${order.auto}`);
    if (order.works.length) {
      for (const work of order.works) {
        lines.push(`• ${work.name} — ${money(work.myShare)}${work.remni ? ' (50%)' : ''}`);
      }
    } else {
      lines.push('• работ нет');
    }
    if (order.donor) lines.push(`• Доноры — ${money(order.donor)}`);
    lines.push(`Итого по заказу: ${money(order.accrued)}`, '');
  }
  lines.push(`Работы (кроме ремней): ${signedMoney(slip.worksTotal)}`);
  lines.push(`Доля с ремней: ${signedMoney(slip.shareJ)}`);
  lines.push(`Доноры: ${signedMoney(slip.donorTotal)}`);
  lines.push(`Начислено: ${money(slip.accrued)}`);
  if (slip.rentAmount) {
    const months = (slip.rentMonths || []).join(', ');
    lines.push(`Аренда${months ? ` за ${months}` : ''}: −${money(slip.rentAmount)}`);
  }
  if (slip.paidAmount) lines.push(`Аванс: −${money(slip.paidAmount)}`);
  lines.push(`Итого к выплате: ${money(slip.totalFinal)}`);
  return lines.join('\n');
}

async function markWeeklyReportSent(app) {
  const week = mondayOf(todayISO());
  await call('weekly.markSent', { week });
  app.state.settings.last_weekly_report = week;
  const box = document.querySelector('#weekly-reminder');
  if (box) box.innerHTML = '';
}

async function loadBossSlip(app) {
  const inputs = app.salaryInputs || { extraMonths: '', paid: '' };
  const preview = await call('salary.preview', {
    extraMonths: inputs.extraMonths || '',
    paid: inputs.paid || ''
  });
  if (!preview.empty) return { slip: preview.slip, source: 'current' };
  const receipts = await call('salary.receipts');
  if (receipts.length) {
    return { slip: await call('salary.receipt', { id: receipts[0].id }), source: 'last' };
  }
  return null;
}

async function renderBossReport(body, app) {
  body.innerHTML = `
    <div class="card">
      <div class="card-title">Моя доля для начальства</div>
      <div class="rate-note">
        Период и сумма «К выплате» — как в расчёте зарплаты, с последнего расчёта.
        Ремни в строках показаны как 50%, работы кроме ремней — полностью, доноры — полностью.
      </div>
    </div>
    <div id="boss-report"><div class="empty">Загрузка…</div></div>`;

  const reportBox = body.querySelector('#boss-report');

  async function refreshHistory(reportBoxEl) {
    const box = reportBoxEl.querySelector('#boss-history');
    if (!box) return;
    try {
      const rows = await call('reports.list', { limit: 12 });
      if (!rows.length) {
        box.innerHTML = '<div class="rate-note">Пока нет отправленных отчётов.</div>';
        return;
      }
      const labels = { copy: 'копия', download: 'TXT', share: 'поделиться', max: 'MAX' };
      box.innerHTML = rows
        .map(
          (row) => `<div class="boss-history-row">
            <div><b>${escHtml(row.period)}</b><span>${escHtml(
              dateTimeRu(row.sentAt)
            )} · ${escHtml(labels[row.method] || row.method || 'выгрузка')}</span></div>
            <b>${money(row.total)}</b>
          </div>`
        )
        .join('');
    } catch (_) {
      box.innerHTML = '<div class="rate-note">История недоступна.</div>';
    }
  }

  async function remember(report, method) {
    try {
      await call('reports.log', {
        period: report.slip.period,
        total: report.slip.totalFinal,
        orderCount: report.slip.orderCount,
        method
      });
      await refreshHistory(reportBox);
    } catch (_) {
      /* выгрузка важнее записи истории */
    }
  }

  async function load() {
    reportBox.innerHTML = '<div class="empty">Загрузка…</div>';
    try {
      const loaded = await loadBossSlip(app);
      if (!loaded || !loaded.slip) {
        reportBox.innerHTML = '<div class="empty">Нет данных для отчёта.</div>';
        return;
      }
      const report = buildBossData(loaded.slip, loaded.source);
      const slip = report.slip;
      if (!report.orders.length) {
        reportBox.innerHTML = '<div class="empty">В текущем периоде нет заказов.</div>';
        return;
      }

      const orderRows = report.orders
        .map((order) => {
          const works = order.works.length
            ? `<div class="works-detail">${order.works
                .map(
                  (work) =>
                    `<div class="works-detail-row"><span>${escHtml(work.name)}${
                      work.remni ? ' <small>(50%)</small>' : ''
                    }</span><b>${money(work.myShare)}</b></div>`
                )
                .join('')}</div>`
            : '<span class="works-empty">—</span>';
          return `<tr>
            <td class="nowrap">${escHtml(order.date)}</td>
            <td>${escHtml(order.auto)}</td>
            <td class="num works-td">${works}</td>
            <td class="num">${order.donor ? money(order.donor) : '—'}</td>
            <td class="num"><b>${money(order.accrued)}</b></td>
          </tr>`;
        })
        .join('');

      reportBox.innerHTML = `
        <div class="report-total">
          <div><span>К выплате</span><b>${money(slip.totalFinal)}</b></div>
          <div class="report-breakdown">За период: ${escHtml(slip.period)} · ${
            report.source === 'current' ? 'текущий расчёт' : 'последний зафиксированный расчёт'
          }</div>
        </div>
        <div class="table-wrap"><table class="calc-table boss-table">
          <thead><tr><th>Дата</th><th>Авто</th><th class="num">Моя доля по работам</th><th class="num">Доноры</th><th class="num">Начислено</th></tr></thead>
          <tbody>${orderRows}</tbody>
          <tfoot><tr><td colspan="4">Итого к выплате</td><td class="num">${money(slip.totalFinal)}</td></tr></tfoot>
        </table></div>
        <div class="report-summary">
          <div class="report-line"><span>Работы (кроме ремней)</span><b>${signedMoney(slip.worksTotal)}</b></div>
          <div class="report-line"><span>Доля с ремней</span><b>${signedMoney(slip.shareJ)}</b></div>
          <div class="report-line"><span>Доноры</span><b>${signedMoney(slip.donorTotal)}</b></div>
          <div class="report-line"><span>Начислено</span><b>${money(slip.accrued)}</b></div>
          ${
            slip.rentAmount
              ? `<div class="report-line"><span>Аренда${
                  slip.rentMonths && slip.rentMonths.length
                    ? ` за ${escHtml(slip.rentMonths.join(', '))}`
                    : ''
                }</span><b>−${money(slip.rentAmount)}</b></div>`
              : ''
          }
          ${
            slip.paidAmount
              ? `<div class="report-line"><span>Аванс</span><b>−${money(slip.paidAmount)}</b></div>`
              : ''
          }
          <div class="report-line report-line-total"><span>Итого к выплате</span><b>${money(slip.totalFinal)}</b></div>
        </div>
        <div class="rate-note">«Доля с ремней» уже учитывает закупку. Поэтому сумма по строкам и «К выплате» могут отличаться на закупку, аренду и аванс.</div>
        <div class="row" style="margin-top:10px;flex-wrap:wrap">
          <button class="btn btn-primary" id="boss-copy" type="button">Скопировать для мессенджера</button>
          <button class="btn btn-ghost" id="boss-download" type="button">Скачать TXT</button>
          ${
            navigator.share
              ? '<button class="btn btn-ghost" id="boss-share" type="button">Поделиться</button>'
              : ''
          }
          ${
            isMaxConfigured()
              ? '<button class="btn btn-ghost" id="boss-max" type="button">Отправить в MAX</button>'
              : ''
          }
        </div>
        <div class="rate-note">После копирования или отправки напоминание в пятницу скроется.</div>
        <div class="section-title" style="margin-top:16px">История отправок</div>
        <div id="boss-history"></div>`;

      await refreshHistory(reportBox);

      reportBox.querySelector('#boss-copy').addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(bossReportText(report));
          await markWeeklyReportSent(app);
          await remember(report, 'copy');
          app.toast('Отчёт скопирован — вставьте в мессенджер');
        } catch (e) {
          app.toast('Не удалось скопировать текст', 'error');
        }
      });

      reportBox.querySelector('#boss-download').addEventListener('click', async () => {
        const blob = new Blob([bossReportText(report)], { type: 'text/plain;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `moya-dolya-${todayISO()}.txt`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 10000);
        await markWeeklyReportSent(app);
        await remember(report, 'download');
        app.toast('Файл отчёта скачан');
      });

      const shareBtn = reportBox.querySelector('#boss-share');
      if (shareBtn) {
        shareBtn.addEventListener('click', async () => {
          try {
            await navigator.share({ title: 'Моя доля', text: bossReportText(report) });
            await markWeeklyReportSent(app);
            await remember(report, 'share');
          } catch (e) {
            if (e && e.name === 'AbortError') return;
            app.toast(errorText(e), 'error');
          }
        });
      }

      const maxBtn = reportBox.querySelector('#boss-max');
      if (maxBtn) {
        maxBtn.addEventListener('click', async () => {
          maxBtn.disabled = true;
          maxBtn.textContent = 'Отправка…';
          try {
            await sendMax(bossReportText(report));
            await markWeeklyReportSent(app);
            await remember(report, 'max');
            app.toast('Отчёт отправлен в MAX');
          } catch (e) {
            app.toast(errorText(e), 'error');
          } finally {
            maxBtn.disabled = false;
            maxBtn.textContent = 'Отправить в MAX';
          }
        });
      }
    } catch (e) {
      reportBox.innerHTML = '';
      app.toast(errorText(e), 'error');
    }
  }

  await load();
}

/* ------------------------------------------------------------------ */
/*  Расчёт зарплаты                                                   */
/* ------------------------------------------------------------------ */

async function renderSalary(body, app) {
  const last = app.state.salary;
  body.innerHTML = `
    <div class="card">
      <div class="card-title">Ввод для расчёта</div>
      <div class="grid-2">
        <label class="field">
          <span>Дополнительные месяцы аренды</span>
          <input id="sal-extra" type="text" autocomplete="off"
                 placeholder="например: октябрь 2026">
        </label>
        <label class="field">
          <span>Уже выплачено (аванс), ₽</span>
          <input id="sal-paid" type="text" inputmode="decimal" autocomplete="off" placeholder="0">
        </label>
      </div>
      <div class="rate-note" id="sal-hint">
        Через запятую. Пусто — начислится только аренда за месяцы периода.
      </div>
      <div class="row" style="margin-top:10px">
        <button class="btn btn-ghost" id="sal-recalc" type="button">Пересчитать</button>
        <span class="spacer"></span>
        <span class="small muted" id="sal-period"></span>
      </div>
    </div>

    <div class="rate-note" style="margin:-4px 2px 10px" id="sal-last">
      ${
        last
          ? `Последний расчёт: ${escHtml(last.period)} · ${money(last.total_final)}`
          : 'Расчётов ещё не было'
      }
    </div>

    <div id="sal-preview"></div>

    <div class="form-actions">
      <button class="btn btn-ghost" id="sal-undo" type="button" title="Отменить последний расчёт" ${last ? '' : 'disabled'}>
        Отменить расчёт
      </button>
      <button class="btn btn-primary" id="sal-commit" type="button" title="Зафиксировать расчёт" disabled>
        Зафиксировать
      </button>
    </div>
  `;

  const extra = body.querySelector('#sal-extra');
  const paid = body.querySelector('#sal-paid');
  const hint = body.querySelector('#sal-hint');
  const periodEl = body.querySelector('#sal-period');
  const previewEl = body.querySelector('#sal-preview');
  const recalcBtn = body.querySelector('#sal-recalc');
  const commitBtn = body.querySelector('#sal-commit');
  const undoBtn = body.querySelector('#sal-undo');

  let fingerprint = null;
  let busy = false;

  function setBusy(state, label) {
    busy = state;
    recalcBtn.disabled = state;
    commitBtn.disabled = state || !fingerprint;
    if (label) commitBtn.textContent = label;
  }

  function markStale() {
    fingerprint = null;
    commitBtn.disabled = true;
    commitBtn.textContent = 'Зафиксировать расчёт';
    hint.textContent = 'Поля изменены — нажмите «Пересчитать», чтобы обновить цифры.';
  }

  function renderEmpty(res) {
    fingerprint = null;
    commitBtn.disabled = true;
    periodEl.textContent = 'новых данных нет';
    previewEl.innerHTML = `
      <div class="empty">
        <b>Нет новых заказов и закупок</b>
        ${
          res.lastCalcDate
            ? `Последний расчёт по ${escHtml(dateRu(res.lastCalcDate))}. Добавьте новые заказы или закупки.`
            : 'Добавьте заказы или закупки — расчёт появится здесь.'
        }
      </div>`;
  }

  function renderPreview(res) {
    const d = res.slip;
    const m = res.meta;
    fingerprint = m.fingerprint;
    periodEl.textContent = m.period;

    let notes = '';
    if (m.invalidMonths && m.invalidMonths.length) {
      notes += `<div class="note warn">⚠️ Не распознаны месяцы: <b>${m.invalidMonths
        .map(escHtml)
        .join(', ')}</b>. Формат: «сентябрь 2026». В расчёт они не вошли.</div>`;
    }
    if (m.extraSkipped && m.extraSkipped.length) {
      notes += `<div class="note info">Уже учтённые ранее месяцы пропущены: <b>${m.extraSkipped
        .map(escHtml)
        .join(', ')}</b>.</div>`;
    }
    if (m.carryIn > 0) {
      notes += `<div class="note info">↩️ К закупке периода добавлен перенос с прошлого расчёта: <b>${money(
        m.carryIn
      )}</b>.</div>`;
    }
    if (m.carryOut > 0) {
      notes += `<div class="note warn">↪️ Закупка больше суммы ремней. Непокрытый остаток <b>${money(
        m.carryOut
      )}</b> перейдёт на следующий расчёт.</div>`;
    }
    if (d.accrued < 0) {
      notes += `<div class="note warn">⚠️ Начислено отрицательное: закупка за период больше, чем заработано. Проверьте, все ли заказы внесены.</div>`;
    }

    const withheld = num(d.rentAmount) + num(d.paidAmount);
    const formula = [
      row('Ремни', 'Сумма работ «Ремни» за период', money(d.remniRevenue)),
      d.hasPurchase
        ? row('Закупка патронов, 100%', 'Не делится; включает перенос', '−' + money(d.purchaseFull), 'minus')
        : row('Закупки не было', 'Закупка = 0, ремни всё равно участвуют', money(0)),
      row(
        d.hasPurchase ? 'Доля с ремней' : 'Доля с ремней (50%)',
        d.hasPurchase ? '(Ремни − Закупка) ÷ 2' : '50% от ремней',
        (d.shareJ >= 0 ? '+' : '−') + money(Math.abs(d.shareJ)),
        d.shareJ >= 0 ? 'plus' : 'minus'
      ),
      row('Работы, кроме «Ремни»', 'Все прочие работы периода', '+' + money(d.worksTotal), 'plus'),
      d.donorTotal ? row('Доноры', 'Сумма донорских строк', '+' + money(d.donorTotal), 'plus') : '',
      row('Начислено', 'Работы + доноры + доля с ремней', money(d.accrued), 'sum'),
      d.rentAmount > 0
        ? row(
            'Аренда гаража',
            `${d.rentMonths.length} мес × ${money(d.rentPerMonth)}`,
            '−' + money(d.rentAmount),
            'minus'
          )
        : '',
      d.paidAmount > 0 ? row('Выплачено (аванс)', 'Вычитается из начисленного', '−' + money(d.paidAmount), 'minus') : '',
      row('К выплате', 'Начислено − аренда − аванс', money(d.totalFinal), 'final')
    ]
      .filter(Boolean)
      .join('');

    const rentChips = d.rentMonths.length
      ? `<div class="month-chips">${d.rentMonths
          .map((x) => `<span class="month-chip">${escHtml(x)}</span>`)
          .join('')}</div>`
      : '';

    const orders = d.orders.length
      ? `<div class="section-title" style="margin-top:16px">Заказы периода</div>
         <div class="table-wrap"><table class="calc-table">
           <thead><tr><th>Дата</th><th>Авто</th><th class="num">Работы</th><th class="num">Доноры</th><th class="num">Итого</th></tr></thead>
           <tbody>${d.orders
             .map(
               (o) =>
                 `<tr><td class="nowrap">${escHtml(o.date)}</td><td>${escHtml(o.auto)}</td>` +
                 `<td class="num works-td">${worksCell(o)}</td>` +
                 `<td class="num">${o.donorSum ? money(o.donorSum) : '—'}</td>` +
                 `<td class="num">${money(o.total)}</td></tr>`
             )
             .join('')}</tbody>
           <tfoot><tr><td colspan="4">Сумма строк</td><td class="num">${money(d.ordersTotal)}</td></tr></tfoot>
         </table></div>
         <div class="rate-note">🔩 Ремни ${money(d.remniRevenue)} показаны в расшифровке, но в сумму колонки «Работы» не входят — они учтены отдельно в доле.</div>`
      : '';

    const purchases = d.purchases.length
      ? `<div class="section-title" style="margin-top:16px">Закупки периода (100%)</div>
         <div class="table-wrap"><table class="calc-table">
           <thead><tr><th>Дата</th><th>Позиция</th><th class="num">Кол-во</th><th class="num">Сумма, ₽</th></tr></thead>
           <tbody>${d.purchases
             .map(
               (p) =>
                 `<tr><td class="nowrap">${escHtml(p.date)}</td><td>${escHtml(p.name)}</td>` +
                 `<td class="num">${escHtml(p.qty)} шт.</td><td class="num">${money(p.totalRub)}</td></tr>`
             )
             .join('')}</tbody>
         </table></div>`
      : '';

    previewEl.innerHTML = `
      ${notes}
      <div class="kpi-row">
        <div class="kpi plus"><div class="l">Начислено</div><div class="v">${money(d.accrued)}</div></div>
        <div class="kpi minus"><div class="l">Удержано</div><div class="v">${money(withheld)}</div></div>
        <div class="kpi total"><div class="l">К выплате</div><div class="v">${money(d.totalFinal)}</div></div>
      </div>
      <div class="card formula-card">
        <div class="formula-list">${formula}</div>
        ${rentChips}
      </div>
      ${orders}
      ${purchases}
      <div class="note info">Пока ничего не записано. «Зафиксировать» сохранит расчёт и квиток; заказы, склад и закупки не изменятся.</div>
    `;

    setBusy(false, 'Зафиксировать расчёт');
    commitBtn.disabled = false;
  }

  async function recalc() {
    if (busy) return;
    fingerprint = null;
    commitBtn.disabled = true;
    hint.textContent = 'Считаем…';
    previewEl.innerHTML = `<div class="empty"><div class="spinner"></div>Расчёт…</div>`;
    try {
      app.salaryInputs = { extraMonths: extra.value, paid: paid.value };
      const res = await call('salary.preview', {
        extraMonths: extra.value,
        paid: paid.value
      });
      if (res.empty) {
        renderEmpty(res);
        hint.textContent = 'Через запятую. Пусто — только аренда за месяцы периода.';
        return;
      }
      renderPreview(res);
      hint.textContent = 'Пусто — начислится только аренда за месяцы периода.';
    } catch (e) {
      previewEl.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
      periodEl.textContent = 'ошибка';
      hint.textContent = 'Проверьте ввод и нажмите «Пересчитать».';
    }
  }

  async function commit() {
    if (busy || !fingerprint) return;
    setBusy(true, 'Записываем…');
    try {
      const res = await call('salary.commit', {
        extraMonths: extra.value,
        paid: paid.value,
        fingerprint
      });
      if (res.ok) {
        app.toast(`Расчёт зафиксирован: ${money(res.totalFinal)}`);
        await app.refresh();
        return;
      }
      if (res.reason === 'changed') {
        renderPreview(res);
        previewEl.insertAdjacentHTML(
          'afterbegin',
          '<div class="note warn">⚠️ Пока был открыт расчёт, данные изменились — цифры пересобраны. Проверьте и нажмите «Зафиксировать» ещё раз.</div>'
        );
        app.toast('Данные изменились — проверьте новый расчёт', 'warn');
        return;
      }
      renderEmpty(res);
      setBusy(false, 'Зафиксировать расчёт');
      return;
    } catch (e) {
      app.toast(errorText(e), 'error');
      setBusy(false, 'Зафиксировать расчёт');
    }
  }

  async function undo() {
    if (!app.state.salary) return;
    const lastCalc = app.state.salary;
    const ok = await app.confirm(
      'Отменить последний расчёт?',
      `${lastCalc.period} · ${money(lastCalc.total_final)}\nБудут удалены расчёт, месяцы аренды и квиток. Заказы, склад и закупки не изменятся.`,
      { confirmLabel: 'Отменить расчёт', danger: true }
    );
    if (!ok) return;
    undoBtn.disabled = true;
    try {
      const res = await call('salary.undo');
      await app.refresh();
      app.toast(`Расчёт «${res.period}» отменён`);
    } catch (e) {
      undoBtn.disabled = false;
      app.toast(errorText(e), 'error');
    }
  }

  [extra, paid].forEach((el) => {
    el.addEventListener('input', markStale);
    el.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        recalc();
      }
    });
  });
  recalcBtn.addEventListener('click', recalc);
  commitBtn.addEventListener('click', commit);
  undoBtn.addEventListener('click', undo);

  await recalc();
}

function row(label, detail, value, cls = '') {
  return `<div class="formula-row ${cls}">
    <div>
      <div class="formula-label">${escHtml(label)}</div>
      ${detail ? `<div class="formula-detail">${escHtml(detail)}</div>` : ''}
    </div>
    <div class="formula-value">${value}</div>
  </div>`;
}

/* ------------------------------------------------------------------ */
/*  Список и просмотр квитков                                         */
/* ------------------------------------------------------------------ */

async function renderReceipts(body, app) {
  body.innerHTML = `<div class="empty"><div class="spinner"></div>Загружаем квитки…</div>`;
  let receipts;
  try {
    receipts = await call('salary.receipts');
  } catch (e) {
    body.innerHTML = `<div class="note err">${escHtml(errorText(e))}</div>`;
    return;
  }

  if (!receipts.length) {
    body.innerHTML = `
      <div class="empty">
        <b>Квитков пока нет</b>
        Сначала зафиксируйте расчёт зарплаты — квиток сохранится автоматически.
      </div>`;
    return;
  }

  body.innerHTML = `<div class="receipt-list">${receipts
    .map(
      (r) => `
      <article class="receipt-card" data-id="${r.id}">
        <div class="receipt-info">
          <div class="receipt-period">${escHtml(r.period)}</div>
          <div class="receipt-meta">
            ${escHtml(dateTimeRu(r.created_at))} · заказов: ${r.order_count}
            ${r.carry_out > 0 ? ` · перенос: ${money(r.carry_out)}` : ''}
          </div>
        </div>
        <div class="receipt-total">${money(r.total_final)}</div>
        <button class="btn btn-ghost btn-sm" type="button" data-open="${r.id}">Открыть</button>
      </article>`
    )
    .join('')}</div>`;

  const list = body.querySelector('.receipt-list');
  list.addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-open]');
    if (!btn) return;
    try {
      await openReceipt(app, Number(btn.dataset.open));
    } catch (e) {
      app.toast(errorText(e), 'error');
    }
  });
}

async function openReceipt(app, id) {
  const data = await call('salary.receipt', { id });
  const slip = data.slip;
  const body = document.createElement('div');
  body.className = 'receipt-view';
  body.innerHTML = receiptHtml(slip, data.created_at);

  let modal = null;
  modal = app.modal({
    title: 'Квиток зарплаты',
    subtitle: slip.period,
    body,
    wide: true,
    actions: [
      { label: 'Печать', className: 'btn-ghost', onClick: () => printReceipt(slip) },
      {
        label: 'Скачать HTML',
        className: 'btn-ghost',
        onClick: () => downloadReceiptHtml(app, slip)
      },
      { label: 'Поделиться', className: 'btn-ghost', onClick: () => shareReceipt(app, slip) },
      { label: 'На почту', className: 'btn-ghost', onClick: () => mailReceipt(slip) },
      { label: 'Закрыть', className: 'btn-primary', onClick: () => modal && modal.close() }
    ]
  });
}

function receiptHtml(slip, createdAt) {
  const withheld = num(slip.rentAmount) + num(slip.paidAmount);
  const notes = slip.tooNew
    ? '<div class="note err">Квиток создан более новой версией приложения — обновите приложение.</div>'
    : '';

  const formula = [
    row('Ремни', 'Сумма работ «Ремни» за период', money(slip.remniRevenue)),
    slip.hasPurchase
      ? row('Закупка патронов, 100%', 'Не делится; включает перенос', '−' + money(slip.purchaseFull), 'minus')
      : row('Закупки не было', 'Закупка = 0, ремни всё равно участвуют', money(0)),
    row(
      slip.hasPurchase ? 'Доля с ремней' : 'Доля с ремней (50%)',
      slip.hasPurchase ? '(Ремни − Закупка) ÷ 2' : '50% от ремней',
      (slip.shareJ >= 0 ? '+' : '−') + money(Math.abs(slip.shareJ)),
      slip.shareJ >= 0 ? 'plus' : 'minus'
    ),
    row('Работы, кроме «Ремни»', 'Все прочие работы периода', '+' + money(slip.worksTotal), 'plus'),
    slip.donorTotal ? row('Доноры', 'Сумма донорских строк', '+' + money(slip.donorTotal), 'plus') : '',
    row('Начислено', 'Работы + доноры + доля с ремней', money(slip.accrued), 'sum'),
    slip.rentAmount > 0
      ? row(
          'Аренда гаража',
          `${slip.rentMonths.length} мес × ${money(slip.rentPerMonth)}`,
          '−' + money(slip.rentAmount),
          'minus'
        )
      : '',
    slip.paidAmount > 0 ? row('Выплачено (аванс)', 'Вычитается из начисленного', '−' + money(slip.paidAmount), 'minus') : '',
    row('К выплате', 'Начислено − аренда − аванс', money(slip.totalFinal), 'final')
  ]
    .filter(Boolean)
    .join('');

  const rentChips = slip.rentMonths.length
    ? `<div class="month-chips">${slip.rentMonths
        .map((x) => `<span class="month-chip">${escHtml(x)}</span>`)
        .join('')}</div>`
    : '';

  const orders = slip.orders.length
    ? `<div class="section-title" style="margin-top:16px">Заказы периода</div>
       <div class="table-wrap"><table class="calc-table">
         <thead><tr><th>Дата</th><th>Авто</th><th class="num">Работы</th><th class="num">Доноры</th><th class="num">Итого</th></tr></thead>
         <tbody>${slip.orders
           .map(
             (o) =>
               `<tr><td class="nowrap">${escHtml(o.date)}</td><td>${escHtml(o.auto)}</td>` +
               `<td class="num works-td">${worksCell(o)}</td>` +
               `<td class="num">${o.donorSum ? money(o.donorSum) : '—'}</td>` +
               `<td class="num">${money(o.total)}</td></tr>`
           )
           .join('')}</tbody>
         <tfoot><tr><td colspan="4">Сумма строк</td><td class="num">${money(slip.ordersTotal)}</td></tr></tfoot>
       </table></div>`
    : '';

  const purchases = slip.purchases.length
    ? `<div class="section-title" style="margin-top:16px">Закупки периода (100%)</div>
       <div class="table-wrap"><table class="calc-table">
         <thead><tr><th>Дата</th><th>Позиция</th><th class="num">Кол-во</th><th class="num">Сумма, ₽</th></tr></thead>
         <tbody>${slip.purchases
           .map(
             (p) =>
               `<tr><td class="nowrap">${escHtml(p.date)}</td><td>${escHtml(p.name)}</td>` +
               `<td class="num">${escHtml(p.qty)} шт.</td><td class="num">${money(p.totalRub)}</td></tr>`
           )
           .join('')}</tbody>
       </table></div>`
    : '';

  const prev = slip.prev
    ? `<div class="note info">Прошлый период: ${escHtml(slip.prev.period)} — ${money(slip.prev.totalFinal)}.</div>`
    : '';

  return `
    ${notes}
    <div class="rate-note" style="margin-top:0">Создан ${escHtml(dateTimeRu(createdAt))}</div>
    <div class="kpi-row">
      <div class="kpi plus"><div class="l">Начислено</div><div class="v">${money(slip.accrued)}</div></div>
      <div class="kpi minus"><div class="l">Удержано</div><div class="v">${money(withheld)}</div></div>
      <div class="kpi total"><div class="l">К выплате</div><div class="v">${money(slip.totalFinal)}</div></div>
    </div>
    <div class="card formula-card">
      <div class="formula-list">${formula}</div>
      ${rentChips}
    </div>
    ${orders}
    ${purchases}
    ${prev}
    <div class="note info">
      Формула: доля с ремней = (Ремни − Закупка 100%) ÷ 2. Начислено = работы + доноры + доля с ремней.
      К выплате = Начислено − аренда − аванс.
    </div>
  `;
}

function buildReceiptText(slip) {
  const orderLines = (slip.orders || []).map((o) => {
    const works = (o.works || []).map((w) => `${w.name} — ${money(w.cost)}`).join(', ');
    return `• ${o.date} ${o.auto}: ${works || 'работ нет'}`;
  });
  return [
    `Квиток зарплаты: ${slip.period}`,
    `Заказов: ${slip.orderCount || 0}`,
    ...orderLines,
    `Ремни: ${money(slip.remniRevenue)}`,
    `Закупка 100%: ${money(slip.purchaseFull)}`,
    `Доля с ремней: ${money(slip.shareJ)}`,
    `Доноры: ${money(slip.donorTotal)}`,
    `Начислено: ${money(slip.accrued)}`,
    `Аренда: ${money(slip.rentAmount)} (${(slip.rentMonths || []).join(', ') || '—'})`,
    `Аванс: ${money(slip.paidAmount)}`,
    `К выплате: ${money(slip.totalFinal)}`
  ].join('\n');
}

async function shareReceipt(app, slip) {
  const text = buildReceiptText(slip);
  if (navigator.share) {
    try {
      await navigator.share({ title: 'Квиток зарплаты', text });
      return;
    } catch (e) {
      if (e && e.name === 'AbortError') return;
    }
  }
  try {
    await navigator.clipboard.writeText(text);
    app.toast('Текст квитка скопирован');
  } catch (_) {
    app.toast('Не удалось поделиться — скопируйте текст вручную', 'error');
  }
}

function mailReceipt(slip) {
  const subject = `Квиток зарплаты ${slip.period}`;
  const body = buildReceiptText(slip);
  window.location.href = `mailto:?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
}

function printReceipt(slip) {
  const win = window.open('', '_blank');
  if (!win) {
    return;
  }
  win.document.open();
  win.document.write(standaloneHtml(slip));
  win.document.close();
  win.focus();
  setTimeout(() => {
    try {
      win.print();
    } catch (_) {
      /* пользователь закроет вкладку сам */
    }
  }, 400);
}

function downloadReceiptHtml(app, slip) {
  try {
    const blob = new Blob([standaloneHtml(slip)], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeDate = String(slip.startDate || slip.period || 'period').replace(/[^\d]+/g, '-');
    a.href = url;
    a.download = `kvitanciya-${safeDate}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 15000);
    app.toast('HTML-квиток скачан');
  } catch (e) {
    app.toast('Не удалось скачать HTML-квиток', 'error');
  }
}

function standaloneHtml(slip) {
  const withheld = num(slip.rentAmount) + num(slip.paidAmount);
  const orders = slip.orders.length
    ? `<h3>Заказы периода</h3><table>
        <thead><tr><th>Дата</th><th>Авто</th><th class="num">Работы</th><th class="num">Доноры</th><th class="num">Итого</th></tr></thead>
        <tbody>${slip.orders
          .map(
            (o) =>
              `<tr><td>${escHtml(o.date)}</td><td>${escHtml(o.auto)}</td>` +
              `<td class="num works-td">${worksCell(o)}</td>` +
              `<td class="num">${o.donorSum ? money(o.donorSum) : '—'}</td>` +
              `<td class="num">${money(o.total)}</td></tr>`
          )
          .join('')}</tbody>
        <tfoot><tr><td colspan="4">Сумма строк</td><td class="num">${money(slip.ordersTotal)}</td></tr></tfoot>
      </table>`
    : '';
  const purchases = slip.purchases.length
    ? `<h3>Закупки периода (100%)</h3><table>
        <thead><tr><th>Дата</th><th>Позиция</th><th class="num">Кол-во</th><th class="num">Сумма, ₽</th></tr></thead>
        <tbody>${slip.purchases
          .map(
            (p) =>
              `<tr><td>${escHtml(p.date)}</td><td>${escHtml(p.name)}</td>` +
              `<td class="num">${escHtml(p.qty)} шт.</td><td class="num">${money(p.totalRub)}</td></tr>`
          )
          .join('')}</tbody>
      </table>`
    : '';
  const rent = slip.rentMonths.length
    ? `<p class="muted">Аренда: ${slip.rentMonths.map(escHtml).join(', ')}</p>`
    : '';

  return `<!doctype html><html lang="ru"><head><meta charset="utf-8">
  <title>Квиток зарплаты ${escHtml(slip.period)}</title>
  <style>
    @page { size: A4; margin: 14mm; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, 'Segoe UI', Arial, sans-serif; color: #111; margin: 0; font-size: 13px; line-height: 1.45; }
    h1 { font-size: 22px; margin: 0 0 2px; }
    h3 { font-size: 13px; text-transform: uppercase; letter-spacing: .6px; color: #555; margin: 18px 0 6px; }
    .head { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #111; padding-bottom: 10px; }
    .period { font-size: 14px; font-weight: 700; }
    .created { font-size: 11px; color: #666; }
    .kpis { display: flex; gap: 8px; margin: 14px 0; }
    .kpi { flex: 1; border: 1px solid #ddd; border-radius: 8px; padding: 10px; }
    .kpi .l { font-size: 10px; text-transform: uppercase; color: #666; letter-spacing: .5px; }
    .kpi .v { font-size: 18px; font-weight: 800; margin-top: 3px; }
    .kpi.total { background: #f0fdf7; border-color: #b7e4d1; }
    table { width: 100%; border-collapse: collapse; margin-bottom: 6px; }
    th, td { padding: 5px 6px; border-bottom: 1px solid #e5e7eb; text-align: left; }
    th { font-size: 10px; text-transform: uppercase; color: #666; letter-spacing: .4px; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .formula { border: 1px solid #ddd; border-radius: 8px; padding: 10px 12px; }
    .frow { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border-bottom: 1px solid #f0f0f0; }
    .frow:last-child { border-bottom: 0; }
    .frow .d { font-size: 10px; color: #777; }
    .frow.sum, .frow.final { font-weight: 800; }
    .frow.final { background: #f0fdf7; margin: 4px -12px -10px; padding: 8px 12px; border-radius: 0 0 8px 8px; }
    .works-td { min-width: 170px; vertical-align: top; }
    .works-cell { display: flex; flex-direction: column; align-items: flex-end; gap: 1px; }
    .works-cell > small { color: #777; font-size: 10px; font-weight: 400; }
    .works-detail { width: 100%; margin-top: 3px; }
    .works-detail-row { display: flex; justify-content: space-between; gap: 8px; font-size: 11px; color: #555; }
    .works-detail-row b { color: #111; }
    .works-detail-remni { color: #777; font-style: italic; }
    .muted { color: #666; font-size: 11px; }
    .footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #ddd; font-size: 10px; color: #777; }
  </style></head><body>
  <div class="head">
    <div><h1>Квиток зарплаты</h1><div class="period">${escHtml(slip.period)}</div></div>
    <div class="created">Сформирован<br>${escHtml(new Date().toLocaleDateString('ru-RU'))}</div>
  </div>
  <div class="kpis">
    <div class="kpi"><div class="l">Начислено</div><div class="v">${money(slip.accrued)}</div></div>
    <div class="kpi"><div class="l">Удержано</div><div class="v">${money(withheld)}</div></div>
    <div class="kpi total"><div class="l">К выплате</div><div class="v">${money(slip.totalFinal)}</div></div>
  </div>
  <div class="formula">
    ${frow('Ремни', money(slip.remniRevenue))}
    ${slip.hasPurchase ? frow('Закупка 100%', '−' + money(slip.purchaseFull)) : ''}
    ${frow('Доля с ремней', (slip.shareJ >= 0 ? '+' : '−') + money(Math.abs(slip.shareJ)))}
    ${frow('Работы, кроме ремней', '+' + money(slip.worksTotal))}
    ${slip.donorTotal ? frow('Доноры', '+' + money(slip.donorTotal)) : ''}
    ${frow('Начислено', money(slip.accrued), ' sum')}
    ${slip.rentAmount > 0 ? frow('Аренда', '−' + money(slip.rentAmount)) : ''}
    ${slip.paidAmount > 0 ? frow('Аванс', '−' + money(slip.paidAmount)) : ''}
    ${frow('К выплате', money(slip.totalFinal), ' final')}
  </div>
  ${rent}
  ${orders}
  ${purchases}
  <div class="footer">Гаражный учёт · квиток сформирован локально · ${escHtml(slip.orderCount)} заказов · ${escHtml(
    slip.purchases.length
  )} закупок</div>
  </body></html>`;
}

function frow(label, value, cls = '') {
  return `<div class="frow${cls}"><span>${escHtml(label)}</span><strong>${value}</strong></div>`;
}
