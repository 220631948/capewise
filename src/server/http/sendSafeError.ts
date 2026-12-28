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
 *   - sendSafeError(): structured JSON log + deduplicated 5xx Sentry report
 *     with x-request-id/traceparent context + redacted HTTP response
 *
 * USAGE:
 *   sendSafeError(res, err);
 *   sendSafeError(res, err, { code: 'BUFFER_ERROR', message: 'Buffer failed' });
 *   sendSafeError(res, err, { extra: { features: [] } });
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Routed logging through src/server/logger.ts, added per-request
 *     Sentry capture deduplication via markResponseSentryCaptured(res) for 5xx
 *     responses, attached x-request-id/traceparent scope tags, and added optional
 *     extra/body/text payload overrides for route-contract preservation.
 * ============================================================
 */
import * as Sentry from '@sentry/node';
import type { Response } from 'express';
import { logServerError, logServerWarn, type ServerLogSink } from '../logger';
import {
  getResponseRequestContext,
  markResponseSentryCaptured,
} from './requestContext';

export interface SafeErrorOptions {
  /** HTTP status. Defaults to 500. */
  status?: number;
  /** Machine-readable error code returned to the client. */
  code?: string;
  /** Client-safe message shown in production for 5xx responses. */
  message?: string;
  /** Optional extra fields merged into the JSON response envelope. */
  extra?: Record<string, unknown>;
  /** Optional full JSON response body override (still logs + captures 5xx). */
  body?: Record<string, unknown>;
  /** Optional plain-text response body override (e.g. tile endpoints). */
  text?: string;
  /** Optional structured log sink override for unit testing. */
  logSink?: ServerLogSink;
  /** Optional Sentry capture override for unit testing. */
  capture?: (
    err: unknown,
    context: {
      requestId: string | null;
      traceparent: string | null;
      route: string | null;
      method: string | null;
      status: number;
      code?: string;
    }
  ) => void;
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
  const reqCtx = getResponseRequestContext(res);
  const detail = detailOf(err) || opts.message || `HTTP ${status} error`;

  const logPayload = {
    message: detail,
    requestId: reqCtx.requestId,
    traceparent: reqCtx.traceparent,
    route: reqCtx.route,
    status,
    ...(code !== undefined ? { code } : {}),
  };

  if (status >= 500) {
    logServerError(logPayload, opts.logSink);
  } else {
    logServerWarn(logPayload, opts.logSink);
  }

  if (status >= 500 && markResponseSentryCaptured(res)) {
    try {
      const errorToCapture = err instanceof Error ? err : new Error(detail);
      if (opts.capture) {
        opts.capture(errorToCapture, {
          requestId: reqCtx.requestId,
          traceparent: reqCtx.traceparent,
          route: reqCtx.route,
          method: reqCtx.method,
          status,
          ...(code !== undefined ? { code } : {}),
        });
      } else {
        Sentry.withScope((scope) => {
          scope.setTag('mechanism', 'sendSafeError');
          if (reqCtx.requestId) scope.setTag('x-request-id', reqCtx.requestId);
          if (reqCtx.traceparent) scope.setTag('traceparent', reqCtx.traceparent);
          if (reqCtx.method) scope.setTag('http.method', reqCtx.method);
          if (code !== undefined) scope.setTag('error.code', code);
          if (reqCtx.route) scope.setExtra('http.path', reqCtx.route);
          scope.setExtra('http.status_code', status);
          Sentry.captureException(errorToCapture);
        });
      }
    } catch {
      // Telemetry must never break the response path.
    }
  }

  if (opts.text !== undefined) {
    res.status(status).send(opts.text);
    return;
  }

  if (opts.body !== undefined) {
    res.status(status).json(opts.body);
    return;
  }

  res.status(status).json({
    ...(opts.extra ?? {}),
    error: safeErrorMessage(err, opts),
    ...(code !== undefined ? { code } : {}),
  });
}
