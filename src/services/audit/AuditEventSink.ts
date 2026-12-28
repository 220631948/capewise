/**
 * ============================================================
 * FILE: src/services/audit/AuditEventSink.ts
 * PURPOSE:
 *   Pluggable secondary external audit event sink abstractions for
 *   CapeWise's SIEM and security alerting pipeline. Provides async
 *   webhook delivery, composite fan-out, and a resilient wrapper with
 *   strict per-attempt timeouts, bounded retries, and a circuit breaker
 *   that falls back cleanly to primary Firestore persistence.
 *
 * RESPONSIBILITIES:
 *   - Define the AuditEventSink interface consumed by AuditLogService
 *   - Deliver redacted AuditLogEntry payloads to external SIEM webhooks
 *     with strict AbortSignal timeouts so downstream latency never blocks
 *     Express request responses
 *   - Wrap any sink with bounded retries and a circuit breaker so sustained
 *     SIEM outages fail open to Firestore without cascading failures
 *
 * ARCHITECTURE ROLE:
 *   Core audit pipeline extension under src/services/audit/, re-exported
 *   from AuditLogService.ts and wired by src/server/auditSinks.ts and server.ts.
 *
 * KEY ELEMENTS:
 *   - AuditEventSink, AuditSinkLogger
 *   - WebhookAuditSink, WebhookAuditSinkOptions
 *   - ResilientAuditSink, ResilientAuditSinkOptions, CircuitBreakerState
 *   - CompositeAuditSink
 *
 * DEPENDENCIES:
 *   - ./AuditLogService.ts (type-only AuditLogEntry)
 *
 * DATA FLOW:
 *   Input: Redacted AuditLogEntry from AuditLogService.logEvent
 *   Output: Asynchronous best-effort delivery to external SIEM collectors
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation of pluggable SIEM sink, bounded
 *     retry, strict timeout, and circuit-breaker fallback.
 * ============================================================
 */

import type { AuditLogEntry } from './AuditLogService.ts';

export interface AuditEventSink {
  readonly name?: string;
  send(entry: AuditLogEntry): Promise<void>;
}

export interface AuditSinkLogger {
  warn(message: string, meta?: Record<string, unknown>): void;
  error(message: string, meta?: Record<string, unknown>): void;
}

export type CircuitBreakerState = 'closed' | 'open' | 'half_open';

export interface WebhookAuditSinkOptions {
  url: string;
  authToken?: string;
  apiKeyHeader?: string;
  apiKey?: string;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  headers?: Record<string, string>;
}

/**
 * Delivers redacted audit entries as JSON POST requests to an external SIEM
 * webhook collector with a strict per-request timeout.
 */
export class WebhookAuditSink implements AuditEventSink {
  readonly name = 'siem-webhook';
  private readonly url: string;
  private readonly authToken?: string;
  private readonly apiKeyHeader?: string;
  private readonly apiKey?: string;
  private readonly timeoutMs: number;
  private readonly fetchImpl: typeof fetch;
  private readonly extraHeaders: Record<string, string>;

  constructor(options: WebhookAuditSinkOptions) {
    this.url = options.url;
    this.authToken = options.authToken;
    this.apiKeyHeader = options.apiKeyHeader;
    this.apiKey = options.apiKey;
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.fetchImpl = options.fetchImpl ?? globalThis.fetch;
    this.extraHeaders = options.headers ?? {};
  }

  async send(entry: AuditLogEntry): Promise<void> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new Error(`SIEM webhook timeout after ${this.timeoutMs}ms`)), this.timeoutMs);
    if (typeof timer.unref === 'function') {
      timer.unref();
    }

    const headers: Record<string, string> = {
      'content-type': 'application/json',
      'x-capewise-audit-id': entry.id,
      ...(entry.correlationId ? { 'x-correlation-id': entry.correlationId } : {}),
      ...this.extraHeaders,
    };
    if (this.authToken) {
      headers.authorization = `Bearer ${this.authToken}`;
    }
    if (this.apiKeyHeader && this.apiKey) {
      headers[this.apiKeyHeader] = this.apiKey;
    }

    try {
      const response = await this.fetchImpl(this.url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          source: 'capewise',
          schemaVersion: '1.0',
          event: entry,
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        throw new Error(`SIEM webhook responded with HTTP ${response.status}`);
      }
    } finally {
      clearTimeout(timer);
    }
  }
}

export interface ResilientAuditSinkOptions {
  /** Per-attempt timeout in milliseconds (default: 3000ms). */
  timeoutMs?: number;
  /** Number of retry attempts after the initial attempt (default: 2). */
  maxRetries?: number;
  /** Base backoff delay between retries in ms (default: 100ms). */
  baseDelayMs?: number;
  /** Consecutive failures required to open the circuit breaker (default: 5). */
  failureThreshold?: number;
  /** Milliseconds to keep the circuit open before allowing a probe (default: 60000ms). */
  resetTimeoutMs?: number;
  /** Clock provider for deterministic unit testing. */
  now?: () => number;
  /** Sleep provider for deterministic unit testing. */
  sleep?: (ms: number) => Promise<void>;
  /** Optional structured logger for circuit-breaker / delivery diagnostics. */
  logger?: AuditSinkLogger;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(resolve, ms);
    if (typeof t.unref === 'function') {
      t.unref();
    }
  });
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

/**
 * Wraps an AuditEventSink with strict per-attempt timeouts, bounded retries,
 * and a circuit breaker so external collector failures fall back cleanly to
 * the primary Firestore audit store without throwing.
 */
export class ResilientAuditSink implements AuditEventSink {
  readonly name: string;
  private readonly inner: AuditEventSink;
  private readonly timeoutMs: number;
  private readonly maxRetries: number;
  private readonly baseDelayMs: number;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly logger?: AuditSinkLogger;

  private consecutiveFailures = 0;
  private state: CircuitBreakerState = 'closed';
  private openedAt = 0;
  private droppedCount = 0;

  constructor(inner: AuditEventSink, options: ResilientAuditSinkOptions = {}) {
    this.inner = inner;
    this.name = `resilient(${inner.name ?? 'sink'})`;
    this.timeoutMs = options.timeoutMs ?? 3000;
    this.maxRetries = Math.max(0, options.maxRetries ?? 2);
    this.baseDelayMs = Math.max(0, options.baseDelayMs ?? 100);
    this.failureThreshold = Math.max(1, options.failureThreshold ?? 5);
    this.resetTimeoutMs = Math.max(1, options.resetTimeoutMs ?? 60_000);
    this.now = options.now ?? (() => Date.now());
    this.sleep = options.sleep ?? defaultSleep;
    this.logger = options.logger;
  }

  getCircuitState(): CircuitBreakerState {
    if (this.state === 'open' && this.now() - this.openedAt >= this.resetTimeoutMs) {
      return 'half_open';
    }
    return this.state;
  }

  getStats(): {
    state: CircuitBreakerState;
    consecutiveFailures: number;
    droppedCount: number;
  } {
    return {
      state: this.getCircuitState(),
      consecutiveFailures: this.consecutiveFailures,
      droppedCount: this.droppedCount,
    };
  }

  async send(entry: AuditLogEntry): Promise<void> {
    const currentState = this.getCircuitState();
    if (currentState === 'open') {
      this.droppedCount += 1;
      this.logger?.warn('[AUDIT_SINK] Circuit open; falling back to primary Firestore store', {
        sink: this.inner.name ?? 'sink',
        entryId: entry.id,
        action: entry.action,
        droppedCount: this.droppedCount,
      });
      return;
    }

    if (currentState === 'half_open') {
      this.state = 'half_open';
    }

    let lastError: unknown;
    const totalAttempts = this.maxRetries + 1;

    for (let attempt = 0; attempt < totalAttempts; attempt++) {
      try {
        await withTimeout(
          this.inner.send(entry),
          this.timeoutMs,
          `Audit sink ${this.inner.name ?? 'sink'}`
        );
        this.consecutiveFailures = 0;
        this.state = 'closed';
        return;
      } catch (err) {
        lastError = err;
        if (attempt < totalAttempts - 1 && this.baseDelayMs > 0) {
          const delayMs = this.baseDelayMs * Math.pow(2, attempt);
          await this.sleep(delayMs);
        }
      }
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold || this.state === 'half_open') {
      this.state = 'open';
      this.openedAt = this.now();
    }

    this.logger?.error('[AUDIT_SINK] External delivery failed; primary Firestore record preserved', {
      sink: this.inner.name ?? 'sink',
      entryId: entry.id,
      action: entry.action,
      correlationId: entry.correlationId,
      consecutiveFailures: this.consecutiveFailures,
      circuitState: this.state,
      error: lastError instanceof Error ? lastError.message : String(lastError),
    });
  }
}

/**
 * Fans out an audit entry to multiple secondary sinks concurrently.
 */
export class CompositeAuditSink implements AuditEventSink {
  readonly name = 'composite';
  private readonly sinks: readonly AuditEventSink[];

  constructor(sinks: readonly AuditEventSink[]) {
    this.sinks = sinks;
  }

  async send(entry: AuditLogEntry): Promise<void> {
    await Promise.allSettled(this.sinks.map((sink) => sink.send(entry)));
  }
}
