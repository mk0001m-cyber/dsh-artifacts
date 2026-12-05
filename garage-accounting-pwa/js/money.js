/**
 * Денежная арифметика «как в исходнике»: округление до копеек
 * на каждой записи, а не только при показе.
 */
export function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

export function num(v, fallback = 0) {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

/** Сумма строки заказа в рублях: qty × цена $ × курс на дату. */
export function lineRub(qty, priceUsd, rate) {
  return round2(num(qty) * num(priceUsd) * num(rate));
}

/** Сумма закупки в долларах: qty × цена $. */
export function lineUsd(qty, priceUsd) {
  return round2(num(qty) * num(priceUsd));
}
