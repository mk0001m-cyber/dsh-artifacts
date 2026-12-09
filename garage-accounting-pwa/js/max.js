const URL_KEY = 'garage.max.proxyUrl';
const SECRET_KEY = 'garage.max.secret';

function read(key) {
  try {
    return localStorage.getItem(key) || '';
  } catch (_) {
    return '';
  }
}

export function getMaxConfig() {
  return {
    proxyUrl: read(URL_KEY).trim(),
    secret: read(SECRET_KEY)
  };
}

export function saveMaxConfig({ proxyUrl, secret }) {
  try {
    if (proxyUrl != null) localStorage.setItem(URL_KEY, String(proxyUrl).trim());
    if (secret != null) localStorage.setItem(SECRET_KEY, String(secret));
  } catch (_) {
    /* ignore */
  }
  return getMaxConfig();
}

export function isMaxConfigured() {
  const config = getMaxConfig();
  return !!config.proxyUrl;
}

export async function sendMax(text) {
  const config = getMaxConfig();
  if (!config.proxyUrl) throw new Error('Сначала настройте MAX в настройках');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetch(config.proxyUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Garage-Secret': config.secret
      },
      body: JSON.stringify({ text: String(text || '') }),
      signal: controller.signal
    });
    if (!response.ok) {
      let message = `MAX: ошибка ${response.status}`;
      try {
        const data = await response.json();
        if (data && data.error) message = data.error;
      } catch (_) {
        /* ignore */
      }
      throw new Error(message);
    }
    try {
      return await response.json();
    } catch (_) {
      return { ok: true };
    }
  } catch (e) {
    if (e && e.name === 'AbortError') throw new Error('MAX не ответил вовремя');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}
