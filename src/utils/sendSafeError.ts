/**
 * ============================================================
 * FILE: src/utils/sendSafeError.ts
 * PURPOSE: VQ-007 — Production-safe error responses. Redacts err.message
 *          detail in production for 5xx responses; 4xx messages pass
 *          through unchanged (client-facing validation errors).
 * RESPONSIBILITIES:
 *   - sendSafeError(res, err, status): log + redact + respond safely
 *   - safeErrorMessage(err, status): redact detail in production for 5xx
 * USAGE:
 *   sendSafeError(res, err, 500);
 *   res.status(500).json({ error: safeErrorMessage(err, 500) });
 * ============================================================
 */

import type { Response } from 'express';

/** Redact 5xx detail in production; 4xx messages are client-facing and pass through. */
export function safeErrorMessage(err: unknown, status = 500): string {
  const detail =
    err instanceof Error ? err.message : String(err ?? '');
  if (status < 500) return detail || 'Request failed';
  if (typeof process !== 'undefined' && process.env.NODE_ENV === 'production') {
    return 'An internal server error occurred.';
  }
  return detail || 'An internal server error occurred.';
}

/**
 * Log the error server-side (captured via Sentry if configured), then respond
 * with a redacted, non-revealing body. Never lets raw err.message reach the
 * client in production.
 */
export function sendSafeError(
  res: Response,
  err: unknown,
  status = 500,
): void {
  const detail =
    err instanceof Error ? err.message : String(err ?? '');
  // eslint-disable-next-line no-console
  console.error('[SAFE_ERROR]', { status, detail });
  try {
    // Sentry capture if available; never let telemetry break the response.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const Sentry = require('@sentry/react');
    if (Sentry.captureException) {
      Sentry.captureException(err);
    }
  } catch {
    /* telemetry must never break the response path */
  }
  res.status(status).json({
    error: safeErrorMessage(err, status),
  });
}
