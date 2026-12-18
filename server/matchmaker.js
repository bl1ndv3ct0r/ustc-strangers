'use strict';

/**
 * USTC Strangers - department-aware FIFO matchmaker
 * ---------------------------------------------------------------------------
 * Pure in-memory state. No database, no timers, no Socket.IO dependency, so it
 * can be unit-tested in isolation.
 *
 * State per socket is always exactly one of:
 *   idle -> waiting (in FIFO queue) -> chatting (in exactly one 2-person room)
 *
 * Compatibility is mutual:
 *   A wants B  <=>  A.preferDept === 'any'
 *                   OR (B.ownDept !== 'none' AND A.preferDept === B.ownDept)
 *   B wants A  <=>  the same in reverse
 * A pair is made only when both directions agree.
 *
 * Queue order is FIFO among compatible candidates: the oldest waiting user who
 * fits is always chosen first. `lastPartnerId` prevents two people from being
 * instantly re-paired after one of them presses "Next"; a third user breaks the
 * tie, and either user can leave/return to reset the avoidance.
 */

const crypto = require('crypto');
const {
  DEPARTMENT_VALUES,
  OWN_DEPARTMENT_VALUES
} = require('./constants');

const DEFAULT_HISTORY_LIMIT = 10;

function codedError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

class Matchmaker {
  constructor() {
    /** @type {Array<{socketId:string, preferDept:string, ownDept:string, joinedAt:number, lastPartnerId:string|null}>} */
    this.queue = [];
    /** @type {Map<string, {id:string, users:Array<object>, messages:Array<object>, createdAt:number}>} */
    this.rooms = new Map();
    /** @type {Map<string, string>} socketId -> roomId */
    this.socketToRoom = new Map();
  }

  // --- Queue / rooms bookkeeping -------------------------------------------

  isQueued(socketId) {
    return this.queue.some((entry) => entry.socketId === socketId);
  }

  isInRoom(socketId) {
    return this.socketToRoom.has(socketId);
  }

  getRoomForSocket(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    return roomId ? this.rooms.get(roomId) || null : null;
  }

  getQueuePosition(socketId) {
    const index = this.queue.findIndex((entry) => entry.socketId === socketId);
    return index === -1 ? null : index + 1;
  }

  getStats() {
    return {
      waiting: this.queue.length,
      activeRooms: this.rooms.size,
      activeChatters: this.socketToRoom.size
    };
  }

  // --- Enqueue / match -------------------------------------------------------

  /**
   * Adds a user to the queue and matches immediately if a compatible, non-recent
   * partner is waiting. The waiting candidate is always chosen oldest-first.
   *
   * @param {{socketId:string, preferDept?:string, ownDept?:string, lastPartnerId?:string|null}} user
   * @returns {{status:'waiting', entry:object} | {status:'matched', room:object, users:object[]}}
   */
  enqueue(user) {
    if (!user || typeof user.socketId !== 'string' || !user.socketId) {
      throw codedError('INVALID_USER', 'A socket id is required.');
    }
    if (this.isInRoom(user.socketId)) {
      throw codedError('ALREADY_IN_ROOM', 'You are already in a chat.');
    }
    if (this.isQueued(user.socketId)) {
      throw codedError('ALREADY_WAITING', 'You are already in the queue.');
    }

    const preferDept = user.preferDept === undefined ? 'any' : user.preferDept;
    const ownDept = user.ownDept === undefined ? 'none' : user.ownDept;
    if (!DEPARTMENT_VALUES.has(preferDept)) {
      throw codedError('INVALID_DEPARTMENT', 'Unknown department preference.');
    }
    if (!OWN_DEPARTMENT_VALUES.has(ownDept)) {
      throw codedError('INVALID_DEPARTMENT', 'Unknown department.');
    }

    const entry = Object.freeze({
      socketId: user.socketId,
      preferDept,
      ownDept,
      joinedAt: Date.now(),
      lastPartnerId: typeof user.lastPartnerId === 'string' ? user.lastPartnerId : null
    });

    const candidateIndex = this.queue.findIndex((candidate) =>
      this.constructor.canMatch(candidate, entry)
    );

    if (candidateIndex === -1) {
      this.queue.push(entry);
      return { status: 'waiting', entry };
    }

    const [candidate] = this.queue.splice(candidateIndex, 1);
    const room = this.createRoom(candidate, entry);
    return { status: 'matched', room, users: [candidate, entry] };
  }

  /** True when both users' stated preferences are satisfied and they are not recent partners. */
  static canMatch(a, b) {
    if (!a || !b || a.socketId === b.socketId) return false;
    if (a.lastPartnerId === b.socketId || b.lastPartnerId === a.socketId) return false;
    return Matchmaker.isCompatible(a, b);
  }

  /** Mutual department compatibility, ignoring recent-partner avoidance. */
  static isCompatible(a, b) {
    const aWantsB = a.preferDept === 'any' ||
      (b.ownDept !== 'none' && a.preferDept === b.ownDept);
    const bWantsA = b.preferDept === 'any' ||
      (a.ownDept !== 'none' && b.preferDept === a.ownDept);
    return aWantsB && bWantsA;
  }

  createRoom(userA, userB) {
    const room = {
      id: crypto.randomUUID(),
      users: [userA, userB],
      messages: [],
      createdAt: Date.now()
    };
    this.rooms.set(room.id, room);
    this.socketToRoom.set(userA.socketId, room.id);
    this.socketToRoom.set(userB.socketId, room.id);
    return room;
  }

  // --- Transient per-room message history -----------------------------------

  /**
   * Keeps the last `limit` messages for a live room only. This is never written
   * to disk and is discarded with the room. A Report copies a snapshot first.
   */
  recordMessage(socketId, text, options = {}) {
    const room = this.getRoomForSocket(socketId);
    if (!room) return null;
    const limit = Number.isInteger(options.limit) && options.limit > 0
      ? options.limit
      : DEFAULT_HISTORY_LIMIT;
    const entry = {
      from: socketId,
      text,
      at: new Date(options.at || Date.now()).toISOString()
    };
    room.messages.push(entry);
    if (room.messages.length > limit) {
      room.messages.splice(0, room.messages.length - limit);
    }
    return entry;
  }

  /** Returns a defensive copy of at most the last `limit` messages. */
  getRecentMessages(room, limit = DEFAULT_HISTORY_LIMIT) {
    if (!room || !Array.isArray(room.messages)) return [];
    return room.messages.slice(-limit).map((message) => ({ ...message }));
  }

  // --- Leaving / teardown ----------------------------------------------------

  removeFromQueue(socketId) {
    const index = this.queue.findIndex((entry) => entry.socketId === socketId);
    if (index === -1) return false;
    this.queue.splice(index, 1);
    return true;
  }

  /**
   * Immediately removes the room and both socket->room mappings. The returned
   * room object is detached; callers should copy anything needed (e.g. for an
   * explicit Report) and then drop it.
   *
   * @returns {{room:object, leaver:object, partner:object}|null}
   */
  teardownRoom(socketId) {
    const roomId = this.socketToRoom.get(socketId);
    if (!roomId) return null;
    const room = this.rooms.get(roomId);
    if (!room) {
      this.socketToRoom.delete(socketId);
      return null;
    }

    for (const user of room.users) {
      this.socketToRoom.delete(user.socketId);
    }
    this.rooms.delete(roomId);

    const leaver = room.users.find((user) => user.socketId === socketId) || null;
    const partner = room.users.find((user) => user.socketId !== socketId) || null;
    return { room, leaver, partner };
  }

  /**
   * Handles a disconnect atomically: removes from queue and/or tears down room.
   */
  disconnect(socketId) {
    const wasQueued = this.removeFromQueue(socketId);
    const teardown = this.teardownRoom(socketId);
    return { wasQueued, teardown };
  }

  /** Test helper: returns all state to empty. */
  reset() {
    this.queue.length = 0;
    for (const room of this.rooms.values()) {
      room.messages.length = 0;
    }
    this.rooms.clear();
    this.socketToRoom.clear();
  }
}

module.exports = { Matchmaker };
