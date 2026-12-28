/**
 * ============================================================
 * FILE: src/server/logger.ts
 * PURPOSE:
 *   Centralized structured JSON server logger for CapeWise.
 *   Wraps redactAuditMetadata and applies deep string scrubbing
 *   for emails, South African ID numbers, bearer/JWT tokens,
 *   invite codes, passwords, and API/service-account key material
 *   before writing single-line JSON to stdout/stderr.
 *
 * RESPONSIBILITIES:
 *   - Prevent raw PII and secrets from leaking to server logs
 *   - Emit machine-parseable structured JSON log records
 *   - Propagate optional correlationId and component metadata
 *   - Support injectable output writers for deterministic unit tests
 *
 * ARCHITECTURE ROLE:
 *   Canonical server logging utility consumed by server.ts,
 *   src/server/firebaseAdmin.ts, src/server/functions/seedDatabase.ts,
 *   and security audit middleware.
 *
 * KEY ELEMENTS:
 *   - redactLogString, redactLogPayload
 *   - ServerLogLevel, ServerLogRecord, ServerLogger, ServerLoggerOptions
 *   - createServerLogger, serverLogger
 *
 * DEPENDENCIES:
 *   - ../services/audit/AuditLogService.ts (redactAuditMetadata)
 *
 * DATA FLOW:
 *   Input: log level, message string, optional context/metadata object
 *   Output: single-line redacted JSON written to stdout (debug/info) or
 *           stderr (warn/error)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created centralized redacting JSON server logger to
 *     replace ad-hoc console.log calls across server modules.
 * ============================================================
 */

import { redactAuditMetadata } from '../services/audit/AuditLogService.ts';

export type ServerLogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface ServerLogRecord {
  timestamp: string;
  level: ServerLogLevel;
  service: string;
  message: string;
  correlationId?: string;
  context?: Record<string, unknown>;
}

export interface ServerLoggerOptions {
  service?: string;
  baseContext?: Record<string, unknown>;
  write?: (line: string, level: ServerLogLevel) => void;
}

export interface ServerLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
  child(bindings: Record<string, unknown>): ServerLogger;
}

const EMAIL_IN_TEXT_REGEX = /\b([A-Za-z0-9._%+-]{1,64})@([A-Za-z0-9.-]+\.[A-Za-z]{2,})\b/g;
const SA_ID_IN_TEXT_REGEX = /\b\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{7}\b/g;
const BEARER_TOKEN_REGEX = /\b(Bearer)\s+[A-Za-z0-9._~+/=-]{6,}/gi;
const JWT_TOKEN_REGEX = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const INVITE_TOKEN_REGEX = /\bCW-[A-Z0-9-]{4,}\b/gi;
const GOOGLE_API_KEY_REGEX = /\bAIza[0-9A-Za-z_-]{20,}\b/g;
const PEM_KEY_REGEX = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
const INLINE_SECRET_ASSIGN_REGEX =
  /\b(password|passwd|pass|secret|api[_-]?key|token|idToken|private[_-]?key|cleanCode|inviteCode)\s*([:=])\s*([^\s|,;}"']+)/gi;

const EXTRA_SENSITIVE_KEY_REGEX =
  /(?:pass|inviteCode|cleanCode|saKey|serviceAccount|privateKey|idOrRegistrationNumber|idNumber|saId)/i;

/**
 * Redact PII and secret patterns inside an arbitrary log string.
 */
export function redactLogString(value: string): string {
  if (!value) return value;
  return value
    .replace(PEM_KEY_REGEX, '[REDACTED_PRIVATE_KEY]')
    .replace(BEARER_TOKEN_REGEX, '$1 [REDACTED]')
    .replace(JWT_TOKEN_REGEX, '[REDACTED_JWT]')
    .replace(GOOGLE_API_KEY_REGEX, '[REDACTED_API_KEY]')
    .replace(INVITE_TOKEN_REGEX, '[REDACTED_INVITE_TOKEN]')
    .replace(INLINE_SECRET_ASSIGN_REGEX, '$1$2[REDACTED]')
    .replace(EMAIL_IN_TEXT_REGEX, (_match, local: string, domain: string) => `${local[0]}***@${domain}`)
    .replace(SA_ID_IN_TEXT_REGEX, '[REDACTED_SA_ID]');
}

function deepScrubValue(value: unknown, seen: WeakSet<object>): unknown {
  if (typeof value === 'string') {
    return redactLogString(value);
  }
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactLogString(value.message),
    };
  }
  if (seen.has(value)) {
    return '[Circular]';
  }
  seen.add(value);

  if (Array.isArray(value)) {
    return value.map((item) => deepScrubValue(item, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
    if (EXTRA_SENSITIVE_KEY_REGEX.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = deepScrubValue(val, seen);
    }
  }
  return out;
}

/**
 * Redact a structured metadata payload by running redactAuditMetadata first
 * and then deep-scrubbing remaining string values and extra sensitive keys.
 */
export function redactLogPayload(input: unknown): unknown {
  if (typeof input === 'string') {
    return redactLogString(input);
  }
  if (input === null || input === undefined || typeof input !== 'object') {
    return input;
  }
  const seen = new WeakSet<object>();
  const preScrubbed = deepScrubValue(input, seen);
  return redactAuditMetadata(preScrubbed);
}

function defaultWrite(line: string, level: ServerLogLevel): void {
  if (level === 'error' || level === 'warn') {
    process.stderr.write(`${line}\n`);
  } else {
    process.stdout.write(`${line}\n`);
  }
}

export function createServerLogger(options: ServerLoggerOptions = {}): ServerLogger {
  const service = options.service ?? 'capewise-api';
  const baseContext = options.baseContext ?? {};
  const write = options.write ?? defaultWrite;

  const emit = (level: ServerLogLevel, message: string, context?: Record<string, unknown>): void => {
    const merged = { ...baseContext, ...(context ?? {}) };
    const correlationId =
      typeof merged.correlationId === 'string' && merged.correlationId.trim()
        ? merged.correlationId.trim()
        : undefined;

    if ('correlationId' in merged) {
      delete merged.correlationId;
    }

    const scrubbedContext =
      Object.keys(merged).length > 0
        ? (redactLogPayload(merged) as Record<string, unknown>)
        : undefined;

    const record: ServerLogRecord = {
      timestamp: new Date().toISOString(),
      level,
      service,
      message: redactLogString(message),
      ...(correlationId ? { correlationId } : {}),
      ...(scrubbedContext ? { context: scrubbedContext } : {}),
    };

    try {
      write(JSON.stringify(record), level);
    } catch {
      // Never allow logging serialization failures to crash a request handler
      write(
        JSON.stringify({
          timestamp: record.timestamp,
          level: 'error',
          service,
          message: '[LOGGER_SERIALIZATION_ERROR]',
        }),
        'error'
      );
    }
  };

  return {
    debug: (message, context) => emit('debug', message, context),
    info: (message, context) => emit('info', message, context),
    warn: (message, context) => emit('warn', message, context),
    error: (message, context) => emit('error', message, context),
    child: (bindings) =>
      createServerLogger({
        service,
        baseContext: { ...baseContext, ...bindings },
        write,
      }),
  };
}

export const serverLogger: ServerLogger = createServerLogger();
