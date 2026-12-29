/**
 * ============================================================
 * FILE: src/server/http/upstreamResilience.ts
 * PURPOSE:
 *   Shared in-memory upstream resilience layer for Express proxy and AI
 *   routes. Combines per-provider circuit breaking, single-flight request
 *   coalescing, bounded timeout enforcement, and POPIA-scrubbed Sentry
 *   error/state-transition reporting.
 *
 * RESPONSIBILITIES:
 *   - UpstreamCircuitBreaker: bounded per-provider closed/open/half-open state machine
 *   - SingleFlightCoalescer: deduplicates concurrent identical cache-miss fetches
 *   - UpstreamResilienceClient: unified execute() facade with timeout + circuit + telemetry
 *   - Typed upstream error classes: UpstreamCircuitOpenError (503),
 *     UpstreamTimeoutError (504), UpstreamBadResponseError (502)
 *   - POPIA-scrubbed Sentry reporting via captureServerException / captureServerMessage
 *
 * ARCHITECTURE ROLE:
 *   Shared HTTP infrastructure module under src/server/http/ consumed by
 *   cctCadastreProxyRoute.ts, geocodeRoutes.ts, and geminiRoutes.ts.
 *   Uses bounded in-memory state per server process (no external Redis store).
 *
 * DEPENDENCIES:
 *   - ../sentry (captureServerException, captureServerMessage, scrubServerText)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for /api/cct-cadastre, /api/geocode/*,
 *     /api/gemini, and /api/spatial-analyze upstream resilience.
 *
 * AI AGENT NOTES:
 *   - Never include raw API keys, internal IPs, or POPIA fields in error messages
 *     or Sentry tags/extras; always scrub dynamic text via scrubServerText().
 * ============================================================
 */

import {
  captureServerException,
  captureServerMessage,
  scrubServerText,
} from '../sentry.ts';

export type CircuitState = 'closed' | 'open' | 'half-open';

export interface TelemetryCaptureContext {
  level?: 'fatal' | 'error' | 'warning' | 'log' | 'info' | 'debug';
  tags?: Record<string, string>;
  extra?: Record<string, unknown>;
}

export interface UpstreamTelemetrySink {
  captureException: (err: unknown, context?: TelemetryCaptureContext) => void;
  captureMessage: (message: string, context?: TelemetryCaptureContext) => void;
}

export interface CircuitStateChangeEvent {
  provider: string;
  route: string;
  previousState: CircuitState;
  nextState: CircuitState;
  consecutiveFailures: number;
  resetTimeoutMs: number;
}

export interface CircuitBreakerOptions {
  /** Consecutive failures required to open the circuit. Defaults to 5. */
  failureThreshold?: number;
  /** Cooldown window in ms before transitioning open -> half-open. Defaults to 30000. */
  resetTimeoutMs?: number;
  /** Injectable clock for deterministic testing. Defaults to Date.now. */
  now?: () => number;
  /** Optional state-change observer callback. */
  onStateChange?: (event: CircuitStateChangeEvent) => void;
}

export interface UpstreamResilienceClientOptions {
  defaultCircuitBreaker?: CircuitBreakerOptions;
  providerCircuitBreakers?: Record<string, CircuitBreakerOptions>;
  telemetry?: UpstreamTelemetrySink;
  now?: () => number;
}

export interface ExecuteResilientOptions {
  provider: string;
  route: string;
  timeoutMs: number;
  coalesceKey?: string;
  /** Return false if an error should not count toward tripping the circuit (e.g. 429 quota). Defaults to true. */
  shouldTripCircuit?: (err: unknown) => boolean;
  /** Return false if an error should not be reported to Sentry. Defaults to true. */
  shouldReportError?: (err: unknown) => boolean;
}

export const DEFAULT_FAILURE_THRESHOLD = 5;
export const DEFAULT_RESET_TIMEOUT_MS = 30_000;

const reportedErrors = new WeakSet<object>();

export function markErrorReported(err: unknown): void {
  if (err && typeof err === 'object') {
    reportedErrors.add(err);
  }
}

export function isErrorReported(err: unknown): boolean {
  return Boolean(err && typeof err === 'object' && reportedErrors.has(err));
}

export class UpstreamCircuitOpenError extends Error {
  readonly statusCode = 503;
  readonly provider: string;
  readonly route: string;
  readonly retryAfterMs: number;

  constructor(provider: string, route: string, retryAfterMs: number) {
    super(`Upstream circuit breaker open for ${provider}`);
    this.name = 'UpstreamCircuitOpenError';
    this.provider = provider;
    this.route = route;
    this.retryAfterMs = Math.max(0, retryAfterMs);
  }
}

export class UpstreamTimeoutError extends Error {
  readonly statusCode = 504;
  readonly provider: string;
  readonly route: string;
  readonly timeoutMs: number;

  constructor(provider: string, route: string, timeoutMs: number) {
    super(`Upstream request timed out for ${provider} after ${timeoutMs}ms`);
    this.name = 'UpstreamTimeoutError';
    this.provider = provider;
    this.route = route;
    this.timeoutMs = timeoutMs;
  }
}

export class UpstreamBadResponseError extends Error {
  readonly statusCode = 502;
  readonly provider: string;
  readonly route: string;
  readonly clientMessage: string;
  readonly failureKind: string;
  readonly upstreamStatus?: number;

  constructor(options: {
    provider: string;
    route: string;
    clientMessage: string;
    failureKind: string;
    upstreamStatus?: number;
  }) {
    super(options.clientMessage);
    this.name = 'UpstreamBadResponseError';
    this.provider = options.provider;
    this.route = options.route;
    this.clientMessage = options.clientMessage;
    this.failureKind = options.failureKind;
    if (options.upstreamStatus !== undefined) {
      this.upstreamStatus = options.upstreamStatus;
    }
  }
}

export function isTimeoutError(err: unknown): boolean {
  if (err instanceof UpstreamTimeoutError) return true;
  if (err instanceof Error) {
    if (err.name === 'TimeoutError' || err.name === 'AbortError') return true;
    if (err.cause instanceof Error && (err.cause.name === 'TimeoutError' || err.cause.name === 'AbortError')) {
      return true;
    }
  }
  return false;
}

export function classifyFailureKind(err: unknown): string {
  if (err instanceof UpstreamCircuitOpenError) return 'circuit_open';
  if (isTimeoutError(err)) return 'timeout';
  if (err instanceof UpstreamBadResponseError) return err.failureKind;
  return 'network_or_provider_error';
}

function createScrubbedError(err: unknown, provider: string, failureKind: string): Error {
  const rawMessage = err instanceof Error ? err.message : String(err);
  const scrubbedMessage = scrubServerText(rawMessage || `${provider} upstream failure`);
  const sanitized = new Error(scrubbedMessage);
  sanitized.name = err instanceof Error ? err.name : 'UpstreamError';
  if (err instanceof Error && err.stack) {
    sanitized.stack = scrubServerText(err.stack);
  }
  (sanitized as Error & { failureKind?: string }).failureKind = failureKind;
  return sanitized;
}

export const defaultSentryTelemetrySink: UpstreamTelemetrySink = {
  captureException(err: unknown, context?: TelemetryCaptureContext): void {
    try {
      captureServerException(err, context);
    } catch {
      // Telemetry must never break HTTP responses.
    }
  },
  captureMessage(message: string, context?: TelemetryCaptureContext): void {
    try {
      captureServerMessage(message, context);
    } catch {
      // Telemetry must never break HTTP responses.
    }
  },
};

export interface CircuitBreakerSnapshot {
  provider: string;
  state: CircuitState;
  consecutiveFailures: number;
  openedAt: number | null;
  retryAfterMs: number;
}

export class UpstreamCircuitBreaker {
  readonly provider: string;
  private readonly failureThreshold: number;
  private readonly resetTimeoutMs: number;
  private readonly now: () => number;
  private readonly onStateChange?: (event: CircuitStateChangeEvent) => void;
  private readonly telemetry: UpstreamTelemetrySink;

  private state: CircuitState = 'closed';
  private consecutiveFailures = 0;
  private openedAt: number | null = null;
  private halfOpenProbeInFlight = false;

  constructor(
    provider: string,
    options: CircuitBreakerOptions = {},
    telemetry: UpstreamTelemetrySink = defaultSentryTelemetrySink
  ) {
    this.provider = provider;
    this.failureThreshold = Math.max(1, options.failureThreshold ?? DEFAULT_FAILURE_THRESHOLD);
    this.resetTimeoutMs = Math.max(1, options.resetTimeoutMs ?? DEFAULT_RESET_TIMEOUT_MS);
    this.now = options.now ?? Date.now;
    this.onStateChange = options.onStateChange;
    this.telemetry = telemetry;
  }

  private transition(nextState: CircuitState, route: string): void {
    if (this.state === nextState) return;
    const previousState = this.state;
    this.state = nextState;
    if (nextState === 'open') {
      this.openedAt = this.now();
      this.halfOpenProbeInFlight = false;
    } else if (nextState === 'closed') {
      this.openedAt = null;
      this.consecutiveFailures = 0;
      this.halfOpenProbeInFlight = false;
    }

    const event: CircuitStateChangeEvent = {
      provider: this.provider,
      route,
      previousState,
      nextState,
      consecutiveFailures: this.consecutiveFailures,
      resetTimeoutMs: this.resetTimeoutMs,
    };

    try {
      this.onStateChange?.(event);
    } catch {
      // Observer must never throw into request flow.
    }

    const level = nextState === 'open' ? 'warning' : 'info';
    this.telemetry.captureMessage(
      scrubServerText(
        `Upstream circuit breaker ${this.provider} transitioned ${previousState} -> ${nextState}`
      ),
      {
        level,
        tags: {
          provider: this.provider,
          route,
          circuit_event: 'state_transition',
          circuit_state: nextState,
          circuit_previous_state: previousState,
        },
        extra: {
          consecutiveFailures: this.consecutiveFailures,
          resetTimeoutMs: this.resetTimeoutMs,
        },
      }
    );
  }

  getState(route = 'unknown'): CircuitState {
    if (this.state === 'open' && this.openedAt !== null) {
      if (this.now() >= this.openedAt + this.resetTimeoutMs) {
        this.transition('half-open', route);
      }
    }
    return this.state;
  }

  getRetryAfterMs(): number {
    if (this.state !== 'open' || this.openedAt === null) return 0;
    return Math.max(0, this.openedAt + this.resetTimeoutMs - this.now());
  }

  acquirePermit(route: string): boolean {
    const current = this.getState(route);
    if (current === 'closed') {
      return true;
    }
    if (current === 'half-open') {
      if (this.halfOpenProbeInFlight) {
        return false;
      }
      this.halfOpenProbeInFlight = true;
      return true;
    }
    return false;
  }

  recordSuccess(route: string): void {
    this.consecutiveFailures = 0;
    this.halfOpenProbeInFlight = false;
    if (this.state !== 'closed') {
      this.transition('closed', route);
    }
  }

  recordFailure(route: string): void {
    this.consecutiveFailures += 1;
    this.halfOpenProbeInFlight = false;
    if (this.state === 'half-open' || this.consecutiveFailures >= this.failureThreshold) {
      if (this.state === 'open') {
        this.openedAt = this.now();
      } else {
        this.transition('open', route);
      }
    }
  }

  reset(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
    this.openedAt = null;
    this.halfOpenProbeInFlight = false;
  }

  getSnapshot(): CircuitBreakerSnapshot {
    return {
      provider: this.provider,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      openedAt: this.openedAt,
      retryAfterMs: this.getRetryAfterMs(),
    };
  }
}

export class SingleFlightCoalescer {
  private readonly inFlight = new Map<string, Promise<unknown>>();

  get size(): number {
    return this.inFlight.size;
  }

  has(key: string): boolean {
    return this.inFlight.has(key);
  }

  run<T>(key: string, fn: () => Promise<T>): Promise<T> {
    const existing = this.inFlight.get(key) as Promise<T> | undefined;
    if (existing) {
      return existing;
    }

    const promise = Promise.resolve()
      .then(fn)
      .finally(() => {
        if (this.inFlight.get(key) === promise) {
          this.inFlight.delete(key);
        }
      });

    this.inFlight.set(key, promise);
    return promise;
  }
}

export async function runWithTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  options: { provider: string; route: string; timeoutMs: number }
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;

  const timeoutPromise = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const timeoutErr = new UpstreamTimeoutError(
        options.provider,
        options.route,
        options.timeoutMs
      );
      controller.abort(timeoutErr);
      reject(timeoutErr);
    }, options.timeoutMs);
  });

  try {
    return await Promise.race([Promise.resolve().then(() => fn(controller.signal)), timeoutPromise]);
  } catch (err: unknown) {
    if (controller.signal.aborted && controller.signal.reason instanceof UpstreamTimeoutError) {
      throw controller.signal.reason;
    }
    if (isTimeoutError(err) && !(err instanceof UpstreamTimeoutError)) {
      throw new UpstreamTimeoutError(options.provider, options.route, options.timeoutMs);
    }
    throw err;
  } finally {
    if (timer !== undefined) {
      clearTimeout(timer);
    }
  }
}

export class UpstreamResilienceClient {
  private readonly breakers = new Map<string, UpstreamCircuitBreaker>();
  private readonly coalescer = new SingleFlightCoalescer();
  private readonly defaultBreakerOptions: CircuitBreakerOptions;
  private readonly providerBreakerOptions: Record<string, CircuitBreakerOptions>;
  readonly telemetry: UpstreamTelemetrySink;

  constructor(options: UpstreamResilienceClientOptions = {}) {
    this.telemetry = options.telemetry ?? defaultSentryTelemetrySink;
    this.defaultBreakerOptions = {
      ...(options.now ? { now: options.now } : {}),
      ...options.defaultCircuitBreaker,
    };
    this.providerBreakerOptions = options.providerCircuitBreakers ?? {};
  }

  getCircuitBreaker(provider: string): UpstreamCircuitBreaker {
    let breaker = this.breakers.get(provider);
    if (!breaker) {
      const specific = this.providerBreakerOptions[provider] ?? {};
      breaker = new UpstreamCircuitBreaker(
        provider,
        { ...this.defaultBreakerOptions, ...specific },
        this.telemetry
      );
      this.breakers.set(provider, breaker);
    }
    return breaker;
  }

  getSingleFlightCoalescer(): SingleFlightCoalescer {
    return this.coalescer;
  }

  reportFailure(err: unknown, context: { provider: string; route: string; extra?: Record<string, unknown> }): void {
    if (isErrorReported(err)) return;
    markErrorReported(err);

    const failureKind = classifyFailureKind(err);
    const scrubbedErr = createScrubbedError(err, context.provider, failureKind);
    this.telemetry.captureException(scrubbedErr, {
      level: 'error',
      tags: {
        provider: context.provider,
        route: context.route,
        failure_kind: failureKind,
      },
      extra: {
        ...(err instanceof UpstreamBadResponseError && err.upstreamStatus !== undefined
          ? { upstreamStatus: err.upstreamStatus }
          : {}),
        ...(err instanceof UpstreamTimeoutError ? { timeoutMs: err.timeoutMs } : {}),
        ...(context.extra ?? {}),
      },
    });
  }

  async execute<T>(
    options: ExecuteResilientOptions,
    fn: (signal: AbortSignal) => Promise<T>
  ): Promise<T> {
    const runAttempt = async (): Promise<T> => {
      const breaker = this.getCircuitBreaker(options.provider);
      if (!breaker.acquirePermit(options.route)) {
        const retryAfterMs = breaker.getRetryAfterMs();
        const openErr = new UpstreamCircuitOpenError(options.provider, options.route, retryAfterMs);
        markErrorReported(openErr);
        this.telemetry.captureMessage(
          scrubServerText(`Upstream circuit breaker open fast-fail for ${options.provider}`),
          {
            level: 'warning',
            tags: {
              provider: options.provider,
              route: options.route,
              circuit_event: 'circuit_open_rejected',
              circuit_state: 'open',
            },
            extra: { retryAfterMs },
          }
        );
        throw openErr;
      }

      try {
        const result = await runWithTimeout(fn, {
          provider: options.provider,
          route: options.route,
          timeoutMs: options.timeoutMs,
        });
        breaker.recordSuccess(options.route);
        return result;
      } catch (err: unknown) {
        const shouldTrip = options.shouldTripCircuit ? options.shouldTripCircuit(err) : true;
        if (shouldTrip) {
          breaker.recordFailure(options.route);
        }
        const shouldReport = options.shouldReportError ? options.shouldReportError(err) : true;
        if (shouldReport) {
          this.reportFailure(err, {
            provider: options.provider,
            route: options.route,
          });
        }
        throw err;
      }
    };

    if (options.coalesceKey) {
      return this.coalescer.run(options.coalesceKey, runAttempt);
    }
    return runAttempt();
  }
}
