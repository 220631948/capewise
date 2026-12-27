/**
 * ============================================================
 * FILE: src/server/guestEntitlementCookie.ts
 * PURPOSE:
 *   Pure server utility for signing, verifying, bounding, and formatting
 *   the HttpOnly guest commercial entitlement session cookie
 *   (`cw_guest_entitlements`). Unifies guest PayFast dossier purchases
 *   with server-backed entitlement resolution without exposing tokens
 *   or buyer emails to client-side JavaScript.
 *
 * RESPONSIBILITIES:
 *   - Parse raw HTTP Cookie headers without external dependencies
 *   - Sign compact (sg26, profile, sealId, shortCode, expiresAt) entries
 *     with domain-separated HMAC-SHA256
 *   - Verify cookie signatures using constant-time comparison and fail
 *     closed on malformed, tampered, or expired payloads
 *   - Bound stored entries to MAX_GUEST_COOKIE_ENTRIES to stay well
 *     within browser cookie size limits
 *   - Format Set-Cookie headers with HttpOnly, SameSite=Lax, Path=/api,
 *     and Secure when served over HTTPS or in production
 *
 * ARCHITECTURE ROLE:
 *   Pure server helper imported by `server.ts` for:
 *   - GET /api/commercial/orders/:reference/status
 *   - POST /api/commercial/guest-session
 *   - GET /api/billing/entitlements/status
 *   - GET /api/commercial/artifacts/:sealId/download
 *
 * KEY ELEMENTS:
 *   - GUEST_ENTITLEMENT_COOKIE_NAME, MAX_GUEST_COOKIE_ENTRIES
 *   - GuestEntitlementCookieEntry
 *   - signGuestEntitlementCookie, verifyGuestEntitlementCookie
 *   - upsertGuestEntitlementEntry, formatGuestEntitlementSetCookie
 *   - findMatchingGuestEntitlement, findGuestEntitlementBySealId
 *
 * DEPENDENCIES:
 *   - node:crypto
 *   - ../services/commercial/PaymentGatewayService.js (type-only DossierProfile)
 *
 * DATA FLOW:
 *   Input:  HTTP Cookie header, HMAC secret key, and verified purchase metadata
 *   Output: Verified GuestEntitlementCookieEntry[] or signed Set-Cookie header
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Created to unify guest and signed-in dossier entitlements
 *     via a signed HttpOnly cookie session.
 *   - 2026-12-27: Switched parseCookieHeader to Map<string, string> to prevent
 *     dynamic property writes / remote property injection on user cookie names.
 *
 * AI AGENT NOTES:
 *   - Never store buyerEmail or raw entitlement tokens inside the cookie.
 *   - Never log cookie values or signing secrets.
 *   - Always fail closed (return []) on any signature or schema mismatch.
 * ============================================================
 */

import crypto from 'node:crypto';
import type { DossierProfile } from '../services/commercial/PaymentGatewayService.js';

export const GUEST_ENTITLEMENT_COOKIE_NAME = 'cw_guest_entitlements';
export const MAX_GUEST_COOKIE_ENTRIES = 10;
export const MAX_GUEST_COOKIE_TTL_SECONDS = 24 * 60 * 60;

const COOKIE_SIGNATURE_DOMAIN = 'cw-guest-cookie-v1:';
const VALID_PROFILES = new Set<DossierProfile>(['TIER_1_FACTUAL', 'TIER_2_FEASIBILITY']);

export interface GuestEntitlementCookieEntry {
  sg26: string;
  profile: DossierProfile;
  sealId: string;
  shortCode?: string;
  expiresAt: number;
}

interface GuestEntitlementCookiePayload {
  v: 1;
  entries: GuestEntitlementCookieEntry[];
}

function isValidEntry(candidate: unknown, now: number): candidate is GuestEntitlementCookieEntry {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;
  if (typeof obj.sg26 !== 'string' || !obj.sg26.trim()) return false;
  if (typeof obj.profile !== 'string' || !VALID_PROFILES.has(obj.profile as DossierProfile)) return false;
  if (typeof obj.sealId !== 'string' || !obj.sealId.trim()) return false;
  if (obj.shortCode !== undefined && typeof obj.shortCode !== 'string') return false;
  if (typeof obj.expiresAt !== 'number' || !Number.isFinite(obj.expiresAt) || obj.expiresAt <= now) {
    return false;
  }
  return true;
}

function normalizeEntry(entry: GuestEntitlementCookieEntry): GuestEntitlementCookieEntry {
  const normalized: GuestEntitlementCookieEntry = {
    sg26: entry.sg26.trim(),
    profile: entry.profile,
    sealId: entry.sealId.trim(),
    expiresAt: Math.floor(entry.expiresAt),
  };
  if (typeof entry.shortCode === 'string' && entry.shortCode.trim()) {
    normalized.shortCode = entry.shortCode.trim();
  }
  return normalized;
}

function computeCookieSignature(encodedPayload: string, secretKey: string): string {
  return crypto
    .createHmac('sha256', secretKey)
    .update(`${COOKIE_SIGNATURE_DOMAIN}${encodedPayload}`)
    .digest('base64url');
}

/**
 * Parse a raw HTTP Cookie header into key/value pairs without throwing.
 * Uses a Map to avoid dynamic property writes and prototype pollution.
 */
export function parseCookieHeader(cookieHeader?: string | string[]): Map<string, string> {
  const result = new Map<string, string>();
  const raw = Array.isArray(cookieHeader) ? cookieHeader.join('; ') : cookieHeader;
  if (!raw || typeof raw !== 'string') return result;

  for (const part of raw.split(';')) {
    const eqIndex = part.indexOf('=');
    if (eqIndex <= 0) continue;
    const key = part.slice(0, eqIndex).trim();
    if (!key) continue;
    const val = part.slice(eqIndex + 1).trim();
    if (val.length >= 2 && val.startsWith('"') && val.endsWith('"')) {
      result.set(key, val.slice(1, -1));
    } else {
      result.set(key, val);
    }
  }
  return result;
}

/**
 * Sign a bounded list of active guest entitlement entries into a compact cookie value.
 */
export function signGuestEntitlementCookie(
  entries: GuestEntitlementCookieEntry[],
  secretKey: string,
  now: number = Date.now()
): string {
  if (!secretKey) {
    throw new Error('HMAC secret key is required to sign guest entitlement cookie');
  }
  const activeBounded = entries
    .filter((entry) => isValidEntry(entry, now))
    .map(normalizeEntry)
    .slice(0, MAX_GUEST_COOKIE_ENTRIES);

  const payload: GuestEntitlementCookiePayload = {
    v: 1,
    entries: activeBounded,
  };

  const encodedPayload = Buffer.from(JSON.stringify(payload), 'utf-8').toString('base64url');
  const signature = computeCookieSignature(encodedPayload, secretKey);
  return `${encodedPayload}.${signature}`;
}

/**
 * Verify and decode the signed guest entitlement cookie from a raw Cookie header.
 * Fails closed (returns []) on missing, malformed, tampered, or expired cookies.
 */
export function verifyGuestEntitlementCookie(
  cookieHeader: string | string[] | undefined,
  secretKey: string,
  now: number = Date.now()
): GuestEntitlementCookieEntry[] {
  if (!secretKey || !cookieHeader) return [];
  const cookies = parseCookieHeader(cookieHeader);
  const rawValue = cookies.get(GUEST_ENTITLEMENT_COOKIE_NAME);
  if (!rawValue || typeof rawValue !== 'string') return [];

  const parts = rawValue.split('.');
  if (parts.length !== 2) return [];

  const [encodedPayload, providedSignature] = parts;
  if (!encodedPayload || !providedSignature) return [];

  const expectedSignature = computeCookieSignature(encodedPayload, secretKey);
  const expectedBuf = Buffer.from(expectedSignature, 'utf-8');
  const providedBuf = Buffer.from(providedSignature, 'utf-8');

  if (expectedBuf.length !== providedBuf.length || !crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return [];
  }

  try {
    const decoded = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf-8')) as unknown;
    if (!decoded || typeof decoded !== 'object') return [];
    const payload = decoded as Partial<GuestEntitlementCookiePayload>;
    if (payload.v !== 1 || !Array.isArray(payload.entries)) return [];

    return payload.entries
      .filter((entry) => isValidEntry(entry, now))
      .map(normalizeEntry)
      .slice(0, MAX_GUEST_COOKIE_ENTRIES);
  } catch {
    return [];
  }
}

/**
 * Merge a verified guest purchase into any existing valid cookie entries,
 * deduplicating by (sg26, profile) or sealId and bounding to MAX_GUEST_COOKIE_ENTRIES.
 */
export function upsertGuestEntitlementEntry(
  existingCookieHeader: string | string[] | undefined,
  newEntry: GuestEntitlementCookieEntry,
  secretKey: string,
  now: number = Date.now()
): {
  cookieValue: string;
  maxAgeSeconds: number;
  entries: GuestEntitlementCookieEntry[];
} {
  const normalizedNew = normalizeEntry(newEntry);
  const existing = verifyGuestEntitlementCookie(existingCookieHeader, secretKey, now);
  const filtered = existing.filter(
    (entry) =>
      !(entry.sg26 === normalizedNew.sg26 && entry.profile === normalizedNew.profile) &&
      entry.sealId !== normalizedNew.sealId
  );

  const merged = [normalizedNew, ...filtered]
    .filter((entry) => entry.expiresAt > now)
    .slice(0, MAX_GUEST_COOKIE_ENTRIES);

  const maxExpiresAt = merged.reduce((max, entry) => Math.max(max, entry.expiresAt), now);
  const maxAgeSeconds = Math.max(
    0,
    Math.min(MAX_GUEST_COOKIE_TTL_SECONDS, Math.ceil((maxExpiresAt - now) / 1000))
  );

  const cookieValue = signGuestEntitlementCookie(merged, secretKey, now);
  return { cookieValue, maxAgeSeconds, entries: merged };
}

/**
 * Find an active guest cookie entitlement matching the exact requested (sg26, profile).
 */
export function findMatchingGuestEntitlement(
  entries: GuestEntitlementCookieEntry[],
  sg26: string,
  profile: DossierProfile,
  now: number = Date.now()
): GuestEntitlementCookieEntry | null {
  const targetSg26 = sg26.trim();
  if (!targetSg26 || !VALID_PROFILES.has(profile)) return null;
  for (const entry of entries) {
    if (entry.sg26 === targetSg26 && entry.profile === profile && entry.expiresAt > now) {
      return entry;
    }
  }
  return null;
}

/**
 * Find an active guest cookie entitlement matching a specific sealId for artifact download.
 */
export function findGuestEntitlementBySealId(
  entries: GuestEntitlementCookieEntry[],
  sealId: string,
  now: number = Date.now()
): GuestEntitlementCookieEntry | null {
  const targetSealId = sealId.trim();
  if (!targetSealId) return null;
  for (const entry of entries) {
    if (entry.sealId === targetSealId && entry.expiresAt > now) {
      return entry;
    }
  }
  return null;
}

/**
 * Format the Set-Cookie header value with HttpOnly, SameSite=Lax, Path=/api, and Secure when applicable.
 */
export function formatGuestEntitlementSetCookie(
  cookieValue: string,
  options: { maxAgeSeconds: number; secure: boolean }
): string {
  const parts = [
    `${GUEST_ENTITLEMENT_COOKIE_NAME}=${cookieValue}`,
    'Path=/api',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`,
  ];
  if (options.secure) {
    parts.push('Secure');
  }
  return parts.join('; ');
}

/**
 * Determine whether the Secure cookie attribute should be enabled for the request.
 */
export function isSecureCookieRequest(
  req: { secure?: boolean; headers?: Record<string, unknown> },
  nodeEnv: string | undefined = process.env.NODE_ENV
): boolean {
  if (nodeEnv === 'production') return true;
  if (req.secure) return true;
  const forwardedProto = req.headers?.['x-forwarded-proto'];
  if (typeof forwardedProto === 'string') {
    return forwardedProto.split(',')[0].trim().toLowerCase() === 'https';
  }
  return false;
}
