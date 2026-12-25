/**
 * ============================================================
 * FILE: src/server/routes/apiKeysRoutes.ts
 * PURPOSE:
 *   Server-side handlers for tenant-scoped API key lifecycle management:
 *   - GET /api/keys — list active API key metadata for the caller's tenant
 *   - POST /api/keys — create a new API key, persist only its SHA-256 hash
 *     and non-secret metadata, and return the plaintext token once
 *   - DELETE /api/keys/:id — permanently revoke an active API key
 *
 * RESPONSIBILITIES:
 *   - Fail closed with 500 when Firebase Admin or Firestore is unavailable
 *   - Enforce explicit tenant_admin, owner, or super_admin authorization from
 *     verified custom claims attached by requireAuth()
 *   - Scope all reads, writes, and revocations strictly to the caller's tenant
 *   - Never persist plaintext API tokens in Firestore or log secret values
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns route registration,
 *   inline requireAuth() middleware, and rate limiting. All Firestore access
 *   uses the Admin SDK because /tenants/{tenantId}/api_keys/{keyId} and
 *   /api_key_hashes/{tokenHash} are locked to allow read, write: if false in
 *   firestore.rules. Creation and revocation atomically synchronize both
 *   collections so newly created keys authenticate immediately and revoked keys
 *   fail closed across all allowApiKey routes.
 *
 * KEY ELEMENTS:
 *   - ApiKeysRouteDependencies
 *   - ApiKeyMetadata, CreatedApiKeyResponse
 *   - createListApiKeysHandler, createCreateApiKeyHandler, createRevokeApiKeyHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (randomBytes, randomUUID, createHash)
 *   - express RequestHandler (type only)
 *   - ../authGuard.ts (AuthedRequest, normalizeRoleName)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated requests with verified req.auth.identity
 *   Output: JSON metadata lists, one-time creation payload, or 400/403/404/500 errors
 * ============================================================
 */

import crypto from 'node:crypto';
import type { Request, Response, RequestHandler } from 'express';
import { normalizeRoleName, type AuthedRequest, type RequesterIdentity } from '../authGuard.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const MAX_API_KEY_NAME_LENGTH = 100;
const TOKEN_PREFIX = 'cw_live_';

export interface ApiKeysRouteDependencies {
  getDb: () => any;
  getAdminApp: () => any;
  now?: () => Date;
  generateId?: () => string;
  generateToken?: () => string;
}

export interface ApiKeyMetadata {
  id: string;
  name: string;
  keyPrefix: string;
  last4: string;
  createdAt: string;
}

export interface CreatedApiKeyResponse extends ApiKeyMetadata {
  token: string;
}

interface StoredApiKeyDoc {
  id: string;
  tenantId: string;
  name: string;
  tokenHash: string;
  keyPrefix: string;
  last4: string;
  status: 'active' | 'revoked';
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

interface StoredApiKeyHashDoc {
  keyId: string;
  tenantId: string;
  name: string;
  keyPrefix: string;
  status: 'active' | 'revoked';
  createdBy: string | null;
  createdAt: string;
  revokedAt: string | null;
  revokedBy: string | null;
}

function isValidSegment(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !value.includes('/');
}

function isAllowedApiKeyAdmin(identity: RequesterIdentity): boolean {
  if (identity.isSuperAdmin) return true;
  const normalized = normalizeRoleName(identity.role);
  return normalized === 'super_admin' || normalized === 'tenant_admin' || normalized === 'owner';
}

function hashToken(plaintextToken: string): string {
  return crypto.createHash('sha256').update(plaintextToken).digest('hex');
}

function defaultGenerateToken(): string {
  return `${TOKEN_PREFIX}${crypto.randomBytes(32).toString('hex')}`;
}

function resolveAuthorizedTenant(
  req: Request,
  res: Response,
  requestedTenantRaw?: unknown,
): { tenantId: string; identity: RequesterIdentity } | null {
  const { identity } = (req as AuthedRequest).auth;
  if (!isAllowedApiKeyAdmin(identity)) {
    res.status(403).json({ error: 'Only tenant administrators can manage API keys.' });
    return null;
  }

  const requestedTenant = typeof requestedTenantRaw === 'string' ? requestedTenantRaw.trim() : '';
  const claimTenant = typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';

  if (identity.isSuperAdmin) {
    const candidate = requestedTenant || claimTenant;
    if (!isValidSegment(candidate)) {
      res.status(400).json({ error: 'A valid tenantId is required to manage API keys.' });
      return null;
    }
    return { tenantId: candidate, identity };
  }

  if (!isValidSegment(claimTenant)) {
    res.status(403).json({ error: 'A verified tenant identity is required to manage API keys.' });
    return null;
  }
  if (requestedTenant && requestedTenant !== claimTenant) {
    res.status(403).json({ error: 'Cross-tenant API key access is not permitted.' });
    return null;
  }

  return { tenantId: claimTenant, identity };
}

function toPublicMetadata(id: string, data: Record<string, unknown>): ApiKeyMetadata {
  return {
    id: typeof data.id === 'string' && data.id ? data.id : id,
    name: typeof data.name === 'string' ? data.name : 'Unnamed key',
    keyPrefix: typeof data.keyPrefix === 'string' ? data.keyPrefix : TOKEN_PREFIX,
    last4: typeof data.last4 === 'string' ? data.last4 : '',
    createdAt: typeof data.createdAt === 'string' ? data.createdAt : '',
  };
}

/** GET /api/keys — list active API key metadata for the caller's tenant. */
export function createListApiKeysHandler(deps: ApiKeysRouteDependencies): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const authz = resolveAuthorizedTenant(req, res, req.query?.tenantId);
    if (!authz) return;

    try {
      const snap = await db
        .collection('tenants')
        .doc(authz.tenantId)
        .collection('api_keys')
        .get();

      const keys: ApiKeyMetadata[] = [];
      for (const docSnap of snap.docs || []) {
        const data = (docSnap.data?.() ?? {}) as Record<string, unknown>;
        if (data.status === 'revoked') continue;
        keys.push(toPublicMetadata(docSnap.id, data));
      }

      keys.sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      return res.json({ keys });
    } catch (err: unknown) {
      console.error('[API] Failed to list tenant API keys:', err);
      sendSafeError(res, err, { message: 'Failed to load API keys.' });
    }
  };
}

/** POST /api/keys — create a tenant-scoped API key and return its plaintext token once. */
export function createCreateApiKeyHandler(deps: ApiKeysRouteDependencies): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const body = (req.body && typeof req.body === 'object' && !Array.isArray(req.body))
      ? (req.body as Record<string, unknown>)
      : {};

    const authz = resolveAuthorizedTenant(req, res, body.tenantId);
    if (!authz) return;

    const rawName = typeof body.name === 'string' ? body.name.trim() : '';
    if (!rawName || rawName.length > MAX_API_KEY_NAME_LENGTH) {
      return res.status(400).json({
        error: `API key name is required and must be at most ${MAX_API_KEY_NAME_LENGTH} characters.`,
      });
    }

    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    const keyId = deps.generateId ? deps.generateId() : crypto.randomUUID();
    const plaintextToken = deps.generateToken ? deps.generateToken() : defaultGenerateToken();
    const tokenHash = hashToken(plaintextToken);
    const keyPrefix = plaintextToken.slice(0, Math.min(12, plaintextToken.length));
    const last4 = plaintextToken.slice(-4);

    const createdBy = authz.identity.uid ?? null;

    const record: StoredApiKeyDoc = {
      id: keyId,
      tenantId: authz.tenantId,
      name: rawName,
      tokenHash,
      keyPrefix,
      last4,
      status: 'active',
      createdBy,
      createdAt: nowIso,
      revokedAt: null,
      revokedBy: null,
    };

    const hashRecord: StoredApiKeyHashDoc = {
      keyId,
      tenantId: authz.tenantId,
      name: rawName,
      keyPrefix,
      status: 'active',
      createdBy,
      createdAt: nowIso,
      revokedAt: null,
      revokedBy: null,
    };

    try {
      const keyDocRef = db
        .collection('tenants')
        .doc(authz.tenantId)
        .collection('api_keys')
        .doc(keyId);
      const hashDocRef = db.collection('api_key_hashes').doc(tokenHash);

      const batch = db.batch();
      batch.set(keyDocRef, record);
      batch.set(hashDocRef, hashRecord);
      await batch.commit();

      const responseKey: CreatedApiKeyResponse = {
        id: keyId,
        name: rawName,
        token: plaintextToken,
        keyPrefix,
        last4,
        createdAt: nowIso,
      };

      return res.status(201).json({ key: responseKey });
    } catch (err: unknown) {
      console.error('[API] Failed to create tenant API key:', err);
      sendSafeError(res, err, { message: 'Failed to create API key.' });
    }
  };
}

/** DELETE /api/keys/:id — permanently revoke a tenant-scoped API key. */
export function createRevokeApiKeyHandler(deps: ApiKeysRouteDependencies): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const authz = resolveAuthorizedTenant(req, res, req.query?.tenantId);
    if (!authz) return;

    const rawId = typeof req.params?.id === 'string' ? req.params.id.trim() : '';
    if (!isValidSegment(rawId)) {
      return res.status(400).json({ error: 'A valid API key id is required.' });
    }

    try {
      const docRef = db
        .collection('tenants')
        .doc(authz.tenantId)
        .collection('api_keys')
        .doc(rawId);

      const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
      const revokedBy = authz.identity.uid ?? null;

      type RevokeOutcome =
        | { status: 'revoked' }
        | { status: 'not_found' }
        | { status: 'forbidden' };

      interface RevokeTransaction {
        get: (ref: unknown) => Promise<{ exists: boolean; data?: () => unknown }>;
        update: (ref: unknown, patch: Record<string, unknown>) => unknown;
        set: (ref: unknown, data: Record<string, unknown>, options?: { merge?: boolean }) => unknown;
      }

      const outcome: RevokeOutcome = await db.runTransaction(async (tx: RevokeTransaction): Promise<RevokeOutcome> => {
        const snap = await tx.get(docRef);
        if (!snap.exists) {
          return { status: 'not_found' };
        }

        const data = (snap.data?.() ?? {}) as Record<string, unknown>;
        if (typeof data.tenantId === 'string' && data.tenantId !== authz.tenantId) {
          return { status: 'forbidden' };
        }
        if (data.status === 'revoked') {
          return { status: 'not_found' };
        }

        tx.update(docRef, {
          status: 'revoked',
          revokedAt: nowIso,
          revokedBy,
        });

        const tokenHash = typeof data.tokenHash === 'string' ? data.tokenHash.trim() : '';
        if (isValidSegment(tokenHash)) {
          const hashDocRef = db.collection('api_key_hashes').doc(tokenHash);
          tx.set(
            hashDocRef,
            {
              keyId: rawId,
              tenantId: authz.tenantId,
              status: 'revoked',
              revokedAt: nowIso,
              revokedBy,
            },
            { merge: true },
          );
        }

        return { status: 'revoked' };
      });

      if (outcome.status === 'not_found') {
        return res.status(404).json({ error: 'API key not found.' });
      }
      if (outcome.status === 'forbidden') {
        return res.status(403).json({ error: 'Cross-tenant API key revocation is not permitted.' });
      }

      return res.json({ success: true, id: rawId });
    } catch (err: unknown) {
      console.error('[API] Failed to revoke tenant API key:', err);
      sendSafeError(res, err, { message: 'Failed to revoke API key.' });
    }
  };
}
