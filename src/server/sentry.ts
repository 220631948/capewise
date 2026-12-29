/**
 * ============================================================
 * FILE: src/server/sentry.ts
 * PURPOSE:
 *   Server-side Sentry error monitoring and performance tracing for
 *   CapeWise's Express 5 server runtime.
 *
 * RESPONSIBILITIES:
 *   - Initialize @sentry/node with DSN and environment
 *   - Enforce POPIA and privacy scrubbing on backend error events
 *   - Install Express error handling middleware on the app
 *   - Export error capture and transaction tracking utilities
 *
 * ARCHITECTURE ROLE:
 *   Server observability module under src/server/ imported by server.ts.
 *
 * KEY ELEMENTS:
 *   - initServerSentry: Sentry.init() wrapper with configurable release/environment
 *   - createServerErrorHandler / setupServerErrorHandler: Express 5 error middleware
 *   - registerServerProcessErrorHandlers: unhandledRejection/uncaughtException/signal flush
 *   - serverBeforeSendScrubber: scrubs API keys, bearer tokens, erf owner names,
 *     and database credentials before sending to Sentry
 *
 * DEPENDENCIES:
 *   - @sentry/node
 *   - express
 *   - ../utils/popiaScrubber (SERVER_POPIA_PROFILE)
 *   - ../utils/sentryScrubber (POSTGRES_SECRET_PATTERN, scrubSentryText, scrubSentryEvent)
 *
 * DATA FLOW:
 *   Input:
 *     Server exceptions, Express unhandled route errors, system signals
 *   Output:
 *     Redacted, POPIA-compliant error payloads transmitted to Sentry
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Set enableOpenTelemetrySetup: false in Sentry.init to prevent
 *     competing tracer providers with @azure/monitor-opentelemetry, and attach
 *     request_id and active OpenTelemetry trace_id tags in createServerErrorHandler.
 *   - 2026-12-26: Replaced deprecated Sentry.setupExpressErrorHandler(app) with
 *     Express 5-compatible createServerErrorHandler middleware; added configurable
 *     SENTRY_RELEASE/SENTRY_ENVIRONMENT resolution, flushServerSentry, and
 *     registerServerProcessErrorHandlers for unhandledRejection/uncaughtException/shutdown.
 *   - 2026-12-26: Delegated scrubServerText and serverBeforeSendScrubber to
 *     pure shared modules src/utils/popiaScrubber.ts and src/utils/sentryScrubber.ts.
 *   - 2026-11-01: Initial implementation for Express 5 runtime
 *
 * AI AGENT NOTES:
 *   - Never transmit raw database credentials, Firebase service account keys, or tenant PII
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import type { ErrorRequestHandler, Express, NextFunction, Request, Response } from 'express';
import { SERVER_POPIA_PROFILE } from '../utils/popiaScrubber';
import {
  POSTGRES_SECRET_PATTERN,
  scrubSentryEvent,
  scrubSentryText,
} from '../utils/sentryScrubber';
import { getActiveTraceId } from './telemetry';

export interface ServerSentryEnv {
  SENTRY_DSN?: string;
  VITE_SENTRY_DSN?: string;
  SENTRY_ENVIRONMENT?: string;
  VITE_SENTRY_ENVIRONMENT?: string;
  SENTRY_RELEASE?: string;
  VITE_SENTRY_RELEASE?: string;
  NODE_ENV?: string;
  GITHUB_SHA?: string;
  WEBSITE_COMMIT_ID?: string;
  SCM_COMMIT_ID?: string;
  npm_package_version?: string;
}

export interface ServerSentryConfig {
  dsn: string;
  enabled: boolean;
  environment: string;
  release: string;
  tracesSampleRate: number;
}

export interface ServerErrorHandlerContext {
  method: string;
  path: string;
  status: number;
  requestId?: string;
  traceId?: string;
}

export interface ServerErrorHandlerOptions {
  /** Return true when the error should be captured in Sentry. Defaults to status >= 500. */
  shouldHandleError?: (err: unknown, status: number) => boolean;
  /** Override Sentry capture for deterministic unit testing. */
  capture?: (err: unknown, context: ServerErrorHandlerContext) => void;
  /** Override active OpenTelemetry trace ID lookup for deterministic unit testing. */
  getTraceId?: () => string | undefined;
}

export interface ServerProcessErrorHandlerOptions {
  /** Process-like EventEmitter target (defaults to global `process`). */
  target?: Pick<NodeJS.Process, 'on' | 'off'>;
  /** Override Sentry exception capture for unit testing. */
  capture?: (err: unknown, context?: { tags?: Record<string, string> }) => void;
  /** Override Sentry flush for unit testing. */
  flush?: (timeoutMs: number) => Promise<boolean>;
  /** Override fatal exit handler on uncaughtException (defaults to process.exit). */
  onFatalExit?: (code: number) => void;
  /** Optional graceful shutdown callback invoked on SIGTERM/SIGINT. */
  onShutdown?: (signal: NodeJS.Signals) => Promise<void> | void;
  /** Max time in ms to wait for Sentry flush before exit. Defaults to 2000. */
  flushTimeoutMs?: number;
}

const SERVER_EXTRA_SECRET_PATTERNS = [POSTGRES_SECRET_PATTERN];

export function scrubServerText(input: string): string {
  return scrubSentryText(input, {
    popia: SERVER_POPIA_PROFILE,
    extraSecretPatterns: SERVER_EXTRA_SECRET_PATTERNS,
  });
}

export function serverBeforeSendScrubber(
  event: Sentry.ErrorEvent,
  _hint?: Sentry.EventHint
): Sentry.ErrorEvent | null {
  return scrubSentryEvent(event, scrubServerText);
}

function isBodyParserFailure(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const type = (err as { type?: unknown }).type;
  return (
    type === 'entity.parse.failed' ||
    type === 'entity.verify.failed' ||
    type === 'entity.too.large'
  );
}

/**
 * Resolve HTTP status code from an Express error object.
 */
export function resolveErrorStatusCode(err: unknown): number {
  if (isBodyParserFailure(err)) {
    return (err as { type?: string }).type === 'entity.too.large' ? 413 : 400;
  }
  const status =
    (err as { status?: unknown; statusCode?: unknown })?.status ??
    (err as { status?: unknown; statusCode?: unknown })?.statusCode;
  if (typeof status === 'number' && status >= 400 && status <= 599) {
    return status;
  }
  return 500;
}

/**
 * Resolve server Sentry environment from env vars with sensible defaults.
 */
export function resolveServerSentryEnvironment(
  env: ServerSentryEnv = process.env
): string {
  const explicit = (
    env.SENTRY_ENVIRONMENT ||
    env.VITE_SENTRY_ENVIRONMENT ||
    ''
  ).trim();
  if (explicit) return explicit;
  const nodeEnv = (env.NODE_ENV || '').trim();
  return nodeEnv || 'development';
}

/**
 * Resolve server Sentry release from env vars without hardcoding a stale version.
 */
export function resolveServerSentryRelease(
  env: ServerSentryEnv = process.env
): string {
  const explicit = (env.SENTRY_RELEASE || env.VITE_SENTRY_RELEASE || '').trim();
  if (explicit) return explicit;

  const sha = (
    env.GITHUB_SHA ||
    env.WEBSITE_COMMIT_ID ||
    env.SCM_COMMIT_ID ||
    ''
  ).trim();
  if (sha) return `capewise@${sha.slice(0, 7)}`;

  const pkgVersion = (env.npm_package_version || '').trim();
  if (pkgVersion && pkgVersion !== '0.0.0') {
    return `capewise@${pkgVersion}`;
  }
  return 'capewise@dev';
}

/**
 * Resolve the complete server Sentry configuration for initialization or testing.
 */
export function getServerSentryConfig(
  env: ServerSentryEnv = process.env
): ServerSentryConfig {
  const dsn = (env.SENTRY_DSN || env.VITE_SENTRY_DSN || '').trim();
  const environment = resolveServerSentryEnvironment(env);
  const isProd = environment === 'production' || env.NODE_ENV === 'production';

  return {
    dsn,
    enabled: Boolean(dsn),
    environment,
    release: resolveServerSentryRelease(env),
    tracesSampleRate: isProd ? 0.1 : 1.0,
  };
}

/**
 * Returns true when the server Sentry SDK client has been initialized.
 */
export function isServerSentryEnabled(): boolean {
  return Sentry.isInitialized();
}

/**
 * Flush queued server Sentry events cleanly; resolves immediately when Sentry is disabled.
 */
export async function flushServerSentry(timeoutMs = 2000): Promise<boolean> {
  if (!Sentry.isInitialized()) {
    return true;
  }
  try {
    return await Sentry.flush(timeoutMs);
  } catch {
    return false;
  }
}

/**
 * Initialize Sentry on the Node/Express server.
 * Strictly optional: no-op when SENTRY_DSN (and VITE_SENTRY_DSN) is unset.
 */
export function initServerSentry(env: ServerSentryEnv = process.env): boolean {
  const config = getServerSentryConfig(env);

  if (!config.dsn) {
    console.warn('[ServerSentry] No DSN provided, server telemetry disabled');
    return false;
  }

  Sentry.init({
    dsn: config.dsn,
    environment: config.environment,
    release: config.release,
    tracesSampleRate: config.tracesSampleRate,
    // Keep Azure Monitor as the sole global OpenTelemetry TracerProvider so
    // @sentry/node does not conflict with or double-instrument Express 5 / HTTP.
    enableOpenTelemetrySetup: false,
    beforeSend: serverBeforeSendScrubber,
  });

  return true;
}

function resolveSentryRequestId(req: Request, res: Response): string | undefined {
  const reqWithId = req as Request & { id?: unknown };
  if (typeof reqWithId.id === 'string' && reqWithId.id.trim()) {
    return reqWithId.id.trim();
  }
  if (typeof reqWithId.id === 'number') {
    return String(reqWithId.id);
  }
  if (typeof res.getHeader === 'function') {
    const resHeader = res.getHeader('x-request-id');
    if (typeof resHeader === 'string' && resHeader.trim()) {
      return resHeader.trim();
    }
  }
  const incoming = req.headers?.['x-request-id'] ?? req.headers?.['x-ms-request-id'];
  const raw = Array.isArray(incoming) ? incoming[0] : incoming;
  if (typeof raw === 'string' && raw.trim()) {
    return raw.trim();
  }
  return undefined;
}

/**
 * Create an Express 5-compatible error-handling middleware that captures 5xx
 * server errors via Sentry.captureException without using deprecated
 * Sentry.setupExpressErrorHandler(app), while always forwarding `next(err)`
 * to preserve downstream HTTP responses and status codes.
 */
export function createServerErrorHandler(
  options: ServerErrorHandlerOptions = {}
): ErrorRequestHandler {
  const shouldHandleError =
    options.shouldHandleError ?? ((_err: unknown, status: number) => status >= 500);
  const getTraceId = options.getTraceId ?? getActiveTraceId;
  const capture =
    options.capture ??
    ((err: unknown, ctx: ServerErrorHandlerContext) => {
      Sentry.withScope((scope) => {
        scope.setTag('http.method', ctx.method);
        if (ctx.requestId) {
          scope.setTag('request_id', ctx.requestId);
        }
        if (ctx.traceId) {
          scope.setTag('trace_id', ctx.traceId);
        }
        scope.setExtra('http.path', ctx.path);
        scope.setExtra('http.status_code', ctx.status);
        Sentry.captureException(err);
      });
    });

  return (
    err: unknown,
    req: Request,
    res: Response,
    next: NextFunction
  ): void => {
    const status = resolveErrorStatusCode(err);
    if (shouldHandleError(err, status)) {
      try {
        capture(err, {
          method: req.method || 'UNKNOWN',
          path: req.path || '/',
          status,
          requestId: resolveSentryRequestId(req, res),
          traceId: getTraceId(),
        });
      } catch {
        // Telemetry must never break the Express error response chain.
      }
    }
    next(err);
  };
}

/**
 * Mount Sentry error handler on the Express application.
 * Must be registered AFTER all route handlers and BEFORE any custom error middleware.
 */
export function setupServerErrorHandler(app: Express): void {
  app.use(createServerErrorHandler());
}

/**
 * Register process-level unhandledRejection, uncaughtException, and optional
 * SIGTERM/SIGINT graceful shutdown flush handlers.
 * Returns a cleanup function that unregisters the listeners.
 */
export function registerServerProcessErrorHandlers(
  options: ServerProcessErrorHandlerOptions = {}
): () => void {
  const target = options.target ?? process;
  const capture =
    options.capture ??
    ((err: unknown, ctx?: { tags?: Record<string, string> }) => {
      Sentry.captureException(err, ctx);
    });
  const flush = options.flush ?? flushServerSentry;
  const onFatalExit = options.onFatalExit ?? ((code: number) => process.exit(code));
  const flushTimeoutMs = options.flushTimeoutMs ?? 2000;

  let shuttingDown = false;

  const handleUnhandledRejection = (reason: unknown): void => {
    const message = reason instanceof Error ? reason.message : String(reason);
    if (message.includes('Could not load the default credentials')) {
      console.warn(
        '[SERVER] Ignored google-gax missing ADC rejection:',
        message
      );
      return;
    }
    console.error('[SERVER] Unhandled promise rejection:', reason);
    try {
      capture(reason, { tags: { mechanism: 'unhandledRejection' } });
    } catch {
      // Telemetry must never throw inside a process error handler.
    }
    void flush(flushTimeoutMs);
  };

  const handleUncaughtException = (err: Error): void => {
    console.error('[SERVER] Uncaught exception:', err);
    try {
      capture(err, { tags: { mechanism: 'uncaughtException' } });
    } catch {
      // Telemetry must never block fatal shutdown.
    }
    if (shuttingDown) return;
    shuttingDown = true;
    void Promise.resolve(flush(flushTimeoutMs)).finally(() => {
      onFatalExit(1);
    });
  };

  const handleSignal = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return;
    shuttingDown = true;
    void Promise.resolve()
      .then(() => options.onShutdown?.(signal))
      .catch((err) => {
        console.error(`[SERVER] Error during ${signal} shutdown:`, err);
      })
      .finally(() => {
        void Promise.resolve(flush(flushTimeoutMs)).finally(() => {
          onFatalExit(0);
        });
      });
  };

  target.on('unhandledRejection', handleUnhandledRejection);
  target.on('uncaughtException', handleUncaughtException);
  if (options.onShutdown) {
    target.on('SIGTERM', handleSignal);
    target.on('SIGINT', handleSignal);
  }

  return () => {
    target.off('unhandledRejection', handleUnhandledRejection);
    target.off('uncaughtException', handleUncaughtException);
    if (options.onShutdown) {
      target.off('SIGTERM', handleSignal);
      target.off('SIGINT', handleSignal);
    }
  };
}

export const captureServerException = Sentry.captureException;
export const captureServerMessage = Sentry.captureMessage;

export default Sentry;
