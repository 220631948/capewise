/**
 * ============================================================
 * FILE: src/server/logger.ts
 * PURPOSE:
 *   Zero-dependency structured NDJSON logger for CapeWise's Express 5 server.
 *   Writes single-line JSON records to stdout/stderr for Azure App Service
 *   Log Analytics queries with automatic requestId correlation and POPIA/secret
 *   redaction.
 *
 * RESPONSIBILITIES:
 *   - Emit one NDJSON object per log entry with timestamp, level, msg, service, requestId
 *   - Automatically attach active requestId from AsyncLocalStorage when present
 *   - Scrub all serialized strings and Error details via scrubServerText + SERVER_POPIA_PROFILE
 *   - Ensure serialization or stream write failures are strictly non-fatal
 *
 * ARCHITECTURE ROLE:
 *   Core server observability module under src/server/ imported by server.ts,
 *   middleware, and HTTP error helpers.
 *
 * KEY ELEMENTS:
 *   - LogLevel, LogEntry, LoggerOptions, Logger
 *   - scrubLogText, createLogger, logger
 *
 * DEPENDENCIES:
 *   - ./sentry (scrubServerText)
 *   - ./requestContext (getRequestId, sanitizeRequestId)
 *
 * DATA FLOW:
 *   Input:
 *     Log level, message string, optional structured metadata object
 *   Output:
 *     Single-line POPIA-scrubbed NDJSON written to stdout (debug/info) or stderr (warn/error)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial zero-dependency NDJSON logger implementation.
 *
 * AI AGENT NOTES:
 *   - Never add external npm logging dependencies (must bundle cleanly into dist/server.cjs).
 *   - Never allow logging or serialization errors to throw into Express request paths.
 * ============================================================
 */
import { scrubServerText } from './sentry';
import { getRequestId, sanitizeRequestId } from './requestContext';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface LogEntry {
  timestamp: string;
  level: LogLevel;
  msg: string;
  service: string;
  requestId: string | null;
  [key: string]: unknown;
}

export interface LoggerOptions {
  /** Logical service name stamped onto every log entry. Defaults to 'capewise-api'. */
  service?: string;
  /** Minimum log level to emit. Defaults to LOG_LEVEL env var or 'info'. */
  minLevel?: LogLevel;
  /** Override stdout writer for deterministic unit testing. */
  writeStdout?: (line: string) => void;
  /** Override stderr writer for deterministic unit testing. */
  writeStderr?: (line: string) => void;
  /** Override clock for deterministic unit testing. */
  now?: () => Date;
}

export interface Logger {
  debug(msg: string, meta?: Record<string, unknown>): void;
  info(msg: string, meta?: Record<string, unknown>): void;
  warn(msg: string, meta?: Record<string, unknown>): void;
  error(msg: string, meta?: Record<string, unknown>): void;
}

const LOG_LEVEL_WEIGHT: Record<LogLevel, number> = {
  debug: 10,
  info: 20,
  warn: 30,
  error: 40,
};

const RESERVED_KEYS = new Set(['timestamp', 'level', 'msg', 'service', 'requestId']);
const MAX_SERIALIZE_DEPTH = 8;

/**
 * Additional connection-string pattern covering postgresql:// URLs alongside
 * scrubServerText's postgres:// pattern and SERVER_POPIA_PROFILE.
 */
const POSTGRESQL_SECRET_PATTERN = /postgresql:\/\/[^@\s]+@/gi;

/**
 * Scrub a single string through scrubServerText (which enforces SERVER_POPIA_PROFILE
 * for SA IDs, emails, and SA phone numbers plus shared secret patterns) and
 * additional PostgreSQL connection string patterns.
 */
export function scrubLogText(input: string): string {
  return scrubServerText(input).replace(POSTGRESQL_SECRET_PATTERN, '[REDACTED_SECRET]');
}

function resolveMinLevel(explicit?: LogLevel): LogLevel {
  if (explicit && explicit in LOG_LEVEL_WEIGHT) {
    return explicit;
  }
  const envLevel = (process.env.LOG_LEVEL || '').trim().toLowerCase() as LogLevel;
  if (envLevel in LOG_LEVEL_WEIGHT) {
    return envLevel;
  }
  return 'info';
}

function sanitizeValue(
  value: unknown,
  seen: WeakSet<object>,
  depth: number
): unknown {
  if (value === null) return null;
  const valueType = typeof value;
  if (valueType === 'string') {
    return scrubLogText(value as string);
  }
  if (valueType === 'number') {
    return Number.isFinite(value as number) ? value : String(value);
  }
  if (valueType === 'boolean') {
    return value;
  }
  if (valueType === 'bigint') {
    return (value as bigint).toString();
  }
  if (valueType === 'undefined' || valueType === 'function' || valueType === 'symbol') {
    return undefined;
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }

  if (value instanceof Error) {
    const serializedErr: Record<string, unknown> = {
      name: scrubLogText(value.name || 'Error'),
      message: scrubLogText(value.message || ''),
    };
    const code = (value as Error & { code?: unknown }).code;
    if (typeof code === 'string' || typeof code === 'number') {
      serializedErr.code = scrubLogText(String(code));
    }
    const status = (value as Error & { status?: unknown; statusCode?: unknown }).status ??
      (value as Error & { statusCode?: unknown }).statusCode;
    if (typeof status === 'number' && Number.isFinite(status)) {
      serializedErr.status = status;
    }
    if (typeof value.stack === 'string' && value.stack.length > 0) {
      serializedErr.stack = scrubLogText(value.stack);
    }
    return serializedErr;
  }

  if (depth >= MAX_SERIALIZE_DEPTH) {
    return '[MaxDepth]';
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return '[Circular]';
  }
  seen.add(obj);

  try {
    if (Array.isArray(obj)) {
      return obj.map((item) => {
        try {
          const sanitized = sanitizeValue(item, seen, depth + 1);
          return sanitized === undefined ? null : sanitized;
        } catch {
          return '[Unserializable]';
        }
      });
    }

    const output: Record<string, unknown> = {};
    for (const key of Object.keys(obj)) {
      try {
        const rawProp = (obj as Record<string, unknown>)[key];
        const sanitized = sanitizeValue(rawProp, seen, depth + 1);
        if (sanitized !== undefined) {
          output[key] = sanitized;
        }
      } catch {
        output[key] = '[Unserializable]';
      }
    }
    return output;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Create a structured NDJSON logger instance with configurable service name,
 * minimum log level, and injectable output streams.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const service = (options.service || process.env.SERVICE_NAME || 'capewise-api').trim() || 'capewise-api';
  const minWeight = LOG_LEVEL_WEIGHT[resolveMinLevel(options.minLevel)];
  const writeStdout =
    options.writeStdout ?? ((line: string) => { process.stdout.write(`${line}\n`); });
  const writeStderr =
    options.writeStderr ?? ((line: string) => { process.stderr.write(`${line}\n`); });
  const now = options.now ?? (() => new Date());

  const emit = (level: LogLevel, msg: string, meta?: Record<string, unknown>): void => {
    if (LOG_LEVEL_WEIGHT[level] < minWeight) {
      return;
    }
    try {
      const seen = new WeakSet<object>();
      const explicitRequestId =
        meta && Object.prototype.hasOwnProperty.call(meta, 'requestId')
          ? sanitizeRequestId(meta.requestId)
          : null;
      const requestId = explicitRequestId ?? getRequestId();

      const entry: LogEntry = {
        timestamp: now().toISOString(),
        level,
        msg: scrubLogText(String(msg)),
        service,
        requestId,
      };

      if (meta && typeof meta === 'object') {
        for (const key of Object.keys(meta)) {
          if (RESERVED_KEYS.has(key)) continue;
          try {
            const sanitized = sanitizeValue(meta[key], seen, 0);
            if (sanitized !== undefined) {
              entry[key] = sanitized;
            }
          } catch {
            entry[key] = '[Unserializable]';
          }
        }
      }

      const line = JSON.stringify(entry);
      if (level === 'warn' || level === 'error') {
        writeStderr(line);
      } else {
        writeStdout(line);
      }
    } catch {
      // Logging failures must remain strictly non-fatal and never interrupt Express responses.
    }
  };

  return {
    debug: (msg, meta) => emit('debug', msg, meta),
    info: (msg, meta) => emit('info', msg, meta),
    warn: (msg, meta) => emit('warn', msg, meta),
    error: (msg, meta) => emit('error', msg, meta),
  };
}

export const logger: Logger = createLogger();
