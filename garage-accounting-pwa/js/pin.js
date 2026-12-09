const PIN_KEY = 'garage.pin.v1';
const PIN_SESSION_KEY = 'garage.pin.unlocked';
const ITERATIONS = 120000;

function readPinRecord() {
  try {
    const raw = localStorage.getItem(PIN_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    return data && data.salt && data.hash ? data : null;
  } catch (_) {
    return null;
  }
}

function bytesToBase64(bytes) {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

function base64ToBytes(value) {
  const text = atob(value);
  const bytes = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i += 1) bytes[i] = text.charCodeAt(i);
  return bytes;
}

export function isPinEnabled() {
  return !!readPinRecord();
}

export function isPinUnlocked() {
  try {
    return sessionStorage.getItem(PIN_SESSION_KEY) === '1';
  } catch (_) {
    return false;
  }
}

export function markPinUnlocked() {
  try {
    sessionStorage.setItem(PIN_SESSION_KEY, '1');
  } catch (_) {
    /* приватный режим */
  }
}

export function lockPin() {
  try {
    sessionStorage.removeItem(PIN_SESSION_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function isValidPin(pin) {
  return /^\d{4,6}$/.test(String(pin || ''));
}

async function derive(pin, saltBytes, iterations) {
  if (!window.crypto || !window.crypto.subtle) {
    throw new Error('Браузер не поддерживает защиту PIN (нужен HTTPS)');
  }
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(pin)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: saltBytes, iterations, hash: 'SHA-256' },
    key,
    256
  );
  return bytesToBase64(new Uint8Array(bits));
}

export async function setPin(pin) {
  if (!isValidPin(pin)) throw new Error('PIN — 4–6 цифр');
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, ITERATIONS);
  localStorage.setItem(
    PIN_KEY,
    JSON.stringify({
      salt: bytesToBase64(salt),
      hash,
      iterations: ITERATIONS,
      created: new Date().toISOString()
    })
  );
  lockPin();
}

export async function verifyPin(pin) {
  const record = readPinRecord();
  if (!record) return true;
  try {
    const hash = await derive(pin, base64ToBytes(record.salt), record.iterations || ITERATIONS);
    return hash === record.hash;
  } catch (_) {
    return false;
  }
}

export function disablePin() {
  try {
    localStorage.removeItem(PIN_KEY);
  } catch (_) {
    /* ignore */
  }
  lockPin();
}
