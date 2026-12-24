/**
 * ============================================================
 * FILE: src/server/routes/apiKeysRoutes.ts
 * PURPOSE:
 *   Server-side handlers for tenant developer API key lifecycle:
 *   - GET /api/keys — list active tenant API keys (masked prefixes only)
 *   - POST /api/keys — generate a cryptographically random `cw_live_` token,
 *     persist its SHA-256 hash and lookup record, write an immutable audit
 *     entry, and return the plaintext token once
 *   - DELETE /api/keys/:keyId — permanently revoke a tenant API key, update
 *     both tenant subcollection and hash lookup, and write an audit entry
 *
 * RESPONSIBILITIES:
 *   - Fail closed with HTTP 500 when Firebase Admin or Firestore is unavailable
 *   - Enforce strict tenant scoping from verified custom claims
 *   - Never persist or log plaintext tokens; store SHA-256 hashes only
 *   - Write immutable audit entries to /tenants/{tenantId}/auditLogs
 *
 * ARCHITECTURE ROLE:
 *   Handler factories consumed by server.ts, which owns route registration
 *   and inline adminRequireRole(['tenant_admin', 'owner', 'super_admin']) +
 *   adminWriteLimiter middleware.
 *
 * KEY ELEMENTS:
 *   - ApiKeysRouteDependencies
 *   - createListApiKeysHandler
 *   - createCreateApiKeyHandler
 *   - createRevokeApiKeyHandler
 *
 * DEPENDENCIES:
 *   - node:crypto (randomBytes, randomUUID)
 *   - express (type-only)
 *   - ../authGuard.ts (type-only)
 *   - ../apiKeyAuth.ts (API_KEY_PREFIX, hashApiKey)
 *   - ../http/sendSafeError.ts
 *
 * DATA FLOW:
 *   Input: Bearer-authenticated requests from tenant_admin / owner / super_admin
 *   Output: JSON metadata payloads; plaintext token returned only on POST 201
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Initial implementation of persistent tenant API key lifecycle.
 *
 * AI AGENT NOTES:
 *   - Keep adminRequireRole inline at server.ts route registration sites.
 *   - Never return `keyHash` in any HTTP response.
 * ============================================================
 */

import { randomBytes, randomUUID } from 'node:crypto';
import type { RequestHandler } from 'express';
import type { AuthedRequest, RequesterIdentity } from '../authGuard.ts';
import { API_KEY_PREFIX, hashApiKey } from '../apiKeyAuth.ts';
import { sendSafeError } from '../http/sendSafeError.ts';

export const MAX_API_KEY_NAME_LENGTH = 100;

export interface ApiKeysRouteDependencies {
  getDb: () => any;
  getAdminApp: () => any;
  now?: () => Date;
  generateToken?: () => string;
  generateId?: () => string;
}

export interface PublicApiKeyRecord {
  id: string;
  name: string;
  keyPrefix: string;
  createdAt: string;
  lastUsedAt: string | null;
  createdBy: string | null;
  status: 'active';
}

function isValidIdSegment(value: string): boolean {
  return value.length > 0 && value.length <= 128 && !value.includes('/');
}

function defaultGenerateToken(): string {
  return `${API_KEY_PREFIX}${randomBytes(24).toString('hex')}`;
}

function buildDisplayPrefix(plaintextToken: string): string {
  const visible = plaintextToken.slice(0, API_KEY_PREFIX.length + 8);
  return `${visible}...`;
}

type TenantResolution =
  | { ok: true; tenantId: string }
  | { ok: false; status: 400 | 403; error: string };

function resolveScopedTenantId(
  identity: RequesterIdentity,
  requestedTenantRaw: unknown,
): TenantResolution {
  const requestedTenant =
    typeof requestedTenantRaw === 'string' ? requestedTenantRaw.trim() : '';

  if (identity.isSuperAdmin) {
    const candidate =
      requestedTenant ||
      (typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '');
    if (!isValidIdSegment(candidate)) {
      return {
        ok: false,
        status: 400,
        error: 'A valid tenantId is required to manage API keys.',
      };
    }
    return { ok: true, tenantId: candidate };
  }

  const claimTenant =
    typeof identity.tenantId === 'string' ? identity.tenantId.trim() : '';
  if (!isValidIdSegment(claimTenant)) {
    return {
      ok: false,
      status: 403,
      error: 'A verified tenant identity is required to manage API keys.',
    };
  }
  if (requestedTenant && requestedTenant !== claimTenant) {
    return {
      ok: false,
      status: 403,
      error: 'Cross-tenant API key operations are not permitted.',
    };
  }
  return { ok: true, tenantId: claimTenant };
}

async function writeTenantAuditLog(
  db: any,
  params: {
    tenantId: string;
    action: 'api_key.create' | 'api_key.revoke';
    identity: RequesterIdentity;
    keyId: string;
    name: string;
    keyPrefix: string;
    timestamp: string;
    generateId: () => string;
  },
): Promise<void> {
  const auditId = params.generateId();
  await db
    .collection('tenants')
    .doc(params.tenantId)
    .collection('auditLogs')
    .doc(auditId)
    .set({
      id: auditId,
      tenantId: params.tenantId,
      scope: 'tenant',
      action: params.action,
      actor: {
        uid: params.identity.uid ?? 'unknown',
        role: params.identity.role ?? undefined,
      },
      resourceType: 'api_key',
      resourceId: params.keyId,
      outcome: 'success',
      metadata: {
        name: params.name,
        keyPrefix: params.keyPrefix,
      },
      timestamp: params.timestamp,
    });
}

/** GET /api/keys — list active API keys for the authenticated tenant. */
export function createListApiKeysHandler(
  deps: ApiKeysRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const tenantRes = resolveScopedTenantId(identity, req.query?.tenantId);
    if (!tenantRes.ok) {
      const errRes = tenantRes as Extract<TenantResolution, { ok: false }>;
      return res.status(errRes.status).json({ error: errRes.error });
    }
    const scopedTenantId = (tenantRes as Extract<TenantResolution, { ok: true }>).tenantId;

    try {
      const snap = await db
        .collection('tenants')
        .doc(scopedTenantId)
        .collection('apiKeys')
        .get();

      const docs: Array<Record<string, unknown> & { id: string }> = Array.isArray(snap?.docs)
        ? snap.docs.map((d: any) => ({
            id: typeof d.id === 'string' ? d.id : String(d.data?.()?.id ?? ''),
            ...(typeof d.data === 'function' ? d.data() : {}),
          }))
        : [];

      const keys: PublicApiKeyRecord[] = docs
        .filter((doc) => doc.status === 'active' && !doc.revokedAt)
        .map((doc) => ({
          id: doc.id,
          name: typeof doc.name === 'string' ? doc.name : 'Unnamed key',
          keyPrefix: typeof doc.keyPrefix === 'string' ? doc.keyPrefix : `${API_KEY_PREFIX}...`,
          createdAt: typeof doc.createdAt === 'string' ? doc.createdAt : '',
          lastUsedAt: typeof doc.lastUsedAt === 'string' ? doc.lastUsedAt : null,
          createdBy: typeof doc.createdBy === 'string' ? doc.createdBy : null,
          status: 'active' as const,
        }))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

      return res.json({ keys });
    } catch (err: unknown) {
      console.error('[API] Failed to list tenant API keys:', err);
      return sendSafeError(res, err, { message: 'Failed to list API keys.' });
    }
  };
}

/** POST /api/keys — create a hashed tenant API key and return plaintext once. */
export function createCreateApiKeyHandler(
  deps: ApiKeysRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};

    const tenantRes = resolveScopedTenantId(identity, body.tenantId ?? req.query?.tenantId);
    if (!tenantRes.ok) {
      const errRes = tenantRes as Extract<TenantResolution, { ok: false }>;
      return res.status(errRes.status).json({ error: errRes.error });
    }

    const name = typeof body.name === 'string' ? body.name.trim() : '';
    if (!name || name.length > MAX_API_KEY_NAME_LENGTH) {
      return res.status(400).json({
        error: `A token name between 1 and ${MAX_API_KEY_NAME_LENGTH} characters is required.`,
      });
    }

    const generateId = deps.generateId ?? (() => randomUUID());
    const generateToken = deps.generateToken ?? defaultGenerateToken;
    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();

    const keyId = generateId();
    const plaintextToken = generateToken();
    const keyHash = hashApiKey(plaintextToken);
    const keyPrefix = buildDisplayPrefix(plaintextToken);

    try {
      const tenantKeyDoc = {
        id: keyId,
        tenantId: tenantRes.tenantId,
        name,
        keyPrefix,
        keyHash,
        createdBy: identity.uid ?? null,
        createdAt: nowIso,
        lastUsedAt: null,
        revokedAt: null,
        revokedBy: null,
        status: 'active',
      };

      const hashLookupDoc = {
        keyHash,
        keyId,
        tenantId: tenantRes.tenantId,
        keyPrefix,
        name,
        status: 'active',
        createdBy: identity.uid ?? null,
        createdAt: nowIso,
        revokedAt: null,
      };

      await db
        .collection('tenants')
        .doc(tenantRes.tenantId)
        .collection('apiKeys')
        .doc(keyId)
        .set(tenantKeyDoc);

      await db.collection('api_key_hashes').doc(keyHash).set(hashLookupDoc);

      await writeTenantAuditLog(db, {
        tenantId: tenantRes.tenantId,
        action: 'api_key.create',
        identity,
        keyId,
        name,
        keyPrefix,
        timestamp: nowIso,
        generateId,
      });

      return res.status(201).json({
        key: {
          id: keyId,
          name,
          token: plaintextToken,
          keyPrefix,
          createdAt: nowIso,
          lastUsedAt: null,
          createdBy: identity.uid ?? null,
          status: 'active',
        },
      });
    } catch (err: unknown) {
      console.error('[API] Failed to create tenant API key:', err);
      return sendSafeError(res, err, { message: 'Failed to create API key.' });
    }
  };
}

/** DELETE /api/keys/:keyId — permanently revoke a tenant API key. */
export function createRevokeApiKeyHandler(
  deps: ApiKeysRouteDependencies,
): RequestHandler {
  return async (req, res) => {
    const db = deps.getDb();
    if (!deps.getAdminApp() || !db) {
      return res.status(500).json({ error: 'Firebase Admin not initialized' });
    }

    const { identity } = (req as AuthedRequest).auth;
    const rawKeyId = Array.isArray(req.params?.keyId)
      ? req.params.keyId[0]
      : req.params?.keyId;
    const keyId = typeof rawKeyId === 'string' ? rawKeyId.trim() : '';

    if (!isValidIdSegment(keyId)) {
      return res.status(400).json({ error: 'A valid keyId is required.' });
    }

    const body =
      req.body && typeof req.body === 'object' && !Array.isArray(req.body)
        ? (req.body as Record<string, unknown>)
        : {};
    const tenantRes = resolveScopedTenantId(identity, body.tenantId ?? req.query?.tenantId);
    if (!tenantRes.ok) {
      const errRes = tenantRes as Extract<TenantResolution, { ok: false }>;
      return res.status(errRes.status).json({ error: errRes.error });
    }

    const nowIso = (deps.now ? deps.now() : new Date()).toISOString();
    const generateId = deps.generateId ?? (() => randomUUID());

    try {
      const keyDocRef = db
        .collection('tenants')
        .doc(tenantRes.tenantId)
        .collection('apiKeys')
        .doc(keyId);

      const snap = await keyDocRef.get();
      if (!snap?.exists) {
        return res.status(404).json({ error: 'API key not found.' });
      }

      const data = (typeof snap.data === 'function' ? snap.data() : {}) as Record<string, unknown>;
      if (data.status === 'revoked' || data.revokedAt) {
        return res.status(404).json({ error: 'API key is already revoked.' });
      }

      const keyHash = typeof data.keyHash === 'string' ? data.keyHash : '';
      const name = typeof data.name === 'string' ? data.name : 'Unnamed key';
      const keyPrefix = typeof data.keyPrefix === 'string' ? data.keyPrefix : `${API_KEY_PREFIX}...`;

      await keyDocRef.set(
        {
          status: 'revoked',
          revokedAt: nowIso,
          revokedBy: identity.uid ?? null,
        },
        { merge: true },
      );

      if (keyHash) {
        await db
          .collection('api_key_hashes')
          .doc(keyHash)
          .set(
            {
              status: 'revoked',
              revokedAt: nowIso,
            },
            { merge: true },
          );
      }

      await writeTenantAuditLog(db, {
        tenantId: tenantRes.tenantId,
        action: 'api_key.revoke',
        identity,
        keyId,
        name,
        keyPrefix,
        timestamp: nowIso,
        generateId,
      });

      return res.json({
        success: true,
        id: keyId,
        status: 'revoked',
        revokedAt: nowIso,
      });
    } catch (err: unknown) {
      console.error('[API] Failed to revoke tenant API key:', err);
      return sendSafeError(res, err, { message: 'Failed to revoke API key.' });
    }
  };
}
