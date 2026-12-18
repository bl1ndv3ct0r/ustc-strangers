'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Matchmaker } = require('../server/matchmaker');

function user(socketId, extra = {}) {
  return { socketId, ...extra };
}

test('the first waiting user is paired immediately with the next user who joins', () => {
  const mm = new Matchmaker();
  const a = mm.enqueue(user('a'));
  assert.equal(a.status, 'waiting');
  assert.equal(mm.getQueuePosition('a'), 1);

  const b = mm.enqueue(user('b'));
  assert.equal(b.status, 'matched');
  assert.deepEqual(b.users.map((u) => u.socketId), ['a', 'b']);
  assert.equal(mm.isQueued('a'), false);
  assert.equal(mm.isInRoom('a'), true);
  assert.equal(mm.isInRoom('b'), true);

  const c = mm.enqueue(user('c'));
  assert.equal(c.status, 'waiting');
  assert.equal(mm.getQueuePosition('c'), 1);

  const d = mm.enqueue(user('d'));
  assert.equal(d.status, 'matched');
  assert.deepEqual(d.users.map((u) => u.socketId), ['c', 'd']);
  assert.equal(mm.getStats().activeRooms, 2);
  assert.equal(mm.getStats().waiting, 0);
});

test('matching is pure FIFO regardless of any extra fields on the user object', () => {
  const mm = new Matchmaker();
  // Legacy department fields are ignored: any two waiting users match.
  assert.equal(mm.enqueue(user('a', { preferDept: 'cse', ownDept: 'none' })).status, 'waiting');
  assert.equal(mm.enqueue(user('b', { preferDept: 'any', ownDept: 'eee' })).status, 'matched');
  assert.equal(mm.isInRoom('a'), true);
  assert.equal(mm.isInRoom('b'), true);

  const waiting = mm.enqueue(user('c', { preferDept: 'bba', ownDept: 'cse' }));
  assert.equal(waiting.status, 'waiting');
  assert.deepEqual(Object.keys(waiting.entry).sort(), ['joinedAt', 'lastPartnerId', 'socketId']);
  assert.equal(waiting.entry.preferDept, undefined);
  assert.equal(waiting.entry.ownDept, undefined);

  const second = mm.enqueue(user('d', { preferDept: 'english', ownDept: 'bba' }));
  assert.equal(second.status, 'matched');
  assert.deepEqual(second.users.map((u) => u.socketId), ['c', 'd']);
  assert.equal(Matchmaker.isCompatible, undefined);
});

test('the oldest eligible waiter is chosen, skipping a recent partner', () => {
  const mm = new Matchmaker();
  // b and c were just partnered with each other, so they wait. b is older,
  // but b was also just partnered with "new", so b is skipped for "new".
  assert.equal(mm.enqueue(user('b', { lastPartnerId: 'new' })).status, 'waiting');
  assert.equal(mm.enqueue(user('c', { lastPartnerId: 'b' })).status, 'waiting');

  const result = mm.enqueue(user('new'));
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.users.map((u) => u.socketId), ['c', 'new']);
  assert.deepEqual(mm.queue.map((u) => u.socketId), ['b']);
});

test('previous partners are not immediately re-paired while alternatives exist', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  const first = mm.enqueue(user('b'));
  assert.equal(first.status, 'matched');
  const roomId = first.room.id;

  const teardown = mm.teardownRoom('a');
  assert.equal(teardown.partner.socketId, 'b');
  assert.equal(mm.teardownRoom('a'), null);
  assert.equal(mm.rooms.has(roomId), false);
  assert.equal(mm.socketToRoom.has('a'), false);
  assert.equal(mm.socketToRoom.has('b'), false);
  assert.equal(mm.getStats().activeRooms, 0);

  // Both re-enter with each other marked as last partner -> they must wait.
  assert.equal(mm.enqueue(user('b', { lastPartnerId: 'a' })).status, 'waiting');
  assert.equal(mm.enqueue(user('a', { lastPartnerId: 'b' })).status, 'waiting');
  assert.equal(mm.getStats().activeRooms, 0);

  // A third person pairs with the older waiter (b), not a.
  const third = mm.enqueue(user('c'));
  assert.equal(third.status, 'matched');
  assert.deepEqual(third.users.map((u) => u.socketId), ['b', 'c']);
  assert.deepEqual(mm.queue.map((u) => u.socketId), ['a']);

  // A fresh person can match a.
  assert.equal(mm.enqueue(user('d')).status, 'matched');
  assert.equal(mm.isInRoom('a'), true);
  assert.equal(mm.isInRoom('d'), true);
});

test('re-entering the queue fresh resets the recent-partner avoidance', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  assert.equal(mm.enqueue(user('b')).status, 'matched');
  mm.teardownRoom('a');

  // No lastPartnerId: both are fresh arrivals and pair again.
  assert.equal(mm.enqueue(user('b')).status, 'waiting');
  const again = mm.enqueue(user('a'));
  assert.equal(again.status, 'matched');
  assert.deepEqual(again.users.map((u) => u.socketId), ['b', 'a']);
});

test('invalid user input is rejected', () => {
  const mm = new Matchmaker();
  assert.throws(() => mm.enqueue(null), (err) => err.code === 'INVALID_USER');
  assert.throws(() => mm.enqueue({}), (err) => err.code === 'INVALID_USER');
  assert.throws(() => mm.enqueue({ socketId: '' }), (err) => err.code === 'INVALID_USER');
});

test('a socket cannot be queued or roomed twice', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  assert.throws(() => mm.enqueue(user('a')), (err) => err.code === 'ALREADY_WAITING');

  mm.enqueue(user('b'));
  assert.equal(mm.isInRoom('a'), true);
  assert.throws(() => mm.enqueue(user('a')), (err) => err.code === 'ALREADY_IN_ROOM');
});

test('removeFromQueue and disconnect cleanly remove waiting users', () => {
  const mm = new Matchmaker();

  mm.enqueue(user('a'));
  assert.equal(mm.getQueuePosition('a'), 1);
  assert.equal(mm.removeFromQueue('a'), true);
  assert.equal(mm.removeFromQueue('a'), false);
  assert.equal(mm.getQueuePosition('a'), null);
  assert.equal(mm.getStats().waiting, 0);

  mm.enqueue(user('b'));
  assert.equal(mm.getQueuePosition('b'), 1);
  const result = mm.disconnect('b');
  assert.equal(result.wasQueued, true);
  assert.equal(result.teardown, null);
  assert.equal(mm.getStats().waiting, 0);
});

test('disconnect tears down an active room and returns the partner', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  const match = mm.enqueue(user('b'));

  const result = mm.disconnect('a');
  assert.equal(result.wasQueued, false);
  assert.ok(result.teardown);
  assert.equal(result.teardown.room.id, match.room.id);
  assert.equal(result.teardown.partner.socketId, 'b');
  assert.equal(result.teardown.leaver.socketId, 'a');
  assert.equal(mm.getRoomForSocket('b'), null);
  assert.equal(mm.getStats().activeRooms, 0);
});

test('room history keeps only the last N messages and is dropped on teardown', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  const match = mm.enqueue(user('b'));

  for (let i = 1; i <= 15; i += 1) {
    mm.recordMessage(i % 2 ? 'a' : 'b', `message ${i}`, { limit: 10, at: i * 1000 });
  }
  const recent = mm.getRecentMessages(match.room, 10);
  assert.equal(recent.length, 10);
  assert.equal(recent[0].text, 'message 6');
  assert.equal(recent[9].text, 'message 15');
  assert.equal(recent[0].at, new Date(6000).toISOString());

  // Defensive copy: mutating it does not alter room state.
  recent[0].text = 'tampered';
  assert.equal(match.room.messages[0].text, 'message 6');
  assert.equal(match.room.messages.length, 10);

  // After teardown, the matchmaker holds no reference to the room at all.
  const td = mm.teardownRoom('a');
  assert.equal(td.room.id, match.room.id);
  assert.equal(mm.getRoomForSocket('b'), null);
  assert.equal(mm.rooms.size, 0);
  assert.equal(mm.recordMessage('b', 'after teardown'), null);
});

test('reset clears all state', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a'));
  mm.enqueue(user('b'));
  mm.enqueue(user('c'));
  mm.reset();
  assert.deepEqual(mm.getStats(), { waiting: 0, activeRooms: 0, activeChatters: 0 });
});
