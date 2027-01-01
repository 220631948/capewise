/**
 * ============================================================
 * FILE: src/server/apiKeyAuth.ts
 * PURPOSE:
 *   Tenant API key hashing, extraction, verification, and Express middleware
 *   composition alongside src/server/authGuard.ts. Enables scoped read
 *   endpoints to authenticate external B2B integrations using active tenant
 *   developer tokens (`cw_live_*`) while binding req.auth.identity.tenantId
 *   strictly to the key owner tenant.
 *
 * RESPONSIBILITIES:
 *   - Hash raw API keys with SHA-256 (never persist or log plaintext keys)
 *   - Extract API keys from `x-api-key`, `x-capewise-api-key`, or `Authorization: Bearer cw_live_*`
 *   - Verify active keys via `/api_key_hashes/{keyHash}` with a bounded short-TTL in-memory cache
 *     keyed by SHA-256 digest and reject revoked/invalid keys (failing closed)
 *   - Schedule throttled fire-and-forget `lastUsedAt` writes on `/tenants/{tenantId}/api_keys/{keyId}`
 *   - Expose local cache invalidation helpers for immediate eviction upon key revocation
 *   - Compose API key authentication with Firebase ID token `createRequireAuth`
 *
 * ARCHITECTURE ROLE:
 *   Companion module to src/server/authGuard.ts consumed by server.ts and
 *   src/server/routes/apiKeysRoutes.ts. All Firestore access is injected via
 *   ApiKeyVerifyDeps so unit tests run without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - API_KEY_PREFIX, hashApiKey, extractApiKey
 *   - DEFAULT_API_KEY_CACHE_TTL_MS, DEFAULT_API_KEY_CACHE_MAX_ENTRIES
 *   - DEFAULT_LAST_USED_AT_THROTTLE_MS, DEFAULT_LAST_USED_AT_MAX_ENTRIES
 *   - invalidateApiKeyCacheByHash, clearApiKeyAuthCaches
 *   - ApiKeyVerifyDeps, ApiKeyVerifyResult, verifyTenantApiKey
 *   - createRequireAuthOrApiKey
 *
 * DEPENDENCIES:
 *   - node:crypto (hash)
 *   - express, firebase-admin/auth (type-only)
 *   - ./authGuard.ts
 *
 * DATA FLOW:
 *   Input: `x-api-key: cw_live_...` or `Authorization: Bearer cw_live_...`
 *   Output: req.auth bound to `{ tenantId, role: 'api_key', isSuperAdmin: false }`,
 *           or HTTP 401 on invalid/revoked key.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial implementation for tenant-scoped B2B API key auth.
 *   - 2027-01-01: Added bounded short-TTL key-hash cache, throttled fire-and-forget
 *     lastUsedAt writes, and local cache invalidation helpers for revocation.
 *
 * AI AGENT NOTES:
 *   - Never log raw API keys in errors or console output.
 *   - Never store plaintext API keys in cache keys or values (SHA-256 digest only).
 *   - Always fail closed (401 on invalid/revoked key; 503 when db is unavailable).
 * ============================================================
 */

import { hash as cryptoHash } from 'node:crypto';
import type { Request, Response, NextFunction, RequestHandler } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createRequireAuth,
  extractBearerToken,
  type AuthGuardDeps,
  type AuthedRequest,
} from './authGuard.ts';

export const API_KEY_PREFIX = 'cw_live_';
const MIN_API_KEY_LENGTH = API_KEY_PREFIX.length + 16;

export const DEFAULT_API_KEY_CACHE_TTL_MS = 30_000;
export const DEFAULT_API_KEY_CACHE_MAX_ENTRIES = 2_000;
export const DEFAULT_LAST_USED_AT_THROTTLE_MS = 60_000;
export const DEFAULT_LAST_USED_AT_MAX_ENTRIES = 2_000;

interface CachedApiKeyRecord {
  keyId: string;
  tenantId: string;
  keyPrefix: string;
  name: string;
  createdBy: string | null;
  expiresAtMs: number;
}

const verifiedKeyCache = new Map<string, CachedApiKeyRecord>();
const lastUsedAtTimestamps = new Map<string, number>();

function resolvePositiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (maxEntries <= 0) return;
  if (map.has(key)) {
    map.delete(key);
  } else {
    while (map.size >= maxEntries) {
      const oldestKey = map.keys().next().value;
      if (oldestKey === undefined) break;
      map.delete(oldestKey);
    }
  }
  map.set(key, value);
}

/**
 * Immediately evict a single verified API key record by its SHA-256 hash digest
 * (for example, right after `DELETE /api/keys/:id` commits revocation).
 */
export function invalidateApiKeyCacheByHash(digest: string): void {
  const normalized = typeof digest === 'string' ? digest.trim() : '';
  if (!normalized) return;
  const existing = verifiedKeyCache.get(normalized);
  verifiedKeyCache.delete(normalized);
  if (existing) {
    lastUsedAtTimestamps.delete(`${existing.tenantId}:${existing.keyId}`);
  }
}

/**
 * Clear all in-memory API key verification and `lastUsedAt` throttle caches.
 */
export function clearApiKeyAuthCaches(): void {
  verifiedKeyCache.clear();
  lastUsedAtTimestamps.clear();
}

export function hashApiKey(rawKey: string): string {
  // High-entropy 256-bit random B2B API keys (cw_live_<64 hex>) are looked up
  // by deterministic SHA-256 digest in /api_key_hashes/{tokenHash}.
  return cryptoHash('sha256', rawKey, 'hex');
}

export function isApiKeyToken(token: string | null | undefined): token is string {
  return typeof token === 'string' && token.startsWith(API_KEY_PREFIX);
}

/**
 * Extract an API key from `x-api-key`, `x-capewise-api-key`, or
 * `Authorization: Bearer cw_live_*`.
 * Returns null if the request does not carry an API key (so Firebase ID tokens
 * continue through standard Bearer JWT verification).
 */
export function extractApiKey(req: Request): string | null {
  for (const headerName of ['x-api-key', 'x-capewise-api-key'] as const) {
    const apiKeyHeader = req.headers[headerName];
    if (typeof apiKeyHeader === 'string' && apiKeyHeader.trim().length > 0) {
      return apiKeyHeader.trim();
    }
    if (Array.isArray(apiKeyHeader) && typeof apiKeyHeader[0] === 'string' && apiKeyHeader[0].trim().length > 0) {
      return apiKeyHeader[0].trim();
    }
  }
  const bearer = extractBearerToken(req);
  if (isApiKeyToken(bearer)) {
    return bearer;
  }
  return null;
}

export interface ApiKeyVerifyDeps {
  getDb: () => any;
  now?: () => Date;
  cacheTtlMs?: number;
  cacheMaxEntries?: number;
  lastUsedAtThrottleMs?: number;
  lastUsedAtMaxEntries?: number;
}

export type ApiKeyVerifyResult =
  | {
      valid: true;
      keyId: string;
      tenantId: string;
      keyPrefix: string;
      name: string;
      createdBy: string | null;
    }
  | {
      valid: false;
      reason: 'malformed' | 'not_found' | 'revoked' | 'unavailable';
    };

interface LastUsedAtDocRef {
  set?: (data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
  update?: (data: Record<string, unknown>) => unknown;
}

interface LastUsedAtDb {
  collection: (name: string) => {
    doc: (id: string) => {
      collection: (sub: string) => {
        doc: (id: string) => LastUsedAtDocRef | undefined;
      };
    };
  };
}

function scheduleThrottledLastUsedAtWrite(
  db: LastUsedAtDb,
  tenantId: string,
  keyId: string,
  nowDate: Date,
  throttleMs: number,
  maxEntries: number,
): void {
  const nowMs = nowDate.getTime();
  const throttleKey = `${tenantId}:${keyId}`;
  const lastWrittenMs = lastUsedAtTimestamps.get(throttleKey);

  if (
    throttleMs > 0 &&
    lastWrittenMs !== undefined &&
    nowMs >= lastWrittenMs &&
    nowMs - lastWrittenMs < throttleMs
  ) {
    return;
  }

  if (throttleMs > 0) {
    setBoundedMapEntry(lastUsedAtTimestamps, throttleKey, nowMs, maxEntries);
  }

  const nowIso = nowDate.toISOString();
  try {
    const keyDocRef = db.collection('tenants').doc(tenantId).collection('api_keys').doc(keyId);
    if (typeof keyDocRef?.set === 'function') {
      void Promise.resolve(keyDocRef.set({ lastUsedAt: nowIso }, { merge: true })).catch(() => {});
    } else if (typeof keyDocRef?.update === 'function') {
      void Promise.resolve(keyDocRef.update({ lastUsedAt: nowIso })).catch(() => {});
    }
  } catch {
    // Non-fatal: do not reject an otherwise valid API key if lastUsedAt telemetry write fails.
  }
}

async function lookupTenantAccessRecord(
  rawCandidate: string,
  deps: ApiKeyVerifyDeps,
): Promise<ApiKeyVerifyResult> {
  if (!isApiKeyToken(rawCandidate) || rawCandidate.length < MIN_API_KEY_LENGTH) {
    return { valid: false, reason: 'malformed' };
  }

  const db = deps.getDb();
  if (!db) {
    return { valid: false, reason: 'unavailable' };
  }

  const nowDate = deps.now ? deps.now() : new Date();
  const nowMs = nowDate.getTime();
  const cacheTtlMs =
    deps.cacheTtlMs !== undefined
      ? deps.cacheTtlMs
      : resolvePositiveIntEnv('API_KEY_CACHE_TTL_MS', DEFAULT_API_KEY_CACHE_TTL_MS);
  const cacheMaxEntries =
    deps.cacheMaxEntries !== undefined
      ? deps.cacheMaxEntries
      : resolvePositiveIntEnv('API_KEY_CACHE_MAX_ENTRIES', DEFAULT_API_KEY_CACHE_MAX_ENTRIES);
  const lastUsedAtThrottleMs =
    deps.lastUsedAtThrottleMs !== undefined
      ? deps.lastUsedAtThrottleMs
      : resolvePositiveIntEnv('API_KEY_LAST_USED_THROTTLE_MS', DEFAULT_LAST_USED_AT_THROTTLE_MS);
  const lastUsedAtMaxEntries =
    deps.lastUsedAtMaxEntries !== undefined
      ? deps.lastUsedAtMaxEntries
      : resolvePositiveIntEnv('API_KEY_LAST_USED_MAX_ENTRIES', DEFAULT_LAST_USED_AT_MAX_ENTRIES);

  const digest = hashApiKey(rawCandidate);

  if (cacheTtlMs > 0) {
    const cached = verifiedKeyCache.get(digest);
    if (cached) {
      if (nowMs < cached.expiresAtMs) {
        // Refresh recency for bounded eviction order
        setBoundedMapEntry(verifiedKeyCache, digest, cached, cacheMaxEntries);
        scheduleThrottledLastUsedAtWrite(
          db,
          cached.tenantId,
          cached.keyId,
          nowDate,
          lastUsedAtThrottleMs,
          lastUsedAtMaxEntries,
        );
        return {
          valid: true,
          keyId: cached.keyId,
          tenantId: cached.tenantId,
          keyPrefix: cached.keyPrefix,
          name: cached.name,
          createdBy: cached.createdBy,
        };
      }
      verifiedKeyCache.delete(digest);
    }
  }

  const hashDocRef = db.collection('api_key_hashes').doc(digest);
  const hashSnap = await hashDocRef.get();

  if (!hashSnap?.exists) {
    return { valid: false, reason: 'not_found' };
  }

  const data = hashSnap.data() as Record<string, unknown> | undefined;
  if (!data) {
    return { valid: false, reason: 'not_found' };
  }

  const status = typeof data.status === 'string' ? data.status : '';
  const revokedAt = data.revokedAt ?? null;
  const tenantId = typeof data.tenantId === 'string' ? data.tenantId.trim() : '';
  const keyId = typeof data.keyId === 'string' ? data.keyId.trim() : '';

  if (status !== 'active' || revokedAt !== null || !tenantId || !keyId) {
    return { valid: false, reason: 'revoked' };
  }

  const verifiedRecord = {
    keyId,
    tenantId,
    keyPrefix: typeof data.keyPrefix === 'string' ? data.keyPrefix : `${API_KEY_PREFIX}...`,
    name: typeof data.name === 'string' ? data.name : 'API Key',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : null,
  };

  if (cacheTtlMs > 0 && cacheMaxEntries > 0) {
    setBoundedMapEntry(
      verifiedKeyCache,
      digest,
      {
        ...verifiedRecord,
        expiresAtMs: nowMs + cacheTtlMs,
      },
      cacheMaxEntries,
    );
  }

  scheduleThrottledLastUsedAtWrite(
    db,
    tenantId,
    keyId,
    nowDate,
    lastUsedAtThrottleMs,
    lastUsedAtMaxEntries,
  );

  return {
    valid: true,
    ...verifiedRecord,
  };
}

export async function verifyTenantApiKey(
  rawKey: string,
  deps: ApiKeyVerifyDeps,
): Promise<ApiKeyVerifyResult> {
  return lookupTenantAccessRecord(rawKey, deps);
}

/**
 * Express middleware that accepts either an active tenant API key
 * (`x-api-key` or `Authorization: Bearer cw_live_*`) or a standard
 * Firebase ID Bearer token.
 *
 * When authenticated via API key, `req.auth.identity.tenantId` is strictly
 * bound to the key owner tenant and `isSuperAdmin` is always false.
 */
export function createRequireAuthOrApiKey(
  authDeps: AuthGuardDeps,
  apiKeyDeps: ApiKeyVerifyDeps,
  options: { structuredErrors?: boolean } = {},
): RequestHandler {
  const firebaseAuth = createRequireAuth(authDeps, options);

  return async (req: Request, res: Response, next: NextFunction) => {
    const apiKey = extractApiKey(req);

    let result: ApiKeyVerifyResult;
    try {
      result = await lookupTenantAccessRecord(apiKey ?? '', apiKeyDeps);
    } catch (err) {
      next(err);
      return;
    }

    if (result.valid) {
      const syntheticUid = `apikey:${result.keyId}`;
      const decodedToken = {
        uid: syntheticUid,
        tenantId: result.tenantId,
        role: 'api_key',
        apiKeyId: result.keyId,
      } as unknown as DecodedIdToken;

      (req as AuthedRequest).auth = {
        decodedToken,
        identity: {
          uid: syntheticUid,
          email: null,
          role: 'api_key',
          isSuperAdmin: false,
          tenantId: result.tenantId,
        },
      };
      next();
      return;
    }

    if (apiKey) {
      const failure = result as Extract<ApiKeyVerifyResult, { valid: false }>;
      if (failure.reason === 'unavailable') {
        res.status(503).json({
          error: 'API key verification service unavailable',
          ...(options.structuredErrors ? { code: 'AUTH_PROVIDER_UNAVAILABLE' } : {}),
        });
      } else {
        res.status(401).json({
          error: 'invalid or revoked API key',
          ...(options.structuredErrors ? { code: 'UNAUTHENTICATED' } : {}),
        });
      }
      return;
    }

    firebaseAuth(req, res, next);
  };
}
