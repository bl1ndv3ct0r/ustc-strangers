'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { Matchmaker } = require('../server/matchmaker');

function user(socketId, preferDept = 'any', ownDept = 'none', extra = {}) {
  return { socketId, preferDept, ownDept, ...extra };
}

test('any/any users are matched immediately in FIFO order', () => {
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

test('department compatibility is mutual', () => {
  const mm = new Matchmaker();
  // A wants CSE but shares nothing.
  assert.equal(mm.enqueue(user('a', 'cse')).status, 'waiting');

  // B is EEE and wants any: A wants CSE, so B cannot take A.
  assert.equal(mm.enqueue(user('b', 'any', 'eee')).status, 'waiting');

  // C shares CSE and wants EEE -> compatible with B in both directions, but A
  // still wants a CSE student and does not match C.
  const matched = mm.enqueue(user('c', 'eee', 'cse'));
  assert.equal(matched.status, 'matched');
  assert.deepEqual(matched.users.map((u) => u.socketId), ['b', 'c']);

  // D shares CSE and wants any -> now A gets a mutual match.
  const second = mm.enqueue(user('d', 'any', 'cse'));
  assert.equal(second.status, 'matched');
  assert.deepEqual(second.users.map((u) => u.socketId), ['a', 'd']);
  assert.equal(mm.getStats().waiting, 0);
});

test('specific department cannot match someone who did not share a department', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a', 'cse', 'none'));
  const result = mm.enqueue(user('b', 'any', 'none'));
  assert.equal(result.status, 'waiting');
  assert.equal(mm.isInRoom('a'), false);
  assert.equal(mm.isInRoom('b'), false);
});

test('two users with matching stated departments and mutual preferences match', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a', 'eee', 'cse'));
  const result = mm.enqueue(user('b', 'cse', 'eee'));
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.users.map((u) => u.socketId), ['a', 'b']);
  assert.equal(Matchmaker.isCompatible(user('x', 'eee', 'cse'), user('y', 'cse', 'eee')), true);
  assert.equal(Matchmaker.isCompatible(user('x', 'bba', 'cse'), user('y', 'any', 'eee')), false);
});

test('the oldest compatible waiter is always chosen, skipping incompatible ones', () => {
  const mm = new Matchmaker();
  // "cse-any" and "cse-english" cannot match each other (the second wants an
  // English student, the first does not share English), so both can wait.
  assert.equal(mm.enqueue(user('cse-any', 'any', 'cse')).status, 'waiting');
  assert.equal(mm.enqueue(user('cse-english', 'english', 'cse')).status, 'waiting');

  // A seeker who shares English and wants CSE fits BOTH waiters; FIFO picks the
  // older one.
  const result = mm.enqueue(user('seeker-1', 'cse', 'english'));
  assert.equal(result.status, 'matched');
  assert.deepEqual(result.users.map((u) => u.socketId), ['cse-any', 'seeker-1']);
  assert.deepEqual(mm.queue.map((u) => u.socketId), ['cse-english']);

  const second = mm.enqueue(user('seeker-2', 'cse', 'english'));
  assert.equal(second.status, 'matched');
  assert.deepEqual(second.users.map((u) => u.socketId), ['cse-english', 'seeker-2']);
  assert.equal(mm.getStats().waiting, 0);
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
  assert.equal(mm.enqueue(user('b', 'any', 'none', { lastPartnerId: 'a' })).status, 'waiting');
  assert.equal(mm.enqueue(user('a', 'any', 'none', { lastPartnerId: 'b' })).status, 'waiting');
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

test('all department values are accepted and invalid values are rejected', () => {
  const mm = new Matchmaker();
  for (const dept of ['any', 'cse', 'eee', 'pharmacy', 'bbtech', 'english', 'bba']) {
    const id = `p-${dept}`;
    const res = mm.enqueue(user(id, dept, 'none'));
    assert.equal(res.status, 'waiting', `${dept} should be a valid target`);
    mm.removeFromQueue(id);
  }
  for (const dept of ['none', 'cse', 'eee', 'pharmacy', 'bbtech', 'english', 'bba']) {
    const id = `o-${dept}`;
    const res = mm.enqueue(user(id, 'any', dept));
    assert.equal(res.status, 'waiting', `${dept} should be a valid own department`);
    mm.removeFromQueue(id);
  }

  assert.throws(() => mm.enqueue(user('bad1', 'any', 'any')), (err) => err.code === 'INVALID_DEPARTMENT');
  assert.throws(() => mm.enqueue(user('bad2', 'math', 'none')), (err) => err.code === 'INVALID_DEPARTMENT');
  assert.throws(() => mm.enqueue(user('bad3', 'cse', 'unknown')), (err) => err.code === 'INVALID_DEPARTMENT');
  assert.throws(() => mm.enqueue(user('', 'any', 'none')), (err) => err.code === 'INVALID_USER');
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
  mm.enqueue(user('a', 'cse', 'cse'));
  mm.enqueue(user('b', 'bba', 'bba'));
  assert.equal(mm.removeFromQueue('a'), true);
  assert.equal(mm.removeFromQueue('a'), false);
  assert.equal(mm.getQueuePosition('b'), 1);

  const result = mm.disconnect('b');
  assert.equal(result.wasQueued, true);
  assert.equal(result.teardown, null);
  assert.equal(mm.getStats().waiting, 0);
});

test('disconnect tears down an active room and returns the partner', () => {
  const mm = new Matchmaker();
  mm.enqueue(user('a', 'cse', 'eee'));
  const match = mm.enqueue(user('b', 'eee', 'cse'));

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
