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
import { logger } from '../logger';
import { resolveRequestIdFromResponse } from '../requestContext';
import { captureServerException } from '../sentry';

export interface SafeErrorOptions {
  /** HTTP status. Defaults to 500. */
  status?: number;
  /** Machine-readable error code returned to the client. */
  code?: string;
  /** Client-safe message shown in production for 5xx responses. */
  message?: string;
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
  const requestId = resolveRequestIdFromResponse(res);
  const req = (res as Response & {
    req?: { method?: string; path?: string; baseUrl?: string; route?: { path?: unknown } };
  }).req;
  const routePath = req?.route?.path;
  const route =
    typeof routePath === 'string' && routePath.length > 0
      ? `${req?.baseUrl || ''}${routePath}`
      : req?.path;

  logger.error('safe_error', {
    status,
    ...(code !== undefined ? { code } : {}),
    ...(req?.method ? { method: req.method } : {}),
    ...(req?.path ? { path: req.path } : {}),
    ...(route ? { route } : {}),
    detail: detailOf(err),
    err,
    requestId,
  });
  try {
    if (requestId !== null) {
      captureServerException(err, { tags: { request_id: requestId } });
    } else {
      captureServerException(err);
    }
  } catch {
    // Telemetry must never break the response path.
  }
  res.status(status).json({
    error: safeErrorMessage(err, opts),
    ...(code !== undefined ? { code } : {}),
    ...(requestId !== null ? { requestId } : {}),
  });
}
