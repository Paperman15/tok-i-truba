import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

import { createAppServer } from '../server.mjs';

const validLead = {
  name: 'Иван',
  phone: '+7 (999) 123-45-67',
  service: 'leak',
  comment: 'Течёт смеситель на кухне',
  details: 'Расчёт с сайта: 1 500 – 1 800 ₽',
  consent: true,
  company: '',
  source: 'Сайт Ток и Труба',
};

async function startServer(options = {}) {
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'tok-i-truba-test-'));
  const leadsFile = path.join(tmpDir, 'leads.jsonl');
  const logs = [];
  const logger = {
    info: (message) => logs.push(['info', message]),
    warn: (message) => logs.push(['warn', message]),
    error: (...args) => logs.push(['error', ...args]),
  };

  const server = createAppServer({
    leadsFile,
    rateLimit: { max: 100, windowMs: 60_000 },
    webhookUrl: '',
    telegramBotToken: '',
    telegramChatId: '',
    logger,
    ...options,
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const { port } = server.address();

  return {
    server,
    baseUrl: `http://127.0.0.1:${port}`,
    leadsFile,
    tmpDir,
    logs,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      await fs.rm(tmpDir, { recursive: true, force: true });
    },
  };
}

function postJson(baseUrl, body, headers = {}) {
  return fetch(`${baseUrl}/api/lead`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

async function readLeads(leadsFile) {
  try {
    const raw = await fs.readFile(leadsFile, 'utf8');
    return raw
      .split('\n')
      .filter(Boolean)
      .map((line) => JSON.parse(line));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

test('раздаёт главную страницу с заголовками безопасности', async () => {
  const app = await startServer();
  try {
    const response = await fetch(`${app.baseUrl}/`);
    const html = await response.text();

    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/html/);
    assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(response.headers.get('x-frame-options'), 'DENY');
    assert.match(response.headers.get('content-security-policy'), /default-src 'self'/);
    assert.match(html, /Ток и Труба/);
    assert.match(html, /id="calculator"/);
  } finally {
    await app.close();
  }
});

test('отдаёт статику с правильными типами и поддерживает ETag', async () => {
  const app = await startServer();
  try {
    const css = await fetch(`${app.baseUrl}/css/styles.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get('content-type'), /^text\/css/);
    assert.ok(css.headers.get('etag'));

    const js = await fetch(`${app.baseUrl}/js/main.js`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get('content-type'), /^text\/javascript/);

    const etag = css.headers.get('etag');
    const revalidated = await fetch(`${app.baseUrl}/css/styles.css`, {
      headers: { 'If-None-Match': etag },
    });
    assert.equal(revalidated.status, 304);

    const head = await fetch(`${app.baseUrl}/`, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), '');
  } finally {
    await app.close();
  }
});

test('возвращает 404-страницу для несуществующих адресов', async () => {
  const app = await startServer();
  try {
    const page = await fetch(`${app.baseUrl}/no-such-page`, {
      headers: { Accept: 'text/html' },
    });
    const html = await page.text();
    assert.equal(page.status, 404);
    assert.match(page.headers.get('content-type'), /^text\/html/);
    assert.match(html, /протекло/);
    assert.match(html, /<style>/);
    assert.doesNotMatch(html, /rel="stylesheet"/);

    const nestedPage = await fetch(`${app.baseUrl}/catalog/nonexistent/page`, {
      headers: { Accept: 'text/html' },
    });
    const nestedHtml = await nestedPage.text();
    assert.equal(nestedPage.status, 404);
    assert.match(nestedHtml, /<style>/);

    const asset = await fetch(`${app.baseUrl}/assets/missing.png`);
    assert.equal(asset.status, 404);
    assert.match(asset.headers.get('content-type'), /^text\/plain/);

    const icon = await fetch(`${app.baseUrl}/assets/icon-192.png`);
    assert.equal(icon.status, 200);
    assert.equal(icon.headers.get('content-type'), 'image/png');
  } finally {
    await app.close();
  }
});

test('не отдаёт файлы вне docs и блокирует обход пути', async () => {
  const app = await startServer();
  try {
    for (const requestPath of ['/server.mjs', '/package.json', '/data/leads.jsonl']) {
      const response = await fetch(`${app.baseUrl}${requestPath}`);
      assert.equal(response.status, 404, requestPath);
    }

    const rawResponse = await new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: '127.0.0.1',
          port: app.server.address().port,
          path: '/%2e%2e%2fserver.mjs',
          method: 'GET',
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => {
            body += chunk;
          });
          res.on('end', () => resolve({ status: res.statusCode, body }));
        }
      );
      req.on('error', reject);
      req.end();
    });

    assert.notEqual(rawResponse.status, 200);
    assert.doesNotMatch(rawResponse.body, /createAppServer/);
  } finally {
    await app.close();
  }
});

test('health-check отвечает', async () => {
  const app = await startServer();
  try {
    const response = await fetch(`${app.baseUrl}/api/health`);
    const body = await response.json();
    assert.equal(response.status, 200);
    assert.equal(body.ok, true);
  } finally {
    await app.close();
  }
});

test('принимает корректную заявку и сохраняет её в JSONL', async () => {
  const app = await startServer();
  try {
    const response = await postJson(app.baseUrl, validLead);
    const body = await response.json();

    assert.equal(response.status, 201);
    assert.equal(body.ok, true);
    assert.match(body.id, /^TT-\d{6}-[A-F0-9]{4}$/);
    assert.equal(response.headers.get('cache-control'), 'no-store');

    const leads = await readLeads(app.leadsFile);
    assert.equal(leads.length, 1);
    assert.equal(leads[0].id, body.id);
    assert.equal(leads[0].name, 'Иван');
    assert.equal(leads[0].phone, '+7 (999) 123-45-67');
    assert.equal(leads[0].service, 'leak');
    assert.equal(leads[0].serviceLabel, 'Устранение протечек и засоров');
    assert.equal(leads[0].comment, 'Течёт смеситель на кухне');
    assert.equal(leads[0].consent, true);
    assert.equal(leads[0].company, undefined);
    assert.ok(leads[0].createdAt);
    assert.ok(app.logs.some(([level, message]) => level === 'info' && message.includes(body.id)));
  } finally {
    await app.close();
  }
});

test('отклоняет некорректные заявки и ничего не сохраняет', async () => {
  const app = await startServer();
  try {
    const invalidCases = [
      { ...validLead, name: ' ' },
      { ...validLead, name: 'А' },
      { ...validLead, phone: '12345' },
      { ...validLead, service: 'hack' },
      { ...validLead, consent: false },
      { ...validLead, consent: 'true' },
    ];

    for (const invalid of invalidCases) {
      const response = await postJson(app.baseUrl, invalid);
      const body = await response.json();
      assert.equal(response.status, 400, JSON.stringify(invalid));
      assert.equal(body.ok, false);
      assert.equal(typeof body.error, 'string');
    }

    assert.deepEqual(await readLeads(app.leadsFile), []);
  } finally {
    await app.close();
  }
});

test('проверяет Content-Type, JSON и размер тела', async () => {
  const app = await startServer();
  try {
    const wrongType = await fetch(`${app.baseUrl}/api/lead`, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify(validLead),
    });
    assert.equal(wrongType.status, 415);

    const malformed = await postJson(app.baseUrl, '{"name":');
    assert.equal(malformed.status, 400);

    const huge = await postJson(app.baseUrl, {
      ...validLead,
      comment: 'а'.repeat(40_000),
    });
    assert.equal(huge.status, 413);

    const notObject = await postJson(app.baseUrl, '[]');
    assert.equal(notObject.status, 400);

    assert.deepEqual(await readLeads(app.leadsFile), []);
  } finally {
    await app.close();
  }
});

test('ловушка для ботов: отвечает успехом, но не сохраняет заявку', async () => {
  const app = await startServer();
  try {
    const response = await postJson(app.baseUrl, { ...validLead, company: 'ООО Спам' });
    const body = await response.json();
    assert.equal(response.status, 201);
    assert.equal(body.ok, true);
    assert.deepEqual(await readLeads(app.leadsFile), []);
  } finally {
    await app.close();
  }
});

test('ограничивает частоту заявок с одного IP', async () => {
  const app = await startServer({ rateLimit: { max: 2, windowMs: 60_000 } });
  try {
    assert.equal((await postJson(app.baseUrl, validLead)).status, 201);
    assert.equal((await postJson(app.baseUrl, validLead)).status, 201);

    const limited = await postJson(app.baseUrl, validLead);
    const body = await limited.json();
    assert.equal(limited.status, 429);
    assert.equal(body.ok, false);
    assert.ok(limited.headers.get('retry-after'));
    assert.match(body.error, /Слишком много/);

    const leads = await readLeads(app.leadsFile);
    assert.equal(leads.length, 2);
  } finally {
    await app.close();
  }
});

test('отправляет уведомление на вебхук после сохранения заявки', async () => {
  const received = [];

  const webhookServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      received.push(JSON.parse(raw));
      res.writeHead(204);
      res.end();
    });
  });

  await new Promise((resolve) => webhookServer.listen(0, '127.0.0.1', resolve));
  const webhookUrl = `http://127.0.0.1:${webhookServer.address().port}/hook`;
  const app = await startServer({ webhookUrl });

  try {
    const response = await postJson(app.baseUrl, validLead);
    const body = await response.json();
    assert.equal(response.status, 201);

    const deadline = Date.now() + 2000;
    while (received.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 20));
    }

    assert.equal(received.length, 1);
    assert.equal(received[0].event, 'lead.created');
    assert.equal(received[0].lead.id, body.id);
    assert.equal(received[0].lead.phone, '+7 (999) 123-45-67');
    assert.equal(received[0].lead.company, undefined);
  } finally {
    await app.close();
    await new Promise((resolve) => webhookServer.close(resolve));
  }
});

test('возвращает 405 для неподдерживаемых методов', async () => {
  const app = await startServer();
  try {
    const response = await fetch(`${app.baseUrl}/api/lead`, { method: 'GET' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'POST');

    const page = await fetch(`${app.baseUrl}/index.html`, { method: 'POST' });
    assert.equal(page.status, 405);
    assert.equal(page.headers.get('allow'), 'GET, HEAD');
  } finally {
    await app.close();
  }
});
