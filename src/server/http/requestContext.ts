/**
 * ============================================================
 * FILE: src/server/http/requestContext.ts
 * PURPOSE:
 *   Express request-correlation middleware and safety-net 5xx response
 *   interceptor for CapeWise. Propagates `x-request-id` and W3C `traceparent`
 *   across HTTP responses, AsyncLocalStorage, structured JSON logs, and
 *   Sentry isolation scopes, while guaranteeing every 5xx response is
 *   captured to Sentry exactly once.
 *
 * RESPONSIBILITIES:
 *   - Generate or forward sanitized `x-request-id` and W3C `traceparent`
 *   - Set `x-request-id` on every HTTP response
 *   - Bind `x-request-id` and `traceparent` to Sentry isolation scope
 *   - Track per-request `res.locals.sentryCaptured` flag to prevent duplicate
 *     Sentry events across sendSafeError, createServerErrorHandler, and the
 *     5xx response interceptor
 *   - Intercept any unrecorded 5xx response before finish and report a
 *     POPIA-scrubbed event to Sentry + structured JSON logger
 *
 * ARCHITECTURE ROLE:
 *   Mounted early in server.ts (before API routes) so every route and error
 *   handler inherits correlation context and 5xx safety-net coverage.
 *
 * KEY ELEMENTS:
 *   - createRequestContextMiddleware
 *   - createServer5xxInterceptor
 *   - getRequestContext / getResponseRequestContext
 *   - isResponseSentryCaptured / markResponseSentryCaptured
 *
 * DEPENDENCIES:
 *   - node:async_hooks (AsyncLocalStorage)
 *   - node:crypto (randomBytes, randomUUID)
 *   - @sentry/node
 *   - express (NextFunction, Request, RequestHandler, Response)
 *   - ../logger (logServerError, scrubLogText)
 *
 * DATA FLOW:
 *   Input:  Incoming HTTP Request headers (`x-request-id`, `traceparent`)
 *   Output: Response `x-request-id` header, `res.locals` context, Sentry scope
 *           tags, and fallback 5xx Sentry capture + structured JSON error log
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial implementation for distributed request correlation
 *     and zero-escape 5xx observability.
 *
 * AI AGENT NOTES:
 *   - Always tolerate mock Response objects without `res.locals` in unit tests.
 *   - Never mutate or delay successful (<500) responses.
 * ============================================================
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import { randomBytes, randomUUID } from 'node:crypto';
import * as Sentry from '@sentry/node';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { logServerError, scrubLogText, type ServerLogSink } from '../logger';

export interface RequestCorrelationContext {
  requestId: string;
  traceparent: string;
  route: string;
  method: string;
}

export interface Server5xxInterceptorOptions {
  /** Override Sentry capture for deterministic unit testing. */
  capture?: (
    err: Error,
    context: {
      requestId: string | null;
      traceparent: string | null;
      method: string;
      route: string;
      status: number;
    }
  ) => void;
  /** Override structured log sink for deterministic unit testing. */
  logSink?: ServerLogSink;
}

const REQUEST_ID_RE = /^[A-Za-z0-9._:-]{1,128}$/;
const W3C_TRACEPARENT_RE = /^00-[0-9a-f]{32}-[0-9a-f]{16}-[0-9a-f]{2}$/i;
const ALL_ZERO_TRACE_ID = '00000000000000000000000000000000';
const ALL_ZERO_SPAN_ID = '0000000000000000';

const requestContextStorage = new AsyncLocalStorage<RequestCorrelationContext>();
const fallbackCapturedResponses = new WeakSet<object>();

export function sanitizeRequestId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || !REQUEST_ID_RE.test(trimmed)) return null;
  return trimmed;
}

export function sanitizeTraceparent(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (!W3C_TRACEPARENT_RE.test(trimmed)) return null;
  const parts = trimmed.split('-');
  if (parts[1] === ALL_ZERO_TRACE_ID || parts[2] === ALL_ZERO_SPAN_ID) return null;
  return trimmed;
}

export function generateW3cTraceparent(): string {
  const traceId = randomBytes(16).toString('hex');
  const spanId = randomBytes(8).toString('hex');
  return `00-${traceId}-${spanId}-01`;
}

export function getRequestContext(): RequestCorrelationContext | undefined {
  return requestContextStorage.getStore();
}

export function getResponseRequestContext(res: Response): {
  requestId: string | null;
  traceparent: string | null;
  route: string | null;
  method: string | null;
} {
  const locals = (res as { locals?: Record<string, unknown> }).locals;
  const req = (res as { req?: Request }).req;
  const asyncCtx = requestContextStorage.getStore();

  const requestId =
    (typeof locals?.requestId === 'string' ? locals.requestId : null) ??
    asyncCtx?.requestId ??
    null;
  const traceparent =
    (typeof locals?.traceparent === 'string' ? locals.traceparent : null) ??
    asyncCtx?.traceparent ??
    null;
  const route =
    (req?.originalUrl || req?.path || null) ??
    (typeof locals?.route === 'string' ? locals.route : null) ??
    asyncCtx?.route ??
    null;
  const method =
    (req?.method || null) ??
    (typeof locals?.method === 'string' ? locals.method : null) ??
    asyncCtx?.method ??
    null;

  return { requestId, traceparent, route, method };
}

/**
 * Returns true if a Sentry event has already been captured for this response.
 */
export function isResponseSentryCaptured(res: Response): boolean {
  const locals = (res as { locals?: Record<string, unknown> }).locals;
  if (locals && typeof locals === 'object') {
    return locals.sentryCaptured === true;
  }
  return fallbackCapturedResponses.has(res as object);
}

/**
 * Atomically marks a response as captured in Sentry.
 * Returns true if this call claimed capture ownership, or false if already captured.
 */
export function markResponseSentryCaptured(res: Response): boolean {
  if (isResponseSentryCaptured(res)) {
    return false;
  }
  const locals = (res as { locals?: Record<string, unknown> }).locals;
  if (locals && typeof locals === 'object') {
    locals.sentryCaptured = true;
  } else {
    fallbackCapturedResponses.add(res as object);
  }
  return true;
}

/**
 * Express middleware that generates or forwards `x-request-id` and W3C `traceparent`,
 * sets `x-request-id` on the response, populates `res.locals` + AsyncLocalStorage,
 * and binds both values to the active Sentry isolation scope.
 */
export function createRequestContextMiddleware(): RequestHandler {
  return (req: Request, res: Response, next: NextFunction): void => {
    const incomingRequestId = Array.isArray(req.headers['x-request-id'])
      ? req.headers['x-request-id'][0]
      : req.headers['x-request-id'];
    const incomingTraceparent = Array.isArray(req.headers.traceparent)
      ? req.headers.traceparent[0]
      : req.headers.traceparent;

    const requestId = sanitizeRequestId(incomingRequestId) ?? randomUUID();
    const traceparent = sanitizeTraceparent(incomingTraceparent) ?? generateW3cTraceparent();
    const route = req.originalUrl || req.path || '/';
    const method = req.method || 'UNKNOWN';

    const ctx: RequestCorrelationContext = {
      requestId,
      traceparent,
      route,
      method,
    };

    if (res.locals && typeof res.locals === 'object') {
      res.locals.requestId = requestId;
      res.locals.traceparent = traceparent;
      res.locals.route = route;
      res.locals.method = method;
      res.locals.sentryCaptured = false;
    }

    if (typeof res.setHeader === 'function') {
      res.setHeader('x-request-id', requestId);
    }

    requestContextStorage.run(ctx, () => {
      Sentry.withIsolationScope((scope) => {
        scope.setTag('x-request-id', requestId);
        scope.setTag('traceparent', traceparent);
        scope.setContext('trace_correlation', {
          requestId,
          traceparent,
          method,
          route: scrubLogText(route),
        });
        next();
      });
    });
  };
}

/**
 * Safety-net Express middleware that intercepts any 5xx HTTP response before
 * finish and reports a POPIA-scrubbed event to Sentry + structured JSON log
 * if no exception was already captured for that request via sendSafeError or
 * createServerErrorHandler.
 */
export function createServer5xxInterceptor(
  options: Server5xxInterceptorOptions = {}
): RequestHandler {
  const capture =
    options.capture ??
    ((err: Error, ctx: {
      requestId: string | null;
      traceparent: string | null;
      method: string;
      route: string;
      status: number;
    }) => {
      Sentry.withScope((scope) => {
        scope.setTag('mechanism', '5xx_response_interceptor');
        scope.setTag('http.method', ctx.method);
        if (ctx.requestId) scope.setTag('x-request-id', ctx.requestId);
        if (ctx.traceparent) scope.setTag('traceparent', ctx.traceparent);
        scope.setExtra('http.path', scrubLogText(ctx.route));
        scope.setExtra('http.status_code', ctx.status);
        Sentry.captureException(err);
      });
    });

  return (req: Request, res: Response, next: NextFunction): void => {
    const originalEnd = res.end.bind(res);

    const recordIfUncaptured5xx = (): void => {
      if (res.statusCode < 500) return;
      if (!markResponseSentryCaptured(res)) return;

      const ctx = getResponseRequestContext(res);
      const method = ctx.method || req.method || 'UNKNOWN';
      const route = ctx.route || req.originalUrl || req.path || '/';
      const status = res.statusCode;
      const scrubbedRoute = scrubLogText(route);
      const message = `Uncaptured HTTP ${status} response on ${method} ${scrubbedRoute}`;

      logServerError(
        {
          message,
          requestId: ctx.requestId,
          traceparent: ctx.traceparent,
          route: scrubbedRoute,
          status,
          mechanism: '5xx_response_interceptor',
        },
        options.logSink
      );

      try {
        const syntheticError = new Error(message);
        syntheticError.name = 'UncapturedServer5xxError';
        capture(syntheticError, {
          requestId: ctx.requestId,
          traceparent: ctx.traceparent,
          method,
          route: scrubbedRoute,
          status,
        });
      } catch {
        // Telemetry must never break response completion.
      }
    };

    res.end = ((...args: Parameters<Response['end']>) => {
      recordIfUncaptured5xx();
      return originalEnd(...args);
    }) as Response['end'];

    next();
  };
}
