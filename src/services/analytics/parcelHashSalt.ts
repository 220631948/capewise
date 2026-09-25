/**
 * ============================================================
 * FILE: src/services/analytics/parcelHashSalt.ts
 * PURPOSE:
 *   Resolve the server-held quarterly parcel-hash salt and derive
 *   salted SHA-256 parcel references for analytics. Raw erf numbers,
 *   SG codes, addresses, and coordinates never leave the client.
 *
 * RESPONSIBILITIES:
 *   - Compute the current calendar quarter id (YYYY-QN).
 *   - Fetch and cache the quarterly salt from the parcel-salt endpoint.
 *   - Derive canonical salted parcel hashes via WebCrypto SHA-256.
 *
 * ARCHITECTURE ROLE:
 *   Privacy boundary for parcel-linked analytics. Consumed by
 *   ga4AnalyticsHelper.emitParcelEvent(); never imported by UI directly.
 *
 * KEY ELEMENTS:
 *   - currentQuarterId(), fetchParcelSalt(), hashParcelRef()
 *   - hashParcelRefWithQuarter(), readCachedSalt(), isSaltUsable()
 *
 * DEPENDENCIES:
 *   - ../../types/analytics (salt/quarter contracts + endpoint consts)
 *   - ../../utils/apiConfig (resolveApiUrl for Azure/local routing)
 *   - WebCrypto (crypto.subtle, secure contexts only)
 *
 * DATA FLOW:
 *   Input: parcel ref string + optional Firebase ID-token supplier.
 *   Output: { parcel_hash, salt_quarter } or null on any failure.
 *
 * CHANGE NOTES:
 *   - Salt fetch failures degrade to null; callers emit unlinkable
 *     events rather than blocking product flows or fabricating hashes.
 *   - Cached salt is only reused when its quarter is still current and
 *     validTo is in the future; otherwise a fresh fetch is attempted.
 *   - Canonical pre-image is lower-cased trimmed ref + "|" + salt.
 *
 * AI AGENT NOTES:
 *   - SERVER CONTRACT (server.ts owned by another agent, do NOT edit):
 *     GET /api/analytics/parcel-salt, Firebase ID-token gated, returns
 *     { salt, quarter, validFrom, validTo }; salt rotates each calendar
 *     quarter with a 7-day previous-quarter grace window.
 *   - Never log, persist, or transmit the raw salt or the raw parcel ref.
 * ============================================================
 */

import type {
  CachedParcelSalt,
  GetIdToken,
  ParcelSaltResponse,
  QuarterId,
} from '../../types/analytics';
import {
  PARCEL_SALT_CACHE_KEY,
  PARCEL_SALT_ENDPOINT,
} from '../../types/analytics';
import { resolveApiUrl } from '../../utils/apiConfig';

const QUARTER_PATTERN = /^\d{4}-Q[1-4]$/;

/** Current calendar quarter id, e.g. "2026-Q3". */
export function currentQuarterId(from: Date = new Date()): QuarterId {
  const quarter = (Math.floor(from.getMonth() / 3) + 1) as 1 | 2 | 3 | 4;
  return `${from.getFullYear()}-Q${quarter}`;
}

/** Read the cached salt if it parses and matches the wire shape. */
export function readCachedSalt(): CachedParcelSalt | null {
  try {
    const raw = localStorage.getItem(PARCEL_SALT_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CachedParcelSalt>;
    if (
      typeof parsed.salt !== 'string' ||
      !parsed.salt ||
      typeof parsed.quarter !== 'string' ||
      !QUARTER_PATTERN.test(parsed.quarter) ||
      typeof parsed.validTo !== 'string'
    ) {
      return null;
    }
    return parsed as CachedParcelSalt;
  } catch {
    return null;
  }
}

/** Persist a fetched salt for the remainder of its quarter window. */
function writeCachedSalt(salt: CachedParcelSalt): void {
  try {
    localStorage.setItem(PARCEL_SALT_CACHE_KEY, JSON.stringify(salt));
  } catch {
    // Private-mode storage denial must never break product flows.
  }
}

/** A cached salt is usable only inside its own quarter and validity. */
export function isSaltUsable(cached: CachedParcelSalt, now: Date = new Date()): boolean {
  if (cached.quarter !== currentQuarterId(now)) return false;
  const validTo = Date.parse(cached.validTo);
  if (Number.isNaN(validTo)) return false;
  return validTo > now.getTime();
}

/** Validate the salt endpoint payload before trusting or caching it. */
function asSaltResponse(payload: unknown): ParcelSaltResponse | null {
  if (!payload || typeof payload !== 'object') return null;
  const candidate = payload as Partial<ParcelSaltResponse>;
  if (typeof candidate.salt !== 'string' || !candidate.salt) return null;
  if (typeof candidate.quarter !== 'string' || !QUARTER_PATTERN.test(candidate.quarter)) {
    return null;
  }
  if (typeof candidate.validFrom !== 'string' || typeof candidate.validTo !== 'string') {
    return null;
  }
  return candidate as ParcelSaltResponse;
}

/**
 * Resolve the current-quarter salt: reuse a usable cache entry, else
 * fetch from the server endpoint. Returns null when offline, denied,
 * or the endpoint is not yet implemented (graceful degradation).
 */
export async function fetchParcelSalt(
  getIdToken?: GetIdToken,
  signal?: AbortSignal,
): Promise<CachedParcelSalt | null> {
  const cached = readCachedSalt();
  if (cached && isSaltUsable(cached)) return cached;
  try {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (getIdToken) {
      const token = await getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    const response = await fetch(resolveApiUrl(PARCEL_SALT_ENDPOINT), {
      method: 'GET',
      headers,
      signal,
    });
    if (!response.ok) return null;
    const validated = asSaltResponse(await response.json());
    if (!validated) return null;
    const entry: CachedParcelSalt = {
      ...validated,
      fetchedAt: new Date().toISOString(),
    };
    writeCachedSalt(entry);
    return entry;
  } catch {
    return null;
  }
}

/** SHA-256 hex digest; null when WebCrypto is unavailable. */
async function sha256Hex(input: string): Promise<string | null> {
  try {
    const subtle = globalThis.crypto?.subtle;
    if (!subtle) return null;
    const digest = await subtle.digest('SHA-256', new TextEncoder().encode(input));
    return Array.from(new Uint8Array(digest))
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  } catch {
    return null;
  }
}

/** Derive the salted hash for one parcel ref (canonical pre-image). */
export async function hashParcelRef(
  parcelRef: string,
  salt: string,
): Promise<string | null> {
  const canonical = `${parcelRef.trim().toLowerCase()}|${salt}`;
  if (canonical === '|') return null;
  return sha256Hex(canonical);
}

/**
 * One-call helper: resolve the salt, then hash. Null on any failure;
 * callers must emit unlinkable events instead of retrying loudly.
 */
export async function hashParcelRefWithQuarter(
  parcelRef: string,
  getIdToken?: GetIdToken,
): Promise<{ parcel_hash: string; salt_quarter: QuarterId } | null> {
  const entry = await fetchParcelSalt(getIdToken);
  if (!entry) return null;
  const parcel_hash = await hashParcelRef(parcelRef, entry.salt);
  if (!parcel_hash) return null;
  return { parcel_hash, salt_quarter: entry.quarter };
}
