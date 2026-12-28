/**
 * ============================================================
 * FILE: functions/src/telemetry.ts
 * PURPOSE:
 *   Package-local structured logging and Sentry error telemetry helper
 *   shared across all Cloud Functions in `functions/src/`.
 *
 * RESPONSIBILITIES:
 *   - Lazily initialize `@sentry/node` when `SENTRY_DSN` is configured
 *   - Degrade gracefully when `SENTRY_DSN` is unset (local emulators/tests)
 *   - Expose structured `firebase-functions/logger` helpers (`logInfo`,
 *     `logWarn`, `logError`) with consistent function/document metadata
 *   - Scrub sensitive keys (prompts, queries, tokens, emails, invite codes,
 *     secrets) before emitting structured logs or Sentry tags/extras
 *   - Capture exceptions to both Cloud Logging and Sentry, and flush Sentry
 *     delivery before Cloud Function container exit
 *
 * ARCHITECTURE ROLE:
 *   Self-contained Cloud Functions observability module. Keeps `functions/`
 *   independent from root `src/server/sentry.ts` and `src/backend/` per
 *   `functions/AGENTS.md`.
 *
 * KEY ELEMENTS:
 *   - ensureSentryInitialized — lazy Sentry.init() gated on `SENTRY_DSN`
 *   - sanitizeTelemetryFields — strips PII, raw prompts, and secret keys
 *   - logInfo / logWarn / logError — structured Cloud Logging wrappers
 *   - captureFunctionException — structured error log + Sentry capture
 *   - flushTelemetry — bounded Sentry flush prior to container exit
 *   - runWithTelemetry — lifecycle wrapper capturing unhandled failures
 *
 * DEPENDENCIES:
 *   - @sentry/node
 *   - firebase-functions/logger
 *
 * DATA FLOW:
 *   Input:
 *     Function execution metadata, errors, and `process.env.SENTRY_DSN`
 *   Output:
 *     Structured JSON logs via `firebase-functions/logger` and flushed
 *     Sentry exception events when `SENTRY_DSN` is set
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created package-local telemetry module for Cloud Functions
 *     (`gisAgent`, `processGisReport`, `validateInviteCode`,
 *     `onPropertyCreated`, `onPropertyUpdated`).
 *
 * AI AGENT NOTES:
 *   - Never import from root `src/` or `src/backend/` here.
 *   - Never pass raw user prompts, Bearer tokens, emails, or invite codes
 *     into telemetry tags or metadata.
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import * as logger from 'firebase-functions/logger';

export interface TelemetryContext {
  functionName: string;
  documentId?: string;
  operation?: string;
  tenantId?: string | null;
}

export interface TelemetryLogger {
  info: (message: string, fields: Record<string, unknown>) => void;
  warn: (message: string, fields: Record<string, unknown>) => void;
  error: (message: string, fields: Record<string, unknown>) => void;
}

export interface TelemetrySentryScope {
  setTag: (key: string, value: string) => void;
  setContext: (name: string, context: Record<string, unknown>) => void;
}

export interface TelemetrySentryClient {
  init: (options: { dsn: string; environment: string; release?: string; tracesSampleRate: number }) => void;
  withScope: (callback: (scope: TelemetrySentryScope) => void) => void;
  captureException: (error: unknown) => string | undefined;
  flush: (timeoutMs: number) => Promise<boolean>;
}

export interface TelemetryRuntimeOverrides {
  logger?: TelemetryLogger;
  sentry?: TelemetrySentryClient;
  env?: Record<string, string | undefined>;
}

const DEFAULT_FLUSH_TIMEOUT_MS = 2000;

const BLOCKED_FIELD_PATTERN =
  /(?:^|[_-])(query|prompt|authorization|token|bearer|password|secret|apikey|api_key|email|invitecode|invite_code|phone|idnumber|id_number|cookie)(?:$|[_-])/i;

const defaultLogger: TelemetryLogger = {
  info: (message, fields) => logger.info(message, fields),
  warn: (message, fields) => logger.warn(message, fields),
  error: (message, fields) => logger.error(message, fields),
};

const defaultSentryClient: TelemetrySentryClient = {
  init: (options) => {
    Sentry.init(options);
  },
  withScope: (callback) => {
    Sentry.withScope((scope) => {
      callback({
        setTag: (key, value) => scope.setTag(key, value),
        setContext: (name, context) => scope.setContext(name, context),
      });
    });
  },
  captureException: (error) => Sentry.captureException(error),
  flush: (timeoutMs) => Sentry.flush(timeoutMs),
};

let sentryInitialized = false;
let initializedDsn: string | null = null;
let testOverrides: TelemetryRuntimeOverrides | null = null;

export function setTelemetryOverridesForTests(overrides: TelemetryRuntimeOverrides | null): void {
  testOverrides = overrides;
  sentryInitialized = false;
  initializedDsn = null;
}

function getActiveLogger(): TelemetryLogger {
  return testOverrides?.logger ?? defaultLogger;
}

function getActiveSentry(): TelemetrySentryClient {
  return testOverrides?.sentry ?? defaultSentryClient;
}

function getActiveEnv(): Record<string, string | undefined> {
  return testOverrides?.env ?? process.env;
}

function sanitizeValue(value: unknown): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === 'string') {
    if (/^Bearer\s+\S+/i.test(value)) {
      return '[REDACTED]';
    }
    return value.slice(0, 256);
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => sanitizeValue(item));
  }
  return String(value).slice(0, 256);
}

export function sanitizeTelemetryFields(
  fields?: Record<string, unknown>
): Record<string, unknown> {
  if (!fields) {
    return {};
  }
  const sanitized: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (value === undefined) {
      continue;
    }
    if (BLOCKED_FIELD_PATTERN.test(key)) {
      continue;
    }
    sanitized[key] = sanitizeValue(value);
  }
  return sanitized;
}

function buildStructuredPayload(
  context: TelemetryContext,
  metadata?: Record<string, unknown>
): Record<string, unknown> {
  const base: Record<string, unknown> = {
    functionName: context.functionName,
  };
  if (context.documentId) {
    base.documentId = context.documentId;
  }
  if (context.operation) {
    base.operation = context.operation;
  }
  if (context.tenantId) {
    base.tenantId = context.tenantId;
  }
  return {
    ...base,
    ...sanitizeTelemetryFields(metadata),
  };
}

export function ensureSentryInitialized(): boolean {
  const env = getActiveEnv();
  const dsn = typeof env.SENTRY_DSN === 'string' ? env.SENTRY_DSN.trim() : '';
  if (!dsn) {
    return false;
  }
  if (sentryInitialized && initializedDsn === dsn) {
    return true;
  }

  const environment =
    env.SENTRY_ENVIRONMENT?.trim() ||
    env.NODE_ENV?.trim() ||
    'production';
  const release = env.SENTRY_RELEASE?.trim() || undefined;

  getActiveSentry().init({
    dsn,
    environment,
    ...(release ? { release } : {}),
    tracesSampleRate: 0,
  });
  sentryInitialized = true;
  initializedDsn = dsn;
  return true;
}

export function logInfo(
  context: TelemetryContext,
  message: string,
  metadata?: Record<string, unknown>
): void {
  getActiveLogger().info(message, buildStructuredPayload(context, metadata));
}

export function logWarn(
  context: TelemetryContext,
  message: string,
  metadata?: Record<string, unknown>
): void {
  getActiveLogger().warn(message, buildStructuredPayload(context, metadata));
}

export function logError(
  context: TelemetryContext,
  message: string,
  metadata?: Record<string, unknown>
): void {
  getActiveLogger().error(message, buildStructuredPayload(context, metadata));
}

export function captureFunctionException(
  error: unknown,
  context: TelemetryContext,
  metadata?: Record<string, unknown>
): void {
  const normalizedError =
    error instanceof Error ? error : new Error(typeof error === 'string' ? error : 'Unknown function error');

  const safeMetadata = sanitizeTelemetryFields(metadata);
  const payload = buildStructuredPayload(context, {
    ...safeMetadata,
    errorName: normalizedError.name,
    errorMessage: normalizedError.message,
  });

  getActiveLogger().error(`${context.functionName} failed`, payload);

  if (!ensureSentryInitialized()) {
    return;
  }

  const sentry = getActiveSentry();
  sentry.withScope((scope) => {
    scope.setTag('function_name', context.functionName);
    if (context.operation) {
      scope.setTag('operation', context.operation);
    }
    if (context.documentId) {
      scope.setTag('document_id', context.documentId);
    }
    if (context.tenantId) {
      scope.setTag('tenant_id', context.tenantId);
    }
    if (Object.keys(safeMetadata).length > 0) {
      scope.setContext('function_metadata', safeMetadata);
    }
    sentry.captureException(normalizedError);
  });
}

export async function flushTelemetry(timeoutMs: number = DEFAULT_FLUSH_TIMEOUT_MS): Promise<boolean> {
  if (!sentryInitialized) {
    return false;
  }
  try {
    return await getActiveSentry().flush(timeoutMs);
  } catch (flushError: unknown) {
    const message = flushError instanceof Error ? flushError.message : 'Sentry flush failed';
    getActiveLogger().warn('Failed to flush Sentry telemetry before exit', {
      functionName: 'telemetry',
      errorMessage: message,
    });
    return false;
  }
}

export async function runWithTelemetry<T>(
  context: TelemetryContext,
  handler: () => Promise<T>,
  metadata?: Record<string, unknown>
): Promise<T> {
  try {
    return await handler();
  } catch (error: unknown) {
    captureFunctionException(error, context, metadata);
    throw error;
  } finally {
    await flushTelemetry();
  }
}
