const PIN_KEY = 'garage.pin.v1';
const PIN_SESSION_KEY = 'garage.pin.unlocked';
const PIN_ACTIVITY_KEY = 'garage.pin.lastActivity';
const PIN_TIMEOUT_KEY = 'garage.pin.timeout';
const PIN_FAIL_KEY = 'garage.pin.failures';
const PIN_BLOCK_KEY = 'garage.pin.blockedUntil';
const PIN_BIO_KEY = 'garage.pin.biometric';
const PIN_RECOVERY_KEY = 'garage.pin.recovery';
const ITERATIONS = 120000;
const MAX_FAILURES = 5;
const BLOCK_MS = 30000;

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
    sessionStorage.setItem(PIN_ACTIVITY_KEY, String(Date.now()));
  } catch (_) {
    /* приватный режим */
  }
}

export function touchPin() {
  try {
    if (sessionStorage.getItem(PIN_SESSION_KEY) === '1') {
      sessionStorage.setItem(PIN_ACTIVITY_KEY, String(Date.now()));
    }
  } catch (_) {
    /* ignore */
  }
}

export function getPinTimeout() {
  try {
    const raw = localStorage.getItem(PIN_TIMEOUT_KEY);
    if (raw == null) return 5;
    const value = Number(raw);
    return Number.isFinite(value) ? value : 5;
  } catch (_) {
    return 5;
  }
}

export function setPinTimeout(minutes) {
  const value = Number(minutes);
  if (!Number.isFinite(value)) return;
  try {
    localStorage.setItem(PIN_TIMEOUT_KEY, String(value));
  } catch (_) {
    /* ignore */
  }
}

export function isPinIdleExpired() {
  const timeout = getPinTimeout();
  if (timeout <= 0) return false;
  try {
    const last = Number(sessionStorage.getItem(PIN_ACTIVITY_KEY) || 0);
    return last > 0 && Date.now() - last >= timeout * 60000;
  } catch (_) {
    return false;
  }
}

export function lockPin() {
  try {
    sessionStorage.removeItem(PIN_SESSION_KEY);
    sessionStorage.removeItem(PIN_ACTIVITY_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function getPinBlockRemaining() {
  try {
    const until = Number(localStorage.getItem(PIN_BLOCK_KEY) || 0);
    return until > Date.now() ? Math.ceil((until - Date.now()) / 1000) : 0;
  } catch (_) {
    return 0;
  }
}

export function recordPinFailure() {
  try {
    const next = Number(localStorage.getItem(PIN_FAIL_KEY) || 0) + 1;
    if (next >= MAX_FAILURES) {
      localStorage.setItem(PIN_BLOCK_KEY, String(Date.now() + BLOCK_MS));
      localStorage.setItem(PIN_FAIL_KEY, '0');
      return getPinBlockRemaining();
    }
    localStorage.setItem(PIN_FAIL_KEY, String(next));
  } catch (_) {
    /* ignore */
  }
  return 0;
}

export function clearPinFailures() {
  try {
    localStorage.removeItem(PIN_FAIL_KEY);
    localStorage.removeItem(PIN_BLOCK_KEY);
  } catch (_) {
    /* ignore */
  }
}

export function isBiometricRegistered() {
  try {
    return !!localStorage.getItem(PIN_BIO_KEY);
  } catch (_) {
    return false;
  }
}

export async function biometricAvailable() {
  try {
    return (
      !!window.PublicKeyCredential &&
      (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable())
    );
  } catch (_) {
    return false;
  }
}

export async function registerBiometric() {
  if (!(await biometricAvailable())) {
    throw new Error('Биометрия на этом устройстве недоступна');
  }
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const credential = await navigator.credentials.create({
    publicKey: {
      challenge,
      rp: { name: 'Гаражный учёт', id: location.hostname },
      user: {
        id: userId,
        name: 'garage-user',
        displayName: 'Гаражный учёт'
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 }
      ],
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        userVerification: 'required',
        residentKey: 'preferred'
      },
      timeout: 60000,
      attestation: 'none'
    }
  });
  if (!credential) throw new Error('Не удалось включить биометрию');
  localStorage.setItem(PIN_BIO_KEY, bytesToBase64(new Uint8Array(credential.rawId)));
}

export function removeBiometric() {
  try {
    localStorage.removeItem(PIN_BIO_KEY);
  } catch (_) {
    /* ignore */
  }
}

export async function verifyBiometric() {
  const raw = localStorage.getItem(PIN_BIO_KEY);
  if (!raw) throw new Error('Биометрия не включена');
  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const assertion = await navigator.credentials.get({
    publicKey: {
      challenge,
      allowCredentials: [
        { id: base64ToBytes(raw), type: 'public-key', transports: ['internal'] }
      ],
      userVerification: 'required',
      timeout: 60000
    }
  });
  return !!assertion;
}

export function hasRecoveryCode() {
  try {
    return !!localStorage.getItem(PIN_RECOVERY_KEY);
  } catch (_) {
    return false;
  }
}

function normalizeRecovery(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

export async function setRecoveryCode() {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  let code = '';
  for (const byte of bytes) code += alphabet[byte % alphabet.length];
  const pretty = `${code.slice(0, 5)}-${code.slice(5)}`;
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(normalizeRecovery(pretty), salt, ITERATIONS);
  localStorage.setItem(
    PIN_RECOVERY_KEY,
    JSON.stringify({ salt: bytesToBase64(salt), hash, iterations: ITERATIONS })
  );
  return pretty;
}

export async function verifyRecoveryCode(value) {
  let record;
  try {
    record = JSON.parse(localStorage.getItem(PIN_RECOVERY_KEY) || 'null');
  } catch (_) {
    record = null;
  }
  if (!record || !record.salt || !record.hash) return false;
  try {
    const hash = await derive(
      normalizeRecovery(value),
      base64ToBytes(record.salt),
      record.iterations || ITERATIONS
    );
    return hash === record.hash;
  } catch (_) {
    return false;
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
    localStorage.removeItem(PIN_BIO_KEY);
    localStorage.removeItem(PIN_RECOVERY_KEY);
    localStorage.removeItem(PIN_FAIL_KEY);
    localStorage.removeItem(PIN_BLOCK_KEY);
  } catch (_) {
    /* ignore */
  }
  lockPin();
}
