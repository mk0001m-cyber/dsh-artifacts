/** Форматирование для главного потока. В воркер этот модуль не импортируется. */

const rubFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });
const usdFmt = new Intl.NumberFormat('ru-RU', {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2
});
const qtyFmt = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 2 });

export function escHtml(s) {
  const d = document.createElement('div');
  d.textContent = s == null ? '' : String(s);
  return d.innerHTML;
}

export function escAttr(s) {
  return escHtml(s).replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const esc = escHtml;

export function money(n) {
  const v = Number(n);
  return rubFmt.format(Number.isFinite(v) ? v : 0) + ' ₽';
}

export function usd(n) {
  const v = Number(n);
  const value = Number.isFinite(v) ? v : 0;
  return (value < 0 ? '-$' : '$') + usdFmt.format(Math.abs(value));
}

export function qty(n) {
  const v = Number(n);
  return qtyFmt.format(Number.isFinite(v) ? v : 0);
}

export function dateRu(value) {
  if (!value) return '—';
  const s = String(value);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[3]}.${m[2]}.${m[1]}`;
  return s;
}

export function dateTimeRu(value) {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return String(value);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm}.${d.getFullYear()} ${hh}:${mi}`;
}

export function todayISO() {
  const d = new Date();
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

export function plural(n, one, few, many) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}

/** Текст ошибки из ответа воркера/исключения — без «undefined». */
export function errorText(e) {
  return (e && (e.message || e.error)) || 'Неизвестная ошибка';
}
