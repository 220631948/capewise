/**
 * ============================================================
 * FILE: src/server/http/artifactVerifyBodyParsers.ts
 * PURPOSE:
 *   Route-scoped raw binary and JSON body parsers for the public
 *   cryptographic report artifact verification endpoints, plus a
 *   path-guarded global JSON parser that preserves the 100 KiB
 *   default body-parser limit on all other routes.
 *
 * RESPONSIBILITIES:
 *   - Identify artifact verification POST paths so global express.json()
 *     does not reject >100 KiB base64 PDF payloads before route middleware runs
 *   - Provide route-scoped express.raw() (10 MB) and express.json() (15 MB)
 *     parsers mounted after planningLimiter on both verification POST routes
 *
 * ARCHITECTURE ROLE:
 *   HTTP middleware helper shared between server.ts and Express integration tests.
 * ============================================================
 */

import express from 'express';

export const ARTIFACT_VERIFY_RAW_CONTENT_TYPES: readonly string[] = [
  'application/pdf',
  'application/octet-stream',
];

export const ARTIFACT_VERIFY_RAW_LIMIT = '10mb';
export const ARTIFACT_VERIFY_JSON_LIMIT = '15mb';

const ARTIFACT_VERIFY_PATH_RE = /^\/api\/reports\/verify\/(?:[^/]+\/)?artifact\/?$/;

const RAW_BODY_WEBHOOK_PATHS = new Set([
  '/api/billing/webhook',
  '/api/commercial/webhook/payment',
]);

export type RawBodyRequest = express.Request & { rawBody?: Buffer };

/**
 * Returns true for `/api/reports/verify/artifact` and
 * `/api/reports/verify/:sealId/artifact` (with optional trailing slash).
 */
export function isArtifactVerificationPath(pathname: string): boolean {
  return ARTIFACT_VERIFY_PATH_RE.test(pathname);
}

/**
 * Returns true for payment webhook endpoints that require unmodified raw
 * request bytes for HMAC signature verification (e.g., Stripe webhooks).
 */
export function isRawBodyWebhookPath(pathname: string): boolean {
  const normalized = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  return RAW_BODY_WEBHOOK_PATHS.has(normalized);
}

/**
 * Global JSON body parser keeping the default 100 KiB limit across the server,
 * while skipping artifact verification POST routes so their route-scoped
 * rate limiter and 15 MB JSON / 10 MB raw parsers run instead, and capturing
 * unmodified raw request bytes on payment webhook routes for HMAC verification.
 */
export function createGlobalJsonParser(): express.RequestHandler {
  const defaultJsonParser = express.json({
    verify: (req, _res, buf) => {
      const expressReq = req as RawBodyRequest;
      const pathname = (expressReq.originalUrl || expressReq.path || expressReq.url || '').split('?')[0];
      if (isRawBodyWebhookPath(pathname)) {
        expressReq.rawBody = Buffer.from(buf);
      }
    },
  });
  return (req, res, next) => {
    if (req.method === 'POST' && isArtifactVerificationPath(req.path)) {
      next();
      return;
    }
    defaultJsonParser(req, res, next);
  };
}

/**
 * Route-scoped body parsers for `POST /api/reports/verify/artifact` and
 * `POST /api/reports/verify/:sealId/artifact`. Mount AFTER `planningLimiter`
 * so rate limiting executes before buffering up to 10 MB raw / 15 MB JSON.
 */
export function createArtifactVerifyBodyParsers(): express.RequestHandler[] {
  return [
    express.raw({
      type: [...ARTIFACT_VERIFY_RAW_CONTENT_TYPES],
      limit: ARTIFACT_VERIFY_RAW_LIMIT,
    }),
    express.json({
      limit: ARTIFACT_VERIFY_JSON_LIMIT,
    }),
  ];
}
