/**
 * ============================================================
 * FILE: src/server/http/sendSafeError.ts
 * PURPOSE:
 *   Production-safe error responses. VQ-007 (security verification
 *   2026-11-16): raw `err.message` in 5xx responses leaks internal
 *   detail (stack context, upstream hosts, driver text). 4xx messages
 *   are client-facing and pass through unchanged.
 *
 * RESPONSIBILITIES:
 *   - safeErrorMessage(): redact 5xx detail in production only
 *   - sendSafeError(): log + report + respond with a redacted body
 *
 * USAGE:
 *   sendSafeError(res, err);
 *   sendSafeError(res, err, { code: 'BUFFER_ERROR', message: 'Buffer failed' });
 *   res.status(500).json({ error: safeErrorMessage(err), features: [] });
 * ============================================================
 */
import type { Response } from 'express';
import { extractRequestIdFromResponse, serverLogger } from '../logger';
import { captureServerException } from '../sentry';
import { getActiveTraceId } from '../telemetry';

export interface SafeErrorOptions {
  /** HTTP status. Defaults to 500. */
  status?: number;
  /** Machine-readable error code returned to the client. */
  code?: string;
  /** Client-safe message shown in production for 5xx responses. */
  message?: string;
  /** Explicit correlation request ID override (defaults to res.req.id / X-Request-Id). */
  requestId?: string;
}

function detailOf(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  if (err !== null && typeof err === 'object' && 'message' in err) {
    const message = (err as { message?: unknown }).message;
    return typeof message === 'string' ? message : '';
  }
  return '';
}

/**
 * True when the error came from body parsing (malformed or oversized JSON).
 * These are the caller's fault and must never be reported as server faults —
 * the production handler would otherwise label a 400 "Internal server error".
 */
export function isBodyParserError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const type = (err as { type?: unknown }).type;
  return type === 'entity.parse.failed' || type === 'entity.verify.failed' || type === 'entity.too.large';
}

/** Redact 5xx detail in production; 4xx messages are client-facing by definition. */
export function safeErrorMessage(err: unknown, opts: SafeErrorOptions = {}): string {
  const status = opts.status ?? 500;
  const detail = detailOf(err);
  if (status < 500) return detail || opts.message || 'Request failed';
  if (process.env.NODE_ENV !== 'production') return detail || opts.message || 'Internal error';
  return opts.message || 'An internal server error occurred.';
}

export function sendSafeError(res: Response, err: unknown, opts: SafeErrorOptions = {}): void {
  const status = opts.status ?? 500;
  const code = opts.code ?? (status >= 500 ? 'INTERNAL_ERROR' : undefined);
  const requestId = opts.requestId ?? extractRequestIdFromResponse(res);
  const traceId = getActiveTraceId();

  const reqWithLog = (res as Response & { req?: { log?: typeof serverLogger } }).req;
  const log = reqWithLog?.log ?? serverLogger;
  log.error(
    {
      err,
      status,
      ...(code !== undefined ? { code } : {}),
      ...(requestId ? { requestId } : {}),
      detail: detailOf(err),
    },
    'Safe error response sent'
  );

  try {
    const tags: Record<string, string> = {};
    if (requestId) tags.request_id = requestId;
    if (traceId) tags.trace_id = traceId;
    if (Object.keys(tags).length > 0) {
      captureServerException(err, { tags });
    } else {
      captureServerException(err);
    }
  } catch {
    // Telemetry must never break the response path.
  }

  res.status(status).json({
    error: safeErrorMessage(err, opts),
    ...(code !== undefined ? { code } : {}),
    ...(requestId ? { requestId } : {}),
  });
}
