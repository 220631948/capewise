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
 *   sendSafeError(res, err, { extra: { features: [] } });
 * ============================================================
 */
import type { Response } from 'express';
import { captureServerException } from '../sentry';

export interface SafeErrorOptions {
  /** HTTP status. Defaults to 500. */
  status?: number;
  /** Machine-readable error code returned to the client. */
  code?: string;
  /** Client-safe message shown in production for 5xx responses. */
  message?: string;
  /** Additional top-level JSON fields merged into the error response body. */
  extra?: Record<string, unknown>;
  /** When true, send a plain-text body via res.send() instead of JSON (e.g. tile endpoints). */
  text?: boolean;
  /**
   * When true and `message` is provided, return `message` as the `error` field in both
   * development and production (while still logging and reporting the original `err` to Sentry).
   */
  preserveMessage?: boolean;
  /** When true, omit the default `code: 'INTERNAL_ERROR'` field to preserve legacy `{ error }` envelopes. */
  omitCode?: boolean;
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
  if (opts.preserveMessage && opts.message) return opts.message;
  if (process.env.NODE_ENV !== 'production') return detail || opts.message || 'Internal error';
  return opts.message || 'An internal server error occurred.';
}

export function sendSafeError(res: Response, err: unknown, opts: SafeErrorOptions = {}): void {
  const status = opts.status ?? 500;
  const code = opts.omitCode ? undefined : (opts.code ?? (status >= 500 ? 'INTERNAL_ERROR' : undefined));
  console.error('[SAFE_ERROR]', { status, code, detail: detailOf(err) });
  try {
    captureServerException(err);
  } catch {
    // Telemetry must never break the response path.
  }
  if (opts.text) {
    res.status(status).send(opts.message || 'An internal server error occurred.');
    return;
  }
  res.status(status).json({
    error: safeErrorMessage(err, opts),
    ...(code !== undefined ? { code } : {}),
    ...(opts.extra ?? {}),
  });
}
