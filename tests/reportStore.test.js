'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { ReportStore, DEFAULT_TTL_MS, DEFAULT_MAX_REPORTS } = require('../server/reportStore');

function sample(overrides = {}) {
  return {
    reporter: { sessionId: 'reporter-1', department: 'cse' },
    reported: { sessionId: 'reported-1', department: null },
    recentMessages: [
      { role: 'reporter', text: 'hi', at: '2026-01-01T00:00:01.000Z' },
      { role: 'stranger', text: 'hello', at: '2026-01-01T00:00:02.000Z' }
    ],
    ...overrides
  };
}

test('defaults are 24 hours and 500 reports', () => {
  const store = new ReportStore();
  assert.equal(store.ttlMs, DEFAULT_TTL_MS);
  assert.equal(store.maxReports, DEFAULT_MAX_REPORTS);
  assert.equal(store.ttlMs, 24 * 60 * 60 * 1000);
  assert.equal(store.maxReports, 500);
});

test('add stores a snapshot with timestamps, normalized departments and a unique id', () => {
  const now = 1_800_000_000_000;
  const store = new ReportStore({ ttlMs: 60_000, now: () => now });

  const first = store.add(sample());
  const second = store.add(sample({ recentMessages: [] }));

  assert.match(first.id, /^[0-9a-f-]{36}$/i);
  assert.notEqual(first.id, second.id);
  assert.equal(first.createdAt, new Date(now).toISOString());
  assert.equal(first.expiresAt, new Date(now + 60_000).toISOString());
  assert.deepEqual(first.reporter, { sessionId: 'reporter-1', department: 'cse' });
  assert.deepEqual(first.reported, { sessionId: 'reported-1', department: null });
  assert.equal(first.recentMessages.length, 2);
  assert.equal(store.size(), 2);
});

test('list returns newest first and defensive copies', () => {
  const now = 1_800_000_000_000;
  const store = new ReportStore({ now: () => now });
  const first = store.add(sample({ reporter: { sessionId: 'first', department: 'eee' } }));
  const second = store.add(sample({ reporter: { sessionId: 'second', department: 'bba' } }));

  const listed = store.list();
  assert.equal(listed.length, 2);
  assert.equal(listed[0].id, second.id);
  assert.equal(listed[1].id, first.id);

  listed[0].reporter.sessionId = 'tampered';
  listed[0].recentMessages[0].text = 'tampered';
  const again = store.list();
  assert.equal(again[0].reporter.sessionId, 'second');
  assert.equal(again[0].recentMessages[0].text, 'hi');
});

test('expired reports are pruned after their TTL', () => {
  let now = 1_800_000_000_000;
  const store = new ReportStore({ ttlMs: 1000, now: () => now });

  store.add(sample());
  now += 999;
  assert.equal(store.size(), 1);

  now += 1; // exactly at expiresAt -> expired
  assert.equal(store.size(), 0);
  assert.deepEqual(store.list(), []);
  assert.equal(store.prune(), 0);
});

test('only expired reports are removed when the TTL passes mid-list', () => {
  let now = 1_800_000_000_000;
  const store = new ReportStore({ ttlMs: 1000, now: () => now });
  store.add(sample());
  now += 600;
  store.add(sample());
  now += 500; // first expired (1100ms old), second still valid (500ms old)

  assert.equal(store.size(), 1);
  assert.equal(store.list().length, 1);
});

test('the report cap evicts the oldest entries', () => {
  const now = 1_800_000_000_000;
  const store = new ReportStore({ ttlMs: 60_000, maxReports: 3, now: () => now });

  const ids = [];
  for (let i = 0; i < 5; i += 1) {
    ids.push(store.add(sample({ reporter: { sessionId: `user-${i}`, department: null } })).id);
  }

  assert.equal(store.size(), 3);
  const listed = store.list();
  assert.deepEqual(listed.map((report) => report.id), [ids[4], ids[3], ids[2]]);
  assert.deepEqual(listed.map((report) => report.reporter.sessionId), ['user-4', 'user-3', 'user-2']);
});

test('at most the last 10 messages are kept in a report snapshot', () => {
  const store = new ReportStore();
  const messages = Array.from({ length: 14 }, (_, index) => ({
    role: index % 2 ? 'stranger' : 'reporter',
    text: `message ${index + 1}`,
    at: new Date(1_800_000_000_000 + index * 1000).toISOString()
  }));

  const report = store.add(sample({ recentMessages: messages }));
  assert.equal(report.recentMessages.length, 10);
  assert.equal(report.recentMessages[0].text, 'message 5');
  assert.equal(report.recentMessages[9].text, 'message 14');
});

test('clear empties the store', () => {
  const store = new ReportStore();
  store.add(sample());
  store.add(sample());
  assert.equal(store.size(), 2);
  store.clear();
  assert.equal(store.size(), 0);
  assert.deepEqual(store.list(), []);
});
