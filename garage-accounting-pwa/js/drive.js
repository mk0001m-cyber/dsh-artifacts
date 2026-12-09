import { call } from './db.js';

const CLIENT_KEY = 'garage.drive.client';
const AUTO_KEY = 'garage.drive.auto';
const FILE_KEY = 'garage.drive.fileId';
const SYNC_KEY = 'garage.drive.lastSync';
const DIRTY_KEY = 'garage.drive.dirty';
const TOKEN_KEY = 'garage.drive.token';
const STATE_KEY = 'garage.drive.state';
const LOG_KEY = 'garage.drive.log';
const PASSWORD_KEY = 'garage.drive.password';
const MAGIC = new TextEncoder().encode('GRGENC1');
const FILE_NAME = 'garage.db';
const SCOPE = 'https://www.googleapis.com/auth/drive.file';

let gisPromise = null;
let pushTimer = null;
let pushInFlight = null;

function read(key, fallback = '') {
  try {
    const value = localStorage.getItem(key);
    return value == null ? fallback : value;
  } catch (_) {
    return fallback;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, String(value));
  } catch (_) {
    /* приватный режим */
  }
}

function remove(key) {
  try {
    localStorage.removeItem(key);
  } catch (_) {
    /* ignore */
  }
}

function readToken() {
  try {
    const raw = sessionStorage.getItem(TOKEN_KEY);
    if (!raw) return null;
    const token = JSON.parse(raw);
    if (!token.accessToken || !token.expiresAt || token.expiresAt <= Date.now() + 30000) return null;
    return token;
  } catch (_) {
    return null;
  }
}

function writeToken(response) {
  const token = {
    accessToken: response.access_token,
    expiresAt: Date.now() + Math.max(60, Number(response.expires_in) || 3600) * 1000
  };
  try {
    sessionStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  } catch (_) {
    /* ignore */
  }
  return token;
}

export function getDriveConfig() {
  return {
    clientId: read(CLIENT_KEY),
    auto: read(AUTO_KEY, '1') !== '0'
  };
}

export function getDriveLog() {
  try {
    const raw = read(LOG_KEY);
    const list = raw ? JSON.parse(raw) : [];
    return Array.isArray(list) ? list : [];
  } catch (_) {
    return [];
  }
}

function addDriveLog(entry) {
  const list = getDriveLog();
  list.unshift({ at: new Date().toISOString(), ...entry });
  write(LOG_KEY, JSON.stringify(list.slice(0, 50)));
}

export function clearDriveLog() {
  remove(LOG_KEY);
}

export function saveDriveConfig({ clientId, auto }) {
  if (clientId != null) write(CLIENT_KEY, String(clientId).trim());
  if (auto != null) write(AUTO_KEY, auto ? '1' : '0');
  return getDriveConfig();
}

export function isDriveConnected() {
  return !!readToken();
}

export function getDriveStatus() {
  const config = getDriveConfig();
  const token = readToken();
  return {
    ...config,
    connected: !!token,
    fileId: read(FILE_KEY),
    lastSync: read(SYNC_KEY),
    dirty: read(DIRTY_KEY) === '1',
    encrypted: hasDrivePassword(),
    state: read(STATE_KEY)
  };
}

export function hasDrivePassword() {
  try {
    return !!sessionStorage.getItem(PASSWORD_KEY);
  } catch (_) {
    return false;
  }
}

export function setDrivePassword(password) {
  const value = String(password || '');
  if (value.length < 6) throw new Error('Пароль шифрования — не короче 6 символов');
  try {
    sessionStorage.setItem(PASSWORD_KEY, value);
  } catch (_) {
    throw new Error('Не удалось сохранить пароль в этой сессии');
  }
  renderDriveIndicator();
}

export function clearDrivePassword() {
  try {
    sessionStorage.removeItem(PASSWORD_KEY);
  } catch (_) {
    /* ignore */
  }
  renderDriveIndicator();
}

function drivePassword() {
  try {
    return sessionStorage.getItem(PASSWORD_KEY) || '';
  } catch (_) {
    return '';
  }
}

function isEncryptedBytes(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength < MAGIC.length) return false;
  for (let i = 0; i < MAGIC.length; i += 1) {
    if (bytes[i] !== MAGIC[i]) return false;
  }
  return true;
}

async function deriveDriveKey(password, salt) {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveKey']
  );
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: 210000, hash: 'SHA-256' },
    key,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

export async function encryptDriveBuffer(buffer, password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await deriveDriveKey(password, salt);
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, buffer)
  );
  const out = new Uint8Array(MAGIC.length + salt.length + iv.length + cipher.length);
  out.set(MAGIC, 0);
  out.set(salt, MAGIC.length);
  out.set(iv, MAGIC.length + salt.length);
  out.set(cipher, MAGIC.length + salt.length + iv.length);
  return out.buffer;
}

export async function decryptDriveBuffer(buffer, password) {
  const bytes = new Uint8Array(buffer);
  if (!isEncryptedBytes(bytes)) throw new Error('Копия в Drive не зашифрована');
  const saltStart = MAGIC.length;
  const ivStart = saltStart + 16;
  const cipherStart = ivStart + 12;
  const salt = bytes.slice(saltStart, ivStart);
  const iv = bytes.slice(ivStart, cipherStart);
  const cipher = bytes.slice(cipherStart);
  try {
    const key = await deriveDriveKey(password, salt);
    return await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, cipher);
  } catch (_) {
    throw new Error('Неверный пароль шифрования копии Drive');
  }
}

export function setDriveState(state, message = '') {
  if (!state) remove(STATE_KEY);
  else write(STATE_KEY, JSON.stringify({ state, message }));
  renderDriveIndicator();
}

function getState() {
  try {
    const raw = read(STATE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch (_) {
    return null;
  }
}

export function renderDriveIndicator() {
  const el = document.getElementById('drive-indicator');
  if (!el) return;
  const status = getDriveStatus();
  if (!status.clientId) {
    el.classList.add('hidden');
    return;
  }
  const state = getState();
  el.classList.remove('hidden', 'synced', 'dirty', 'conflict', 'off');
  if (state && state.state === 'conflict') {
    el.classList.add('conflict');
    el.textContent = '⚠';
    el.title = state.message || 'Google Drive: конфликт версий';
    return;
  }
  if (!status.connected) {
    el.classList.add('off');
    el.textContent = '☁';
    el.title = 'Google Drive: не подключён. Нажмите, чтобы открыть настройки.';
    return;
  }
  if (status.dirty) {
    el.classList.add('dirty');
    el.textContent = '☁';
    el.title = 'Google Drive: есть изменения, ждут загрузки.';
    return;
  }
  el.classList.add('synced');
  el.textContent = '☁';
  el.title = status.lastSync
    ? `Google Drive: синхронизировано ${new Date(status.lastSync).toLocaleString('ru-RU')}`
    : 'Google Drive: подключено';
}

if (typeof document !== 'undefined') {
  document.addEventListener('click', (event) => {
    if (event.target.closest && event.target.closest('#drive-indicator')) {
      location.hash = '#settings';
    }
  });
}

export function disconnectDrive() {
  try {
    sessionStorage.removeItem(TOKEN_KEY);
  } catch (_) {
    /* ignore */
  }
  renderDriveIndicator();
}

export function markDriveDirty() {
  write(DIRTY_KEY, '1');
  renderDriveIndicator();
}

export function clearDriveDirty() {
  remove(DIRTY_KEY);
  renderDriveIndicator();
}

export function isDriveDirty() {
  return read(DIRTY_KEY) === '1';
}

export function resetDriveFile() {
  remove(FILE_KEY);
  remove(SYNC_KEY);
}

function loadGis() {
  if (window.google && window.google.accounts && window.google.accounts.oauth2) {
    return Promise.resolve(window.google);
  }
  if (gisPromise) return gisPromise;
  gisPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-google-gis]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google));
      existing.addEventListener('error', () => reject(new Error('Не загрузился Google Sign-In')));
      return;
    }
    const script = document.createElement('script');
    script.src = 'https://accounts.google.com/gsi/client';
    script.async = true;
    script.defer = true;
    script.dataset.googleGis = '1';
    script.onload = () => {
      if (window.google && window.google.accounts && window.google.accounts.oauth2) resolve(window.google);
      else reject(new Error('Google Sign-In загрузился некорректно'));
    };
    script.onerror = () => reject(new Error('Не удалось загрузить Google Sign-In. Проверьте интернет.'));
    document.head.appendChild(script);
  });
  return gisPromise;
}

export async function connectDrive(clientId) {
  const id = String(clientId || getDriveConfig().clientId || '').trim();
  if (!id) throw new Error('Укажите OAuth Client ID Google');
  const google = await loadGis();
  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn, value) => {
      if (settled) return;
      settled = true;
      fn(value);
    };
    let client;
    try {
      client = google.accounts.oauth2.initTokenClient({
        client_id: id,
        scope: SCOPE,
        callback: (response) => {
          if (response && response.error) {
            finish(reject, new Error(response.error_description || response.error));
            return;
          }
          const token = writeToken(response || {});
          renderDriveIndicator();
          finish(resolve, token);
        },
        error_callback: (error) => {
          finish(reject, new Error((error && (error.message || error.type)) || 'Вход в Google отменён'));
        }
      });
    } catch (e) {
      finish(reject, e);
      return;
    }
    try {
      client.requestAccessToken({ prompt: '' });
    } catch (e) {
      finish(reject, e);
    }
  });
}

async function api(path, options = {}) {
  const token = readToken();
  if (!token) throw new Error('Подключите Google Drive');
  const response = await fetch(`https://www.googleapis.com/drive/v3${path}`, {
    ...options,
    headers: {
      Authorization: `Bearer ${token.accessToken}`,
      ...(options.headers || {})
    }
  });
  if (response.status === 401) {
    disconnectDrive();
    throw new Error('Сессия Google истекла — подключите Drive снова');
  }
  if (!response.ok) {
    let message = `Google Drive: ошибка ${response.status}`;
    try {
      const body = await response.json();
      if (body && body.error && body.error.message) message = body.error.message;
    } catch (_) {
      /* ignore */
    }
    throw new Error(message);
  }
  return response;
}

export async function findDriveFile() {
  const fileId = read(FILE_KEY);
  if (fileId) {
    try {
      const response = await api(
        `/files/${encodeURIComponent(fileId)}?fields=id,name,modifiedTime,size`
      );
      return await response.json();
    } catch (e) {
      if (e.message.includes('не найдена') || e.message.includes('404')) resetDriveFile();
      else throw e;
    }
  }
  const q = encodeURIComponent(`name = '${FILE_NAME}' and trashed = false`);
  const response = await api(
    `/files?q=${q}&orderBy=modifiedTime desc&pageSize=1&fields=files(id,name,modifiedTime,size)&spaces=drive`
  );
  const data = await response.json();
  const file = data.files && data.files[0];
  if (file) {
    write(FILE_KEY, file.id);
    return file;
  }
  return null;
}

function multipartBody(metadata, buffer) {
  const boundary = `garage-${Date.now()}-${Math.random().toString(16).slice(2)}`;
  const prefix =
    `--${boundary}\r\n` +
    'Content-Type: application/json; charset=UTF-8\r\n\r\n' +
    `${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\n` +
    'Content-Type: application/x-sqlite3\r\n\r\n';
  const suffix = `\r\n--${boundary}--`;
  return {
    body: new Blob([prefix, buffer, suffix], {
      type: `multipart/related; boundary=${boundary}`
    }),
    boundary
  };
}

export async function pushDrive({ force = false, automatic = false } = {}) {
  const token = readToken();
  if (!token) throw new Error('Подключите Google Drive');
  if (pushInFlight) return pushInFlight;
  pushInFlight = (async () => {
    const remote = await findDriveFile();
    const lastSync = read(SYNC_KEY);
    if (!force && remote && (!lastSync || remote.modifiedTime > lastSync)) {
      const error = new Error(
        'В Google Drive более новая база. Скачайте её или подтвердите загрузку своей копии.'
      );
      error.code = 'drive-conflict';
      setDriveState('conflict', error.message);
      addDriveLog({ action: 'conflict', message: error.message });
      throw error;
    }
    const password = drivePassword();
    let buffer = await call('backup.export');
    if (password) buffer = await encryptDriveBuffer(buffer, password);
    const fileId = read(FILE_KEY);
    const metadata = { name: FILE_NAME, mimeType: 'application/x-sqlite3' };
    const { body } = multipartBody(metadata, buffer);
    const url = fileId
      ? `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(
          fileId
        )}?uploadType=multipart&fields=id,name,modifiedTime,size`
      : 'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,modifiedTime,size';
    const response = await fetch(url, {
      method: fileId ? 'PATCH' : 'POST',
      headers: { Authorization: `Bearer ${token.accessToken}` },
      body
    });
    if (response.status === 401) {
      disconnectDrive();
      throw new Error('Сессия Google истекла — подключите Drive снова');
    }
    if (!response.ok) {
      let message = `Google Drive: ошибка ${response.status}`;
      try {
        const data = await response.json();
        if (data && data.error && data.error.message) message = data.error.message;
      } catch (_) {
        /* ignore */
      }
      throw new Error(message);
    }
    const file = await response.json();
    write(FILE_KEY, file.id);
    const syncAt = file.modifiedTime || new Date().toISOString();
    write(SYNC_KEY, syncAt);
    setDriveState(null);
    clearDriveDirty();
    addDriveLog({
      action: force ? 'force-upload' : 'upload',
      automatic,
      bytes: buffer.byteLength,
      fileId: file.id,
      modifiedTime: syncAt,
      encrypted: !!password
    });
    return { ...file, bytes: buffer.byteLength, syncAt };
  })();
  try {
    return await pushInFlight;
  } finally {
    pushInFlight = null;
  }
}

export async function pullDrive() {
  if (pushTimer) {
    clearTimeout(pushTimer);
    pushTimer = null;
  }
  const file = await findDriveFile();
  if (!file) throw new Error('В Google Drive нет файла garage.db');
  const response = await api(`/files/${encodeURIComponent(file.id)}?alt=media`);
  const raw = await response.arrayBuffer();
  const encrypted = isEncryptedBytes(new Uint8Array(raw));
  const password = drivePassword();
  if (encrypted && !password) {
    throw new Error('Копия в Drive зашифрована. Введите пароль шифрования в настройках.');
  }
  if (!encrypted && password) {
    throw new Error(
      'В Drive лежит незашифрованная копия. Отключите шифрование или загрузите новую копию.'
    );
  }
  const buffer = encrypted ? await decryptDriveBuffer(raw, password) : raw;
  const bytes = buffer.byteLength;
  await call('backup.import', { buffer }, [buffer]);
  write(FILE_KEY, file.id);
  write(SYNC_KEY, file.modifiedTime || new Date().toISOString());
  setDriveState(null);
  clearDriveDirty();
  addDriveLog({
    action: 'download',
    bytes,
    fileId: file.id,
    modifiedTime: file.modifiedTime || '',
    encrypted
  });
  return file;
}

/**
 * Автосинхронизация при открытии: если локальная база изменена — загружаем её,
 * иначе при более новой копии в Drive — скачиваем. Конфликтов нет при работе
 * на одном устройстве за раз.
 */
export async function autoDriveSync() {
  const config = getDriveConfig();
  if (!config.auto || !config.clientId || !readToken()) return { skipped: true };
  const remote = await findDriveFile();
  if (!remote) {
    const pushed = await pushDrive({ automatic: true });
    return { action: 'push', ...pushed };
  }
  if (isDriveDirty()) {
    try {
      const pushed = await pushDrive({ automatic: true });
      return { action: 'push', ...pushed };
    } catch (e) {
      if (e && e.code === 'drive-conflict') return { action: 'conflict' };
      throw e;
    }
  }
  const lastSync = read(SYNC_KEY);
  if (lastSync && remote.modifiedTime && remote.modifiedTime > lastSync) {
    await pullDrive();
    return { action: 'pull', reload: true };
  }
  return { action: 'none' };
}

export function scheduleDrivePush() {
  const config = getDriveConfig();
  if (!config.auto || !config.clientId || !readToken()) return;
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushDrive({ automatic: true }).catch(() => {
      renderDriveIndicator();
    });
  }, 4000);
}
