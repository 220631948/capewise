/**
 * ============================================================
 * FILE: src/utils/structuredLogger.ts
 * PURPOSE:
 *   Centralized, browser- and Node-compatible structured JSON logger that
 *   emits single-line JSON log records with standard `level`, `timestamp`,
 *   `component`, `message`, and `context` fields. Prevents log injection
 *   (CWE-117) and tainted format-string vulnerabilities (CWE-134) by
 *   serializing all dynamic values inside bounded, POPIA- and secret-scrubbed
 *   JSON properties rather than interpolating untrusted input into console.*
 *   format strings.
 *
 * RESPONSIBILITIES:
 *   - Emit single-line JSON records via JSON.stringify with standard schema
 *   - Strip ANSI escape sequences and non-printable C0 control characters
 *   - Reuse POPIA and secret redaction patterns from popiaScrubber & sentryScrubber
 *   - Enforce string length, recursion depth, and collection size bounds
 *   - Safely serialize Error instances, BigInt, Date, URL, and circular objects
 *   - Never throw exceptions during logging (safe inside catch blocks)
 *
 * ARCHITECTURE ROLE:
 *   Pure, zero-dependency observability utility under src/utils/ imported by
 *   both browser-shared modules (e.g. src/lib/robustFetch.ts) and the server
 *   logger entrypoint (src/server/logger.ts).
 *
 * KEY ELEMENTS:
 *   - LogLevel, StructuredLogRecord, StructuredLogger, StructuredLoggerOptions
 *   - sanitizeLogString, sanitizeLogValue, serializeLogRecord
 *   - createStructuredLogger (exported factory)
 *
 * DEPENDENCIES:
 *   - ./popiaScrubber (SERVER_POPIA_PROFILE)
 *   - ./sentryScrubber (POSTGRES_SECRET_PATTERN, scrubSentryText)
 *
 * DATA FLOW:
 *   Input:
 *     Static event message + optional untrusted/dynamic context record
 *   Output:
 *     Single-line JSON string emitted as the sole argument to console.*
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation to eliminate js/tainted-format-string
 *     and js/log-injection alerts across backend and shared HTTP modules.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of Node-only built-ins (fs, path, process)
 *     so Vite client bundles can import it safely via src/lib/robustFetch.ts.
 *   - Never pass untrusted input as a console.* format string with extra args.
 * ============================================================
 */

import { SERVER_POPIA_PROFILE } from './popiaScrubber';
import { POSTGRES_SECRET_PATTERN, scrubSentryText } from './sentryScrubber';

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface StructuredLogRecord {
  level: LogLevel;
  timestamp: string;
  component: string;
  message: string;
  context: Record<string, unknown>;
}

export interface StructuredLoggerOptions {
  /** Maximum length of any serialized string value (default: 1000). */
  maxStringLength?: number;
  /** Maximum recursion depth for nested objects/arrays (default: 6). */
  maxDepth?: number;
  /** Maximum number of keys per serialized object (default: 50). */
  maxKeys?: number;
  /** Maximum number of items per serialized array (default: 50). */
  maxArrayItems?: number;
  /** Optional clock override for deterministic unit tests. */
  now?: () => Date;
  /** Optional sink override for deterministic unit tests. */
  sink?: (level: LogLevel, line: string) => void;
}

export interface StructuredLogger {
  debug(message: string, context?: Record<string, unknown>): void;
  info(message: string, context?: Record<string, unknown>): void;
  warn(message: string, context?: Record<string, unknown>): void;
  error(message: string, context?: Record<string, unknown>): void;
}

const DEFAULT_MAX_STRING_LENGTH = 1000;
const DEFAULT_MAX_DEPTH = 6;
const DEFAULT_MAX_KEYS = 50;
const DEFAULT_MAX_ARRAY_ITEMS = 50;
const TRUNCATION_SUFFIX = '...[truncated]';

const LOG_EXTRA_SECRET_PATTERNS = [POSTGRES_SECRET_PATTERN];

// Strip ANSI CSI / OSC escape sequences so terminal log viewers cannot be spoofed.
// eslint-disable-next-line no-control-regex
const ANSI_ESCAPE_PATTERN = /\u001b(?:\[[0-9;?]*[ -/]*[@-~]|\][^\u0007\u001b]*(?:\u0007|\u001b\\)|[@-Z\\-_])/g;

// Strip non-printable C0 controls (except \t, \n, \r which JSON.stringify escapes safely) and DEL.
// eslint-disable-next-line no-control-regex
const UNSAFE_CONTROL_PATTERN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/**
 * Scrub POPIA identifiers, secrets, ANSI escape codes, and non-printable
 * control characters from a string, applying a strict length bound.
 */
export function sanitizeLogString(
  input: string,
  maxLength = DEFAULT_MAX_STRING_LENGTH
): string {
  const safeMax = Number.isFinite(maxLength) && maxLength > 0 ? Math.floor(maxLength) : DEFAULT_MAX_STRING_LENGTH;
  // Cap raw input before running regexes to avoid pathological backtracking on huge payloads.
  const preBounded = input.length > safeMax * 2 ? input.slice(0, safeMax * 2) : input;
  const withoutAnsi = preBounded
    .replace(ANSI_ESCAPE_PATTERN, '')
    .replace(UNSAFE_CONTROL_PATTERN, '');
  const scrubbed = scrubSentryText(withoutAnsi, {
    popia: SERVER_POPIA_PROFILE,
    extraSecretPatterns: LOG_EXTRA_SECRET_PATTERNS,
  });

  if (scrubbed.length <= safeMax) {
    return scrubbed;
  }
  return `${scrubbed.slice(0, safeMax)}${TRUNCATION_SUFFIX}`;
}

interface SanitizeLimits {
  maxStringLength: number;
  maxDepth: number;
  maxKeys: number;
  maxArrayItems: number;
}

function serializeError(
  err: Error,
  seen: WeakSet<object>,
  depth: number,
  limits: SanitizeLimits
): Record<string, unknown> {
  const out: Record<string, unknown> = {
    name: sanitizeLogString(err.name || 'Error', limits.maxStringLength),
    message: sanitizeLogString(err.message || '', limits.maxStringLength),
  };

  const errRecord = err as unknown as Record<string, unknown>;
  if (typeof errRecord.code === 'string' || typeof errRecord.code === 'number') {
    out.code =
      typeof errRecord.code === 'string'
        ? sanitizeLogString(errRecord.code, limits.maxStringLength)
        : errRecord.code;
  }
  if (typeof errRecord.status === 'number' && Number.isFinite(errRecord.status)) {
    out.status = errRecord.status;
  }
  if (typeof errRecord.statusCode === 'number' && Number.isFinite(errRecord.statusCode)) {
    out.statusCode = errRecord.statusCode;
  }
  if (typeof err.stack === 'string' && err.stack.length > 0) {
    out.stack = sanitizeLogString(err.stack, limits.maxStringLength);
  }
  if ('cause' in err && err.cause !== undefined) {
    out.cause = sanitizeValueInternal(err.cause, seen, depth + 1, limits);
  }
  return out;
}

function sanitizeValueInternal(
  value: unknown,
  seen: WeakSet<object>,
  depth: number,
  limits: SanitizeLimits
): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  const valueType = typeof value;
  if (valueType === 'string') {
    return sanitizeLogString(value as string, limits.maxStringLength);
  }
  if (valueType === 'boolean') {
    return value;
  }
  if (valueType === 'number') {
    return Number.isFinite(value as number) ? value : String(value);
  }
  if (valueType === 'bigint') {
    return (value as bigint).toString();
  }
  if (valueType === 'symbol') {
    return sanitizeLogString(String(value), limits.maxStringLength);
  }
  if (valueType === 'function') {
    return '[Function]';
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }
  if (value instanceof URL) {
    return sanitizeLogString(value.toString(), limits.maxStringLength);
  }
  if (value instanceof RegExp) {
    return sanitizeLogString(value.toString(), limits.maxStringLength);
  }

  const obj = value as object;
  if (seen.has(obj)) {
    return '[Circular]';
  }
  if (depth >= limits.maxDepth) {
    return '[MaxDepth]';
  }

  seen.add(obj);
  try {
    if (value instanceof Error) {
      return serializeError(value, seen, depth, limits);
    }

    if (Array.isArray(value)) {
      const length = Math.min(value.length, limits.maxArrayItems);
      const result: unknown[] = [];
      for (let i = 0; i < length; i++) {
        const item = sanitizeValueInternal(value[i], seen, depth + 1, limits);
        result.push(item === undefined ? null : item);
      }
      if (value.length > limits.maxArrayItems) {
        result.push(`[+${value.length - limits.maxArrayItems} more items]`);
      }
      return result;
    }

    const record: Record<string, unknown> = {};
    const keys = Object.keys(obj);
    const keyCount = Math.min(keys.length, limits.maxKeys);
    for (let i = 0; i < keyCount; i++) {
      const rawKey = keys[i];
      const safeKey = sanitizeLogString(rawKey, 128);
      try {
        const propValue = (obj as Record<string, unknown>)[rawKey];
        const sanitized = sanitizeValueInternal(propValue, seen, depth + 1, limits);
        if (sanitized !== undefined) {
          record[safeKey] = sanitized;
        }
      } catch {
        record[safeKey] = '[Unserializable]';
      }
    }
    if (keys.length > limits.maxKeys) {
      record._truncatedKeys = keys.length - limits.maxKeys;
    }
    return record;
  } finally {
    seen.delete(obj);
  }
}

/**
 * Convert an arbitrary value into a JSON-safe, bounded, POPIA/secret-scrubbed
 * representation with circular-reference, Error, and BigInt handling.
 */
export function sanitizeLogValue(
  value: unknown,
  options: Pick<StructuredLoggerOptions, 'maxStringLength' | 'maxDepth' | 'maxKeys' | 'maxArrayItems'> = {}
): unknown {
  const limits: SanitizeLimits = {
    maxStringLength: options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH,
    maxDepth: options.maxDepth ?? DEFAULT_MAX_DEPTH,
    maxKeys: options.maxKeys ?? DEFAULT_MAX_KEYS,
    maxArrayItems: options.maxArrayItems ?? DEFAULT_MAX_ARRAY_ITEMS,
  };
  return sanitizeValueInternal(value, new WeakSet<object>(), 0, limits);
}

/**
 * Serialize a structured log record into a guaranteed single-line JSON string.
 */
export function serializeLogRecord(
  record: StructuredLogRecord,
  options: Pick<StructuredLoggerOptions, 'maxStringLength' | 'maxDepth' | 'maxKeys' | 'maxArrayItems'> = {}
): string {
  const maxStringLength = options.maxStringLength ?? DEFAULT_MAX_STRING_LENGTH;
  const sanitizedContext = sanitizeLogValue(record.context, options);
  const safeRecord: StructuredLogRecord = {
    level: record.level,
    timestamp: sanitizeLogString(record.timestamp, 64),
    component: sanitizeLogString(record.component, 128),
    message: sanitizeLogString(record.message, maxStringLength),
    context:
      sanitizedContext && typeof sanitizedContext === 'object' && !Array.isArray(sanitizedContext)
        ? (sanitizedContext as Record<string, unknown>)
        : {},
  };

  // JSON.stringify escapes \r and \n inside string literals; the explicit strip
  // guarantees single-line output even for Unicode line separators (U+2028/U+2029)
  // and acts as an explicit newline-sanitization barrier for static analysis.
  return JSON.stringify(safeRecord).replace(/[\r\n\u2028\u2029]/g, '');
}

function defaultConsoleSink(level: LogLevel, line: string): void {
  const singleLine = line.replace(/[\r\n\u2028\u2029]/g, '');
  switch (level) {
    case 'debug':
      if (typeof console.debug === 'function') {
        console.debug(singleLine);
      } else {
        console.log(singleLine);
      }
      return;
    case 'info':
      console.log(singleLine);
      return;
    case 'warn':
      console.warn(singleLine);
      return;
    case 'error':
      console.error(singleLine);
      return;
  }
}

/**
 * Create a structured JSON logger bound to a logical component name.
 * Safe in both Node.js and browser environments; never throws on serialization.
 */
export function createStructuredLogger(
  component: string,
  options: StructuredLoggerOptions = {}
): StructuredLogger {
  const safeComponent = sanitizeLogString(component || 'app', 128);
  const nowFn = options.now ?? (() => new Date());
  const sinkFn = options.sink ?? defaultConsoleSink;

  const emit = (level: LogLevel, message: string, context?: Record<string, unknown>): void => {
    try {
      const timestamp = nowFn().toISOString();
      const line = serializeLogRecord(
        {
          level,
          timestamp,
          component: safeComponent,
          message,
          context: context ?? {},
        },
        options
      );
      sinkFn(level, line);
    } catch {
      try {
        const fallbackLine = JSON.stringify({
          level,
          timestamp: new Date().toISOString(),
          component: safeComponent,
          message: 'Log serialization fallback',
          context: {},
        }).replace(/[\r\n\u2028\u2029]/g, '');
        sinkFn(level, fallbackLine);
      } catch {
        // Logging must never throw inside caller catch blocks.
      }
    }
  };

  return {
    debug: (message, context) => emit('debug', message, context),
    info: (message, context) => emit('info', message, context),
    warn: (message, context) => emit('warn', message, context),
    error: (message, context) => emit('error', message, context),
  };
}
