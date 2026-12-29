/**
 * ============================================================
 * FILE: src/server/requestContext.ts
 * PURPOSE:
 *   Zero-dependency AsyncLocalStorage request correlation context and
 *   request ID sanitization/generation utilities for the Express 5 server.
 *
 * RESPONSIBILITIES:
 *   - Sanitize incoming x-request-id / x-ms-request-id headers to safe ASCII
 *     characters (max 128 chars) to prevent log and header injection
 *   - Generate UUID v4 request IDs via node:crypto when absent or invalid
 *   - Propagate active requestId across async operations via AsyncLocalStorage
 *   - Resolve active requestId from Express res.locals or AsyncLocalStorage
 *
 * ARCHITECTURE ROLE:
 *   Leaf observability module under src/server/ with zero local dependencies
 *   so logger, middleware, error handlers, and Sentry can import it without cycles.
 *
 * KEY ELEMENTS:
 *   - REQUEST_ID_HEADER, MAX_REQUEST_ID_LENGTH
 *   - sanitizeRequestId, generateRequestId
 *   - runWithRequestId, getRequestId, resolveRequestIdFromResponse
 *
 * DEPENDENCIES:
 *   - node:async_hooks (AsyncLocalStorage)
 *   - node:crypto (randomUUID)
 *
 * DATA FLOW:
 *   Input:
 *     Incoming HTTP headers (x-request-id, x-ms-request-id) or Express res.locals
 *   Output:
 *     Sanitized request correlation ID propagated through AsyncLocalStorage
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for structured logging and request correlation.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly free of local imports to prevent circular dependencies.
 *   - Always sanitize caller-supplied request IDs before echoing or logging.
 * ============================================================
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { randomUUID } from 'node:crypto';

export const REQUEST_ID_HEADER = 'X-Request-Id';
export const MAX_REQUEST_ID_LENGTH = 128;

/**
 * Allowlist of safe printable ASCII characters for request correlation IDs.
 * Excludes whitespace, CR/LF, control characters, quotes, and HTML/JSON delimiters
 * to prevent HTTP header injection and log injection.
 */
const UNSAFE_REQUEST_ID_CHAR_RE = /[^A-Za-z0-9._:/+-]/g;

interface RequestContextStore {
  requestId: string;
}

const requestContextStorage = new AsyncLocalStorage<RequestContextStore>();

/**
 * Sanitize an incoming header or caller-provided value into a safe ASCII
 * request ID capped at 128 characters. Returns null if the input is empty
 * or contains no safe characters.
 */
export function sanitizeRequestId(raw: unknown): string | null {
  const candidate = Array.isArray(raw) ? raw[0] : raw;
  if (typeof candidate !== 'string') {
    return null;
  }
  const cleaned = candidate
    .trim()
    .replace(UNSAFE_REQUEST_ID_CHAR_RE, '')
    .slice(0, MAX_REQUEST_ID_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

/**
 * Generate a new RFC 4122 UUID v4 correlation ID using Node's built-in crypto.
 */
export function generateRequestId(): string {
  return randomUUID();
}

/**
 * Execute a callback within an AsyncLocalStorage scope bound to `requestId`.
 */
export function runWithRequestId<T>(requestId: string, fn: () => T): T {
  return requestContextStorage.run({ requestId }, fn);
}

/**
 * Return the active request ID from AsyncLocalStorage, or null outside a request.
 */
export function getRequestId(): string | null {
  return requestContextStorage.getStore()?.requestId ?? null;
}

/**
 * Resolve the active request ID from Express `res.locals.requestId` first,
 * falling back to AsyncLocalStorage when `res.locals` is absent.
 */
export function resolveRequestIdFromResponse(
  res?: { locals?: Record<string, unknown> } | null
): string | null {
  const fromLocals = sanitizeRequestId(res?.locals?.requestId);
  if (fromLocals !== null) {
    return fromLocals;
  }
  return getRequestId();
}
