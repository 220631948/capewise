/**
 * ============================================================
 * FILE: scripts/mcp-sse-session-ownership.test.ts
 * PURPOSE:
 *   Unit, real-handler Streamable HTTP integration, and static contract regression tests for
 *   MCP caller-to-session ownership binding, SHA-256 API-key fingerprinting, live identity
 *   drift eviction, token revocation enforcement, tool-level actorContext authorization,
 *   and principal-keyed rate limiting behind trust proxy.
 *
 * RESPONSIBILITIES:
 *   - Verify computeMcpApiKeyFingerprint, parseConfiguredMcpApiKeys, extractMcpCallerPrincipal,
 *     isMcpSessionOwner, hasMcpSessionIdentityDrifted, and isMcpSessionExpired
 *   - Verify all 6 tools in createCapewiseMcpServer enforce synchronous actorContext authorization
 *     while preserving public-reference-only mode when unbound (null/undefined)
 *   - Mount the real registerMcpRoutes export from server.ts (no duplicated route handlers)
 *   - Verify cross-user, cross-tenant, cross-API-key, and mismatched-auth-mode requests
 *     to /api/mcp receive HTTP 403 with MCP_SESSION_FORBIDDEN_BODY
 *   - Verify live identity drift (tenantId, role, isSuperAdmin) immediately evicts sessions
 *   - Verify revoked Firebase ID tokens fail verifyIdToken(token, true) with HTTP 401 across POST/GET/DELETE
 *   - Verify mcpLimiter respects trust proxy and isolates buckets per verified principal
 *   - Verify server.ts exports registerMcpRoutes and wires all hardening invariants
 *
 * ARCHITECTURE ROLE:
 *   Authorization regression gate executed by `npm run test:authz`.
 *
 * KEY ELEMENTS:
 *   - Unit suite for src/server/mcpSessionOwnership.ts
 *   - Tool authorization suite for src/mcp/capewiseMcpServer.ts
 *   - Live Express + real registerMcpRoutes StreamableHTTPServerTransport integration suite
 *   - Static wiring assertions against server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http
 *   - express, @modelcontextprotocol/sdk/client/index.js, @modelcontextprotocol/sdk/inMemory.js
 *   - server.ts (registerMcpRoutes)
 *   - src/server/mcpSessionOwnership.ts, src/mcp/capewiseMcpServer.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Bearer tokens, multi-client API keys, and proxy headers against real registerMcpRoutes
 *   Output: Verified HTTP 200 / 401 / 403 / 404 / 429 responses and session eviction state
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial regression suite for MCP session ownership binding.
 *   - 2026-12-24: Migrated from deprecated SSEServerTransport to StreamableHTTPServerTransport (/api/mcp).
 *   - 2026-12-28: Removed duplicated createTestMcpApp route handlers and mounted the real
 *     registerMcpRoutes export from server.ts; added coverage for API-key fingerprinting,
 *     strict symmetric tenant checks, live identity drift eviction, verifyIdToken(token, true)
 *     revocation checks, 6-tool actorContext guards, and principal-keyed trust-proxy rate limiting.
 *
 * AI AGENT NOTES:
 *   - Uses ephemeral 127.0.0.1:0 Express server; no external network or Firebase credentials required.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { registerMcpRoutes, type McpDecodedTokenLike } from '../server.ts';
import {
  assertMcpToolAuthorized,
  createCapewiseMcpServer,
  type McpActorContext,
} from '../src/mcp/capewiseMcpServer.ts';
import {
  DEV_MCP_API_KEY_SECRET,
  MCP_SESSION_FORBIDDEN_BODY,
  computeMcpApiKeyFingerprint,
  extractMcpCallerPrincipal,
  hasMcpSessionIdentityDrifted,
  isMcpSessionExpired,
  isMcpSessionOwner,
  parseConfiguredMcpApiKeys,
} from '../src/server/mcpSessionOwnership.ts';

// ---------------------------------------------------------------------------
// 1. Unit tests for src/server/mcpSessionOwnership.ts
// ---------------------------------------------------------------------------
describe('mcpSessionOwnership unit checks', () => {
  test('computeMcpApiKeyFingerprint produces deterministic distinct SHA-256 hex digests', () => {
    const fpA1 = computeMcpApiKeyFingerprint('key-client-alpha');
    const fpA2 = computeMcpApiKeyFingerprint('key-client-alpha');
    const fpB = computeMcpApiKeyFingerprint('key-client-beta');

    assert.equal(fpA1, fpA2);
    assert.match(fpA1, /^[0-9a-f]{64}$/);
    assert.notEqual(fpA1, fpB);
  });

  test('parseConfiguredMcpApiKeys parses dev, primary, and multi-client env entries', () => {
    const devKeys = parseConfiguredMcpApiKeys({
      primaryKey: 'primary-secret-value',
      multiKeys: 'ci-bot:ci-secret-value, partner-sync:partner-secret-value',
      isProduction: false,
    });
    assert.deepEqual(
      devKeys.map((k) => k.apiKeyId),
      ['dev-mcp-key', 'primary-mcp-key', 'ci-bot', 'partner-sync']
    );
    assert.equal(devKeys[0].secret, DEV_MCP_API_KEY_SECRET);
    assert.equal(new Set(devKeys.map((k) => k.fingerprint)).size, 4);

    const prodKeys = parseConfiguredMcpApiKeys({
      primaryKey: 'primary-secret-value',
      multiKeys: JSON.stringify({ automation: 'auto-secret-value' }),
      isProduction: true,
    });
    assert.deepEqual(
      prodKeys.map((k) => k.apiKeyId),
      ['primary-mcp-key', 'automation']
    );
  });

  test('extractMcpCallerPrincipal classifies Bearer and fingerprinted API-key callers accurately', () => {
    const bearer = extractMcpCallerPrincipal(
      { uid: 'user-a-admin', tenantId: 'tenant-alpha' },
      'tenant-alpha'
    );
    assert.deepEqual(bearer, {
      authMode: 'bearer',
      ownerUid: 'user-a-admin',
      tenantId: 'tenant-alpha',
      apiKeyFingerprint: null,
      apiKeyId: null,
    });

    // If identity resolution fails (resolvedTenantId = null), decoded.uid is still bound
    const bearerFallback = extractMcpCallerPrincipal({ uid: 'user-a-admin' }, null);
    assert.deepEqual(bearerFallback, {
      authMode: 'bearer',
      ownerUid: 'user-a-admin',
      tenantId: null,
      apiKeyFingerprint: null,
      apiKeyId: null,
    });

    const fp = computeMcpApiKeyFingerprint('test-mcp-key-alpha');
    const apiKey = extractMcpCallerPrincipal(undefined, null, {
      apiKeyFingerprint: fp,
      apiKeyId: 'primary-mcp-key',
    });
    assert.deepEqual(apiKey, {
      authMode: 'api_key',
      ownerUid: null,
      tenantId: null,
      apiKeyFingerprint: fp,
      apiKeyId: 'primary-mcp-key',
    });
  });

  test('isMcpSessionOwner enforces strict symmetric tenant equality and API-key fingerprint binding', () => {
    const bearerSession = {
      authMode: 'bearer' as const,
      ownerUid: 'user-a-admin',
      tenantId: 'tenant-alpha',
      apiKeyFingerprint: null,
    };

    // Same user & tenant -> allowed
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-alpha',
        apiKeyFingerprint: null,
      }),
      true
    );

    // Same user when caller has null tenantId vs session non-null tenantId -> REJECTED (strict symmetric)
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: null,
        apiKeyFingerprint: null,
      }),
      false
    );

    // Same user when session has null tenantId vs caller non-null tenantId -> REJECTED (strict symmetric)
    assert.equal(
      isMcpSessionOwner(
        {
          authMode: 'bearer',
          ownerUid: 'user-a-admin',
          tenantId: null,
          apiKeyFingerprint: null,
        },
        {
          authMode: 'bearer',
          ownerUid: 'user-a-admin',
          tenantId: 'tenant-alpha',
          apiKeyFingerprint: null,
        }
      ),
      false
    );

    // Different user -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-b-other',
        tenantId: 'tenant-beta',
        apiKeyFingerprint: null,
      }),
      false
    );

    // Same user but conflicting tenantId -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-beta',
        apiKeyFingerprint: null,
      }),
      false
    );

    const fpA = computeMcpApiKeyFingerprint('key-alpha');
    const fpB = computeMcpApiKeyFingerprint('key-beta');

    // API-key caller posting to Bearer session -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
        apiKeyFingerprint: fpA,
      }),
      false
    );

    // Missing UID on Bearer session or caller -> fail closed (never match null === null)
    assert.equal(
      isMcpSessionOwner(
        { authMode: 'bearer', ownerUid: null, tenantId: null, apiKeyFingerprint: null },
        { authMode: 'bearer', ownerUid: null, tenantId: null, apiKeyFingerprint: null }
      ),
      false
    );

    // API-key session -> allows matching fingerprint, rejects different or missing fingerprint & Bearer
    const apiKeySession = {
      authMode: 'api_key' as const,
      ownerUid: null,
      tenantId: null,
      apiKeyFingerprint: fpA,
    };
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
        apiKeyFingerprint: fpA,
      }),
      true
    );
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
        apiKeyFingerprint: fpB,
      }),
      false
    );
    assert.equal(
      isMcpSessionOwner(
        { authMode: 'api_key', ownerUid: null, tenantId: null, apiKeyFingerprint: null },
        { authMode: 'api_key', ownerUid: null, tenantId: null, apiKeyFingerprint: null }
      ),
      false
    );
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-alpha',
        apiKeyFingerprint: null,
      }),
      false
    );
  });

  test('hasMcpSessionIdentityDrifted detects tenantId, role, and isSuperAdmin drift on bearer sessions', () => {
    const session = {
      authMode: 'bearer' as const,
      tenantId: 'tenant-alpha',
      role: 'tenant_admin',
      isSuperAdmin: false,
    };

    assert.equal(
      hasMcpSessionIdentityDrifted(session, {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: false,
      }),
      false
    );
    assert.equal(
      hasMcpSessionIdentityDrifted(session, {
        tenantId: 'tenant-beta',
        role: 'tenant_admin',
        isSuperAdmin: false,
      }),
      true
    );
    assert.equal(
      hasMcpSessionIdentityDrifted(session, {
        tenantId: 'tenant-alpha',
        role: 'standard_user',
        isSuperAdmin: false,
      }),
      true
    );
    assert.equal(
      hasMcpSessionIdentityDrifted(session, {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: true,
      }),
      true
    );
  });

  test('isMcpSessionExpired detects expired sessions by TTL', () => {
    const now = 1_700_000_000_000;
    assert.equal(isMcpSessionExpired({ expiresAt: now + 1000 }, now), false);
    assert.equal(isMcpSessionExpired({ expiresAt: now }, now), false);
    assert.equal(isMcpSessionExpired({ expiresAt: now - 1 }, now), true);
  });
});

// ---------------------------------------------------------------------------
// 2. Synchronous actorContext authorization guard across all 6 MCP tools
// ---------------------------------------------------------------------------
describe('createCapewiseMcpServer actorContext authorization guard', () => {
  test('assertMcpToolAuthorized permits unbound public-reference mode, valid tenant actors, and super_admin', () => {
    assert.deepEqual(assertMcpToolAuthorized('search_parcels', null), {
      mode: 'public_reference_only',
      tenantId: null,
    });
    assert.deepEqual(assertMcpToolAuthorized('search_parcels', undefined), {
      mode: 'public_reference_only',
      tenantId: null,
    });
    assert.deepEqual(
      assertMcpToolAuthorized('search_parcels', {
        userId: 'user-a-admin',
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: false,
        sessionId: 'sess-1',
      }),
      { mode: 'tenant_scoped', tenantId: 'tenant-alpha' }
    );
    assert.deepEqual(
      assertMcpToolAuthorized('search_parcels', {
        userId: 'super-admin-1',
        tenantId: null,
        role: 'super_admin',
        isSuperAdmin: true,
        sessionId: 'sess-2',
      }),
      { mode: 'tenant_scoped', tenantId: null }
    );
  });

  test('all 6 registered tools enforce actorContext guard before executing tool logic', async () => {
    const unauthorizedActor: McpActorContext = {
      userId: 'user-no-tenant',
      tenantId: null,
      role: 'standard_user',
      isSuperAdmin: false,
      sessionId: 'sess-unauth',
    };

    const mcpServer = createCapewiseMcpServer(unauthorizedActor);
    const client = new Client({ name: 'authz-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([mcpServer.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const toolCalls: Array<{ name: string; arguments: Record<string, unknown> }> = [
        { name: 'search_parcels', arguments: { query: '1029' } },
        { name: 'get_property_dossier', arguments: { erfNumber: '1029' } },
        { name: 'compute_zoning_envelope', arguments: { zoningCode: 'SR1', parcelAreaM2: 500 } },
        { name: 'calculate_municipal_rates', arguments: { marketValueZar: 1450000 } },
        { name: 'query_overpass_transit', arguments: { longitude: 18.472, latitude: -34.058 } },
        { name: 'get_satellite_ndvi', arguments: { longitude: 18.472, latitude: -34.058 } },
      ];

      for (const tc of toolCalls) {
        const res = await client.callTool(tc);
        assert.equal(
          res.isError,
          true,
          `Tool '${tc.name}' must return an MCP error result for bound non-super-admin actor without tenantId`
        );
        assert.match(
          JSON.stringify(res.content),
          /Forbidden: MCP caller must belong to an active tenant/,
          `Tool '${tc.name}' error must report missing active tenant`
        );
      }
    } finally {
      await client.close();
      await mcpServer.close();
    }
  });

  test('bound actor with disallowed role is rejected by tool guard while stdio unbound mode succeeds', async () => {
    const badRoleActor: McpActorContext = {
      userId: 'user-bad-role',
      tenantId: 'tenant-alpha',
      role: 'suspended',
      isSuperAdmin: false,
      sessionId: 'sess-bad-role',
    };
    assert.throws(
      () => assertMcpToolAuthorized('compute_zoning_envelope', badRoleActor),
      /Forbidden: MCP caller role is not authorized/
    );

    const stdioServer = createCapewiseMcpServer(null);
    const client = new Client({ name: 'stdio-test-client', version: '1.0.0' });
    const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
    await Promise.all([stdioServer.connect(serverTransport), client.connect(clientTransport)]);

    try {
      const result = await client.callTool({
        name: 'compute_zoning_envelope',
        arguments: { zoningCode: 'SR1', parcelAreaM2: 500 },
      });
      const text = JSON.stringify(result);
      assert.match(text, /actor=unbound/);
    } finally {
      await client.close();
      await stdioServer.close();
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Real registerMcpRoutes Streamable HTTP integration tests (server.ts)
// ---------------------------------------------------------------------------
interface TestUser {
  uid: string;
  tenantId: string | null;
  role: string | null;
  isSuperAdmin: boolean;
}

const PRIMARY_TEST_API_KEY = 'test-mcp-primary-key-alpha';
const SECONDARY_TEST_API_KEY = 'test-mcp-secondary-key-beta';

const INIT_PAYLOAD = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'verify-client', version: '1.0.0' },
  },
};

const TOOL_CALL_PAYLOAD = {
  jsonrpc: '2.0',
  id: 2,
  method: 'tools/call',
  params: {
    name: 'compute_zoning_envelope',
    arguments: { zoningCode: 'SR1', parcelAreaM2: 500 },
  },
};

async function initializeMcpSession(
  baseUrl: string,
  authHeaders: Record<string, string>
): Promise<{ sessionId: string; responseText: string }> {
  const res = await fetch(`${baseUrl}/api/mcp`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      accept: 'application/json, text/event-stream',
      ...authHeaders,
    },
    body: JSON.stringify(INIT_PAYLOAD),
  });
  assert.equal(res.status, 200, `Expected 200 from POST /api/mcp initialize, got ${res.status}`);
  const sessionId = res.headers.get('mcp-session-id');
  assert.ok(sessionId && sessionId.length > 0, 'Initialize response must include mcp-session-id header');
  const responseText = await res.text();
  return { sessionId, responseText };
}

function mountRealMcpApp(opts: {
  tokens?: Record<string, TestUser>;
  revokedTokens?: Set<string>;
  liveIdentities?: Record<string, { tenantId: string | null; role: string | null; isSuperAdmin: boolean }>;
  failIdentityResolution?: boolean;
  rateLimitMax?: number;
} = {}) {
  const tokens: Record<string, TestUser> = opts.tokens ?? {
    'token-user-a': {
      uid: 'user-a-admin',
      tenantId: 'tenant-alpha',
      role: 'tenant_admin',
      isSuperAdmin: false,
    },
    'token-user-b': {
      uid: 'user-b-other',
      tenantId: 'tenant-beta',
      role: 'standard_user',
      isSuperAdmin: false,
    },
  };
  const revokedTokens = opts.revokedTokens ?? new Set<string>();
  const verifyCalls: Array<{ token: string; checkRevoked: boolean }> = [];
  const resolveIdentityCalls: string[] = [];

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json());

  const { mcpTransports } = registerMcpRoutes(app, {
    verifyIdToken: async (token, checkRevoked): Promise<McpDecodedTokenLike> => {
      verifyCalls.push({ token, checkRevoked });
      if (checkRevoked && revokedTokens.has(token)) {
        throw new Error('Firebase ID token has been revoked.');
      }
      const user = tokens[token];
      if (!user) {
        throw new Error('Invalid token');
      }
      return {
        uid: user.uid,
        tenantId: user.tenantId ?? undefined,
        role: user.role ?? undefined,
        isSuperAdmin: user.isSuperAdmin,
      };
    },
    resolveIdentity: async (decoded) => {
      resolveIdentityCalls.push(String(decoded.uid ?? ''));
      if (opts.failIdentityResolution) {
        throw new Error('Simulated identity resolution failure');
      }
      const uid = String(decoded.uid ?? '');
      if (opts.liveIdentities && uid in opts.liveIdentities) {
        return opts.liveIdentities[uid];
      }
      return {
        tenantId: typeof decoded.tenantId === 'string' ? decoded.tenantId : null,
        role: typeof decoded.role === 'string' ? decoded.role : null,
        isSuperAdmin: Boolean(decoded.isSuperAdmin),
      };
    },
    isIdentityResolutionAvailable: () => true,
    rateLimitMax: opts.rateLimitMax,
  });

  return { app, mcpTransports, verifyCalls, resolveIdentityCalls };
}

async function startEphemeralServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function withMcpEnv<T>(
  envOverrides: Record<string, string | undefined>,
  fn: () => Promise<T>
): Promise<T> {
  const previous: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(envOverrides)) {
    previous[k] = process.env[k];
    if (v === undefined) {
      delete process.env[k];
    } else {
      process.env[k] = v;
    }
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of Object.entries(previous)) {
      if (v === undefined) {
        delete process.env[k];
      } else {
        process.env[k] = v;
      }
    }
  }
}

describe('MCP Streamable HTTP real registerMcpRoutes integration', () => {
  test('User B and API-key callers receive HTTP 403 on User A session while User A succeeds and can terminate', async () => {
    await withMcpEnv(
      {
        CAPEWISE_MCP_API_KEY: PRIMARY_TEST_API_KEY,
        CAPEWISE_MCP_API_KEYS: `secondary:${SECONDARY_TEST_API_KEY}`,
      },
      async () => {
        const { app, mcpTransports, verifyCalls, resolveIdentityCalls } = mountRealMcpApp();
        const { server, baseUrl } = await startEphemeralServer(app);

        try {
          // 1. User A initializes session via POST /api/mcp -> captures mcp-session-id
          const { sessionId, responseText } = await initializeMcpSession(baseUrl, {
            authorization: 'Bearer token-user-a',
          });
          assert.match(responseText, /"id":1/, 'User A should receive initialize response');
          assert.ok(
            verifyCalls.every((c) => c.checkRevoked === true),
            'Every Bearer verification must pass checkRevoked=true'
          );

          // 2. User B POSTs to User A's session -> must be 403 (and must NOT evict User A's session)
          const userBPostRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-b',
              'mcp-session-id': sessionId,
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(userBPostRes.status, 403);
          assert.deepEqual(await userBPostRes.json(), MCP_SESSION_FORBIDDEN_BODY);
          assert.equal(mcpTransports.has(sessionId), true, 'Cross-user probe must not evict owner session');

          // 3. User B GETs or DELETEs User A's session -> must be 403
          for (const method of ['GET', 'DELETE'] as const) {
            const userBSessionRes = await fetch(`${baseUrl}/api/mcp`, {
              method,
              headers: {
                accept: 'text/event-stream',
                authorization: 'Bearer token-user-b',
                'mcp-session-id': sessionId,
              },
            });
            assert.equal(userBSessionRes.status, 403, `User B ${method} /api/mcp must be rejected with 403`);
            assert.deepEqual(await userBSessionRes.json(), MCP_SESSION_FORBIDDEN_BODY);
          }

          // 4. API-key caller accessing User A's Bearer-owned session -> must be 403 on POST/DELETE
          const apiKeyPostRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'x-capewise-api-key': PRIMARY_TEST_API_KEY,
              'mcp-session-id': sessionId,
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(apiKeyPostRes.status, 403);
          assert.deepEqual(await apiKeyPostRes.json(), MCP_SESSION_FORBIDDEN_BODY);

          const apiKeyDeleteRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'DELETE',
            headers: {
              'x-capewise-api-key': PRIMARY_TEST_API_KEY,
              'mcp-session-id': sessionId,
            },
          });
          assert.equal(apiKeyDeleteRes.status, 403);
          assert.deepEqual(await apiKeyDeleteRes.json(), MCP_SESSION_FORBIDDEN_BODY);

          // 5. User A calls tool on User A's own session -> must succeed (200) and run live resolveIdentity
          const countBeforeTool = resolveIdentityCalls.length;
          const userAToolRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-a',
              'mcp-session-id': sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(userAToolRes.status, 200);
          assert.ok(
            resolveIdentityCalls.length > countBeforeTool,
            'Post-initialize POST must invoke live resolveIdentity'
          );
          const toolBody = await userAToolRes.text();
          assert.match(toolBody, /"id":2/, 'User A should receive tool call response');
          assert.match(toolBody, /user-a-admin/, 'Tool response should carry User A actorContext');

          // 6. User A terminates session via DELETE /api/mcp -> cleaned up, subsequent POST returns 404
          const deleteRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'DELETE',
            headers: {
              authorization: 'Bearer token-user-a',
              'mcp-session-id': sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
          });
          assert.equal(deleteRes.status, 200);
          assert.equal(mcpTransports.has(sessionId), false, 'Session must be removed after DELETE');

          const afterCloseRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-a',
              'mcp-session-id': sessionId,
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(afterCloseRes.status, 404);
        } finally {
          for (const rec of mcpTransports.values()) {
            await rec.transport.close().catch(() => {});
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  });

  test('Distinct API keys (primary, multi-client, dev key) are isolated by SHA-256 fingerprint', async () => {
    await withMcpEnv(
      {
        NODE_ENV: 'test',
        CAPEWISE_MCP_API_KEY: PRIMARY_TEST_API_KEY,
        CAPEWISE_MCP_API_KEYS: `secondary:${SECONDARY_TEST_API_KEY}`,
      },
      async () => {
        const { app, mcpTransports } = mountRealMcpApp();
        const { server, baseUrl } = await startEphemeralServer(app);

        try {
          const { sessionId } = await initializeMcpSession(baseUrl, {
            'x-capewise-api-key': PRIMARY_TEST_API_KEY,
          });

          const stored = mcpTransports.get(sessionId);
          assert.ok(stored, 'Session record must exist');
          assert.equal(stored.apiKeyFingerprint, computeMcpApiKeyFingerprint(PRIMARY_TEST_API_KEY));
          assert.equal(stored.apiKeyId, 'primary-mcp-key');

          // Secondary configured key -> 403 MCP_SESSION_FORBIDDEN
          const secondaryRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'x-capewise-api-key': SECONDARY_TEST_API_KEY,
              'mcp-session-id': sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(secondaryRes.status, 403);
          assert.deepEqual(await secondaryRes.json(), MCP_SESSION_FORBIDDEN_BODY);

          // Non-production dev key against primary-key session -> 403 MCP_SESSION_FORBIDDEN
          const devKeyRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'x-capewise-api-key': DEV_MCP_API_KEY_SECRET,
              'mcp-session-id': sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(devKeyRes.status, 403);
          assert.deepEqual(await devKeyRes.json(), MCP_SESSION_FORBIDDEN_BODY);

          // Bearer caller posting to API-key session -> 403
          const bearerRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-a',
              'mcp-session-id': sessionId,
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(bearerRes.status, 403);
          assert.deepEqual(await bearerRes.json(), MCP_SESSION_FORBIDDEN_BODY);

          // Same primary API key -> 200
          const sameKeyRes = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'x-capewise-api-key': PRIMARY_TEST_API_KEY,
              'mcp-session-id': sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(sameKeyRes.status, 200);
        } finally {
          for (const rec of mcpTransports.values()) {
            await rec.transport.close().catch(() => {});
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  });

  test('Bearer session is immediately evicted with HTTP 403 when live identity drifts (tenant, role, or isSuperAdmin)', async () => {
    const liveIdentities: Record<string, { tenantId: string | null; role: string | null; isSuperAdmin: boolean }> = {
      'user-a-admin': {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: false,
      },
    };
    const { app, mcpTransports } = mountRealMcpApp({ liveIdentities });
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      // Case 1: Tenant drift on POST -> 403 + immediate eviction -> follow-up 404
      const init1 = await initializeMcpSession(baseUrl, { authorization: 'Bearer token-user-a' });
      liveIdentities['user-a-admin'] = {
        tenantId: null, // removed from tenant
        role: 'tenant_admin',
        isSuperAdmin: false,
      };
      const driftPost = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': init1.sessionId,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(driftPost.status, 403);
      assert.deepEqual(await driftPost.json(), MCP_SESSION_FORBIDDEN_BODY);
      assert.equal(mcpTransports.has(init1.sessionId), false, 'Session must be evicted immediately on tenant drift');

      const afterEvict = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': init1.sessionId,
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(afterEvict.status, 404);

      // Case 2: Role drift on GET -> 403 + immediate eviction
      liveIdentities['user-a-admin'] = {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: false,
      };
      const init2 = await initializeMcpSession(baseUrl, { authorization: 'Bearer token-user-a' });
      liveIdentities['user-a-admin'] = {
        tenantId: 'tenant-alpha',
        role: 'standard_user',
        isSuperAdmin: false,
      };
      const driftGet = await fetch(`${baseUrl}/api/mcp`, {
        method: 'GET',
        headers: {
          accept: 'text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': init2.sessionId,
        },
      });
      assert.equal(driftGet.status, 403);
      assert.equal(mcpTransports.has(init2.sessionId), false, 'Session must be evicted immediately on role drift');

      // Case 3: isSuperAdmin drift on DELETE -> 403 + immediate eviction
      liveIdentities['user-a-admin'] = {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: false,
      };
      const init3 = await initializeMcpSession(baseUrl, { authorization: 'Bearer token-user-a' });
      liveIdentities['user-a-admin'] = {
        tenantId: 'tenant-alpha',
        role: 'tenant_admin',
        isSuperAdmin: true,
      };
      const driftDelete = await fetch(`${baseUrl}/api/mcp`, {
        method: 'DELETE',
        headers: {
          authorization: 'Bearer token-user-a',
          'mcp-session-id': init3.sessionId,
        },
      });
      assert.equal(driftDelete.status, 403);
      assert.equal(mcpTransports.has(init3.sessionId), false, 'Session must be evicted immediately on isSuperAdmin drift');
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Revoked Firebase ID tokens fail verifyIdToken(token, true) with HTTP 401 across POST, GET, and DELETE', async () => {
    const revokedTokens = new Set<string>();
    const { app, mcpTransports, verifyCalls } = mountRealMcpApp({ revokedTokens });
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      const { sessionId } = await initializeMcpSession(baseUrl, {
        authorization: 'Bearer token-user-a',
      });

      // Revoke User A's token mid-session
      revokedTokens.add('token-user-a');

      const postRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(postRes.status, 401);
      assert.equal((await postRes.json()).code, 'UNAUTHORIZED_MCP');

      for (const method of ['GET', 'DELETE'] as const) {
        const res = await fetch(`${baseUrl}/api/mcp`, {
          method,
          headers: {
            accept: 'text/event-stream',
            authorization: 'Bearer token-user-a',
            'mcp-session-id': sessionId,
          },
        });
        assert.equal(res.status, 401, `Revoked token ${method} /api/mcp must return 401`);
        assert.equal((await res.json()).code, 'UNAUTHORIZED_MCP');
      }

      assert.ok(verifyCalls.length >= 4);
      assert.ok(verifyCalls.every((c) => c.checkRevoked === true));
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('mcpLimiter respects trust proxy and isolates rate-limit buckets by verified principal', async () => {
    await withMcpEnv(
      {
        CAPEWISE_MCP_API_KEY: PRIMARY_TEST_API_KEY,
        CAPEWISE_MCP_API_KEYS: `secondary:${SECONDARY_TEST_API_KEY}`,
      },
      async () => {
        const { app, mcpTransports } = mountRealMcpApp({ rateLimitMax: 2 });
        const { server, baseUrl } = await startEphemeralServer(app);

        try {
          const sharedProxyHeaders = { 'x-forwarded-for': '203.0.113.50' };

          // User A consumes its 2-request bucket behind shared proxy IP
          const initA = await initializeMcpSession(baseUrl, {
            ...sharedProxyHeaders,
            authorization: 'Bearer token-user-a',
          });
          const aReq2 = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              ...sharedProxyHeaders,
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-a',
              'mcp-session-id': initA.sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(aReq2.status, 200);

          // User A's 3rd request is rate-limited (429 RATE_LIMIT_EXCEEDED)
          const aReq3 = await fetch(`${baseUrl}/api/mcp`, {
            method: 'POST',
            headers: {
              ...sharedProxyHeaders,
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              authorization: 'Bearer token-user-a',
              'mcp-session-id': initA.sessionId,
              'mcp-protocol-version': '2025-03-26',
            },
            body: JSON.stringify(TOOL_CALL_PAYLOAD),
          });
          assert.equal(aReq3.status, 429);
          assert.equal((await aReq3.json()).code, 'RATE_LIMIT_EXCEEDED');

          // User B behind the EXACT SAME proxy IP is NOT throttled
          const initB = await initializeMcpSession(baseUrl, {
            ...sharedProxyHeaders,
            authorization: 'Bearer token-user-b',
          });
          assert.ok(initB.sessionId.length > 0);

          // API-key client behind the EXACT SAME proxy IP is also isolated in its own fingerprint bucket
          const initKey = await initializeMcpSession(baseUrl, {
            ...sharedProxyHeaders,
            'x-capewise-api-key': PRIMARY_TEST_API_KEY,
          });
          assert.ok(initKey.sessionId.length > 0);
        } finally {
          for (const rec of mcpTransports.values()) {
            await rec.transport.close().catch(() => {});
          }
          await new Promise<void>((resolve) => server.close(() => resolve()));
        }
      }
    );
  });

  test('Expired session is rejected with HTTP 404 and evicted from mcpTransports', async () => {
    const { app, mcpTransports } = mountRealMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      const { sessionId } = await initializeMcpSession(baseUrl, {
        authorization: 'Bearer token-user-a',
      });

      const record = mcpTransports.get(sessionId);
      assert.ok(record, 'Session record should exist after initialization');
      record.expiresAt = Date.now() - 1000;

      const expiredRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(expiredRes.status, 404);
      assert.equal(mcpTransports.has(sessionId), false, 'Expired session must be evicted on lookup');
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Query-string ?apiKey= is rejected with HTTP 401 UNAUTHORIZED_MCP while X-CapeWise-API-Key header succeeds', async () => {
    await withMcpEnv({ CAPEWISE_MCP_API_KEY: PRIMARY_TEST_API_KEY }, async () => {
      const { app, mcpTransports } = mountRealMcpApp();
      const { server, baseUrl } = await startEphemeralServer(app);

      try {
        const queryPostRes = await fetch(`${baseUrl}/api/mcp?apiKey=${encodeURIComponent(PRIMARY_TEST_API_KEY)}`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
          },
          body: JSON.stringify(INIT_PAYLOAD),
        });
        assert.equal(queryPostRes.status, 401);
        assert.equal((await queryPostRes.json()).code, 'UNAUTHORIZED_MCP');

        for (const method of ['GET', 'DELETE'] as const) {
          const querySessionRes = await fetch(`${baseUrl}/api/mcp?apiKey=${encodeURIComponent(PRIMARY_TEST_API_KEY)}`, {
            method,
          });
          assert.equal(querySessionRes.status, 401, `${method} /api/mcp?apiKey= must be rejected with 401`);
          assert.equal((await querySessionRes.json()).code, 'UNAUTHORIZED_MCP');
        }

        const wrongLenRes = await fetch(`${baseUrl}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'x-capewise-api-key': 'short',
          },
          body: JSON.stringify(INIT_PAYLOAD),
        });
        assert.equal(wrongLenRes.status, 401);
        assert.equal((await wrongLenRes.json()).code, 'UNAUTHORIZED_MCP');

        const { sessionId } = await initializeMcpSession(baseUrl, {
          'x-capewise-api-key': PRIMARY_TEST_API_KEY,
        });
        assert.ok(sessionId.length > 0);
      } finally {
        for (const rec of mcpTransports.values()) {
          await rec.transport.close().catch(() => {});
        }
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });

  test('Bearer session remains bound to ownerUid even when resolveRequesterIdentity fails', async () => {
    await withMcpEnv({ CAPEWISE_MCP_API_KEY: PRIMARY_TEST_API_KEY }, async () => {
      const { app, mcpTransports } = mountRealMcpApp({ failIdentityResolution: true });
      const { server, baseUrl } = await startEphemeralServer(app);

      try {
        const { sessionId } = await initializeMcpSession(baseUrl, {
          authorization: 'Bearer token-user-a',
        });

        // User B must still be rejected with 403
        const userBRes = await fetch(`${baseUrl}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: 'Bearer token-user-b',
            'mcp-session-id': sessionId,
          },
          body: JSON.stringify(TOOL_CALL_PAYLOAD),
        });
        assert.equal(userBRes.status, 403);

        // API-key caller must still be rejected with 403
        const apiKeyRes = await fetch(`${baseUrl}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            'x-capewise-api-key': PRIMARY_TEST_API_KEY,
            'mcp-session-id': sessionId,
          },
          body: JSON.stringify(TOOL_CALL_PAYLOAD),
        });
        assert.equal(apiKeyRes.status, 403);

        // User A can still POST to their own unbound session
        const userARes = await fetch(`${baseUrl}/api/mcp`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            accept: 'application/json, text/event-stream',
            authorization: 'Bearer token-user-a',
            'mcp-session-id': sessionId,
            'mcp-protocol-version': '2025-03-26',
          },
          body: JSON.stringify(TOOL_CALL_PAYLOAD),
        });
        assert.equal(userARes.status, 200);
      } finally {
        for (const rec of mcpTransports.values()) {
          await rec.transport.close().catch(() => {});
        }
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    });
  });
});

// ---------------------------------------------------------------------------
// 4. Static contract assertions verifying server.ts wires all hardening guards
// ---------------------------------------------------------------------------
test('server.ts exports registerMcpRoutes and wires trust proxy, revocation checks, and ownership/drift guards', () => {
  const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.match(
    serverContent,
    /export function registerMcpRoutes\(/,
    'server.ts must export registerMcpRoutes for direct testability'
  );

  assert.match(
    serverContent,
    /app\.set\(['"]trust proxy['"],\s*1\)/,
    'server.ts must configure app.set("trust proxy", 1)'
  );

  assert.match(
    serverContent,
    /adminAuth\.verifyIdToken\(token,\s*true\)/,
    'authenticateMcp must pass checkRevoked=true to adminAuth.verifyIdToken(token, true)'
  );

  assert.match(
    serverContent,
    /new Map<string,\s*McpSseSessionRecord<StreamableHTTPServerTransport>>\(\)/,
    'mcpTransports must store McpSseSessionRecord<StreamableHTTPServerTransport> rather than bare StreamableHTTPServerTransport'
  );

  assert.match(
    serverContent,
    /extractMcpCallerPrincipal\(result\.decoded,\s*actorContext\?\.tenantId\s*\?\?\s*null,\s*result\)/,
    'POST /api/mcp initialization must bind ownerPrincipal from result.decoded, actorContext?.tenantId, and API-key fingerprint metadata'
  );

  assert.match(
    serverContent,
    /hasMcpSessionIdentityDrifted\(session,\s*liveIdentity\)/,
    'Post-initialize MCP handlers must check live identity drift and evict drifted sessions'
  );

  assert.match(
    serverContent,
    /isMcpSessionExpired\(session\)/,
    '/api/mcp handlers must enforce session TTL expiration'
  );

  const mcpLimiterMatch = serverContent.match(/const mcpLimiter\s*=\s*rateLimit\(\{[\s\S]*?\}\);/);
  assert.ok(mcpLimiterMatch, 'server.ts must define mcpLimiter');
  assert.doesNotMatch(
    mcpLimiterMatch[0],
    /trustProxy:\s*false|forwardedHeader:\s*false/,
    'mcpLimiter must not disable trustProxy or forwardedHeader validation'
  );
  assert.match(
    mcpLimiterMatch[0],
    /keyGenerator:/,
    'mcpLimiter must define a principal-aware keyGenerator'
  );
});
