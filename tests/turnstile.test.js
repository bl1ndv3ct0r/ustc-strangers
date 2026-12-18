'use strict';

/*
 * Turnstile hook tests. The network call to Cloudflare is stubbed with a fake
 * global.fetch; no real Turnstile keys or internet access are needed.
 * Env is set BEFORE requiring the server (separate process per test file).
 */

process.env.NODE_ENV = 'test';
process.env.TURNSTILE_SITE_KEY = 'test-site-key';
process.env.TURNSTILE_SECRET_KEY = 'test-secret-key';
process.env.ADMIN_TOKEN = '';
process.env.CLIENT_ORIGINS = '';

const http = require('node:http');
const test = require('node:test');
const assert = require('node:assert/strict');
const { createTestClient, delay } = require('./helpers/socket-client');
const { start, stop, server } = require('../server/index');

const VALID_TOKEN = 'valid-token-1234567890';
const originalFetch = global.fetch;
let port = 0;
let baseUrl = '';
let fetchCalls = [];

function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: '127.0.0.1', port, path, method: options.method || 'GET', headers: options.headers || {} },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
      }
    );
    req.on('error', reject);
    req.end();
  });
}

test.before(async () => {
  global.fetch = async (url, options = {}) => {
    if (String(url).includes('challenges.cloudflare.com/turnstile/v0/siteverify')) {
      fetchCalls.push({ url: String(url), options });
      const token = options.body && typeof options.body.get === 'function' ? options.body.get('response') : null;
      const secret = options.body && typeof options.body.get === 'function' ? options.body.get('secret') : null;
      return {
        ok: true,
        json: async () => ({ success: token === VALID_TOKEN && secret === 'test-secret-key' })
      };
    }
    return originalFetch(url, options);
  };

  await start(0);
  port = server.address().port;
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await stop();
  global.fetch = originalFetch;
});

test('public config exposes Turnstile being enabled and the admin endpoint is disabled without a token', async () => {
  const configRes = await request('/api/config');
  assert.equal(configRes.status, 200);
  const publicConfig = JSON.parse(configRes.body);
  assert.equal(publicConfig.turnstileEnabled, true);
  assert.equal(publicConfig.turnstileSiteKey, 'test-site-key');
  assert.equal(JSON.stringify(publicConfig).includes('test-secret-key'), false);

  const admin = await request('/api/admin/reports', { headers: { Authorization: 'Bearer anything' } });
  assert.equal(admin.status, 404);
});

test('queue:join requires a valid Turnstile token once per socket', async () => {
  fetchCalls = [];
  const client = createTestClient(baseUrl);
  try {
    await client.connect();

    // 1) Invalid token -> Cloudflare stub says no -> TURNSTILE_FAILED, not queued.
    client.join('any', 'none', { turnstileToken: 'invalid-token-123456' });
    const failed = await client.waitFor('app:error');
    assert.equal(failed.code, 'TURNSTILE_FAILED');
    assert.equal(fetchCalls.length, 1);
    assert.equal(fetchCalls[0].options.body.get('secret'), 'test-secret-key');
    assert.equal(fetchCalls[0].options.body.get('response'), 'invalid-token-123456');

    // 2) Valid token -> verified, joins the queue.
    client.join('any', 'none', { turnstileToken: VALID_TOKEN });
    const waiting = await client.waitFor('queue:waiting');
    assert.equal(waiting.reason, 'initial');
    assert.equal(fetchCalls.length, 2);

    client.socket.emit('queue:leave');
    await client.waitFor('queue:left');

    // 3) The same socket is already verified: requeueing needs no new token and
    //    does not call Cloudflare again.
    client.join('any', 'none');
    const waitingAgain = await client.waitFor('queue:waiting');
    assert.equal(waitingAgain.reason, 'initial');
    assert.equal(fetchCalls.length, 2, 'verification happens once per socket');

    client.socket.emit('queue:leave');
    await client.waitFor('queue:left');
  } finally {
    client.close();
    await delay(30);
  }
});

test('missing or too-short tokens are rejected without calling Cloudflare; a new socket must verify again', async () => {
  fetchCalls = [];
  const first = createTestClient(baseUrl);
  const second = createTestClient(baseUrl);
  try {
    await first.connect();
    first.join('any', 'none');
    const missing = await first.waitFor('app:error');
    assert.equal(missing.code, 'TURNSTILE_FAILED');

    first.join('any', 'none', { turnstileToken: 'short' });
    const tooShort = await first.waitFor('app:error');
    assert.equal(tooShort.code, 'TURNSTILE_FAILED');
    assert.equal(fetchCalls.length, 0, 'missing/short tokens fail before any network call');

    first.join('any', 'none', { turnstileToken: VALID_TOKEN });
    await first.waitFor('queue:waiting');
    first.socket.emit('queue:leave');
    await first.waitFor('queue:left');

    // A separate connection starts unverified.
    await second.connect();
    second.join('any', 'none', { turnstileToken: VALID_TOKEN });
    await second.waitFor('queue:waiting');
    second.socket.emit('queue:leave');
    await second.waitFor('queue:left');
  } finally {
    first.close();
    second.close();
    await delay(30);
  }
});
