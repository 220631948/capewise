/**
 * ============================================================
 * FILE: src/server/middleware/requestCorrelation.ts
 * PURPOSE:
 *   Early Express 5 middleware that establishes end-to-end request correlation
 *   via X-Request-Id and AsyncLocalStorage, and emits one structured JSON
 *   HTTP access log entry when each response finishes.
 *
 * RESPONSIBILITIES:
 *   - Read incoming x-request-id or x-ms-request-id headers and sanitize them
 *   - Generate a UUID v4 request ID when headers are absent or invalid
 *   - Store the request ID in res.locals.requestId and AsyncLocalStorage
 *   - Set X-Request-Id response header on every HTTP response
 *   - Emit one structured access log on res.on('finish') with method, path,
 *     route, status, durationMs, and requestId
 *
 * ARCHITECTURE ROLE:
 *   Mounted early in server.ts before route handlers so every request,
 *   error handler, and Sentry scope shares the same correlation ID.
 *
 * KEY ELEMENTS:
 *   - RequestCorrelationMiddlewareOptions
 *   - createRequestCorrelationMiddleware
 *
 * DEPENDENCIES:
 *   - express (RequestHandler)
 *   - ../requestContext (REQUEST_ID_HEADER, generateRequestId, runWithRequestId, sanitizeRequestId)
 *   - ../logger (Logger, logger)
 *
 * DATA FLOW:
 *   Input:
 *     Express req, res, next
 *   Output:
 *     X-Request-Id header, res.locals.requestId, AsyncLocalStorage scope,
 *     and one NDJSON access log record on response finish
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for request correlation and HTTP access logs.
 *
 * AI AGENT NOTES:
 *   - Keep res.on('finish') logging wrapped in try/catch so logging can never throw.
 *   - Use req.path (without query string) to avoid logging query parameters/secrets.
 * ============================================================
 */
import type { Request, RequestHandler, Response } from 'express';
import {
  REQUEST_ID_HEADER,
  generateRequestId,
  runWithRequestId,
  sanitizeRequestId,
} from '../requestContext';
import { type Logger, logger as defaultLogger } from '../logger';

export interface RequestCorrelationMiddlewareOptions {
  /** Override logger instance for deterministic unit testing. */
  logger?: Logger;
}

function resolveRouteLabel(req: Request): string {
  const routePath = (req.route as { path?: unknown } | undefined)?.path;
  if (typeof routePath === 'string' && routePath.length > 0) {
    return `${req.baseUrl || ''}${routePath}`;
  }
  if (Array.isArray(routePath) && routePath.length > 0) {
    return `${req.baseUrl || ''}${String(routePath[0])}`;
  }
  return req.path || '/';
}

/**
 * Create early Express middleware that assigns/propagates X-Request-Id,
 * binds AsyncLocalStorage for downstream async calls, and emits one
 * structured JSON access log when the response finishes.
 */
export function createRequestCorrelationMiddleware(
  options: RequestCorrelationMiddlewareOptions = {}
): RequestHandler {
  const activeLogger = options.logger ?? defaultLogger;

  return (req: Request, res: Response, next): void => {
    const requestId =
      sanitizeRequestId(req.headers['x-request-id']) ??
      sanitizeRequestId(req.headers['x-ms-request-id']) ??
      generateRequestId();

    res.locals.requestId = requestId;
    res.setHeader(REQUEST_ID_HEADER, requestId);

    const startedAtNs = process.hrtime.bigint();

    res.on('finish', () => {
      try {
        const elapsedNs = process.hrtime.bigint() - startedAtNs;
        const durationMs = Math.max(0, Math.round(Number(elapsedNs) / 1e4) / 100);
        const path = req.path || '/';
        const route = resolveRouteLabel(req);

        activeLogger.info('http_request', {
          method: req.method || 'UNKNOWN',
          path,
          route,
          status: res.statusCode,
          durationMs,
          requestId,
        });
      } catch {
        // Access logging must remain non-fatal.
      }
    });

    runWithRequestId(requestId, () => {
      next();
    });
  };
}
