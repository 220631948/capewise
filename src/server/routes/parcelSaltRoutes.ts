/**
 * ============================================================
 * FILE: src/server/routes/parcelSaltRoutes.ts
 * PURPOSE:
 *   Express handler for GET /api/analytics/parcel-salt. Issues a
 *   server-rotated quarterly salt used by the client to derive
 *   privacy-preserving SHA-256 parcel hashes for GA4 funnel events.
 *
 * RESPONSIBILITIES:
 *   - Compute the active UTC calendar quarter window (YYYY-QN, validFrom, validTo).
 *   - Derive a deterministic per-quarter salt via HMAC-SHA256 from a
 *     server-held secret without ever exposing the raw secret.
 *   - Serve both guest checkout visitors and signed-in users with
 *     appropriate cache headers bounded by quarter expiration.
 *
 * ARCHITECTURE ROLE:
 *   Express RequestHandler factory mounted in server.ts alongside
 *   /api/analytics/area-summary and /api/analytics/bigquery behind
 *   parcelSaltLimiter.
 *
 * KEY ELEMENTS:
 *   - computeQuarterWindow()
 *   - deriveQuarterlyParcelSalt()
 *   - createParcelSaltHandler()
 *
 * DEPENDENCIES:
 *   - node:crypto (createHmac, randomBytes)
 *   - express (NextFunction, Request, Response, RequestHandler)
 *   - ../../types/analytics (ParcelSaltResponse, QuarterId)
 *
 * DATA FLOW:
 *   Input: GET /api/analytics/parcel-salt (no PII or auth required)
 *   Output: JSON ParcelSaltResponse { salt, quarter, validFrom, validTo }
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to back PARCEL_SALT_ENDPOINT (/api/analytics/parcel-salt)
 *     for guest and authenticated GA4 parcel-linked funnel telemetry.
 *
 * AI AGENT NOTES:
 *   - Never log or return the raw PARCEL_SALT_SECRET.
 *   - Never include per-user or per-request identifiers in the salt payload.
 * ============================================================
 */

import { createHmac, randomBytes } from 'node:crypto';
import type { NextFunction, Request, Response, RequestHandler } from 'express';
import type { ParcelSaltResponse, QuarterId } from '../../types/analytics';

const MAX_CACHE_SECONDS = 3600;
const EPHEMERAL_FALLBACK_SECRET = randomBytes(32).toString('hex');

export interface QuarterWindow {
  quarter: QuarterId;
  validFrom: string;
  validTo: string;
  validToMs: number;
}

/** Compute the UTC calendar quarter identifier and ISO bounds for a timestamp. */
export function computeQuarterWindow(now: Date = new Date()): QuarterWindow {
  const year = now.getUTCFullYear();
  const quarterIndex = Math.floor(now.getUTCMonth() / 3); // 0..3
  const quarterNum = (quarterIndex + 1) as 1 | 2 | 3 | 4;
  const startMonth = quarterIndex * 3;
  const validFromDate = new Date(Date.UTC(year, startMonth, 1, 0, 0, 0, 0));
  const validToDate = new Date(Date.UTC(year, startMonth + 3, 1, 0, 0, 0, 0) - 1);

  return {
    quarter: `${year}-Q${quarterNum}` as QuarterId,
    validFrom: validFromDate.toISOString(),
    validTo: validToDate.toISOString(),
    validToMs: validToDate.getTime(),
  };
}

/**
 * Derive a quarterly salt via HMAC-SHA256 so the underlying server secret
 * never leaves the server and rotates automatically every calendar quarter.
 */
export function deriveQuarterlyParcelSalt(
  quarter: QuarterId,
  secret: string,
): string {
  return createHmac('sha256', secret)
    .update(`capewise:analytics:parcel-salt:${quarter}`)
    .digest('hex');
}

export interface ParcelSaltHandlerOptions {
  getSecret?: () => string;
  now?: () => Date;
}

function resolveDefaultSecret(): string {
  const configured = (
    process.env.PARCEL_SALT_SECRET ||
    process.env.ANALYTICS_PARCEL_SALT_SECRET ||
    ''
  ).trim();
  return configured || EPHEMERAL_FALLBACK_SECRET;
}

/** Create the Express handler for GET /api/analytics/parcel-salt. */
export function createParcelSaltHandler(
  options: ParcelSaltHandlerOptions = {},
): RequestHandler {
  const getSecret = options.getSecret ?? resolveDefaultSecret;
  const getNow = options.now ?? (() => new Date());

  return (_req: Request, res: Response, _next: NextFunction) => {
    const current = getNow();
    const window = computeQuarterWindow(current);
    const secret = getSecret().trim() || EPHEMERAL_FALLBACK_SECRET;
    const salt = deriveQuarterlyParcelSalt(window.quarter, secret);

    const remainingSeconds = Math.max(
      0,
      Math.floor((window.validToMs - current.getTime()) / 1000),
    );
    const maxAge = Math.min(MAX_CACHE_SECONDS, remainingSeconds);

    res.setHeader('Cache-Control', `public, max-age=${maxAge}, stale-while-revalidate=300`);
    res.setHeader('X-Content-Type-Options', 'nosniff');

    const payload: ParcelSaltResponse = {
      salt,
      quarter: window.quarter,
      validFrom: window.validFrom,
      validTo: window.validTo,
    };

    res.status(200).json(payload);
  };
}
