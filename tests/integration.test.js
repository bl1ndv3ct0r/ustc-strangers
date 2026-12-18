'use strict';

/*
 * End-to-end tests for the HTTP API and Socket.IO flows.
 *
 * Env must be set BEFORE requiring the server because config is read at load
 * time. `node --test` runs each test file in its own process, so this does not
 * leak into other test files.
 */

process.env.NODE_ENV = 'test';
process.env.ADMIN_TOKEN = 'test-admin-token-0123456789';
process.env.MUTE_MS = '1000';
process.env.REPORT_TTL_MS = '60000';
process.env.HISTORY_LIMIT = '10';
process.env.CLIENT_ORIGINS = '';
delete process.env.TURNSTILE_SITE_KEY;
delete process.env.TURNSTILE_SECRET_KEY;

const http = require('node:http');
const test = require('node:test');
const assert = require('node:assert/strict');
const { io: ioClient } = require('socket.io-client');
const { createTestClient, delay } = require('./helpers/socket-client');
const { start, stop, server, matchmaker, reportStore, config } = require('../server/index');

let port = 0;
let baseUrl = '';

function request(path, options = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: '127.0.0.1',
        port,
        path,
        method: options.method || 'GET',
        headers: options.headers || {}
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString('utf8')
          });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function connectAll(...clients) {
  for (const client of clients) {
    await client.connect();
  }
}

test.before(async () => {
  await start(0);
  const address = server.address();
  port = address.port;
  baseUrl = `http://127.0.0.1:${port}`;
});

test.after(async () => {
  await stop();
});

test('HTTP: static frontend, config, health, security headers and CORS', async () => {
  const home = await request('/');
  assert.equal(home.status, 200);
  assert.match(home.headers['content-type'], /text\/html/);
  assert.match(home.body, /USTC Strangers/);
  assert.match(home.headers['content-security-policy'], /default-src 'self'/);
  assert.equal(home.headers['x-powered-by'], undefined);
  assert.equal(home.headers['x-content-type-options'], 'nosniff');
  assert.equal(home.headers['cache-control'], 'no-cache');

  for (const asset of ['/styles.css', '/app.js', '/config.js', '/favicon.svg', '/assets/ustc-logo.png', '/vendor/socket.io.min.js']) {
    const response = await request(asset);
    assert.equal(response.status, 200, `${asset} should be served`);
    assert.ok(response.body.length > 100, `${asset} should not be empty`);
  }

  const health = await request('/healthz');
  assert.equal(health.status, 200);
  const healthJson = JSON.parse(health.body);
  assert.equal(healthJson.ok, true);
  assert.equal(typeof healthJson.uptimeSeconds, 'number');

  const configRes = await request('/api/config');
  assert.equal(configRes.status, 200);
  assert.equal(configRes.headers['cache-control'], 'no-store');
  const publicConfig = JSON.parse(configRes.body);
  assert.equal(publicConfig.turnstileEnabled, false);
  assert.equal(publicConfig.turnstileSiteKey, null);
  assert.equal(publicConfig.maxMessageLength, 500);
  assert.equal(publicConfig.strikeLimit, 3);
  assert.equal(publicConfig.historyLimit, 10);
  assert.equal(publicConfig.reportTtlMs, 60000);
  assert.equal('departments' in publicConfig, false);
  assert.equal('ownDepartments' in publicConfig, false);
  assert.equal(JSON.stringify(publicConfig).includes('ADMIN_TOKEN'), false);
  assert.equal(JSON.stringify(publicConfig).includes('test-admin-token'), false);

  // No secrets or database paths are exposed.
  const missing = await request('/api/does-not-exist');
  assert.equal(missing.status, 404);
  assert.equal(JSON.parse(missing.body).error, 'Not found.');

  // CORS: hostile origins are rejected, localhost dev origins are allowed.
  const evilApi = await request('/api/config', { headers: { Origin: 'https://evil.example' } });
  assert.equal(evilApi.status, 403);
  assert.equal(evilApi.headers['access-control-allow-origin'], undefined);

  const localApi = await request('/api/config', { headers: { Origin: 'http://localhost:5173' } });
  assert.equal(localApi.status, 200);
  assert.equal(localApi.headers['access-control-allow-origin'], 'http://localhost:5173');
  assert.match(localApi.headers.vary, /Origin/i);

  const preflight = await request('/api/config', {
    method: 'OPTIONS',
    headers: { Origin: 'http://localhost:5173', 'Access-Control-Request-Method': 'GET' }
  });
  assert.equal(preflight.status, 204);
});

test('HTTP: admin reports require the bearer token and never exist without it', async () => {
  const noToken = await request('/api/admin/reports');
  assert.equal(noToken.status, 401);

  const wrongToken = await request('/api/admin/reports', { headers: { Authorization: 'Bearer nope' } });
  assert.equal(wrongToken.status, 401);

  const bearer = await request('/api/admin/reports', {
    headers: { Authorization: `Bearer ${config.adminToken}`, Origin: 'https://evil.example' }
  });
  assert.equal(bearer.status, 403, 'CORS must also guard the admin endpoint');

  const ok = await request('/api/admin/reports', { headers: { Authorization: `Bearer ${config.adminToken}` } });
  assert.equal(ok.status, 200);
  const body = JSON.parse(ok.body);
  assert.equal(body.count, 0);
  assert.deepEqual(body.reports, []);
  assert.equal(body.ttlMs, 60000);

  const headerAuth = await request('/api/admin/reports', { headers: { 'X-Admin-Token': config.adminToken } });
  assert.equal(headerAuth.status, 200);
});

test('Socket.IO: disallowed origins are rejected before connecting', async () => {
  const evil = ioClient(baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 3000,
    extraHeaders: { Origin: 'https://evil.example' }
  });

  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Expected origin rejection')), 3000);
    evil.once('connect', () => {
      clearTimeout(timer);
      evil.disconnect();
      reject(new Error('Socket connected from a disallowed origin'));
    });
    evil.once('connect_error', () => {
      clearTimeout(timer);
      evil.disconnect();
      resolve();
    });
  });

  // A localhost dev origin is allowed outside production.
  const local = ioClient(baseUrl, {
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 3000,
    extraHeaders: { Origin: 'http://localhost:5173' }
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('Localhost origin should connect')), 3000);
    local.once('connect', () => {
      clearTimeout(timer);
      local.disconnect();
      resolve();
    });
    local.once('connect_error', (error) => {
      clearTimeout(timer);
      local.disconnect();
      reject(error);
    });
  });
});

test('Matching is plain FIFO with no department filter; messages are forwarded only after moderation', async () => {
  reportStore.clear();
  const a = createTestClient(baseUrl);
  const b = createTestClient(baseUrl);
  try {
    await connectAll(a, b);

    a.join();
    const waitingA = await a.waitFor('queue:waiting');
    assert.equal(waitingA.reason, 'initial');
    assert.equal(waitingA.position, 1);
    assert.equal(waitingA.preferDept, undefined);
    assert.equal(waitingA.ownDept, undefined);

    // Even if an old client still sends department fields, they are ignored:
    // any two waiting users are paired immediately.
    b.join({ preferDept: 'cse', ownDept: 'none' });
    const [matchA, matchB] = await Promise.all([a.waitFor('match:found'), b.waitFor('match:found')]);
    assert.deepEqual(Object.keys(matchA), ['startedAt']);
    assert.deepEqual(Object.keys(matchB), ['startedAt']);
    assert.match(matchA.startedAt, /^\d{4}-\d{2}-\d{2}T/);
    assert.equal(matchmaker.getStats().activeRooms, 1);

    // XSS-looking text is delivered as plain text (the client renders with textContent).
    const markB = b.mark();
    a.socket.emit('chat:message', { text: '  hello   <img src=x onerror=alert(1)>  ' });
    const [echoA, echoB] = await Promise.all([a.waitFor('chat:message'), b.waitFor('chat:message')]);
    assert.equal(echoA.from, 'you');
    assert.equal(echoB.from, 'stranger');
    assert.equal(echoA.text, 'hello <img src=x onerror=alert(1)>');
    assert.equal(echoB.text, echoA.text);
    assert.equal(echoA.id, echoB.id);
    assert.ok(echoA.at);

    // Strike 1: phone number is blocked and never reaches the stranger.
    const markB2 = b.mark();
    const markA2 = a.mark();
    a.socket.emit('chat:message', { text: 'call me 01712345678' });
    const blocked1 = await a.waitFor('chat:blocked');
    assert.equal(blocked1.code, 'PHONE');
    assert.equal(blocked1.strikes, 1);
    assert.equal(blocked1.remaining, 2);
    assert.equal(blocked1.muted, false);
    assert.equal(typeof blocked1.message, 'string');

    // Strike 2: link / social contact.
    a.socket.emit('chat:message', { text: 'add me fb.com/someone' });
    const blocked2 = await a.waitFor('chat:blocked');
    assert.equal(blocked2.code, 'LINK');
    assert.equal(blocked2.strikes, 2);
    assert.equal(blocked2.remaining, 1);
    assert.equal(blocked2.muted, false);

    await delay(60);
    assert.deepEqual(b.eventsAfter(markB2, 'chat:message'), []);
    assert.deepEqual(a.eventsAfter(markA2, 'chat:message'), []);

    // Strike 3: temporary mute, room is torn down and the partner is requeued.
    b.socket.emit('chat:message', { text: 'before mute' });
    await b.waitFor('chat:message', (m) => m.from === 'you');
    await a.waitFor('chat:message', (m) => m.from === 'stranger');

    a.socket.emit('chat:message', { text: 'fuck this' });
    const blocked3 = await a.waitFor('chat:blocked');
    assert.equal(blocked3.code, 'PROFANITY');
    assert.equal(blocked3.strikes, 3);
    assert.equal(blocked3.remaining, 0);
    assert.equal(blocked3.muted, true);

    const [muted, requeuedB] = await Promise.all([
      a.waitFor('moderation:muted'),
      b.waitFor('queue:waiting')
    ]);
    assert.match(muted.message, /muted/i);
    assert.ok(muted.retryAfterMs > 0 && muted.retryAfterMs <= 1000);
    assert.ok(muted.mutedUntil > Date.now());
    assert.equal(requeuedB.reason, 'partner_left');
    assert.match(requeuedB.notice, /left/i);
    assert.equal(requeuedB.preferDept, undefined);
    assert.equal(requeuedB.ownDept, undefined);
    assert.equal(matchmaker.getStats().activeRooms, 0);
    assert.equal(matchmaker.isInRoom(a.socket.id), false);
    assert.equal(matchmaker.isInRoom(b.socket.id), false);

    // While muted the socket cannot join the queue.
    a.join();
    const muteError = await a.waitFor('app:error');
    assert.equal(muteError.code, 'MUTED');
    assert.ok(muteError.retryAfterMs > 0);

    // After the mute expires the user can join again, but the previous partner
    // is still waiting with lastPartnerId set, so they are NOT re-paired.
    await delay(1150);
    a.join();
    const waitingAgain = await a.waitFor('queue:waiting');
    assert.equal(waitingAgain.reason, 'initial');
    assert.equal(matchmaker.getStats().activeRooms, 0);
    assert.equal(matchmaker.getStats().waiting, 2);

    a.socket.emit('queue:leave');
    await a.waitFor('queue:left');
    b.socket.emit('queue:leave');
    await b.waitFor('queue:left');
  } finally {
    a.close();
    b.close();
    await delay(30);
  }
});

test('Typing signals stay inside the matched pair and are never stored', async () => {
  reportStore.clear();
  const a = createTestClient(baseUrl);
  const b = createTestClient(baseUrl);
  const c = createTestClient(baseUrl);
  try {
    await connectAll(a, b, c);

    a.join();
    await a.waitFor('queue:waiting');
    b.join();
    await Promise.all([a.waitFor('match:found'), b.waitFor('match:found')]);

    // A third user waits in the queue but is not in the room.
    c.join();
    await c.waitFor('queue:waiting');

    const markA = a.mark();
    const markB = b.mark();
    const markC = c.mark();

    a.socket.emit('typing:start');
    assert.deepEqual(await b.waitFor('peer:typing'), { typing: true });
    await delay(80);
    assert.deepEqual(a.eventsAfter(markA, 'peer:typing'), [], 'the sender never gets their own typing signal');
    assert.deepEqual(c.eventsAfter(markC, 'peer:typing'), [], 'typing is not broadcast outside the room');

    a.socket.emit('typing:stop');
    assert.deepEqual(await b.waitFor('peer:typing'), { typing: false });

    b.socket.emit('typing:start');
    assert.deepEqual(await a.waitFor('peer:typing'), { typing: true });
    b.socket.emit('typing:stop');
    assert.deepEqual(await a.waitFor('peer:typing'), { typing: false });

    // Nothing about typing reaches the chat history or a report snapshot.
    a.socket.emit('chat:message', { text: 'hello there' });
    await a.waitFor('chat:message', (m) => m.from === 'you');
    await b.waitFor('chat:message', (m) => m.from === 'stranger');
    assert.deepEqual(b.eventsAfter(markB, 'peer:typing').length, 2);

    a.socket.emit('chat:report');
    const reported = await a.waitFor('chat:reported');
    const stored = reportStore.list().find((entry) => entry.id === reported.reportId);
    assert.ok(stored);
    assert.deepEqual(stored.recentMessages.map((m) => m.text), ['hello there']);
  } finally {
    a.close();
    b.close();
    c.close();
    await delay(30);
  }
});

test('Next requeues the displaced partner first and does not instantly re-pair the two', async () => {
  const c = createTestClient(baseUrl);
  const d = createTestClient(baseUrl);
  try {
    await connectAll(c, d);

    c.join();
    await c.waitFor('queue:waiting');
    d.join();
    await Promise.all([c.waitFor('match:found'), d.waitFor('match:found')]);

    // First click is only a confirm in the UI; the event itself is "chat:next".
    c.socket.emit('chat:next');

    const [nextC, displacedD] = await Promise.all([
      c.waitFor('queue:waiting'),
      d.waitFor('queue:waiting')
    ]);
    assert.equal(nextC.reason, 'next');
    assert.equal(displacedD.reason, 'partner_left');
    assert.match(displacedD.notice, /moved on/i);
    assert.equal(matchmaker.getStats().activeRooms, 0);
    assert.equal(matchmaker.getStats().waiting, 2);

    // Nobody is re-paired automatically.
    await delay(60);
    assert.equal(matchmaker.getStats().activeRooms, 0);

    // Cancel both searches.
    c.socket.emit('queue:leave');
    await c.waitFor('queue:left');
    d.socket.emit('queue:leave');
    await d.waitFor('queue:left');

    // A fresh join from both sides (no lastPartnerId sent by the client) pairs
    // them again: re-entering the queue resets the avoidance.
    c.join();
    await c.waitFor('queue:waiting');
    d.join();
    await Promise.all([c.waitFor('match:found'), d.waitFor('match:found')]);

    // Leave ends the chat for the leaver and quietly requeues the partner.
    c.socket.emit('chat:leave');
    const [closedC, waitingD] = await Promise.all([
      c.waitFor('chat:closed'),
      d.waitFor('queue:waiting')
    ]);
    assert.equal(closedC.reason, 'you_left');
    assert.equal(waitingD.reason, 'partner_left');
    assert.equal(matchmaker.getStats().activeRooms, 0);

    // The partner who was requeued cannot be re-paired with the user who left.
    c.join();
    await c.waitFor('queue:waiting');
    await delay(60);
    assert.equal(matchmaker.getStats().activeRooms, 0);

    c.socket.emit('queue:leave');
    await c.waitFor('queue:left');
    d.socket.emit('queue:leave');
    await d.waitFor('queue:left');
  } finally {
    c.close();
    d.close();
    await delay(30);
  }
});

test('Partner disconnect ends the room and requeues the other user', async () => {
  const e = createTestClient(baseUrl);
  const f = createTestClient(baseUrl);
  try {
    await connectAll(e, f);
    e.join();
    await e.waitFor('queue:waiting');
    f.join();
    await Promise.all([e.waitFor('match:found'), f.waitFor('match:found')]);

    f.close();
    const waitingE = await e.waitFor('queue:waiting', (payload) => payload.reason === 'partner_disconnected', 4000);
    assert.match(waitingE.notice, /disconnected/i);
    assert.equal(matchmaker.getStats().activeRooms, 0);

    e.socket.emit('queue:leave');
    await e.waitFor('queue:left');
  } finally {
    e.close();
  }
});

test('Report is snapshot-only, ends the chat, quietly requeues the reported user, and is admin-readable', async () => {
  reportStore.clear();
  const e = createTestClient(baseUrl);
  const f = createTestClient(baseUrl);
  try {
    await connectAll(e, f);
    e.join();
    await e.waitFor('queue:waiting');
    f.join();
    await Promise.all([e.waitFor('match:found'), f.waitFor('match:found')]);

    e.socket.emit('chat:message', { text: 'first message' });
    await e.waitFor('chat:message', (m) => m.from === 'you');
    f.socket.emit('chat:message', { text: 'second message' });
    await Promise.all([
      f.waitFor('chat:message', (m) => m.from === 'you'),
      e.waitFor('chat:message', (m) => m.from === 'stranger')
    ]);

    // Normal chatting creates no report and stores nothing outside the room.
    assert.equal(reportStore.size(), 0);

    const markF = f.mark();
    e.socket.emit('chat:report');
    const [reported, requeuedF] = await Promise.all([
      e.waitFor('chat:reported'),
      f.waitFor('queue:waiting')
    ]);

    assert.match(reported.reportId, /^[0-9a-f-]{36}$/i);
    assert.match(reported.message, /report received/i);
    assert.equal(requeuedF.reason, 'partner_left');
    assert.equal(requeuedF.notice && /left/i.test(requeuedF.notice), true);
    assert.deepEqual(f.eventsAfter(markF, 'chat:reported'), [], 'the reported user is not told about the report');
    assert.equal(matchmaker.getStats().activeRooms, 0);
    assert.equal(matchmaker.isInRoom(f.socket.id), false);
    assert.equal(reportStore.size(), 1);

    const adminRes = await request('/api/admin/reports', { headers: { Authorization: `Bearer ${config.adminToken}` } });
    assert.equal(adminRes.status, 200);
    const body = JSON.parse(adminRes.body);
    assert.equal(body.count, 1);
    const report = body.reports[0];
    assert.equal(report.id, reported.reportId);
    assert.deepEqual(report.reporter, { sessionId: e.socket.id });
    assert.deepEqual(report.reported, { sessionId: f.socket.id });
    assert.equal(report.recentMessages.length, 2);
    assert.deepEqual(report.recentMessages.map((m) => ({ role: m.role, text: m.text })), [
      { role: 'reporter', text: 'first message' },
      { role: 'stranger', text: 'second message' }
    ]);
    assert.ok(Date.parse(report.expiresAt) > Date.parse(report.createdAt));

    // The reported user can cancel their quiet requeue.
    f.socket.emit('queue:leave');
    await f.waitFor('queue:left');
  } finally {
    e.close();
    f.close();
    await delay(30);
  }
});

test('Rate limiting drops bursts without forwarding; length/empty errors do not add strikes', async () => {
  const g = createTestClient(baseUrl);
  const h = createTestClient(baseUrl);
  try {
    await connectAll(g, h);
    g.join();
    await g.waitFor('queue:waiting');
    h.join();
    await Promise.all([g.waitFor('match:found'), h.waitFor('match:found')]);

    for (let i = 1; i <= 6; i += 1) {
      g.socket.emit('chat:message', { text: `burst ${i}` });
    }

    const echo1 = await g.waitFor('chat:message', (m) => m.text === 'burst 1');
    await g.waitFor('chat:message', (m) => m.text === 'burst 5');
    const rateError = await g.waitFor('app:error', (e) => e.code === 'RATE_LIMIT');
    assert.ok(rateError.retryAfterMs > 0);

    // Only the first five burst messages reach the stranger; the 6th is dropped.
    await delay(80);
    const strangerTexts = h.eventsAfter(0, 'chat:message').map((m) => m.text);
    assert.deepEqual(strangerTexts, ['burst 1', 'burst 2', 'burst 3', 'burst 4', 'burst 5']);
    assert.ok(echo1.id);

    // Fresh socket -> fresh message bucket: test non-strike validation errors.
    const i = createTestClient(baseUrl);
    const j = createTestClient(baseUrl);
    try {
      await connectAll(i, j);
      i.join();
      await i.waitFor('queue:waiting');
      j.join();
      await Promise.all([i.waitFor('match:found'), j.waitFor('match:found')]);

      i.socket.emit('chat:message', { text: 'a'.repeat(501) });
      const tooLong = await i.waitFor('app:error', (e) => e.code === 'TOO_LONG');
      assert.match(tooLong.message, /too long/i);

      i.socket.emit('chat:message', { text: '    ' });
      const empty = await i.waitFor('app:error', (e) => e.code === 'EMPTY');

      i.socket.emit('chat:message', { text: 'still allowed' });
      const delivered = await i.waitFor('chat:message', (m) => m.from === 'you');
      assert.equal(delivered.text, 'still allowed');
      await j.waitFor('chat:message', (m) => m.text === 'still allowed');

      // Nothing from the invalid attempts was forwarded.
      await delay(60);
      assert.deepEqual(j.eventsAfter(0, 'chat:message').map((m) => m.text), ['still allowed']);
      assert.equal(empty.code, 'EMPTY');
    } finally {
      i.close();
      j.close();
    }
  } finally {
    g.close();
    h.close();
    await delay(30);
  }
});

test('Invalid payloads and out-of-state actions return app:error without crashing the server', async () => {
  const client = createTestClient(baseUrl);
  try {
    await client.connect();

    client.socket.emit('chat:message', { text: 'not in a chat' });
    const e1 = await client.waitFor('app:error');
    assert.equal(e1.code, 'NOT_IN_CHAT');

    client.socket.emit('chat:next');
    const e2 = await client.waitFor('app:error');
    assert.equal(e2.code, 'NOT_IN_CHAT');

    client.socket.emit('chat:leave');
    const e3 = await client.waitFor('app:error');
    assert.equal(e3.code, 'NOT_IN_CHAT');

    client.socket.emit('chat:report');
    const e4 = await client.waitFor('app:error');
    assert.equal(e4.code, 'NOT_IN_CHAT');

    client.socket.emit('queue:leave');
    const e5 = await client.waitFor('app:error');
    assert.equal(e5.code, 'NOT_WAITING');

    client.socket.emit('queue:join', 'garbage');
    // A malformed payload is ignored and the socket simply waits in the queue.
    const waiting = await client.waitFor('queue:waiting');
    assert.equal(waiting.reason, 'initial');
    assert.equal(waiting.position, 1);
    assert.equal(waiting.preferDept, undefined);
    assert.equal(waiting.ownDept, undefined);

    // Joining twice is rejected.
    client.join();
    const e6 = await client.waitFor('app:error');
    assert.equal(e6.code, 'ALREADY_WAITING');

    // Private message payloads cannot reach another socket.
    client.socket.emit('queue:leave');
    await client.waitFor('queue:left');

    // Server is still healthy after all the malformed events.
    const health = await request('/healthz');
    assert.equal(health.status, 200);
  } finally {
    client.close();
    await delay(30);
  }
});
