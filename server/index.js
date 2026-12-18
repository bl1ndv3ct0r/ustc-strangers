'use strict';

require('dotenv').config();

const path = require('path');
const http = require('http');
const crypto = require('crypto');
const express = require('express');
const helmet = require('helmet');
const { Server } = require('socket.io');

const {
  DEPARTMENTS,
  OWN_DEPARTMENTS,
  DEPARTMENT_VALUES,
  OWN_DEPARTMENT_VALUES
} = require('./constants');
const { Matchmaker } = require('./matchmaker');
const { moderateMessage, DEFAULT_MAX_LENGTH } = require('./moderation');
const { ReportStore } = require('./reportStore');

// ---------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------

function intEnv(name, fallback, options = {}) {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || !Number.isInteger(value)) {
    console.warn(`[config] ${name} must be an integer - using default ${fallback}.`);
    return fallback;
  }
  const min = options.min === undefined ? 1 : options.min;
  const max = options.max === undefined ? Number.MAX_SAFE_INTEGER : options.max;
  if (value < min || value > max) {
    console.warn(`[config] ${name} must be between ${min} and ${max} - using default ${fallback}.`);
    return fallback;
  }
  return value;
}

function normalizeOrigin(value) {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
}

function parseOriginList(raw) {
  return String(raw || '')
    .split(',')
    .map((item) => normalizeOrigin(item))
    .filter(Boolean);
}

const config = {
  port: intEnv('PORT', 3000, { min: 1, max: 65535 }),
  nodeEnv: process.env.NODE_ENV || 'development',
  isProduction: process.env.NODE_ENV === 'production',
  clientOrigins: parseOriginList(process.env.CLIENT_ORIGINS || process.env.CLIENT_ORIGIN || ''),
  renderUrl: normalizeOrigin(process.env.RENDER_EXTERNAL_URL || ''),
  publicBackendUrl: normalizeOrigin(process.env.PUBLIC_BACKEND_URL || ''),
  turnstileSiteKey: String(process.env.TURNSTILE_SITE_KEY || '').trim(),
  turnstileSecretKey: String(process.env.TURNSTILE_SECRET_KEY || '').trim(),
  adminToken: String(process.env.ADMIN_TOKEN || '').trim(),
  maxMessageLength: DEFAULT_MAX_LENGTH,
  strikeLimit: intEnv('STRIKE_LIMIT', 3, { min: 1, max: 20 }),
  muteMs: intEnv('MUTE_MS', 5 * 60 * 1000, { min: 1000, max: 24 * 60 * 60 * 1000 }),
  strikeWindowMs: intEnv('STRIKE_WINDOW_MS', 10 * 60 * 1000, { min: 1000, max: 24 * 60 * 60 * 1000 }),
  historyLimit: intEnv('HISTORY_LIMIT', 10, { min: 5, max: 10 }),
  reportTtlMs: intEnv('REPORT_TTL_MS', 24 * 60 * 60 * 1000, { min: 1000, max: 7 * 24 * 60 * 60 * 1000 }),
  reportMax: intEnv('REPORT_MAX', 500, { min: 1, max: 5000 })
};

const turnstileEnabled = Boolean(config.turnstileSiteKey && config.turnstileSecretKey);
if (Boolean(config.turnstileSiteKey) !== Boolean(config.turnstileSecretKey)) {
  console.warn('[config] Turnstile needs BOTH TURNSTILE_SITE_KEY and TURNSTILE_SECRET_KEY - human check is DISABLED.');
}
if (config.isProduction && !turnstileEnabled) {
  console.warn('[config] Turnstile is disabled in production. Set both Turnstile keys before a public launch.');
}
if (!config.adminToken) {
  console.warn('[config] ADMIN_TOKEN is not set - /api/admin/reports is disabled.');
}

const ALLOWED_ORIGINS = new Set(
  [...config.clientOrigins, config.renderUrl, config.publicBackendUrl].filter(Boolean)
);
const LOCAL_ORIGIN_RE = /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i;

/**
 * Origin allow-list used for CORS and Socket.IO handshakes.
 * - no Origin header: allowed (non-browser clients, health checks). They still
 *   face Turnstile, rate limits and moderation.
 * - same-origin requests (Origin host === Host header): always allowed.
 * - explicit CLIENT_ORIGINS / RENDER_EXTERNAL_URL / PUBLIC_BACKEND_URL entries.
 * - development only: any localhost / 127.0.0.1 port.
 */
function isOriginAllowed(origin, host) {
  if (!origin) return true;
  if (origin === 'null') return false;

  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;

  if (host) {
    try {
      if (new URL(normalized).host.toLowerCase() === String(host).toLowerCase()) return true;
    } catch {
      return false;
    }
  }
  if (ALLOWED_ORIGINS.has(normalized)) return true;
  if (!config.isProduction && LOCAL_ORIGIN_RE.test(normalized)) return true;
  return false;
}

function isOriginAllowedForCors(origin) {
  if (!origin) return true;
  const normalized = normalizeOrigin(origin);
  if (!normalized) return false;
  if (ALLOWED_ORIGINS.has(normalized)) return true;
  if (!config.isProduction && LOCAL_ORIGIN_RE.test(normalized)) return true;
  return false;
}

// ---------------------------------------------------------------------------
// Express app (API + static frontend)
// ---------------------------------------------------------------------------

const app = express();
const server = http.createServer(app);
const clientDir = path.join(__dirname, '..', 'client');
const matchmaker = new Matchmaker();
const reportStore = new ReportStore({ ttlMs: config.reportTtlMs, maxReports: config.reportMax });

app.disable('x-powered-by');
if (config.isProduction) app.set('trust proxy', 1);

const cspDirectives = {
  defaultSrc: ["'self'"],
  baseUri: ["'self'"],
  scriptSrc: ["'self'", 'https://challenges.cloudflare.com'],
  styleSrc: ["'self'"],
  imgSrc: ["'self'", 'data:'],
  fontSrc: ["'self'"],
  connectSrc: ["'self'", 'ws:', 'wss:', 'https://challenges.cloudflare.com'],
  frameSrc: ['https://challenges.cloudflare.com'],
  objectSrc: ["'none'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"]
};
if (config.isProduction) cspDirectives.upgradeInsecureRequests = [];

app.use(
  helmet({
    contentSecurityPolicy: { directives: cspDirectives },
    crossOriginEmbedderPolicy: false,
    crossOriginResourcePolicy: { policy: 'cross-origin' },
    referrerPolicy: { policy: 'strict-origin-when-cross-origin' },
    strictTransportSecurity: config.isProduction ? undefined : false
  })
);

// Minimal CORS middleware for /api/*. No credentials/cookies are ever used.
app.use('/api', (req, res, next) => {
  const origin = req.headers.origin;
  res.vary('Origin');

  if (origin && !isOriginAllowed(origin, req.headers.host)) {
    return res.status(403).json({ error: 'Origin not allowed.' });
  }
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Admin-Token');
    res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
  }
  if (req.method === 'OPTIONS') return res.status(204).end();
  return next();
});

app.get('/healthz', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ ok: true, uptimeSeconds: Math.round(process.uptime()) });
});

// Public runtime configuration. Never expose secrets here.
app.get('/api/config', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    turnstileEnabled,
    turnstileSiteKey: turnstileEnabled ? config.turnstileSiteKey : null,
    maxMessageLength: config.maxMessageLength,
    departments: DEPARTMENTS,
    ownDepartments: OWN_DEPARTMENTS,
    strikeLimit: config.strikeLimit,
    muteMs: config.muteMs,
    historyLimit: config.historyLimit,
    reportTtlMs: config.reportTtlMs,
    serverTime: new Date().toISOString()
  });
});

// --- Admin report review (opt-in, token protected) --------------------------

const adminFailures = new Map(); // ip -> { count, resetAt }

function safeTokenEqual(supplied, expected) {
  const a = crypto.createHash('sha256').update(String(supplied || '')).digest();
  const b = crypto.createHash('sha256').update(String(expected || '')).digest();
  return crypto.timingSafeEqual(a, b);
}

function extractAdminToken(req) {
  const header = req.headers['x-admin-token'];
  if (typeof header === 'string' && header) return header;
  const auth = req.headers.authorization;
  if (typeof auth === 'string' && /^Bearer\s+/i.test(auth)) return auth.replace(/^Bearer\s+/i, '').trim();
  return '';
}

app.get('/api/admin/reports', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!config.adminToken) return res.status(404).json({ error: 'Not found.' });

  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  const now = Date.now();
  const failure = adminFailures.get(ip);
  if (failure && failure.resetAt > now && failure.count >= 20) {
    return res.status(429).json({ error: 'Too many failed attempts. Try again later.' });
  }

  const supplied = extractAdminToken(req);
  if (!safeTokenEqual(supplied, config.adminToken)) {
    const current = failure && failure.resetAt > now
      ? failure
      : { count: 0, resetAt: now + 15 * 60 * 1000 };
    current.count += 1;
    adminFailures.set(ip, current);
    if (adminFailures.size > 5000) adminFailures.clear();
    return res.status(401).json({ error: 'Unauthorized.' });
  }

  if (failure) adminFailures.delete(ip);
  const reports = reportStore.list();
  return res.json({
    count: reports.length,
    ttlMs: config.reportTtlMs,
    generatedAt: new Date().toISOString(),
    reports
  });
});

app.use('/api', (req, res) => res.status(404).json({ error: 'Not found.' }));

// Static frontend (same-origin deployment; works locally and on Render).
app.use(
  express.static(clientDir, {
    index: 'index.html',
    extensions: false,
    setHeaders(res, filePath) {
      if (filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (filePath.includes(`${path.sep}vendor${path.sep}`)) {
        res.setHeader('Cache-Control', 'public, max-age=86400');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=300');
      }
    }
  })
);

app.use((req, res) => {
  res.status(404).type('text/plain').send('Not found');
});

// Final error handler: never leak stack traces to clients.
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('[express] Unhandled error:', err && err.message ? err.message : err);
  if (res.headersSent) return;
  res.status(500).json({ error: 'Internal server error.' });
});

// ---------------------------------------------------------------------------
// Socket.IO
// ---------------------------------------------------------------------------

const io = new Server(server, {
  maxHttpBufferSize: 10_000, // hard cap: 10 KB per socket event
  pingInterval: 20_000,
  pingTimeout: 15_000,
  cors: {
    origin(origin, callback) {
      if (!origin) return callback(null, true);
      return callback(null, isOriginAllowedForCors(origin));
    },
    methods: ['GET', 'POST']
  },
  allowRequest(req, callback) {
    if (isOriginAllowed(req.headers.origin, req.headers.host)) return callback(null, true);
    return callback('Origin not allowed', false);
  }
});

const RATE_LIMITS = Object.freeze({
  message: { capacity: 5, refillMs: 1000 }, // burst 5, then 1 msg/sec
  join: { capacity: 3, refillMs: 1500 },
  next: { capacity: 3, refillMs: 2000 },
  report: { capacity: 2, refillMs: 5000 }
});

function consumeToken(socket, bucketName, { capacity, refillMs }) {
  const now = Date.now();
  const buckets = socket.data.buckets || (socket.data.buckets = Object.create(null));
  let bucket = buckets[bucketName];
  if (!bucket) bucket = buckets[bucketName] = { tokens: capacity, updatedAt: now };

  const elapsed = Math.max(0, now - bucket.updatedAt);
  bucket.tokens = Math.min(capacity, bucket.tokens + elapsed / refillMs);
  bucket.updatedAt = now;

  if (bucket.tokens >= 1) {
    bucket.tokens -= 1;
    return { allowed: true, retryAfterMs: 0 };
  }
  const retryAfterMs = Math.max(1, Math.ceil((1 - bucket.tokens) * refillMs));
  return { allowed: false, retryAfterMs };
}

function emitError(socket, code, message, extra = {}) {
  socket.emit('app:error', { code, message, ...extra });
}

function getOnlineCount() {
  return io.of('/').sockets.size;
}

function broadcastOnlineCount() {
  io.emit('presence:update', { count: getOnlineCount(), at: new Date().toISOString() });
}

function formatPartnerForClient(entry) {
  return { department: entry.ownDept === 'none' ? null : entry.ownDept };
}

function formatStoredDepartment(entry) {
  return entry && entry.ownDept !== 'none' ? entry.ownDept : null;
}

function muteDurationText(ms) {
  const minutes = Math.round(ms / 60000);
  if (minutes >= 1) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** Returns remaining mute milliseconds, auto-clearing an expired mute. */
function getMuteRemaining(socket) {
  const until = socket.data.mutedUntil || 0;
  if (!until) return 0;
  const remaining = until - Date.now();
  if (remaining > 0) return remaining;
  socket.data.mutedUntil = 0;
  socket.data.strikes = [];
  return 0;
}

async function verifyTurnstile(token) {
  if (!turnstileEnabled) return true;
  if (typeof token !== 'string' || token.length < 10 || token.length > 2048) return false;

  try {
    const body = new URLSearchParams({
      secret: config.turnstileSecretKey,
      response: token
    });
    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      signal: AbortSignal.timeout(6000)
    });
    if (!response.ok) return false;
    const data = await response.json();
    return Boolean(data && data.success === true);
  } catch (error) {
    console.error('[turnstile] Verification request failed:', error && error.message ? error.message : error);
    return false;
  }
}

function announceMatch(result) {
  const [userA, userB] = result.users;
  const startedAt = new Date(result.room.createdAt).toISOString();

  for (const [self, partner] of [[userA, userB], [userB, userA]]) {
    const selfSocket = io.sockets.sockets.get(self.socketId);
    if (!selfSocket) continue;
    selfSocket.emit('match:found', {
      partner: formatPartnerForClient(partner),
      you: {
        department: formatPartnerForClient(self).department,
        preferDept: self.preferDept
      },
      startedAt
    });
  }
}

/** Enqueue one connected socket and emit either queue:waiting or match:found. */
function enqueueUser(socket, options) {
  let result;
  try {
    result = matchmaker.enqueue({
      socketId: socket.id,
      preferDept: options.preferDept,
      ownDept: options.ownDept,
      lastPartnerId: options.lastPartnerId || null
    });
  } catch (error) {
    if (error && error.code) {
      emitError(socket, error.code, 'Could not join the queue right now. Please try again.');
      return null;
    }
    throw error;
  }

  if (result.status === 'waiting') {
    const payload = {
      preferDept: options.preferDept,
      ownDept: options.ownDept,
      reason: options.reason || 'initial',
      position: matchmaker.getQueuePosition(socket.id)
    };
    if (options.notice) payload.notice = options.notice;
    socket.emit('queue:waiting', payload);
  } else {
    announceMatch(result);
  }
  return result;
}

/**
 * Re-queues the user who was left behind (after Next, Leave, Report, mute or
 * disconnect). They keep their original preferences. The previous partner id
 * is passed as lastPartnerId so the two are not instantly re-paired.
 */
function requeuePartner(partner, previousPartnerId, reason, notice) {
  if (!partner) return;
  const partnerSocket = io.sockets.sockets.get(partner.socketId);
  if (!partnerSocket || !partnerSocket.connected) return;

  const remaining = getMuteRemaining(partnerSocket);
  if (remaining > 0) {
    partnerSocket.emit('moderation:muted', {
      mutedUntil: partnerSocket.data.mutedUntil,
      retryAfterMs: remaining,
      message: `You're temporarily muted for ${muteDurationText(remaining)}.`
    });
    return;
  }

  enqueueUser(partnerSocket, {
    preferDept: partner.preferDept,
    ownDept: partner.ownDept,
    lastPartnerId: previousPartnerId,
    reason,
    notice
  });
}

// --- Strike handling --------------------------------------------------------

function applyViolationStrike(socket, result) {
  const now = Date.now();
  const strikeWindowMs = config.strikeWindowMs;
  const recent = (socket.data.strikes || []).filter((timestamp) => now - timestamp <= strikeWindowMs);
  recent.push(now);

  if (recent.length >= config.strikeLimit) {
    const mutedUntil = now + config.muteMs;
    socket.data.strikes = [];
    socket.data.mutedUntil = mutedUntil;

    // Remove the rule-breaker from the room immediately. The partner is requeued
    // and is never told whether the other person left, skipped or was muted.
    const teardown = matchmaker.teardownRoom(socket.id);

    socket.emit('chat:blocked', {
      code: result.code,
      message: result.warning,
      strikes: config.strikeLimit,
      strikeLimit: config.strikeLimit,
      remaining: 0,
      muted: true
    });
    socket.emit('moderation:muted', {
      mutedUntil,
      retryAfterMs: config.muteMs,
      message: `You've been muted for ${muteDurationText(config.muteMs)} after ${config.strikeLimit} rule breaks.`
    });

    if (teardown && teardown.partner) {
      requeuePartner(
        teardown.partner,
        socket.id,
        'partner_left',
        'Your stranger left. Looking for someone new...'
      );
    }
    return;
  }

  socket.data.strikes = recent;
  const remaining = Math.max(0, config.strikeLimit - recent.length);
  socket.emit('chat:blocked', {
    code: result.code,
    message: result.warning,
    strikes: recent.length,
    strikeLimit: config.strikeLimit,
    remaining,
    muted: false
  });
}

// --- Socket event handlers ---------------------------------------------------

async function handleQueueJoin(socket, rawPayload) {
  const payload = rawPayload && typeof rawPayload === 'object' && !Array.isArray(rawPayload)
    ? rawPayload
    : {};

  if (socket.data.joining) {
    return emitError(socket, 'BUSY', 'Hold on a moment, your last request is still being checked.');
  }
  if (matchmaker.isInRoom(socket.id)) {
    return emitError(socket, 'ALREADY_CHATTING', 'You are already in a chat.');
  }
  if (matchmaker.isQueued(socket.id)) {
    return emitError(socket, 'ALREADY_WAITING', 'You are already waiting for a stranger.');
  }

  const remainingMute = getMuteRemaining(socket);
  if (remainingMute > 0) {
    return emitError(socket, 'MUTED', "You're temporarily muted. Please wait for the timer to finish.", {
      retryAfterMs: remainingMute,
      mutedUntil: socket.data.mutedUntil
    });
  }

  const preferDept = payload.preferDept === undefined ? 'any' : payload.preferDept;
  const ownDept = payload.ownDept === undefined ? 'none' : payload.ownDept;
  if (typeof preferDept !== 'string' || !DEPARTMENT_VALUES.has(preferDept)) {
    return emitError(socket, 'INVALID_DEPARTMENT', 'Please choose a valid department to meet.');
  }
  if (typeof ownDept !== 'string' || !OWN_DEPARTMENT_VALUES.has(ownDept)) {
    return emitError(socket, 'INVALID_DEPARTMENT', 'Please choose a valid department option.');
  }

  const joinToken = consumeToken(socket, 'join', RATE_LIMITS.join);
  if (!joinToken.allowed) {
    return emitError(socket, 'RATE_LIMIT', 'Whoa, slow down a little. Try again in a moment.', {
      retryAfterMs: joinToken.retryAfterMs
    });
  }

  // Cloudflare Turnstile hook: checked once per socket before its first match.
  // Requeues on the same verified socket do not need a fresh single-use token.
  if (turnstileEnabled && !socket.data.verified) {
    socket.data.joining = true;
    let verified = false;
    try {
      verified = await verifyTurnstile(payload.turnstileToken);
    } finally {
      socket.data.joining = false;
    }

    if (!socket.connected) return;
    if (!verified) {
      return emitError(socket, 'TURNSTILE_FAILED', "We couldn't verify that you're human. Please complete the check and try again.");
    }
    socket.data.verified = true;

    // State could only have changed while awaiting; re-check defensively.
    if (matchmaker.isInRoom(socket.id) || matchmaker.isQueued(socket.id)) return;
    const remainingAfter = getMuteRemaining(socket);
    if (remainingAfter > 0) {
      return emitError(socket, 'MUTED', "You're temporarily muted. Please wait for the timer to finish.", {
        retryAfterMs: remainingAfter,
        mutedUntil: socket.data.mutedUntil
      });
    }
  }

  enqueueUser(socket, { preferDept, ownDept, reason: 'initial' });
}

function handleQueueLeave(socket) {
  if (matchmaker.isInRoom(socket.id)) {
    return emitError(socket, 'IN_CHAT', 'You are already in a chat. Use Leave to end it.');
  }
  const removed = matchmaker.removeFromQueue(socket.id);
  if (!removed) {
    return emitError(socket, 'NOT_WAITING', 'You are not in the queue.');
  }
  socket.emit('queue:left', {});
}

function handleChatNext(socket) {
  if (!matchmaker.isInRoom(socket.id)) {
    return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to skip.');
  }
  const token = consumeToken(socket, 'next', RATE_LIMITS.next);
  if (!token.allowed) {
    return emitError(socket, 'RATE_LIMIT', 'Whoa, slow down a little. Try again in a moment.', {
      retryAfterMs: token.retryAfterMs
    });
  }

  const teardown = matchmaker.teardownRoom(socket.id);
  if (!teardown) return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to skip.');

  // The displaced stranger gets first pick of anyone already waiting.
  if (teardown.partner) {
    requeuePartner(
      teardown.partner,
      socket.id,
      'partner_left',
      'Your stranger moved on. Looking for someone new...'
    );
  }

  enqueueUser(socket, {
    preferDept: teardown.leaver.preferDept,
    ownDept: teardown.leaver.ownDept,
    lastPartnerId: teardown.partner ? teardown.partner.socketId : null,
    reason: 'next'
  });
}

function handleChatLeave(socket) {
  if (!matchmaker.isInRoom(socket.id)) {
    return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to leave.');
  }
  const teardown = matchmaker.teardownRoom(socket.id);
  if (!teardown) return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to leave.');

  socket.emit('chat:closed', { reason: 'you_left' });
  if (teardown.partner) {
    requeuePartner(
      teardown.partner,
      socket.id,
      'partner_left',
      'Your stranger left. Looking for someone new...'
    );
  }
}

function handleChatMessage(socket, rawPayload) {
  const room = matchmaker.getRoomForSocket(socket.id);
  if (!room) {
    return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to send a message to.');
  }

  const remainingMute = getMuteRemaining(socket);
  if (remainingMute > 0) {
    return emitError(socket, 'MUTED', "You're temporarily muted. Please wait for the timer to finish.", {
      retryAfterMs: remainingMute,
      mutedUntil: socket.data.mutedUntil
    });
  }

  // Rate limit first so floods cannot force moderation work.
  const token = consumeToken(socket, 'message', RATE_LIMITS.message);
  if (!token.allowed) {
    return emitError(socket, 'RATE_LIMIT', 'Whoa, slow down a little. Try again in a moment.', {
      retryAfterMs: token.retryAfterMs
    });
  }

  const payload = rawPayload && typeof rawPayload === 'object' ? rawPayload : {};
  const result = moderateMessage(payload.text, { maxLength: config.maxMessageLength });

  if (!result.allowed) {
    if (result.strike) return applyViolationStrike(socket, result);
    return emitError(socket, result.code, result.warning);
  }

  // Forward ONLY after passing moderation. No optimistic delivery.
  const at = new Date();
  const stored = matchmaker.recordMessage(socket.id, result.cleanText, {
    at,
    limit: config.historyLimit
  });
  const partner = room.users.find((user) => user.socketId !== socket.id);
  const messageId = crypto.randomUUID();

  socket.emit('chat:message', {
    id: messageId,
    text: result.cleanText,
    from: 'you',
    at: stored.at
  });

  if (partner) {
    const partnerSocket = io.sockets.sockets.get(partner.socketId);
    if (partnerSocket) {
      partnerSocket.emit('chat:message', {
        id: messageId,
        text: result.cleanText,
        from: 'stranger',
        at: stored.at
      });
    }
  }
}

function handleChatReport(socket) {
  const room = matchmaker.getRoomForSocket(socket.id);
  if (!room) {
    return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to report.');
  }
  const token = consumeToken(socket, 'report', RATE_LIMITS.report);
  if (!token.allowed) {
    return emitError(socket, 'RATE_LIMIT', 'Whoa, slow down a little. Try again in a moment.', {
      retryAfterMs: token.retryAfterMs
    });
  }

  const teardown = matchmaker.teardownRoom(socket.id);
  if (!teardown) return emitError(socket, 'NOT_IN_CHAT', 'There is no active chat to report.');

  // Snapshot ONLY at this explicit moment: last 5-10 messages + minimal metadata.
  const recentMessages = matchmaker.getRecentMessages(room, config.historyLimit).map((message) => ({
    role: message.from === socket.id ? 'reporter' : 'stranger',
    text: message.text,
    at: message.at
  }));

  const report = reportStore.add({
    reporter: {
      sessionId: socket.id,
      department: formatStoredDepartment(teardown.leaver)
    },
    reported: {
      sessionId: teardown.partner ? teardown.partner.socketId : 'unknown',
      department: formatStoredDepartment(teardown.partner)
    },
    recentMessages
  });

  socket.emit('chat:reported', {
    reportId: report.id,
    message: "Report received. Thanks for helping keep USTC Strangers safe. You've left the chat."
  });

  // The reported user is quietly requeued and not told about the report.
  if (teardown.partner) {
    requeuePartner(
      teardown.partner,
      socket.id,
      'partner_left',
      'Your stranger left. Looking for someone new...'
    );
  }
}

// Wrap handlers so a bug in one event can never crash the whole process.
function registerSafely(socket, eventName, handler) {
  socket.on(eventName, (...args) => {
    try {
      const possiblePromise = handler(socket, ...args);
      if (possiblePromise && typeof possiblePromise.catch === 'function') {
        possiblePromise.catch((error) => {
          console.error(`[socket:${eventName}]`, error && error.stack ? error.stack : error);
          emitError(socket, 'SERVER_ERROR', 'Something went wrong. Please try again.');
        });
      }
    } catch (error) {
      console.error(`[socket:${eventName}]`, error && error.stack ? error.stack : error);
      emitError(socket, 'SERVER_ERROR', 'Something went wrong. Please try again.');
    }
  });
}

io.on('connection', (socket) => {
  // Per-connection state. Everything is discarded automatically on disconnect.
  socket.data.verified = !turnstileEnabled;
  socket.data.joining = false;
  socket.data.strikes = [];
  socket.data.mutedUntil = 0;
  socket.data.buckets = Object.create(null);

  broadcastOnlineCount();

  registerSafely(socket, 'queue:join', handleQueueJoin);
  registerSafely(socket, 'queue:leave', (s) => handleQueueLeave(s));
  registerSafely(socket, 'chat:next', (s) => handleChatNext(s));
  registerSafely(socket, 'chat:leave', (s) => handleChatLeave(s));
  registerSafely(socket, 'chat:message', handleChatMessage);
  registerSafely(socket, 'chat:report', (s) => handleChatReport(s));

  socket.on('disconnect', () => {
    try {
      const { teardown } = matchmaker.disconnect(socket.id);
      if (teardown && teardown.partner) {
        requeuePartner(
          teardown.partner,
          socket.id,
          'partner_disconnected',
          'Your stranger disconnected. Looking for someone new...'
        );
      }
    } catch (error) {
      console.error('[socket:disconnect]', error && error.stack ? error.stack : error);
    } finally {
      broadcastOnlineCount();
    }
  });
});

// ---------------------------------------------------------------------------
// Start + graceful shutdown
// ---------------------------------------------------------------------------

/**
 * Starts the HTTP + Socket.IO server. Pass port 0 for an ephemeral port (tests).
 * @returns {Promise<import('net').AddressInfo>}
 */
function start(port = config.port) {
  return new Promise((resolve, reject) => {
    const onError = (error) => {
      server.removeListener('listening', onListening);
      reject(error);
    };
    const onListening = () => {
      server.removeListener('error', onError);
      const address = server.address();
      const shownPort = address && typeof address === 'object' ? address.port : port;
      console.log(`[ustc-strangers] Listening on http://localhost:${shownPort} (${config.nodeEnv})`);
      console.log(`[ustc-strangers] Turnstile: ${turnstileEnabled ? 'ENABLED' : 'disabled'} | Admin reports: ${config.adminToken ? 'enabled' : 'disabled'}`);
      if (config.isProduction && ALLOWED_ORIGINS.size === 0) {
        console.warn('[ustc-strangers] CLIENT_ORIGINS is empty in production - only same-origin browser requests and non-browser clients are allowed.');
      }
      resolve(address);
    };
    server.once('error', onError);
    server.once('listening', onListening);
    server.listen(port, '0.0.0.0');
  });
}

/** Closes Socket.IO clients and the HTTP server (used by tests). */
function stop() {
  return new Promise((resolve) => {
    io.close(() => resolve());
  });
}

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[ustc-strangers] ${signal} received, closing...`);
  const forceExit = setTimeout(() => process.exit(1), 5000);
  forceExit.unref();
  io.close(() => {
    clearTimeout(forceExit);
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('unhandledRejection', (reason) => {
  console.error('[process] Unhandled rejection:', reason);
});

if (require.main === module) {
  start().catch((error) => {
    console.error('[ustc-strangers] Failed to start:', error && error.message ? error.message : error);
    process.exit(1);
  });
}

module.exports = { app, server, io, matchmaker, reportStore, config, start, stop };
