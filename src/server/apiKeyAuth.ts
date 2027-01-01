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
 *   - Verify active keys via `/api_key_hashes/{keyHash}` and reject revoked/invalid keys
 *   - Record `lastUsedAt` on `/tenants/{tenantId}/api_keys/{keyId}` upon valid use
 *   - Compose API key authentication with Firebase ID token `createRequireAuth`
 *
 * ARCHITECTURE ROLE:
 *   Companion module to src/server/authGuard.ts consumed by server.ts and
 *   src/server/routes/apiKeysRoutes.ts. All Firestore access is injected via
 *   ApiKeyVerifyDeps so unit tests run without live Firebase credentials.
 *
 * KEY ELEMENTS:
 *   - API_KEY_PREFIX, hashApiKey, extractApiKey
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
 *   - 2026-12-30: Switched hashApiKey to Node one-shot crypto.hash('sha256', ...) for
 *                 256-bit CSPRNG API token deterministic lookup digests.
 *   - 2026-12-30: Unified `lastUsedAt` writes onto canonical `/tenants/{tenantId}/api_keys/{keyId}`.
 *   - 2026-12-24: Initial implementation for tenant-scoped B2B API key auth.
 *
 * AI AGENT NOTES:
 *   - Never log raw API keys in errors or console output.
 *   - Always fail closed (401 on invalid/revoked key; 500 when db is unavailable).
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

/**
 * Deterministic SHA-256 lookup digest for high-entropy 256-bit CSPRNG API keys
 * (`cw_live_<64 hex>`). Used as the `/api_key_hashes/{tokenHash}` document ID;
 * not used for low-entropy human passwords.
 */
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

  const digest = hashApiKey(rawCandidate);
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

  const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
  try {
    const keyDocRef = db.collection('tenants').doc(tenantId).collection('api_keys').doc(keyId);
    if (typeof keyDocRef.set === 'function') {
      await keyDocRef.set({ lastUsedAt: nowIso }, { merge: true });
    } else if (typeof keyDocRef.update === 'function') {
      await keyDocRef.update({ lastUsedAt: nowIso });
    }
  } catch {
    // Non-fatal: do not reject an otherwise valid API key if lastUsedAt telemetry write fails.
  }

  return {
    valid: true,
    keyId,
    tenantId,
    keyPrefix: typeof data.keyPrefix === 'string' ? data.keyPrefix : `${API_KEY_PREFIX}...`,
    name: typeof data.name === 'string' ? data.name : 'API Key',
    createdBy: typeof data.createdBy === 'string' ? data.createdBy : null,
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
