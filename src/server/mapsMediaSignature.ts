/**
 * ============================================================
 * FILE: src/server/mapsMediaSignature.ts
 * PURPOSE:
 *   Short-lived HMAC-SHA256 media URL signing and verification for
 *   binary Google Maps Platform proxy endpoints, plus deterministic
 *   slash-free SHA-256 cache key generation for Places Nearby lookups.
 *
 * RESPONSIBILITIES:
 *   - Sign short-lived (<= 15 min) HMAC-SHA256 tokens bound to
 *     (uid, scope, exp) using a dedicated server-side secret
 *   - Verify signatures in constant time with crypto.timingSafeEqual
 *   - Provide an Express middleware factory that accepts either a valid
 *     Firebase Bearer token (via requireAuth) or a valid unexpired HMAC
 *     media signature
 *   - Generate slash-free SHA-256 hex cache keys for Firestore _api_cache
 *     in POST /api/maps/placesNearby
 *
 * ARCHITECTURE ROLE:
 *   Pure server security utility imported by server.ts. Dependency-free
 *   of live Firebase initialization so unit tests run offline with zero
 *   side effects.
 *
 * KEY ELEMENTS:
 *   - MapsMediaScope, MAPS_MEDIA_SCOPES, isMapsMediaScope
 *   - MAX_MAPS_MEDIA_TTL_SECONDS, DEFAULT_MAPS_MEDIA_TTL_SECONDS
 *   - signMapsMediaToken, verifyMapsMediaToken
 *   - createRequireAuthOrMediaSignature
 *   - buildPlacesNearbyCacheKey
 *
 * DEPENDENCIES:
 *   - node:crypto (createHmac, createHash, randomBytes, timingSafeEqual)
 *   - express (type imports only)
 *   - ./authGuard.ts (extractBearerToken)
 *
 * DATA FLOW:
 *   Input:  Authenticated user UID + route scope (on mint) or incoming
 *           Express request with Authorization header or ?mediaToken=...
 *   Output: Signed URL-safe token `<payloadB64>.<sigB64>` or Express
 *           next() / HTTP 401 rejection.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created to gate binary Google Maps proxy routes
 *     (/api/streetview/static, /api/maps/tiles/*, /api/maps/places/photo/*)
 *     without breaking browser Cache-Control or direct <img src> loading,
 *     and to replace raw base64 Firestore doc IDs in placesNearby.
 *
 * AI AGENT NOTES:
 *   - Never accept Firebase ID tokens in query strings.
 *   - Never hardcode a fallback signing secret; use an ephemeral
 *     crypto.randomBytes(32) process secret when MAPS_MEDIA_SIGNING_SECRET
 *     is unset.
 *   - Keep MAX_MAPS_MEDIA_TTL_SECONDS <= 900 (15 minutes).
 * ============================================================
 */

import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { extractBearerToken } from './authGuard.ts';

export const MAPS_MEDIA_SCOPES = [
  'streetview:static',
  'maps:tiles',
  'maps:places:photo',
] as const;

export type MapsMediaScope = (typeof MAPS_MEDIA_SCOPES)[number];

export const MAX_MAPS_MEDIA_TTL_SECONDS = 15 * 60; // 15 minutes hard cap
export const DEFAULT_MAPS_MEDIA_TTL_SECONDS = 10 * 60; // 10 minutes default
export const MIN_MAPS_MEDIA_TTL_SECONDS = 30;
const CLOCK_SKEW_ALLOWANCE_SECONDS = 60;

export interface SignedMapsMediaToken {
  token: string;
  scope: MapsMediaScope;
  expiresAt: string;
  expiresInSeconds: number;
}

export type VerifyMapsMediaTokenResult =
  | { valid: true; uid: string; scope: MapsMediaScope; exp: number }
  | { valid: false; reason: 'missing' | 'malformed' | 'invalid_signature' | 'expired' | 'scope_mismatch' | 'invalid_payload' };

interface MediaTokenPayload {
  v: 1;
  uid: string;
  scope: MapsMediaScope;
  exp: number;
}

let ephemeralProcessSecret: Buffer | null = null;
let warnedMissingSecret = false;

export function isMapsMediaScope(value: unknown): value is MapsMediaScope {
  return typeof value === 'string' && (MAPS_MEDIA_SCOPES as readonly string[]).includes(value);
}

/**
 * Resolves the dedicated server-side HMAC signing secret.
 * Uses MAPS_MEDIA_SIGNING_SECRET when configured; otherwise falls back to
 * a cryptographically random per-process secret (never a hardcoded literal).
 */
export function resolveMapsMediaSigningSecret(explicitSecret?: string): Buffer {
  const configured = explicitSecret ?? process.env.MAPS_MEDIA_SIGNING_SECRET;
  if (typeof configured === 'string' && configured.trim().length > 0) {
    return Buffer.from(configured.trim(), 'utf8');
  }
  if (!ephemeralProcessSecret) {
    ephemeralProcessSecret = randomBytes(32);
    if (process.env.NODE_ENV === 'production' && !warnedMissingSecret) {
      warnedMissingSecret = true;
      console.warn(
        '[maps-media-auth] MAPS_MEDIA_SIGNING_SECRET is not set; using an ephemeral per-process secret. ' +
        'Configure MAPS_MEDIA_SIGNING_SECRET for multi-instance deployments.'
      );
    }
  }
  return ephemeralProcessSecret;
}

export function clampMapsMediaTtlSeconds(requestedSeconds?: unknown): number {
  if (typeof requestedSeconds !== 'number' || !Number.isFinite(requestedSeconds)) {
    return DEFAULT_MAPS_MEDIA_TTL_SECONDS;
  }
  const rounded = Math.floor(requestedSeconds);
  return Math.min(Math.max(rounded, MIN_MAPS_MEDIA_TTL_SECONDS), MAX_MAPS_MEDIA_TTL_SECONDS);
}

export function signMapsMediaToken(params: {
  uid: string;
  scope: MapsMediaScope;
  ttlSeconds?: number;
  nowMs?: number;
  secret?: string;
}): SignedMapsMediaToken {
  const uid = params.uid.trim();
  if (!uid) {
    throw new Error('Cannot sign media token without a non-empty user UID');
  }
  if (!isMapsMediaScope(params.scope)) {
    throw new Error(`Invalid maps media scope: ${String(params.scope)}`);
  }

  const nowMs = params.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const ttlSeconds = clampMapsMediaTtlSeconds(params.ttlSeconds);
  const exp = nowSec + ttlSeconds;

  const payload: MediaTokenPayload = {
    v: 1,
    uid,
    scope: params.scope,
    exp,
  };

  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secretBuf = resolveMapsMediaSigningSecret(params.secret);
  const sigB64 = createHmac('sha256', secretBuf).update(payloadB64).digest('base64url');

  return {
    token: `${payloadB64}.${sigB64}`,
    scope: params.scope,
    expiresAt: new Date(exp * 1000).toISOString(),
    expiresInSeconds: ttlSeconds,
  };
}

export function verifyMapsMediaToken(
  rawToken: unknown,
  expectedScope: MapsMediaScope,
  options: { nowMs?: number; secret?: string } = {},
): VerifyMapsMediaTokenResult {
  if (typeof rawToken !== 'string' || rawToken.trim().length === 0) {
    return { valid: false, reason: 'missing' };
  }

  const trimmed = rawToken.trim();
  const dotIndex = trimmed.indexOf('.');
  if (dotIndex <= 0 || dotIndex !== trimmed.lastIndexOf('.') || dotIndex === trimmed.length - 1) {
    return { valid: false, reason: 'malformed' };
  }

  const payloadB64 = trimmed.slice(0, dotIndex);
  const sigB64 = trimmed.slice(dotIndex + 1);

  if (!/^[A-Za-z0-9_-]+$/.test(payloadB64) || !/^[A-Za-z0-9_-]+$/.test(sigB64)) {
    return { valid: false, reason: 'malformed' };
  }

  const secretBuf = resolveMapsMediaSigningSecret(options.secret);
  const expectedSig = createHmac('sha256', secretBuf).update(payloadB64).digest();
  let providedSig: Buffer;
  try {
    providedSig = Buffer.from(sigB64, 'base64url');
  } catch {
    return { valid: false, reason: 'malformed' };
  }

  if (providedSig.length !== expectedSig.length || !timingSafeEqual(providedSig, expectedSig)) {
    return { valid: false, reason: 'invalid_signature' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8'));
  } catch {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (!parsed || typeof parsed !== 'object') {
    return { valid: false, reason: 'invalid_payload' };
  }

  const record = parsed as Record<string, unknown>;
  if (
    record.v !== 1 ||
    typeof record.uid !== 'string' ||
    record.uid.trim().length === 0 ||
    !isMapsMediaScope(record.scope) ||
    typeof record.exp !== 'number' ||
    !Number.isSafeInteger(record.exp)
  ) {
    return { valid: false, reason: 'invalid_payload' };
  }

  if (record.scope !== expectedScope) {
    return { valid: false, reason: 'scope_mismatch' };
  }

  const nowSec = Math.floor((options.nowMs ?? Date.now()) / 1000);
  if (nowSec >= record.exp) {
    return { valid: false, reason: 'expired' };
  }
  if (record.exp > nowSec + MAX_MAPS_MEDIA_TTL_SECONDS + CLOCK_SKEW_ALLOWANCE_SECONDS) {
    return { valid: false, reason: 'invalid_payload' };
  }

  return {
    valid: true,
    uid: record.uid,
    scope: record.scope,
    exp: record.exp,
  };
}

/**
 * Express middleware that allows a binary media proxy request if EITHER:
 *   1. An `Authorization: Bearer <token>` header is present and passes `requireAuthMiddleware`, OR
 *   2. A `?mediaToken=<signed-token>` query parameter passes `verifyMapsMediaToken` for `scope`.
 * Otherwise rejects with HTTP 401 before reaching upstream APIs.
 */
export function createRequireAuthOrMediaSignature(
  scope: MapsMediaScope,
  requireAuthMiddleware: RequestHandler,
  options: { secret?: string; nowMs?: () => number } = {},
): RequestHandler {
  return (req: Request, res: Response, next: NextFunction) => {
    const bearer = extractBearerToken(req);
    if (bearer) {
      requireAuthMiddleware(req, res, next);
      return;
    }

    const rawMediaToken = req.query?.mediaToken;
    if (typeof rawMediaToken === 'string' && rawMediaToken.trim().length > 0) {
      const result = verifyMapsMediaToken(rawMediaToken, scope, {
        secret: options.secret,
        nowMs: options.nowMs ? options.nowMs() : undefined,
      });
      if (result.valid) {
        next();
        return;
      }
      res.status(401).json({
        error: 'reason' in result && result.reason === 'expired' ? 'media signature expired' : 'invalid media signature',
        code: 'UNAUTHENTICATED',
      });
      return;
    }

    res.status(401).json({
      error: 'authentication or valid media signature required',
      code: 'UNAUTHENTICATED',
    });
  };
}

export interface PlacesNearbyCircleRestriction {
  circle: {
    center: {
      latitude: number;
      longitude: number;
    };
    radius?: number;
  };
}

/**
 * Builds a deterministic, slash-free Firestore document ID for _api_cache
 * from normalized latitude, longitude, and radius using SHA-256 hex.
 */
export function buildPlacesNearbyCacheKey(locationRestriction: PlacesNearbyCircleRestriction): string {
  const { latitude, longitude } = locationRestriction.circle.center;
  const rawRadius = locationRestriction.circle.radius;
  const normalizedLat = Number(latitude).toFixed(5);
  const normalizedLng = Number(longitude).toFixed(5);
  const normalizedRadius =
    typeof rawRadius === 'number' && Number.isFinite(rawRadius) && rawRadius >= 0
      ? rawRadius.toFixed(2)
      : '0.00';

  const canonical = `lat=${normalizedLat}&lng=${normalizedLng}&radius=${normalizedRadius}`;
  const digest = createHash('sha256').update(canonical).digest('hex');
  return `places_nearby_${digest}`;
}
