/**
 * MAX-прокси для «Гаражного учёта».
 * Деплой в Cloudflare Workers.
 *
 * Переменные окружения:
 *   MAX_TOKEN   — токен бота MAX
 *   MAX_SECRET  — произвольный секрет, его же вводим в приложении
 *   MAX_CHAT_ID — ID чата/канала, куда бот отправляет сообщения
 *
 * Cron Trigger (например 0 3 * * 4,5 — четверг/пятница 10:00 Новосибирска):
 * отправляет напоминание об отчёте.
 */

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Garage-Secret'
};

async function sendMax(env, text) {
  const url = `https://platform-api2.max.ru/messages?chat_id=${encodeURIComponent(env.MAX_CHAT_ID)}`;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: env.MAX_TOKEN,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ text })
  });
  return response;
}

export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: CORS });
    }
    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed' }), {
        status: 405,
        headers: { ...CORS, 'Content-Type': 'application/json' }
      });
    }
    if (!env.MAX_SECRET || request.headers.get('X-Garage-Secret') !== env.MAX_SECRET) {
      return new Response(JSON.stringify({ error: 'Forbidden' }), {
        status: 403,
        headers: { ...CORS, 'Content-Type': 'application/json' }
      });
    }
    if (!env.MAX_TOKEN || !env.MAX_CHAT_ID) {
      return new Response(JSON.stringify({ error: 'MAX_TOKEN или MAX_CHAT_ID не заданы' }), {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' }
      });
    }
    try {
      const body = await request.json();
      const text = String(body.text || '').slice(0, 4000);
      if (!text) {
        return new Response(JSON.stringify({ error: 'Пустой текст' }), {
          status: 400,
          headers: { ...CORS, 'Content-Type': 'application/json' }
        });
      }
      const response = await sendMax(env, text);
      const answer = await response.text();
      return new Response(answer, {
        status: response.status,
        headers: { ...CORS, 'Content-Type': 'application/json' }
      });
    } catch (e) {
      return new Response(JSON.stringify({ error: String(e.message || e) }), {
        status: 500,
        headers: { ...CORS, 'Content-Type': 'application/json' }
      });
    }
  },

  async scheduled(event, env, ctx) {
    const now = new Date();
    const day = now.getUTCDay(); // 4 — четверг, 5 — пятница
    if (day !== 4 && day !== 5) return;
    if (!env.MAX_TOKEN || !env.MAX_CHAT_ID) return;
    const text =
      day === 5
        ? 'Гаражный учёт: сегодня пятница — пора отправить отчёт начальству.'
        : 'Гаражный учёт: завтра пятница — подготовьте отчёт начальству.';
    ctx.waitUntil(sendMax(env, text));
  }
};
