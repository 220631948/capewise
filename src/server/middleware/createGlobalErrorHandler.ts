/**
 * ============================================================
 * FILE: src/server/middleware/createGlobalErrorHandler.ts
 * PURPOSE:
 *   Centralized Express global error-handling middleware extracted from
 *   server.ts (VQ-007). Handles res.headersSent passthrough, body-parser
 *   413 payload_too_large and 400 invalid_json responses, and production
 *   500 error message redaction.
 *
 * RESPONSIBILITIES:
 *   - Delegate to Express default error handler when res.headersSent is true
 *   - Map entity.too.large to HTTP 413 payload_too_large JSON
 *   - Map entity.parse.failed / entity.verify.failed to HTTP 400 invalid_json JSON
 *   - Redact error messages to 'Internal server error' in production mode
 *
 * ARCHITECTURE ROLE:
 *   Shared error middleware factory under src/server/middleware/ imported by
 *   server.ts and src/server/middleware/createMiddlewareTestApp.ts. Contains
 *   no Firebase Admin, Firestore, or Sentry startup side effects.
 *
 * KEY ELEMENTS:
 *   - GlobalErrorHandlerOptions
 *   - createGlobalErrorHandler
 *
 * DEPENDENCIES:
 *   - express (type-only)
 *
 * DATA FLOW:
 *   Input:  (err, req, res, next) Express error middleware invocation
 *   Output: Standardized JSON error response or next(err) when headersSent
 *
 * CHANGE NOTES:
 *   - Extracted from server.ts:L9082-L9099 with explicit isProduction option
 *     for deterministic HTTP contract testing.
 * ============================================================
 */

import type { ErrorRequestHandler, NextFunction, Request, Response } from 'express';

export interface GlobalErrorHandlerOptions {
  /**
   * Explicit production mode override for deterministic testing.
   * When omitted, evaluates `process.env.NODE_ENV === 'production'` per request.
   */
  isProduction?: boolean;
}

function isBodyParserError(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const type = (err as { type?: unknown }).type;
  return (
    type === 'entity.parse.failed' ||
    type === 'entity.verify.failed' ||
    type === 'entity.too.large'
  );
}

/**
 * Builds the centralized Express error middleware matching server.ts's VQ-007 contract.
 */
export function createGlobalErrorHandler(
  options: GlobalErrorHandlerOptions = {},
): ErrorRequestHandler {
  return (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) return next(err);
    const isProd = options.isProduction ?? process.env.NODE_ENV === 'production';

    // Body-parser failures are the caller's fault, never the server's. Label them
    // as such instead of reporting "Internal server error" for a 400/413.
    if (isBodyParserError(err)) {
      const tooLarge = (err as { type?: string }).type === 'entity.too.large';
      res.status(tooLarge ? 413 : 400).json({
        error: tooLarge ? 'payload_too_large' : 'invalid_json',
        detail: tooLarge
          ? 'Request body exceeds the size limit.'
          : 'Request body is not valid JSON.',
      });
      return;
    }

    const status =
      (err as { status?: number; statusCode?: number }).status ||
      (err as { status?: number; statusCode?: number }).statusCode ||
      500;
    res.status(status).json({
      error: isProd ? 'Internal server error' : (err as Error).message,
    });
  };
}
