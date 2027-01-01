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
 *   - Preserve webhook raw-body capture via captureWebhookRawBody on the global
 *     JSON parser so Stripe/PayFast signature verification receives exact bytes
 *   - Provide route-scoped express.raw() (10 MB) and express.json() (15 MB)
 *     parsers mounted after planningLimiter on both verification POST routes
 *
 * ARCHITECTURE ROLE:
 *   HTTP middleware helper shared between server.ts and Express integration tests.
 * ============================================================
 */

import express from 'express';
import { captureWebhookRawBody } from '../commercial/paymentWebhookPipeline.ts';

export const ARTIFACT_VERIFY_RAW_CONTENT_TYPES: readonly string[] = [
  'application/pdf',
  'application/octet-stream',
];

export const ARTIFACT_VERIFY_RAW_LIMIT = '10mb';
export const ARTIFACT_VERIFY_JSON_LIMIT = '15mb';

const ARTIFACT_VERIFY_PATH_RE = /^\/api\/reports\/verify\/(?:[^/]+\/)?artifact\/?$/;

/**
 * Returns true for `/api/reports/verify/artifact` and
 * `/api/reports/verify/:sealId/artifact` (with optional trailing slash).
 */
export function isArtifactVerificationPath(pathname: string): boolean {
  return ARTIFACT_VERIFY_PATH_RE.test(pathname);
}

/**
 * Global JSON body parser keeping the default 100 KiB limit across the server
 * and capturing exact raw bytes for payment webhook paths, while skipping
 * artifact verification POST routes so their route-scoped rate limiter and
 * 15 MB JSON / 10 MB raw parsers run instead.
 */
export function createGlobalJsonParser(): express.RequestHandler {
  const defaultJsonParser = express.json({ verify: captureWebhookRawBody });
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
