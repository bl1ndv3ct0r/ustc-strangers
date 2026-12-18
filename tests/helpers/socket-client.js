'use strict';

/**
 * Tiny Socket.IO test client with an event recorder + awaitable waitFor().
 * Used by the integration tests; not part of the production server.
 */

const { io: ioClient } = require('socket.io-client');

const RECORDED_EVENTS = [
  'presence:update',
  'queue:waiting',
  'queue:left',
  'match:found',
  'chat:message',
  'chat:blocked',
  'chat:closed',
  'chat:reported',
  'moderation:muted',
  'app:error'
];

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * @param {string} baseUrl
 * @param {{ extraHeaders?: Record<string,string>, transports?: string[], origin?: string }} [options]
 */
function createTestClient(baseUrl, options = {}) {
  const socket = ioClient(baseUrl, {
    transports: options.transports || ['websocket'],
    reconnection: false,
    forceNew: true,
    timeout: 4000,
    extraHeaders: options.extraHeaders
  });

  /** @type {Array<{event: string, payload: any, index: number}>} */
  const received = [];
  /** @type {Array<{event: string, predicate: Function, resolve: Function, timer: any}>} */
  const waiters = [];
  const deliveredToWaiter = new Set();

  for (const eventName of RECORDED_EVENTS) {
    socket.on(eventName, (payload) => {
      const item = { event: eventName, payload, index: received.length };
      received.push(item);

      for (let i = 0; i < waiters.length; i += 1) {
        const waiter = waiters[i];
        let matches = false;
        if (waiter.event === eventName) {
          try {
            matches = !waiter.predicate || Boolean(waiter.predicate(payload));
          } catch {
            matches = false;
          }
        }
        if (matches) {
          waiters.splice(i, 1);
          clearTimeout(waiter.timer);
          deliveredToWaiter.add(item.index);
          waiter.resolve(payload);
          // Do not stop: another waiter might be listening for the same event
          // (e.g. a message that echoes to both "you" and "stranger").
        }
      }
    });
  }

  function waitFor(eventName, predicate, timeoutMs = 3000) {
    const index = received.findIndex(
      (item) => !deliveredToWaiter.has(item.index) && item.event === eventName && (!predicate || predicate(item.payload))
    );
    if (index !== -1) {
      deliveredToWaiter.add(received[index].index);
      return Promise.resolve(received[index].payload);
    }

    return new Promise((resolve, reject) => {
      const waiter = { event: eventName, predicate, resolve, timer: null };
      waiter.timer = setTimeout(() => {
        const position = waiters.indexOf(waiter);
        if (position !== -1) waiters.splice(position, 1);
        const seen = received.map((item) => item.event).join(', ') || '(none)';
        reject(new Error(`Timed out waiting for "${eventName}". Received: ${seen}`));
      }, timeoutMs);
      waiters.push(waiter);
    });
  }

  function connect() {
    if (socket.connected) return Promise.resolve();
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('Timed out connecting to the test server')), 4000);
      socket.once('connect', () => {
        clearTimeout(timer);
        resolve();
      });
      socket.once('connect_error', (error) => {
        clearTimeout(timer);
        reject(error);
      });
    });
  }

  function mark() {
    return received.length;
  }

  function eventsAfter(markIndex, eventName) {
    return received
      .slice(markIndex)
      .filter((item) => !eventName || item.event === eventName)
      .map((item) => item.payload);
  }

  function join(preferDept = 'any', ownDept = 'none', extra = {}) {
    socket.emit('queue:join', { preferDept, ownDept, ...extra });
  }

  function close() {
    try {
      socket.removeAllListeners();
      socket.disconnect();
    } catch {
      /* ignore */
    }
  }

  return {
    socket,
    received,
    waitFor,
    connect,
    mark,
    eventsAfter,
    join,
    close
  };
}

module.exports = { createTestClient, delay };
