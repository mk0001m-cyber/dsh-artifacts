/**
 * Клиент Web Worker: единственный мост между UI и SQLite.
 * Никакого SQL в главном потоке нет.
 */

const worker = new Worker(new URL('./db-worker.js', import.meta.url), {
  type: 'module',
  name: 'garage-db'
});

let seq = 0;
const pending = new Map();
let fatalError = null;

worker.addEventListener('message', (event) => {
  const data = event.data || {};
  const entry = pending.get(data.id);
  if (!entry) return;
  pending.delete(data.id);
  if (data.ok) {
    entry.resolve(data.result);
  } else {
    const message = data.error && data.error.message ? data.error.message : 'Ошибка базы данных';
    entry.reject(new Error(message));
  }
});

worker.addEventListener('error', (event) => {
  if (event && typeof event.preventDefault === 'function') event.preventDefault();
  const message = (event && event.message) || 'Не удалось запустить модуль базы данных';
  fatalError = new Error(message);
  for (const entry of pending.values()) entry.reject(fatalError);
  pending.clear();
});

worker.addEventListener('messageerror', () => {
  fatalError = new Error('Повреждённый ответ от модуля базы данных');
  for (const entry of pending.values()) entry.reject(fatalError);
  pending.clear();
});

/**
 * @param {string} method
 * @param {object} args
 * @param {Transferable[]} transfer
 */
export function call(method, args = {}, transfer = []) {
  if (fatalError) return Promise.reject(fatalError);
  return new Promise((resolve, reject) => {
    const id = ++seq;
    pending.set(id, { resolve, reject });
    try {
      worker.postMessage({ id, method, args }, transfer);
    } catch (e) {
      pending.delete(id);
      reject(e);
    }
  });
}

export function getFatalError() {
  return fatalError;
}

export function terminate() {
  worker.terminate();
}
