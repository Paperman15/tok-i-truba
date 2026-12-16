#!/usr/bin/env node
/**
 * «Ток и Труба» — минимальный сервер без зависимостей.
 *
 * Что делает:
 *   • раздаёт статику из папки docs/ (она же корень для GitHub Pages);
 *   • принимает заявки с формы на POST /api/lead;
 *   • сохраняет их в data/leads.jsonl (по одной JSON-записи в строке);
 *   • по желанию отправляет уведомление в Telegram и/или на вебхук.
 *
 * Запуск: npm start   (порт и хост — через PORT и HOST)
 */

import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_PUBLIC_DIR = path.join(__dirname, 'docs');
export const DEFAULT_LEADS_FILE = path.join(__dirname, 'data', 'leads.jsonl');

const SERVICE_LABELS = Object.freeze({
  consultation: 'Нужна консультация',
  leak: 'Устранение протечек и засоров',
  pipes: 'Замена и разводка труб',
  fixtures: 'Установка сантехники',
  boiler: 'Водонагреватели и котлы',
  heating: 'Отопление и полотенцесушители',
  emergency: 'Аварийный выезд 24/7',
  diagnostics: 'Диагностика и поиск неисправностей',
  wiring: 'Замена и разводка проводки',
  sockets: 'Розетки, выключатели, свет',
  panel: 'Сборка и ремонт электрощитов',
  appliances: 'Подключение бытовой техники',
  turnkey: 'Электрика под ключ',
});

const MAX_BODY_BYTES = 32 * 1024;
const DEFAULT_RATE_LIMIT = Object.freeze({ windowMs: 10 * 60 * 1000, max: 10 });

const MIME_TYPES = Object.freeze({
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
});

const CSP_HEADER = [
  "default-src 'self'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "img-src 'self' data:",
  "font-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "script-src 'self' 'unsafe-inline'",
  "connect-src 'self'",
].join('; ');

function applySecurityHeaders(res) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('Content-Security-Policy', CSP_HEADER);
}

function httpError(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    ...extraHeaders,
  });
  res.end(body);
}

function sendText(res, statusCode, text) {
  res.writeHead(statusCode, {
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
  });
  res.end(text);
}

function cleanText(value, maxLength, { multiline = false } = {}) {
  if (typeof value !== 'string') return '';
  const control = multiline ? /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g : /[\u0000-\u001F\u007F]/g;
  return value
    .replace(/\r\n?/g, '\n')
    .replace(control, ' ')
    .replace(/[ \t]+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

function normalizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');

  if (digits.length === 11 && digits.startsWith('8')) digits = `7${digits.slice(1)}`;

  if (digits.length === 11 && digits.startsWith('7')) {
    return `+7 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7, 9)}-${digits.slice(9, 11)}`;
  }

  return `+${digits}`;
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let settled = false;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };

    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        fail(httpError(413, 'Слишком большой объём данных.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;

      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
          throw new Error('Expected a JSON object');
        }
        resolve(parsed);
      } catch {
        reject(httpError(400, 'Некорректный JSON в теле запроса.'));
      }
    });

    req.on('error', () => {
      fail(httpError(400, 'Не удалось прочитать тело запроса.'));
    });
  });
}

/**
 * Создаёт HTTP-сервер. Экспортируется, чтобы тесты могли поднять его на порту 0.
 *
 * @param {object} [options]
 * @param {string} [options.publicDir]      папка со статикой
 * @param {string} [options.leadsFile]      файл для заявок (JSONL)
 * @param {{windowMs?: number, max?: number}} [options.rateLimit]
 * @param {boolean} [options.trustProxy]    читать IP из X-Forwarded-For (за Nginx)
 * @param {string} [options.webhookUrl]     куда дублировать заявку
 * @param {string} [options.telegramBotToken]
 * @param {string} [options.telegramChatId]
 * @param {Console} [options.logger]
 */
export function createAppServer(options = {}) {
  const publicDir = path.resolve(options.publicDir || DEFAULT_PUBLIC_DIR);
  const leadsFile = path.resolve(options.leadsFile || process.env.LEADS_FILE || DEFAULT_LEADS_FILE);
  const logger = options.logger || console;
  const trustProxy = options.trustProxy ?? process.env.TRUST_PROXY === '1';
  const rateLimit = {
    windowMs: Math.max(1000, Number(options.rateLimit?.windowMs) || DEFAULT_RATE_LIMIT.windowMs),
    max: Math.max(1, Number(options.rateLimit?.max) || DEFAULT_RATE_LIMIT.max),
  };

  const webhookUrl = options.webhookUrl ?? process.env.LEAD_WEBHOOK_URL ?? '';
  const telegramBotToken = options.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? '';
  const telegramChatId = options.telegramChatId ?? process.env.TELEGRAM_CHAT_ID ?? '';
  const notificationsEnabled = Boolean(
    webhookUrl || (telegramBotToken && telegramChatId)
  );

  /** @type {Map<string, {count: number, resetAt: number}>} */
  const rateBuckets = new Map();

  function getClientIp(req) {
    if (trustProxy) {
      const forwarded = req.headers['x-forwarded-for'];
      if (typeof forwarded === 'string' && forwarded) {
        return forwarded.split(',')[0].trim() || 'unknown';
      }
    }
    return req.socket.remoteAddress || 'unknown';
  }

  function registerSubmission(ip) {
    const now = Date.now();

    if (rateBuckets.size > 1000) {
      for (const [key, bucket] of rateBuckets) {
        if (bucket.resetAt <= now) rateBuckets.delete(key);
      }
    }

    const current = rateBuckets.get(ip);

    if (!current || current.resetAt <= now) {
      rateBuckets.set(ip, { count: 1, resetAt: now + rateLimit.windowMs });
      return { allowed: true };
    }

    if (current.count >= rateLimit.max) {
      return {
        allowed: false,
        retryAfterSeconds: Math.max(1, Math.ceil((current.resetAt - now) / 1000)),
      };
    }

    current.count += 1;
    return { allowed: true };
  }

  async function notifyChannels(record) {
    if (!notificationsEnabled) return;

    const tasks = [];
    const timeout = AbortSignal.timeout(5000);

    if (webhookUrl) {
      tasks.push(
        fetch(webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ event: 'lead.created', lead: record }),
          signal: timeout,
        })
          .then(async (response) => {
            if (!response.ok) throw new Error(`Webhook HTTP ${response.status}`);
          })
          .catch(() => {
            logger.warn(`Уведомление по заявке ${record.id} не доставлено на вебхук.`);
          })
      );
    }

    if (telegramBotToken && telegramChatId) {
      const text = [
        'Новая заявка с сайта «Ток и Труба»',
        '',
        `Номер: ${record.id}`,
        `Имя: ${record.name}`,
        `Телефон: ${record.phone}`,
        `Услуга: ${record.serviceLabel}`,
        record.comment ? `Комментарий: ${record.comment}` : '',
        record.details ? `Расчёт: ${record.details}` : '',
      ]
        .filter((line) => line !== '')
        .join('\n');

      tasks.push(
        fetch(`https://api.telegram.org/bot${telegramBotToken}/sendMessage`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            chat_id: telegramChatId,
            text,
            disable_web_page_preview: true,
          }),
          signal: timeout,
        })
          .then(async (response) => {
            if (!response.ok) throw new Error(`Telegram HTTP ${response.status}`);
          })
          .catch(() => {
            logger.warn(`Уведомление по заявке ${record.id} не доставлено в Telegram.`);
          })
      );
    }

    await Promise.allSettled(tasks);
  }

  async function handleLead(req, res) {
    const contentType = String(req.headers['content-type'] || '')
      .split(';')[0]
      .trim()
      .toLowerCase();

    if (contentType !== 'application/json') {
      throw httpError(415, 'Ожидается Content-Type: application/json.');
    }

    const payload = await readJsonBody(req);

    // Скрытое поле-ловушка: человек его не видит и не заполняет.
    // Боту отвечаем «успехом», но заявку не сохраняем.
    if (typeof payload.company === 'string' && payload.company.trim() !== '') {
      sendJson(res, 201, {
        ok: true,
        id: `TT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
          .randomBytes(2)
          .toString('hex')
          .toUpperCase()}`,
      });
      return;
    }

    if (payload.consent !== true) {
      throw httpError(400, 'Необходимо согласие на обработку персональных данных.');
    }

    const name = cleanText(payload.name, 80);
    if (name.length < 2) {
      throw httpError(400, 'Укажите имя (не короче 2 символов).');
    }

    const rawPhone = cleanText(String(payload.phone || ''), 32);
    const phoneDigits = rawPhone.replace(/\D/g, '');
    if (phoneDigits.length < 10 || phoneDigits.length > 15) {
      throw httpError(400, 'Укажите корректный номер телефона.');
    }

    const service = cleanText(payload.service, 32) || 'consultation';
    if (!Object.prototype.hasOwnProperty.call(SERVICE_LABELS, service)) {
      throw httpError(400, 'Неизвестная услуга.');
    }

    const comment = cleanText(payload.comment, 1000, { multiline: true });
    const details = cleanText(payload.details, 600, { multiline: true });
    const source = cleanText(payload.source, 80) || 'site';
    const phone = normalizePhone(rawPhone);

    const ip = getClientIp(req);
    const limit = registerSubmission(ip);
    if (!limit.allowed) {
      throw Object.assign(httpError(429, 'Слишком много заявок. Попробуйте позже.'), {
        retryAfterSeconds: limit.retryAfterSeconds,
      });
    }

    const id = `TT-${new Date().toISOString().slice(2, 10).replace(/-/g, '')}-${crypto
      .randomBytes(2)
      .toString('hex')
      .toUpperCase()}`;

    const record = {
      id,
      createdAt: new Date().toISOString(),
      name,
      phone,
      service,
      serviceLabel: SERVICE_LABELS[service],
      comment,
      details,
      source,
      consent: true,
    };

    await fsp.mkdir(path.dirname(leadsFile), { recursive: true });
    await fsp.appendFile(leadsFile, `${JSON.stringify(record)}\n`, 'utf8');

    sendJson(res, 201, { ok: true, id });

    // Уведомления отправляем после ответа, чтобы не задерживать пользователя.
    // В логах — только факт сохранения, без персональных данных.
    logger.info(`Заявка ${id} сохранена.`);
    void notifyChannels(record).catch(() => {
      logger.warn(`Не удалось обработать уведомления по заявке ${id}.`);
    });
  }

  async function serveStatic(req, res, pathname) {
    let relative;
    try {
      relative = decodeURIComponent(pathname);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }

    if (relative.includes('\0')) {
      sendText(res, 400, 'Bad Request');
      return;
    }

    if (relative === '/') relative = '/index.html';
    if (relative.endsWith('/')) relative += 'index.html';

    const filePath = path.resolve(publicDir, `.${path.sep}${relative.replace(/^\/+/, '')}`);
    const publicPrefix = publicDir.endsWith(path.sep) ? publicDir : `${publicDir}${path.sep}`;

    if (filePath !== publicDir && !filePath.startsWith(publicPrefix)) {
      sendText(res, 403, 'Forbidden');
      return;
    }

    let stat;
    try {
      stat = await fsp.stat(filePath);
    } catch {
      stat = null;
    }

    if (!stat || !stat.isFile()) {
      const ext = path.extname(pathname).toLowerCase();
      const acceptsHtml = String(req.headers.accept || '').includes('text/html');

      if (acceptsHtml || !ext) {
        const notFoundPage = path.join(publicDir, '404.html');
        try {
          const pageStat = await fsp.stat(notFoundPage);
          if (pageStat.isFile()) {
            await sendFile(req, res, notFoundPage, pageStat, 404, 'no-store');
            return;
          }
        } catch {
          // отдадим обычный текстовый ответ
        }
      }

      sendText(res, 404, 'Not Found');
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    const cacheControl = ext === '.html' ? 'no-cache' : 'public, max-age=300';
    await sendFile(req, res, filePath, stat, 200, cacheControl);
  }

  async function sendFile(req, res, filePath, stat, statusCode, cacheControl) {
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const etag = `W/"${stat.size}-${Math.floor(stat.mtimeMs)}"`;

    if (statusCode === 200 && req.headers['if-none-match'] === etag) {
      res.writeHead(304, { ETag: etag, 'Cache-Control': cacheControl });
      res.end();
      return;
    }

    res.writeHead(statusCode, {
      'Content-Type': contentType,
      'Content-Length': stat.size,
      'Cache-Control': cacheControl,
      ETag: etag,
    });

    if (req.method === 'HEAD') {
      res.end();
      return;
    }

    const stream = fs.createReadStream(filePath);
    stream.on('error', () => {
      if (!res.headersSent) {
        sendText(res, 500, 'Internal Server Error');
      } else {
        res.destroy();
      }
    });
    stream.pipe(res);
  }

  const server = http.createServer(async (req, res) => {
    applySecurityHeaders(res);

    const method = req.method || 'GET';
    let url;

    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendText(res, 400, 'Bad Request');
      return;
    }

    try {
      if (url.pathname === '/api/health') {
        if (method !== 'GET' && method !== 'HEAD') {
          res.setHeader('Allow', 'GET, HEAD');
          sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
          return;
        }
        sendJson(res, 200, { ok: true, service: 'tok-i-truba' });
        return;
      }

      if (url.pathname === '/api/lead') {
        if (method !== 'POST') {
          res.setHeader('Allow', 'POST');
          sendJson(res, 405, { ok: false, error: 'Method Not Allowed' });
          return;
        }
        await handleLead(req, res);
        return;
      }

      if (method !== 'GET' && method !== 'HEAD') {
        res.setHeader('Allow', 'GET, HEAD');
        sendText(res, 405, 'Method Not Allowed');
        return;
      }

      await serveStatic(req, res, url.pathname);
    } catch (error) {
      const statusCode = Number(error?.statusCode) || 500;
      const isServerError = statusCode >= 500;

      if (isServerError) logger.error('Ошибка обработки запроса:', error);

      if (res.headersSent) {
        res.destroy();
        return;
      }

      if (url.pathname === '/api/lead' || url.pathname === '/api/health') {
        const headers = {};
        if (statusCode === 429 && error.retryAfterSeconds) {
          headers['Retry-After'] = String(error.retryAfterSeconds);
        }
        sendJson(
          res,
          statusCode,
          {
            ok: false,
            error: isServerError ? 'Внутренняя ошибка сервера.' : error.message,
          },
          headers
        );
      } else {
        sendText(res, statusCode, isServerError ? 'Internal Server Error' : error.message);
      }
    }
  });

  return server;
}

const isMain =
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (isMain) {
  const port = Number(process.env.PORT) || 3000;
  const host = process.env.HOST || '127.0.0.1';
  const server = createAppServer();

  server.on('error', (error) => {
    if (error && error.code === 'EADDRINUSE') {
      console.error(`Порт ${port} уже занят. Запустите с другим портом, например: PORT=3001 npm start`);
    } else {
      console.error('Не удалось запустить сервер:', error);
    }
    process.exitCode = 1;
  });

  server.listen(port, host, () => {
    const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log(`Сервер «Ток и Труба» запущен: http://${shownHost}:${port}`);
    console.log(`Заявки сохраняются в: ${DEFAULT_LEADS_FILE}`);
    console.log('Остановить сервер: Ctrl+C');
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  };

  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
