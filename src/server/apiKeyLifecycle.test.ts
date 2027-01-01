/**
 * ============================================================
 * FILE: src/server/apiKeyLifecycle.test.ts
 * PURPOSE:
 *   End-to-end verification tests for the unified tenant API key lifecycle:
 *   - Atomic creation and revocation sync between /tenants/{tenantId}/api_keys/{keyId}
 *     and /api_key_hashes/{tokenHash}
 *   - Canonical lastUsedAt writes on /tenants/{tenantId}/api_keys/{keyId} (never apiKeys)
 *   - Allowlisted B2B read route authentication (X-API-Key, X-CapeWise-API-Key,
 *     Authorization: Bearer cw_live_*) with strict tenant binding and role: 'api_key'
 *   - Rejection of cw_live_* keys on admin and write routes (401/403)
 *   - /api/mcp tenant API key session binding, cross-tenant 403 isolation, and
 *     immediate 401 rejection after revocation
 *   - Idempotent backfill via scripts/backfill-api-key-hashes.ts
 *   - Static contract check of server.ts allowApiKey opt-in boundaries
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createRequireAuth,
  createRequireRole,
  type AuthedRequest,
  type RequesterIdentity,
} from './authGuard.ts';
import {
  API_KEY_PREFIX,
  clearApiKeyAuthCaches,
  createRequireAuthOrApiKey,
  hashApiKey,
  isApiKeyToken,
  verifyTenantApiKey,
} from './apiKeyAuth.ts';
import {
  createCreateApiKeyHandler,
  createListApiKeysHandler,
  createRevokeApiKeyHandler,
} from './routes/apiKeysRoutes.ts';
import {
  DEFAULT_MCP_SSE_SESSION_TTL_MS,
  MCP_SESSION_FORBIDDEN_BODY,
  extractMcpCallerPrincipal,
  isMcpSessionExpired,
  isMcpSessionOwner,
  type McpSseSessionRecord,
} from './mcpSessionOwnership.ts';
import { createCapewiseMcpServer, type McpActorContext } from '../mcp/capewiseMcpServer.ts';
import { backfillApiKeyHashes } from '../../scripts/backfill-api-key-hashes.ts';

type StoredDoc = Record<string, unknown>;

function makeSyntheticToken(seed: string): string {
  const suffix = crypto.createHash('sha256').update(seed).digest('hex').slice(0, 48);
  return `${API_KEY_PREFIX}${suffix}`;
}

function createFakeFirestore() {
  const tenantApiKeys = new Map<string, Map<string, StoredDoc>>();
  const camelCaseApiKeysWrites: Array<{ tenantId: string; keyId: string; payload: StoredDoc }> = [];
  const apiKeyHashes = new Map<string, StoredDoc>();
  let batchCommits = 0;

  const getTenantKeyMap = (tenantId: string) => {
    let map = tenantApiKeys.get(tenantId);
    if (!map) {
      map = new Map<string, StoredDoc>();
      tenantApiKeys.set(tenantId, map);
    }
    return map;
  };

  type RefLike = {
    __kind: 'api_keys' | 'apiKeys' | 'api_key_hashes';
    tenantId?: string;
    id: string;
    get: () => Promise<{ id: string; exists: boolean; data: () => StoredDoc | undefined }>;
    set: (payload: StoredDoc, opts?: { merge?: boolean }) => Promise<void>;
    update: (patch: StoredDoc) => Promise<void>;
  };

  const applySet = (ref: RefLike, payload: StoredDoc, opts?: { merge?: boolean }) => {
    if (ref.__kind === 'apiKeys') {
      camelCaseApiKeysWrites.push({ tenantId: ref.tenantId!, keyId: ref.id, payload: { ...payload } });
      return;
    }
    if (ref.__kind === 'api_key_hashes') {
      const prev = opts?.merge ? apiKeyHashes.get(ref.id) ?? {} : {};
      apiKeyHashes.set(ref.id, { ...prev, ...payload });
      return;
    }
    const map = getTenantKeyMap(ref.tenantId!);
    const prev = opts?.merge ? map.get(ref.id) ?? {} : {};
    map.set(ref.id, { ...prev, ...payload });
  };

  const applyUpdate = (ref: RefLike, patch: StoredDoc) => {
    if (ref.__kind === 'apiKeys') {
      camelCaseApiKeysWrites.push({ tenantId: ref.tenantId!, keyId: ref.id, payload: { ...patch } });
      return;
    }
    if (ref.__kind === 'api_key_hashes') {
      const existing = apiKeyHashes.get(ref.id);
      if (!existing) throw new Error('Document does not exist');
      apiKeyHashes.set(ref.id, { ...existing, ...patch });
      return;
    }
    const map = getTenantKeyMap(ref.tenantId!);
    const existing = map.get(ref.id);
    if (!existing) throw new Error('Document does not exist');
    map.set(ref.id, { ...existing, ...patch });
  };

  const db = {
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: RefLike, payload: StoredDoc, opts?: { merge?: boolean }) {
          ops.push(() => applySet(ref, payload, opts));
        },
        update(ref: RefLike, patch: StoredDoc) {
          ops.push(() => applyUpdate(ref, patch));
        },
        async commit() {
          for (const op of ops) op();
          batchCommits += 1;
        },
      };
    },
    collection(colName: string) {
      if (colName === 'api_key_hashes') {
        return {
          doc(tokenHash: string): RefLike {
            const ref: RefLike = {
              __kind: 'api_key_hashes',
              id: tokenHash,
              async get() {
                const data = apiKeyHashes.get(tokenHash);
                return {
                  id: tokenHash,
                  exists: Boolean(data),
                  data: () => (data ? { ...data } : undefined),
                };
              },
              async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                applySet(ref, payload, opts);
              },
              async update(patch: StoredDoc) {
                applyUpdate(ref, patch);
              },
            };
            return ref;
          },
        };
      }

      if (colName === 'tenants') {
        return {
          async get() {
            const docs = Array.from(tenantApiKeys.keys()).map((id) => ({
              id,
              exists: true,
              data: () => ({ id }),
            }));
            return { docs };
          },
          doc(tenantId: string) {
            return {
              collection(subCol: string) {
                if (subCol === 'apiKeys') {
                  return {
                    doc(keyId: string): RefLike {
                      const ref: RefLike = {
                        __kind: 'apiKeys',
                        tenantId,
                        id: keyId,
                        async get() {
                          return { id: keyId, exists: false, data: () => undefined };
                        },
                        async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                          applySet(ref, payload, opts);
                        },
                        async update(patch: StoredDoc) {
                          applyUpdate(ref, patch);
                        },
                      };
                      return ref;
                    },
                  };
                }
                assert.equal(subCol, 'api_keys');
                return {
                  async get() {
                    const map = getTenantKeyMap(tenantId);
                    const docs = Array.from(map.entries()).map(([id, data]) => ({
                      id,
                      exists: true,
                      data: () => ({ ...data }),
                    }));
                    return { docs };
                  },
                  doc(keyId: string): RefLike {
                    const ref: RefLike = {
                      __kind: 'api_keys',
                      tenantId,
                      id: keyId,
                      async get() {
                        const map = getTenantKeyMap(tenantId);
                        const data = map.get(keyId);
                        return {
                          id: keyId,
                          exists: Boolean(data),
                          data: () => (data ? { ...data } : undefined),
                        };
                      },
                      async set(payload: StoredDoc, opts?: { merge?: boolean }) {
                        applySet(ref, payload, opts);
                      },
                      async update(patch: StoredDoc) {
                        applyUpdate(ref, patch);
                      },
                    };
                    return ref;
                  },
                };
              },
            };
          },
        };
      }

      throw new Error(`Unexpected Firestore collection: ${colName}`);
    },
  };

  return {
    db,
    tenantApiKeys,
    apiKeyHashes,
    camelCaseApiKeysWrites,
    getBatchCommits: () => batchCommits,
  };
}

const MCP_INIT_PAYLOAD = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'b2b-tenant-client', version: '1.0.0' },
  },
};

const MCP_TOOL_CALL_PAYLOAD = {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: {
    name: 'compute_zoning_envelope',
    arguments: { zoningCode: 'SR1', parcelAreaM2: 500 },
  },
};

describe('Unified tenant API key lifecycle (REST + MCP + Backfill)', () => {
  test('end-to-end key creation, B2B reads, lastUsedAt on api_keys, MCP isolation, and immediate post-revocation 401', async () => {
    const fake = createFakeFirestore();
    let currentTime = new Date('2026-12-30T10:00:00.000Z');
    let idCounter = 0;

    const adminIdentities: Record<string, RequesterIdentity> = {
      'jwt-admin-a': {
        uid: 'uid-admin-a',
        email: 'admin-a@capewise.test',
        role: 'tenant_admin',
        isSuperAdmin: false,
        tenantId: 'tenant-A',
      },
      'jwt-admin-b': {
        uid: 'uid-admin-b',
        email: 'admin-b@capewise.test',
        role: 'tenant_admin',
        isSuperAdmin: false,
        tenantId: 'tenant-B',
      },
    };

    const authDeps = {
      verifyToken: async (token: string) => {
        const id = adminIdentities[token];
        if (!id) throw new Error('Invalid JWT');
        return {
          uid: id.uid!,
          email: id.email ?? undefined,
          role: id.role ?? undefined,
          tenantId: id.tenantId ?? undefined,
          isSuperAdmin: id.isSuperAdmin,
        } as unknown as DecodedIdToken;
      },
      resolveIdentity: async (decoded: DecodedIdToken) => {
        const match = Object.values(adminIdentities).find((item) => item.uid === decoded.uid);
        if (!match) throw new Error('Unknown user');
        return match;
      },
    };

    const requireUserAuth = createRequireAuth(authDeps);
    const requireB2bReadAuth = createRequireAuthOrApiKey(
      authDeps,
      { getDb: () => fake.db, now: () => currentTime },
      { structuredErrors: true },
    );
    const requireAdminRole = createRequireRole(['tenant_admin', 'super_admin'], authDeps);

    const app = express();
    app.use(express.json());
    app.use(rateLimit({ windowMs: 60_000, max: 1000 }));

    const apiKeysDeps = {
      getDb: () => fake.db,
      getAdminApp: () => ({ name: 'fake-admin' }),
      now: () => currentTime,
      generateId: () => `key-${++idCounter}`,
      generateToken: () => makeSyntheticToken(`seed-${idCounter}`),
    };

    // Admin API key management routes (user-session only)
    app.get('/api/keys', requireUserAuth, createListApiKeysHandler(apiKeysDeps));
    app.post('/api/keys', requireUserAuth, createCreateApiKeyHandler(apiKeysDeps));
    app.delete('/api/keys/:id', requireUserAuth, createRevokeApiKeyHandler(apiKeysDeps));

    // Allowlisted tenant-scoped B2B read route
    app.get('/api/solar/sites', requireB2bReadAuth, (req, res) => {
      const { identity } = (req as AuthedRequest).auth;
      res.json({
        tenantId: identity.tenantId,
        uid: identity.uid,
        role: identity.role,
        isSuperAdmin: identity.isSuperAdmin,
      });
    });

    // Mutating write route (user-session only)
    app.post('/api/solar/sites', requireUserAuth, (_req, res) => {
      res.status(201).json({ created: true });
    });

    // Admin-only route
    app.get('/api/admin/audit-logs', requireAdminRole, (_req, res) => {
      res.json({ logs: [] });
    });

    // MCP Streamable HTTP endpoint mirroring server.ts
    const mcpTransports = new Map<string, McpSseSessionRecord<StreamableHTTPServerTransport>>();
    const observedActorContexts: McpActorContext[] = [];

    const authenticateMcp = async (req: express.Request, res: express.Response) => {
      const rawKey = typeof req.headers['x-capewise-api-key'] === 'string'
        ? req.headers['x-capewise-api-key'].trim()
        : undefined;
      const authHeader = req.headers.authorization;
      const bearerToken =
        typeof authHeader === 'string' && authHeader.startsWith('Bearer ')
          ? authHeader.slice(7).trim()
          : undefined;

      const candidateTenantKey = isApiKeyToken(rawKey)
        ? rawKey
        : isApiKeyToken(bearerToken)
          ? bearerToken
          : null;

      if (!candidateTenantKey) {
        res.status(401).json({ error: 'Unauthorized', code: 'UNAUTHORIZED_MCP' });
        return { authed: false as const };
      }

      const verification = await verifyTenantApiKey(candidateTenantKey, {
        getDb: () => fake.db,
        now: () => currentTime,
      });
      if (!verification.valid) {
        res.status(401).json({ error: 'Unauthorized: Invalid or revoked tenant API key', code: 'UNAUTHORIZED_MCP' });
        return { authed: false as const };
      }
      return {
        authed: true as const,
        tenantApiKey: verification,
        decoded: {
          uid: `apikey:${verification.keyId}`,
          tenantId: verification.tenantId,
          role: 'api_key',
          apiKeyId: verification.keyId,
        },
      };
    };

    app.post('/api/mcp', async (req, res) => {
      const result = await authenticateMcp(req, res);
      if (!result.authed) return;

      const sessionId = typeof req.headers['mcp-session-id'] === 'string'
        ? req.headers['mcp-session-id'].trim()
        : undefined;

      if (sessionId) {
        const session = mcpTransports.get(sessionId);
        if (!session || isMcpSessionExpired(session)) {
          return res.status(404).json({ error: 'Not found' });
        }
        const caller = extractMcpCallerPrincipal(result.decoded);
        if (!isMcpSessionOwner(session, caller)) {
          return res.status(403).json(MCP_SESSION_FORBIDDEN_BODY);
        }
        await session.transport.handleRequest(req, res, req.body);
        return;
      }

      if (!isInitializeRequest(req.body)) {
        return res.status(400).json({ error: 'Bad Request' });
      }

      const generatedSessionId = crypto.randomUUID();
      const actorContext: McpActorContext = {
        userId: `apikey:${result.tenantApiKey.keyId}`,
        tenantId: result.tenantApiKey.tenantId,
        role: 'api_key',
        isSuperAdmin: false,
        sessionId: generatedSessionId,
      };
      observedActorContexts.push(actorContext);

      const ownerPrincipal = extractMcpCallerPrincipal(result.decoded, actorContext.tenantId);
      let transport: StreamableHTTPServerTransport | null = null;
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => generatedSessionId,
        onsessioninitialized: (sid) => {
          const nowMs = Date.now();
          if (transport) {
            mcpTransports.set(sid, {
              transport,
              authMode: ownerPrincipal.authMode,
              ownerUid: ownerPrincipal.ownerUid,
              tenantId: ownerPrincipal.tenantId,
              createdAt: nowMs,
              expiresAt: nowMs + DEFAULT_MCP_SSE_SESSION_TTL_MS,
            });
          }
        },
        onsessionclosed: (sid) => {
          mcpTransports.delete(sid);
        },
      });

      const mcpServer = createCapewiseMcpServer(actorContext);
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      // 1. Create keys for Tenant A and Tenant B
      const createA = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt-admin-a', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Tenant A Integration' }),
      });
      assert.equal(createA.status, 201);
      const { key: keyA } = (await createA.json()) as { key: { id: string; token: string } };

      const createB = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt-admin-b', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Tenant B Integration' }),
      });
      assert.equal(createB.status, 201);
      const { key: keyB } = (await createB.json()) as { key: { id: string; token: string } };

      // Verify both hash docs exist immediately
      assert.ok(fake.apiKeyHashes.has(hashApiKey(keyA.token)));
      assert.ok(fake.apiKeyHashes.has(hashApiKey(keyB.token)));

      // 2. B2B read route succeeds with X-API-Key, X-CapeWise-API-Key, and Bearer cw_live_*
      currentTime = new Date('2026-12-30T10:05:00.000Z');
      for (const headers of [
        { 'x-api-key': keyA.token },
        { 'x-capewise-api-key': keyA.token },
        { authorization: `Bearer ${keyA.token}` },
      ]) {
        const readRes = await fetch(`${baseUrl}/api/solar/sites`, { headers });
        assert.equal(readRes.status, 200);
        const body = await readRes.json();
        assert.deepEqual(body, {
          tenantId: 'tenant-A',
          uid: `apikey:${keyA.id}`,
          role: 'api_key',
          isSuperAdmin: false,
        });
      }

      // Verify lastUsedAt was written to canonical snake_case api_keys (NEVER camelCase apiKeys)
      assert.equal(fake.camelCaseApiKeysWrites.length, 0, 'must never write lastUsedAt to camelCase apiKeys');
      assert.equal(
        fake.tenantApiKeys.get('tenant-A')?.get(keyA.id)?.lastUsedAt,
        '2026-12-30T10:05:00.000Z',
      );

      // 3. Admin and write routes reject cw_live_* keys with 401/403
      const writeRes = await fetch(`${baseUrl}/api/solar/sites`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${keyA.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Should fail' }),
      });
      assert.ok(writeRes.status === 401 || writeRes.status === 403, `expected 401/403 on write route, got ${writeRes.status}`);

      const adminRes = await fetch(`${baseUrl}/api/admin/audit-logs`, {
        headers: { Authorization: `Bearer ${keyA.token}` },
      });
      assert.ok(adminRes.status === 401 || adminRes.status === 403, `expected 401/403 on admin route, got ${adminRes.status}`);

      const keysListRes = await fetch(`${baseUrl}/api/keys`, {
        headers: { Authorization: `Bearer ${keyA.token}` },
      });
      assert.ok(keysListRes.status === 401 || keysListRes.status === 403, `expected 401/403 on /api/keys, got ${keysListRes.status}`);

      // 4. Tenant A initializes an MCP session via X-CapeWise-API-Key
      const initRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-capewise-api-key': keyA.token,
        },
        body: JSON.stringify(MCP_INIT_PAYLOAD),
      });
      assert.equal(initRes.status, 200);
      const sessionIdA = initRes.headers.get('mcp-session-id');
      assert.ok(sessionIdA && sessionIdA.length > 0);
      await initRes.text();

      assert.equal(observedActorContexts.length, 1);
      assert.equal(observedActorContexts[0].userId, `apikey:${keyA.id}`);
      assert.equal(observedActorContexts[0].tenantId, 'tenant-A');
      assert.equal(observedActorContexts[0].role, 'api_key');
      assert.equal(observedActorContexts[0].isSuperAdmin, false);

      // Tenant A calls a tool on its own MCP session via Bearer cw_live_* -> 200
      const toolResA = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: `Bearer ${keyA.token}`,
          'mcp-session-id': sessionIdA,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(MCP_TOOL_CALL_PAYLOAD),
      });
      assert.equal(toolResA.status, 200);
      await toolResA.text();

      // 5. Tenant B tries to hijack Tenant A's MCP session -> 403 MCP_SESSION_FORBIDDEN
      const hijackRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-capewise-api-key': keyB.token,
          'mcp-session-id': sessionIdA,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(MCP_TOOL_CALL_PAYLOAD),
      });
      assert.equal(hijackRes.status, 403);
      assert.deepEqual(await hijackRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      // 6. Revoke Tenant A key -> immediate 401 on BOTH REST and active MCP session
      currentTime = new Date('2026-12-30T10:10:00.000Z');
      const revokeRes = await fetch(`${baseUrl}/api/keys/${keyA.id}`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer jwt-admin-a' },
      });
      assert.equal(revokeRes.status, 200);

      const postRevokeRest = await fetch(`${baseUrl}/api/solar/sites`, {
        headers: { 'x-api-key': keyA.token },
      });
      assert.equal(postRevokeRest.status, 401);

      const postRevokeMcp = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-capewise-api-key': keyA.token,
          'mcp-session-id': sessionIdA,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(MCP_TOOL_CALL_PAYLOAD),
      });
      assert.equal(postRevokeMcp.status, 401);
      assert.equal((await postRevokeMcp.json()).code, 'UNAUTHORIZED_MCP');
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('backfillApiKeyHashes is idempotent, populates missing active hashes, and reconciles stale revoked hashes', async () => {
    const fake = createFakeFirestore();
    const activeToken = makeSyntheticToken('legacy-active-1');
    const activeHash = hashApiKey(activeToken);
    const revokedToken = makeSyntheticToken('legacy-revoked-1');
    const revokedHash = hashApiKey(revokedToken);
    const staleRevokedToken = makeSyntheticToken('legacy-stale-revoked-1');
    const staleRevokedHash = hashApiKey(staleRevokedToken);

    const tenantMap = new Map<string, StoredDoc>([
      [
        'key-active',
        {
          id: 'key-active',
          tenantId: 'tenant-legacy',
          name: 'Legacy Active Key',
          tokenHash: activeHash,
          keyPrefix: activeToken.slice(0, 12),
          last4: activeToken.slice(-4),
          status: 'active',
          createdBy: 'uid-admin',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: null,
          revokedBy: null,
        },
      ],
      [
        'key-revoked-no-hash',
        {
          id: 'key-revoked-no-hash',
          tenantId: 'tenant-legacy',
          name: 'Legacy Revoked Key',
          tokenHash: revokedHash,
          keyPrefix: revokedToken.slice(0, 12),
          last4: revokedToken.slice(-4),
          status: 'revoked',
          createdBy: 'uid-admin',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: '2026-12-02T00:00:00.000Z',
          revokedBy: 'uid-admin',
        },
      ],
      [
        'key-revoked-stale-hash',
        {
          id: 'key-revoked-stale-hash',
          tenantId: 'tenant-legacy',
          name: 'Stale Revoked Key',
          tokenHash: staleRevokedHash,
          keyPrefix: staleRevokedToken.slice(0, 12),
          last4: staleRevokedToken.slice(-4),
          status: 'revoked',
          createdBy: 'uid-admin',
          createdAt: '2026-12-01T00:00:00.000Z',
          revokedAt: '2026-12-05T00:00:00.000Z',
          revokedBy: 'uid-admin',
        },
      ],
      [
        'key-malformed',
        {
          id: 'key-malformed',
          tenantId: 'tenant-legacy',
          name: 'Broken Hash Key',
          tokenHash: 'not-a-sha256',
          status: 'active',
        },
      ],
    ]);
    fake.tenantApiKeys.set('tenant-legacy', tenantMap);

    // Pre-populate a stale active hash record for key-revoked-stale-hash
    fake.apiKeyHashes.set(staleRevokedHash, {
      keyId: 'key-revoked-stale-hash',
      tenantId: 'tenant-legacy',
      status: 'active',
      revokedAt: null,
    });

    // Dry run must not mutate Firestore
    const drySummary = await backfillApiKeyHashes(fake.db, { dryRun: true });
    assert.equal(drySummary.created, 1);
    assert.equal(drySummary.revokedSynced, 1);
    assert.equal(drySummary.skippedRevoked, 1);
    assert.equal(drySummary.skippedMalformed, 1);
    assert.equal(drySummary.batchesCommitted, 0);
    assert.equal(fake.apiKeyHashes.has(activeHash), false);

    // First real run populates missing active hash and reconciles stale revoked hash
    const firstRun = await backfillApiKeyHashes(fake.db);
    assert.equal(firstRun.created, 1);
    assert.equal(firstRun.revokedSynced, 1);
    assert.equal(firstRun.skippedRevoked, 1);
    assert.equal(firstRun.skippedMalformed, 1);
    assert.equal(firstRun.batchesCommitted, 1);

    // Newly backfilled active key now verifies via verifyTenantApiKey
    const verified = await verifyTenantApiKey(activeToken, { getDb: () => fake.db });
    assert.equal(verified.valid, true);
    if (verified.valid) {
      assert.equal(verified.keyId, 'key-active');
      assert.equal(verified.tenantId, 'tenant-legacy');
    }

    // Reconciled revoked key is rejected
    const revokedVerified = await verifyTenantApiKey(staleRevokedToken, { getDb: () => fake.db });
    assert.equal(revokedVerified.valid, false);
    if (!revokedVerified.valid) {
      assert.equal(revokedVerified.reason, 'revoked');
    }

    // Second run is strictly idempotent (zero writes)
    const secondRun = await backfillApiKeyHashes(fake.db);
    assert.equal(secondRun.created, 0);
    assert.equal(secondRun.updated, 0);
    assert.equal(secondRun.revokedSynced, 0);
    assert.equal(secondRun.skippedExisting, 1);
    assert.equal(secondRun.skippedRevoked, 2);
    assert.equal(secondRun.skippedMalformed, 1);
    assert.equal(secondRun.batchesCommitted, 0);
  });

  test('server.ts enables allowApiKey: true only on reviewed GET B2B routes and never on admin/billing/write routes', () => {
    const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

    const expectedAllowlistedGets = [
      '/api/property/enrichment/:propertyId',
      '/api/planning/parcel/:id/potential',
      '/api/planning/heritage/:parcelId',
      '/api/planning/heritage',
      '/api/projects/:projectId/statutory-dossiers',
      '/api/projects/:projectId/statutory-dossiers/:dossierId',
      '/api/spatial/parcels/:sg26/environmental-hazard',
      '/api/solar/sites',
      '/api/solar/sites/:siteId',
      '/api/permitwise/jobs/:jobId',
      '/api/parcels/:parcelId/sectional-scheme',
      '/api/parcels/detail/:identifier',
      '/api/schemes/:schemeId',
      '/api/schemes/:schemeId/units',
    ];

    for (const routePath of expectedAllowlistedGets) {
      const escaped = routePath
        .replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')
        .replace(/:[a-zA-Z0-9_]+/g, ':[a-zA-Z0-9_]+');
      const re = new RegExp(`app\\.get\\(\\s*['"]${escaped}['"][\\s\\S]*?allowApiKey:\\s*true`);
      assert.match(serverContent, re, `GET ${routePath} must explicitly opt into allowApiKey: true`);
    }

    // No mutating HTTP verb (post, put, patch, delete) may enable allowApiKey: true
    assert.doesNotMatch(
      serverContent,
      /app\.(post|put|patch|delete)\([^\n;]*allowApiKey:\s*true/,
      'Mutating routes (POST/PUT/PATCH/DELETE) must never opt into allowApiKey: true',
    );

    // Admin and billing routes must never enable allowApiKey: true
    assert.doesNotMatch(
      serverContent,
      /app\.get\(\s*['"]\/api\/(admin|billing|keys|view-as)[^'"]*['"][^\n;]*allowApiKey:\s*true/,
      'Admin, billing, API key management, and view-as routes must never opt into allowApiKey: true',
    );
  });

  test('DELETE /api/keys/:id immediately evicts warm-cached key hash so subsequent requests return 401 without waiting for TTL', async () => {
    clearApiKeyAuthCaches();
    const fake = createFakeFirestore();
    const fixedTime = new Date('2026-12-30T11:00:00.000Z');
    const token = makeSyntheticToken('cache-eviction-seed');
    let hashReadCount = 0;

    const trackedDb = {
      batch: () => fake.db.batch(),
      collection(colName: string) {
        const col = fake.db.collection(colName);
        if (colName !== 'api_key_hashes') return col;
        return {
          doc(digest: string) {
            const ref = (col as { doc: (id: string) => { get: () => Promise<unknown> } }).doc(digest);
            return {
              ...ref,
              async get() {
                hashReadCount += 1;
                return ref.get();
              },
            };
          },
        };
      },
    };

    const adminIdentity: RequesterIdentity = {
      uid: 'uid-admin-evict',
      email: 'admin-evict@capewise.test',
      role: 'tenant_admin',
      isSuperAdmin: false,
      tenantId: 'tenant-evict',
    };
    const authDeps = {
      verifyToken: async () => ({ uid: adminIdentity.uid } as unknown as DecodedIdToken),
      resolveIdentity: async () => adminIdentity,
    };

    const app = express();
    app.use(express.json());
    app.use(rateLimit({ windowMs: 60_000, max: 1000 }));
    const apiKeysDeps = {
      getDb: () => trackedDb,
      getAdminApp: () => ({ name: 'fake-admin' }),
      now: () => fixedTime,
      generateId: () => 'key-evict-1',
      generateToken: () => token,
    };
    app.post('/api/keys', createRequireAuth(authDeps), createCreateApiKeyHandler(apiKeysDeps));
    app.delete('/api/keys/:id', createRequireAuth(authDeps), createRevokeApiKeyHandler(apiKeysDeps));
    app.get(
      '/api/solar/sites',
      createRequireAuthOrApiKey(authDeps, { getDb: () => trackedDb, now: () => fixedTime, cacheTtlMs: 60_000 }),
      (_req, res) => res.json({ ok: true }),
    );

    const server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const baseUrl = `http://127.0.0.1:${(server.address() as { port: number }).port}`;

    try {
      const createRes = await fetch(`${baseUrl}/api/keys`, {
        method: 'POST',
        headers: { Authorization: 'Bearer jwt-admin', 'content-type': 'application/json' },
        body: JSON.stringify({ name: 'Evict Test Key' }),
      });
      assert.equal(createRes.status, 201);

      // Cold request reads api_key_hashes once and populates cache
      const r1 = await fetch(`${baseUrl}/api/solar/sites`, { headers: { 'x-api-key': token } });
      assert.equal(r1.status, 200);
      assert.equal(hashReadCount, 1);

      // Warm request hits cache (0 additional api_key_hashes reads)
      const r2 = await fetch(`${baseUrl}/api/solar/sites`, { headers: { 'x-api-key': token } });
      assert.equal(r2.status, 200);
      assert.equal(hashReadCount, 1);

      // Revoke at the exact same timestamp (well within 60s TTL) -> local cache evicted immediately
      const delRes = await fetch(`${baseUrl}/api/keys/key-evict-1`, {
        method: 'DELETE',
        headers: { Authorization: 'Bearer jwt-admin' },
      });
      assert.equal(delRes.status, 200);

      // Immediate subsequent request must re-read Firestore and return 401
      const r3 = await fetch(`${baseUrl}/api/solar/sites`, { headers: { 'x-api-key': token } });
      assert.equal(r3.status, 401);
      assert.equal(hashReadCount, 2);
    } finally {
      clearApiKeyAuthCaches();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
