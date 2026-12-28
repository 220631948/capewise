/**
 * ============================================================
 * FILE: src/server/logger.ts
 * PURPOSE:
 *   Lightweight structured JSON logger for the CapeWise Express 5 server.
 *   Emits single-line JSON records suitable for Azure App Service log streams
 *   with automatic POPIA and secret redaction matching serverBeforeSendScrubber.
 *
 * RESPONSIBILITIES:
 *   - Emit structured JSON logs with timestamp, level, requestId, route,
 *     status, and POPIA-scrubbed message
 *   - Apply identical POPIA and secret scrubbing rules as src/server/sentry.ts
 *     to messages and string metadata fields
 *   - Provide focused helpers (logServerInfo, logServerWarn, logServerError,
 *     logServerFatal) for route errors and fatal process handlers
 *
 * ARCHITECTURE ROLE:
 *   Server observability module under src/server/ imported by sendSafeError,
 *   requestContext, sentry, and server.ts.
 *
 * KEY ELEMENTS:
 *   - ServerLogLevel, ServerLogEntry, ServerLogInput
 *   - formatServerLogEntry: builds a POPIA-scrubbed structured log record
 *   - logServerEvent / logServerError / logServerFatal / logServerWarn / logServerInfo
 *
 * DEPENDENCIES:
 *   - ../utils/popiaScrubber (SERVER_POPIA_PROFILE)
 *   - ../utils/sentryScrubber (POSTGRES_SECRET_PATTERN, scrubSentryText)
 *
 * DATA FLOW:
 *   Input:  Log level, message/error, request correlation context, HTTP status
 *   Output: Single-line POPIA-scrubbed JSON written to console.log/warn/error
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial structured JSON logger for Azure App Service log
 *     correlation and POPIA-scrubbed error diagnostics.
 *
 * AI AGENT NOTES:
 *   - Never import src/server/sentry.ts here (avoid circular dependency).
 *   - Never log raw PII, SA ID numbers, erf owner names, API keys, or DB URLs.
 * ============================================================
 */

import { SERVER_POPIA_PROFILE } from '../utils/popiaScrubber';
import { POSTGRES_SECRET_PATTERN, scrubSentryText } from '../utils/sentryScrubber';

export type ServerLogLevel = 'info' | 'warn' | 'error' | 'fatal';

export interface ServerLogEntry {
  timestamp: string;
  level: ServerLogLevel;
  requestId: string | null;
  route: string | null;
  status: number | null;
  message: string;
  code?: string;
  mechanism?: string;
  traceparent?: string | null;
  meta?: Record<string, unknown>;
}

export interface ServerLogInput {
  level: ServerLogLevel;
  message: string;
  requestId?: string | null;
  route?: string | null;
  status?: number | null;
  code?: string;
  mechanism?: string;
  traceparent?: string | null;
  meta?: Record<string, unknown>;
  timestamp?: string;
}

export type ServerLogSink = (level: ServerLogLevel, serialized: string, entry: ServerLogEntry) => void;

const LOGGER_EXTRA_SECRET_PATTERNS = [POSTGRES_SECRET_PATTERN];

export function scrubLogText(input: string): string {
  return scrubSentryText(input, {
    popia: SERVER_POPIA_PROFILE,
    extraSecretPatterns: LOGGER_EXTRA_SECRET_PATTERNS,
  });
}

function scrubUnknownValue(value: unknown, depth = 0): unknown {
  if (depth > 4) return '[TRUNCATED]';
  if (typeof value === 'string') return scrubLogText(value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null) return value;
  if (value instanceof Error) return scrubLogText(value.message);
  if (Array.isArray(value)) {
    return value.slice(0, 20).map((item) => scrubUnknownValue(item, depth + 1));
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        out[k] = scrubUnknownValue(v, depth + 1);
      }
    }
    return out;
  }
  return String(value);
}

/**
 * Build a POPIA-scrubbed structured log entry with consistent top-level fields.
 */
export function formatServerLogEntry(input: ServerLogInput): ServerLogEntry {
  const entry: ServerLogEntry = {
    timestamp: input.timestamp ?? new Date().toISOString(),
    level: input.level,
    requestId: input.requestId ?? null,
    route: input.route ? scrubLogText(input.route) : null,
    status: typeof input.status === 'number' ? input.status : null,
    message: scrubLogText(input.message),
  };

  if (input.code !== undefined) {
    entry.code = input.code;
  }
  if (input.mechanism !== undefined) {
    entry.mechanism = input.mechanism;
  }
  if (input.traceparent !== undefined) {
    entry.traceparent = input.traceparent;
  }
  if (input.meta && Object.keys(input.meta).length > 0) {
    entry.meta = scrubUnknownValue(input.meta) as Record<string, unknown>;
  }

  return entry;
}

const defaultSink: ServerLogSink = (level, serialized) => {
  if (level === 'error' || level === 'fatal') {
    console.error(serialized);
  } else if (level === 'warn') {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
};

/**
 * Emit a single-line POPIA-scrubbed JSON log record.
 */
export function logServerEvent(
  input: ServerLogInput,
  sink: ServerLogSink = defaultSink
): ServerLogEntry {
  const entry = formatServerLogEntry(input);
  sink(entry.level, JSON.stringify(entry), entry);
  return entry;
}

export function logServerInfo(
  input: Omit<ServerLogInput, 'level'>,
  sink?: ServerLogSink
): ServerLogEntry {
  return logServerEvent({ ...input, level: 'info' }, sink);
}

export function logServerWarn(
  input: Omit<ServerLogInput, 'level'>,
  sink?: ServerLogSink
): ServerLogEntry {
  return logServerEvent({ ...input, level: 'warn' }, sink);
}

export function logServerError(
  input: Omit<ServerLogInput, 'level'>,
  sink?: ServerLogSink
): ServerLogEntry {
  return logServerEvent({ ...input, level: 'error' }, sink);
}

export function logServerFatal(
  input: Omit<ServerLogInput, 'level'>,
  sink?: ServerLogSink
): ServerLogEntry {
  return logServerEvent({ ...input, level: 'fatal' }, sink);
}
