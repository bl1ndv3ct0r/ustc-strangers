'use strict';

/**
 * USTC Strangers - temporary, in-memory report store
 * ---------------------------------------------------------------------------
 * Normal chats are never persisted. A report snapshot is created ONLY when a
 * user explicitly confirms "Report" during an active chat. Reports live in
 * process memory with a TTL (default 24h) and a hard count cap, so they vanish
 * on restart and are automatically pruned. Nothing is written to disk.
 */

const crypto = require('crypto');

const DEFAULT_TTL_MS = 24 * 60 * 60 * 1000;
const DEFAULT_MAX_REPORTS = 500;

class ReportStore {
  constructor(options = {}) {
    this.ttlMs = Number.isFinite(options.ttlMs) && options.ttlMs > 0
      ? options.ttlMs
      : DEFAULT_TTL_MS;
    this.maxReports = Number.isInteger(options.maxReports) && options.maxReports > 0
      ? options.maxReports
      : DEFAULT_MAX_REPORTS;
    /** @type {Array<object>} oldest first */
    this.reports = [];
    this.now = typeof options.now === 'function' ? options.now : () => Date.now();
  }

  prune() {
    const cutoff = this.now();
    let removed = 0;
    while (this.reports.length > 0 && Date.parse(this.reports[0].expiresAt) <= cutoff) {
      this.reports.shift();
      removed += 1;
    }
    return removed;
  }

  /**
   * @param {{
   *   reporter: { sessionId: string, department: string|null },
   *   reported: { sessionId: string, department: string|null },
   *   recentMessages: Array<{ role: 'reporter'|'stranger', text: string, at: string }>
   * }} input
   */
  add(input) {
    this.prune();
    while (this.reports.length >= this.maxReports) {
      this.reports.shift();
    }

    const createdAtMs = this.now();
    const report = {
      id: crypto.randomUUID(),
      createdAt: new Date(createdAtMs).toISOString(),
      expiresAt: new Date(createdAtMs + this.ttlMs).toISOString(),
      reporter: {
        sessionId: input.reporter.sessionId,
        department: input.reporter.department || null
      },
      reported: {
        sessionId: input.reported.sessionId,
        department: input.reported.department || null
      },
      recentMessages: (input.recentMessages || []).slice(-10).map((message) => ({
        role: message.role,
        text: message.text,
        at: message.at
      }))
    };

    this.reports.push(report);
    return structuredClone(report);
  }

  /** Newest first, defensive copy, expired entries omitted. */
  list() {
    this.prune();
    return this.reports
      .slice()
      .reverse()
      .map((report) => structuredClone(report));
  }

  size() {
    this.prune();
    return this.reports.length;
  }

  clear() {
    this.reports.length = 0;
  }
}

module.exports = { ReportStore, DEFAULT_TTL_MS, DEFAULT_MAX_REPORTS };
