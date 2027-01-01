/**
 * ============================================================
 * FILE: scripts/mcp-sse-session-ownership.test.ts
 * PURPOSE:
 *   Unit, Streamable HTTP integration, and static contract regression tests for
 *   MCP caller-to-session ownership binding (CWE-639 mitigation).
 *
 * RESPONSIBILITIES:
 *   - Verify extractMcpCallerPrincipal, isMcpSessionOwner, and isMcpSessionExpired
 *   - Verify cross-user, cross-tenant, and mismatched-auth-mode POST/GET/DELETE requests
 *     to /api/mcp receive HTTP 403 with MCP_SESSION_FORBIDDEN_BODY
 *   - Verify same-user Bearer and same-mode API-key flows continue working
 *   - Verify Bearer ownerUid binding still holds if identity resolution fails
 *   - Verify closed and expired sessions return HTTP 404 and are evicted
 *   - Verify server.ts wires ownership enforcement and session cleanup on close/expiry
 *
 * ARCHITECTURE ROLE:
 *   Authorization regression gate executed by `npm run test:authz`.
 *
 * KEY ELEMENTS:
 *   - Unit suite for src/server/mcpSessionOwnership.ts
 *   - Live Express + StreamableHTTPServerTransport integration suite
 *   - Static wiring assertions against server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:crypto, node:fs, node:path, node:http
 *   - express, @modelcontextprotocol/sdk/server/streamableHttp.js
 *   - src/server/mcpSessionOwnership.ts, src/mcp/capewiseMcpServer.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Bearer tokens (User A / User B) and API-key requests against local Express /api/mcp server
 *   Output: Verified HTTP 200 (owner) / HTTP 403 (non-owner) / HTTP 404 (closed or expired) responses
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial regression suite for MCP session ownership binding.
 *   - 2026-12-24: Migrated from deprecated SSEServerTransport to StreamableHTTPServerTransport (/api/mcp).
 *
 * AI AGENT NOTES:
 *   - Uses ephemeral 127.0.0.1:0 Express server; no external network or Firebase credentials required.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createCapewiseMcpServer } from '../src/mcp/capewiseMcpServer.ts';
import {
  type McpSseSessionRecord,
  DEFAULT_MCP_SSE_SESSION_TTL_MS,
  MCP_SESSION_FORBIDDEN_BODY,
  extractMcpCallerPrincipal,
  isMcpSessionOwner,
  isMcpSessionExpired,
} from '../src/server/mcpSessionOwnership.ts';
import {
  buildMcpQuotaExceededRpcError,
  checkAndIncrementTenantMcpQuota,
  countMcpToolCalls,
  extractRpcRequestId,
  getUtcMonthKey,
  resolveMcpQuotaSubject,
  type McpQuotaServiceDeps,
} from '../src/server/mcpQuotaService.ts';

// ---------------------------------------------------------------------------
// 1. Unit tests for src/server/mcpSessionOwnership.ts
// ---------------------------------------------------------------------------
describe('mcpSessionOwnership unit checks', () => {
  test('extractMcpCallerPrincipal classifies Bearer and API-key callers accurately', () => {
    const bearer = extractMcpCallerPrincipal(
      { uid: 'user-a-admin', tenantId: 'tenant-alpha' },
      'tenant-alpha'
    );
    assert.deepEqual(bearer, {
      authMode: 'bearer',
      ownerUid: 'user-a-admin',
      tenantId: 'tenant-alpha',
    });

    // If identity resolution fails (resolvedTenantId = null), decoded.uid is still bound
    const bearerFallback = extractMcpCallerPrincipal({ uid: 'user-a-admin' }, null);
    assert.deepEqual(bearerFallback, {
      authMode: 'bearer',
      ownerUid: 'user-a-admin',
      tenantId: null,
    });

    const apiKey = extractMcpCallerPrincipal(undefined);
    assert.deepEqual(apiKey, {
      authMode: 'api_key',
      ownerUid: null,
      tenantId: null,
    });

    const tenantApiKey = extractMcpCallerPrincipal(
      { uid: 'apikey:key-alpha-1', tenantId: 'tenant-alpha', role: 'api_key' },
      'tenant-alpha'
    );
    assert.deepEqual(tenantApiKey, {
      authMode: 'api_key',
      ownerUid: 'apikey:key-alpha-1',
      tenantId: 'tenant-alpha',
    });
  });

  test('isMcpSessionOwner enforces strict principal, tenant, and auth-mode boundaries', () => {
    const bearerSession = {
      authMode: 'bearer' as const,
      ownerUid: 'user-a-admin',
      tenantId: 'tenant-alpha',
    };

    // Same user & tenant -> allowed
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-alpha',
      }),
      true
    );

    // Same user when token lacks tenantId claim -> allowed
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: null,
      }),
      true
    );

    // Different user -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-b-other',
        tenantId: 'tenant-beta',
      }),
      false
    );

    // Same user but conflicting tenantId -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-beta',
      }),
      false
    );

    // API-key caller posting to Bearer session -> rejected
    assert.equal(
      isMcpSessionOwner(bearerSession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
      }),
      false
    );

    // Missing UID on Bearer session or caller -> fail closed (never match null === null)
    assert.equal(
      isMcpSessionOwner(
        { authMode: 'bearer', ownerUid: null, tenantId: null },
        { authMode: 'bearer', ownerUid: null, tenantId: null }
      ),
      false
    );

    // API-key session -> allows API-key caller, rejects Bearer caller
    const apiKeySession = {
      authMode: 'api_key' as const,
      ownerUid: null,
      tenantId: null,
    };
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
      }),
      true
    );
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'bearer',
        ownerUid: 'user-a-admin',
        tenantId: 'tenant-alpha',
      }),
      false
    );

    // Tenant API-key session -> strict same-key & same-tenant isolation
    const tenantApiKeySession = {
      authMode: 'api_key' as const,
      ownerUid: 'apikey:key-alpha-1',
      tenantId: 'tenant-alpha',
    };
    assert.equal(
      isMcpSessionOwner(tenantApiKeySession, {
        authMode: 'api_key',
        ownerUid: 'apikey:key-alpha-1',
        tenantId: 'tenant-alpha',
      }),
      true
    );
    // Different tenant key -> rejected
    assert.equal(
      isMcpSessionOwner(tenantApiKeySession, {
        authMode: 'api_key',
        ownerUid: 'apikey:key-beta-1',
        tenantId: 'tenant-beta',
      }),
      false
    );
    // Different key in same tenant -> rejected
    assert.equal(
      isMcpSessionOwner(tenantApiKeySession, {
        authMode: 'api_key',
        ownerUid: 'apikey:key-alpha-2',
        tenantId: 'tenant-alpha',
      }),
      false
    );
    // Legacy shared service key cannot hijack tenant API-key session (and vice versa)
    assert.equal(
      isMcpSessionOwner(tenantApiKeySession, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
      }),
      false
    );
    assert.equal(
      isMcpSessionOwner(apiKeySession, {
        authMode: 'api_key',
        ownerUid: 'apikey:key-alpha-1',
        tenantId: 'tenant-alpha',
      }),
      false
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
// 2. Streamable HTTP integration tests mirroring server.ts /api/mcp handlers
// ---------------------------------------------------------------------------
interface TestUser {
  uid: string;
  tenantId: string | null;
  role: string;
  isSuperAdmin: boolean;
}

const TEST_TOKENS: Record<string, TestUser> = {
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
  'token-tenantless': {
    uid: 'user-solo-free',
    tenantId: null,
    role: 'standard_user',
    isSuperAdmin: false,
  },
};

const TEST_API_KEY = 'test-mcp-api-key';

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

function createTestMcpApp(opts: { failIdentityResolution?: boolean; quotaDeps?: McpQuotaServiceDeps } = {}) {
  const app = express();
  app.use(express.json());

  const mcpTransports = new Map<string, McpSseSessionRecord<StreamableHTTPServerTransport>>();

  const extractSessionId = (req: express.Request): string | undefined => {
    const raw = req.headers['mcp-session-id'];
    if (typeof raw === 'string') {
      const trimmed = raw.trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    if (Array.isArray(raw) && typeof raw[0] === 'string') {
      const trimmed = raw[0].trim();
      return trimmed.length > 0 ? trimmed : undefined;
    }
    return undefined;
  };

  const extractApiKeyHeader = (req: express.Request): string | undefined => {
    const raw = req.headers?.['x-capewise-api-key'];
    if (typeof raw !== 'string') return undefined;
    const trimmed = raw.trim();
    return trimmed.length > 0 ? trimmed : undefined;
  };

  const timingSafeSecretEquals = (provided: string | undefined, expected: string | undefined): boolean => {
    if (!provided || !expected) return false;
    const providedBuf = Buffer.from(provided, 'utf8');
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (providedBuf.length !== expectedBuf.length) {
      crypto.timingSafeEqual(expectedBuf, expectedBuf);
      return false;
    }
    return crypto.timingSafeEqual(providedBuf, expectedBuf);
  };

  const authenticateMcp = async (
    req: express.Request,
    res: express.Response
  ): Promise<{ authed: boolean; decoded?: TestUser }> => {
    const apiKey = extractApiKeyHeader(req);
    const authHeader = req.headers.authorization;

    if (timingSafeSecretEquals(apiKey, TEST_API_KEY)) {
      return { authed: true };
    }

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const decoded = TEST_TOKENS[token];
      if (decoded) {
        return { authed: true, decoded };
      }
      res.status(401).json({ error: 'Invalid or expired Firebase Auth token', code: 'UNAUTHORIZED_MCP' });
      return { authed: false };
    }

    res.status(401).json({
      error: 'Unauthorized: Valid X-CapeWise-API-Key or Bearer token required for MCP access',
      code: 'UNAUTHORIZED_MCP',
    });
    return { authed: false };
  };

  app.post('/api/mcp', async (req, res) => {
    const result = await authenticateMcp(req, res);
    if (!result.authed) return;

    const sessionId = extractSessionId(req);

    if (sessionId) {
      const session = mcpTransports.get(sessionId);
      if (!session || isMcpSessionExpired(session)) {
        if (session) {
          mcpTransports.delete(sessionId);
          void session.transport.close().catch(() => {});
        }
        return res.status(404).json({ error: `MCP session '${sessionId}' not found or has expired.` });
      }

      const caller = extractMcpCallerPrincipal(result.decoded);
      if (!isMcpSessionOwner(session, caller)) {
        return res.status(403).json(MCP_SESSION_FORBIDDEN_BODY);
      }

      if (opts.quotaDeps) {
        const toolCallCount = countMcpToolCalls(req.body);
        if (toolCallCount > 0) {
          const subject = resolveMcpQuotaSubject(session, null);
          if (subject.kind === 'forbidden') {
            return res.status(403).json({
              jsonrpc: '2.0',
              error: { code: -32000, message: 'Forbidden: Unable to resolve metered MCP caller principal' },
              id: extractRpcRequestId(req.body),
            });
          }
          if (subject.kind === 'metered') {
            try {
              const quotaCheck = await checkAndIncrementTenantMcpQuota(subject.subjectId, opts.quotaDeps, {
                isSuperAdmin: Boolean(result.decoded?.isSuperAdmin),
                callCount: toolCallCount,
              });
              if (!quotaCheck.allowed) {
                return res
                  .status(429)
                  .json(buildMcpQuotaExceededRpcError(quotaCheck.status, extractRpcRequestId(req.body)));
              }
            } catch {
              return res.status(503).json({
                jsonrpc: '2.0',
                error: { code: -32000, message: 'Service Unavailable: Unable to verify tenant MCP quota' },
                id: extractRpcRequestId(req.body),
              });
            }
          }
        }
      }

      await session.transport.handleRequest(req, res, req.body);
      return;
    }

    if (!isInitializeRequest(req.body)) {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: No valid session ID provided' },
        id: null,
      });
    }

    const initialPrincipal = extractMcpCallerPrincipal(result.decoded);
    if (initialPrincipal.authMode === 'bearer' && !initialPrincipal.ownerUid) {
      res.status(401).json({ error: 'Invalid Firebase Auth token: missing uid', code: 'UNAUTHORIZED_MCP' });
      return;
    }

    const generatedSessionId = crypto.randomUUID();
    let transport: StreamableHTTPServerTransport | null = null;
    try {
      let actorContext: any = null;
      if (result.decoded) {
        try {
          if (opts.failIdentityResolution) {
            throw new Error('Simulated identity resolution failure');
          }
          actorContext = {
            userId: result.decoded.uid,
            tenantId: result.decoded.tenantId,
            role: result.decoded.role,
            isSuperAdmin: result.decoded.isSuperAdmin,
            sessionId: generatedSessionId,
          };
        } catch {
          actorContext = null;
        }
      }

      const ownerPrincipal = extractMcpCallerPrincipal(result.decoded, actorContext?.tenantId ?? null);

      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => generatedSessionId,
        onsessioninitialized: (sid) => {
          const now = Date.now();
          if (transport) {
            mcpTransports.set(sid, {
              transport,
              authMode: ownerPrincipal.authMode,
              ownerUid: ownerPrincipal.ownerUid,
              tenantId: ownerPrincipal.tenantId,
              createdAt: now,
              expiresAt: now + DEFAULT_MCP_SSE_SESSION_TTL_MS,
            });
          }
        },
        onsessionclosed: (sid) => {
          mcpTransports.delete(sid);
        },
      });

      const currentTransport = transport;
      currentTransport.onclose = () => {
        if (currentTransport.sessionId) {
          mcpTransports.delete(currentTransport.sessionId);
        }
      };

      const mcpServer = createCapewiseMcpServer(actorContext);
      await mcpServer.connect(currentTransport);
      await currentTransport.handleRequest(req, res, req.body);
    } catch {
      if (transport?.sessionId) {
        mcpTransports.delete(transport.sessionId);
      }
      if (transport) {
        void transport.close().catch(() => {});
      }
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to initialize MCP session' });
      }
    }
  });

  const handleMcpSessionRequest = async (req: express.Request, res: express.Response) => {
    const result = await authenticateMcp(req, res);
    if (!result.authed) return;

    const sessionId = extractSessionId(req);
    if (!sessionId) {
      return res.status(400).json({
        jsonrpc: '2.0',
        error: { code: -32000, message: 'Bad Request: Missing mcp-session-id header' },
        id: null,
      });
    }

    const session = mcpTransports.get(sessionId);
    if (!session || isMcpSessionExpired(session)) {
      if (session) {
        mcpTransports.delete(sessionId);
        void session.transport.close().catch(() => {});
      }
      return res.status(404).json({ error: `MCP session '${sessionId}' not found or has expired.` });
    }

    const caller = extractMcpCallerPrincipal(result.decoded);
    if (!isMcpSessionOwner(session, caller)) {
      return res.status(403).json(MCP_SESSION_FORBIDDEN_BODY);
    }

    await session.transport.handleRequest(req, res);
  };

  app.get('/api/mcp', handleMcpSessionRequest);
  app.delete('/api/mcp', handleMcpSessionRequest);

  return { app, mcpTransports };
}

async function startEphemeralServer(app: express.Express): Promise<{ server: http.Server; baseUrl: string }> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('MCP Streamable HTTP session ownership integration', () => {
  test('User B and API-key callers receive HTTP 403 on User A session while User A succeeds and can terminate', async () => {
    const { app, mcpTransports } = createTestMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      // 1. User A initializes session via POST /api/mcp -> captures mcp-session-id
      const { sessionId, responseText } = await initializeMcpSession(baseUrl, {
        authorization: 'Bearer token-user-a',
      });
      assert.match(responseText, /"id":1/, 'User A should receive initialize response');

      // 2. User B POSTs to User A's session -> must be 403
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

      // 4. API-key caller accessing User A's Bearer-owned session -> must be 403 on POST/GET/DELETE
      const apiKeyPostRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-capewise-api-key': TEST_API_KEY,
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(apiKeyPostRes.status, 403);
      assert.deepEqual(await apiKeyPostRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      const apiKeyDeleteRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'DELETE',
        headers: {
          'x-capewise-api-key': TEST_API_KEY,
          'mcp-session-id': sessionId,
        },
      });
      assert.equal(apiKeyDeleteRes.status, 403);
      assert.deepEqual(await apiKeyDeleteRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      // 5. User A calls tool on User A's own session -> must succeed (200) and carry User A actorContext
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
  });

  test('Expired session is rejected with HTTP 404 and evicted from mcpTransports', async () => {
    const { app, mcpTransports } = createTestMcpApp();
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

  test('API-key session allows API-key requests and rejects Bearer requests with HTTP 403', async () => {
    const { app, mcpTransports } = createTestMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      const { sessionId } = await initializeMcpSession(baseUrl, {
        'x-capewise-api-key': TEST_API_KEY,
      });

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

      // API-key caller posting to API-key session -> 200
      const apiKeyRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          'x-capewise-api-key': TEST_API_KEY,
          'mcp-session-id': sessionId,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(apiKeyRes.status, 200);
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Query-string ?apiKey= is rejected with HTTP 401 UNAUTHORIZED_MCP while X-CapeWise-API-Key header succeeds', async () => {
    const { app, mcpTransports } = createTestMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      // POST /api/mcp?apiKey=<valid> -> must be 401 UNAUTHORIZED_MCP
      const queryPostRes = await fetch(`${baseUrl}/api/mcp?apiKey=${encodeURIComponent(TEST_API_KEY)}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
        },
        body: JSON.stringify(INIT_PAYLOAD),
      });
      assert.equal(queryPostRes.status, 401);
      assert.equal((await queryPostRes.json()).code, 'UNAUTHORIZED_MCP');

      // GET and DELETE /api/mcp?apiKey=<valid> -> must be 401 UNAUTHORIZED_MCP
      for (const method of ['GET', 'DELETE'] as const) {
        const querySessionRes = await fetch(`${baseUrl}/api/mcp?apiKey=${encodeURIComponent(TEST_API_KEY)}`, {
          method,
        });
        assert.equal(querySessionRes.status, 401, `${method} /api/mcp?apiKey= must be rejected with 401`);
        assert.equal((await querySessionRes.json()).code, 'UNAUTHORIZED_MCP');
      }

      // Mismatched-length X-CapeWise-API-Key header -> must be 401 UNAUTHORIZED_MCP (no RangeError)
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

      // Valid X-CapeWise-API-Key header -> succeeds with 200 and session ID
      const { sessionId } = await initializeMcpSession(baseUrl, {
        'x-capewise-api-key': TEST_API_KEY,
      });
      assert.ok(sessionId.length > 0);
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Bearer session remains bound to ownerUid even when resolveRequesterIdentity fails', async () => {
    const { app, mcpTransports } = createTestMcpApp({ failIdentityResolution: true });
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
          'x-capewise-api-key': TEST_API_KEY,
          'mcp-session-id': sessionId,
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(apiKeyRes.status, 403);

      // User A can still POST to their own session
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

  test('Batch tools/call at 99/100 returns 429, tenantless Bearer is metered, and quota read errors return 503', async () => {
    const fixedNow = new Date('2026-12-30T12:00:00.000Z');
    const month = getUtcMonthKey(fixedNow);
    const quotaDocs = new Map<string, Record<string, unknown>>([
      ['tenant-alpha/system_internal/quotaUsage', { mcpCalls: { [month]: 99 } }],
    ]);
    let failQuotaRead = false;
    let txTail: Promise<unknown> = Promise.resolve();

    const applyPatch = (prev: Record<string, unknown>, patch: Record<string, unknown>): Record<string, unknown> => {
      const next = { ...prev };
      for (const [k, v] of Object.entries(patch)) {
        if (v && typeof v === 'object' && !Array.isArray(v) && '__inc' in (v as Record<string, unknown>)) {
          const prevNum = typeof next[k] === 'number' ? (next[k] as number) : 0;
          next[k] = prevNum + Number((v as Record<string, unknown>).__inc);
        } else if (v && typeof v === 'object' && !Array.isArray(v)) {
          next[k] = applyPatch(
            next[k] && typeof next[k] === 'object' ? (next[k] as Record<string, unknown>) : {},
            v as Record<string, unknown>,
          );
        } else {
          next[k] = v;
        }
      }
      return next;
    };

    const fakeDb = {
      async runTransaction<T>(fn: (tx: any) => Promise<T>): Promise<T> {
        const exec = async () => {
          const writes: Array<() => Promise<void>> = [];
          const tx = {
            get: (ref: { get: () => Promise<any> }) => ref.get(),
            set: (ref: { set: (p: Record<string, unknown>) => Promise<void> }, p: Record<string, unknown>) => {
              writes.push(() => ref.set(p));
              return tx;
            },
          };
          const out = await fn(tx);
          for (const w of writes) await w();
          return out;
        };
        const next = txTail.then(exec, exec);
        txTail = next.catch(() => {});
        return next;
      },
      collection(name: string) {
        if (name === 'subscriptions') {
          return {
            doc: () => ({
              async get() {
                return { exists: false, data: () => undefined };
              },
            }),
          };
        }
        return {
          doc(tenantId: string) {
            return {
              collection(sub: string) {
                return {
                  doc(docId: string) {
                    const key = `${tenantId}/${sub}/${docId}`;
                    return {
                      async get() {
                        if (failQuotaRead) throw new Error('14 UNAVAILABLE');
                        const d = quotaDocs.get(key);
                        return { exists: Boolean(d), data: () => (d ? { ...d } : undefined) };
                      },
                      async set(payload: Record<string, unknown>) {
                        const prev = quotaDocs.get(key) ?? {};
                        quotaDocs.set(key, applyPatch(prev, payload));
                      },
                    };
                  },
                };
              },
            };
          },
        };
      },
    };

    const quotaDeps: McpQuotaServiceDeps = {
      getDb: () => fakeDb,
      increment: (n: number) => ({ __inc: n }),
      now: () => fixedNow,
      captureException: (() => 'evt-test') as any,
    };

    const { app, mcpTransports } = createTestMcpApp({ quotaDeps });
    const { server, baseUrl } = await startEphemeralServer(app);

    try {
      // 1. Batch of 5 tools/call at 99/100 quota must return HTTP 429 without incrementing
      const { sessionId: alphaSession } = await initializeMcpSession(baseUrl, {
        authorization: 'Bearer token-user-a',
      });
      const batchPayload = Array.from({ length: 5 }, (_, idx) => ({
        jsonrpc: '2.0',
        id: 100 + idx,
        method: 'tools/call',
        params: {
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: 'SR1', parcelAreaM2: 500 },
        },
      }));
      const batchRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': alphaSession,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(batchPayload),
      });
      assert.equal(batchRes.status, 429);
      const batchJson = (await batchRes.json()) as { error: { code: number; data: { remaining: number } } };
      assert.equal(batchJson.error.code, -32029);
      assert.equal(batchJson.error.data.remaining, 1);
      assert.equal(
        (quotaDocs.get('tenant-alpha/system_internal/quotaUsage') as { mcpCalls: Record<string, number> }).mcpCalls[month],
        99,
      );

      // 2. Tenantless Bearer caller must be metered against user:<uid> (not 0 quota writes)
      const { sessionId: soloSession } = await initializeMcpSession(baseUrl, {
        authorization: 'Bearer token-tenantless',
      });
      const soloRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-tenantless',
          'mcp-session-id': soloSession,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(soloRes.status, 200);
      const soloQuota = quotaDocs.get('user:user-solo-free/system_internal/quotaUsage') as
        | { mcpCalls: Record<string, number> }
        | undefined;
      assert.equal(soloQuota?.mcpCalls?.[month], 1);

      // 3. Quota read failure must return HTTP 503 fail-closed (not 200)
      failQuotaRead = true;
      const failRes = await fetch(`${baseUrl}/api/mcp`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json, text/event-stream',
          authorization: 'Bearer token-user-a',
          'mcp-session-id': alphaSession,
          'mcp-protocol-version': '2025-03-26',
        },
        body: JSON.stringify(TOOL_CALL_PAYLOAD),
      });
      assert.equal(failRes.status, 503);
      const failJson = (await failRes.json()) as { error: { code: number } };
      assert.equal(failJson.error.code, -32000);
    } finally {
      for (const rec of mcpTransports.values()) {
        await rec.transport.close().catch(() => {});
      }
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Static contract assertions verifying server.ts wires the ownership guard
// ---------------------------------------------------------------------------
test('server.ts binds MCP Streamable HTTP sessions to their opening caller and enforces 403/404 on /api/mcp', () => {
  const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.match(
    serverContent,
    /new Map<string,\s*McpSseSessionRecord<StreamableHTTPServerTransport>>\(\)/,
    'mcpTransports must store McpSseSessionRecord<StreamableHTTPServerTransport> rather than bare StreamableHTTPServerTransport'
  );

  assert.match(
    serverContent,
    /extractMcpCallerPrincipal\(result\.decoded,\s*actorContext\?\.tenantId\s*\?\?\s*null\)/,
    'POST /api/mcp initialization must bind ownerPrincipal from result.decoded and actorContext?.tenantId'
  );

  assert.match(
    serverContent,
    /if\s*\(!isMcpSessionOwner\(session,\s*caller\)\)\s*\{\s*return res\.status\(403\)\.json\(MCP_SESSION_FORBIDDEN_BODY\);/s,
    '/api/mcp handlers must reject non-owners with HTTP 403 and MCP_SESSION_FORBIDDEN_BODY'
  );

  assert.match(
    serverContent,
    /isMcpSessionExpired\(session\)/,
    '/api/mcp handlers must enforce session TTL expiration'
  );

  assert.match(
    serverContent,
    /verifyTenantApiKey\(candidateTenantKey,\s*\{\s*getDb\s*\}\)/,
    'authenticateMcp must verify tenant cw_live_* keys via verifyTenantApiKey'
  );

  assert.match(
    serverContent,
    /userId:\s*`apikey:\$\{result\.tenantApiKey\.keyId\}`[\s\S]*?tenantId:\s*result\.tenantApiKey\.tenantId[\s\S]*?role:\s*'api_key'[\s\S]*?isSuperAdmin:\s*false/,
    'POST /api/mcp must bind tenant API key actorContext strictly to apikey:<keyId>, verified tenantId, role api_key, and isSuperAdmin false'
  );

  assert.match(
    serverContent,
    /const\s+toolCallCount\s*=\s*countMcpToolCalls\(req\.body\)/,
    'POST /api/mcp must count every tools/call item in single and batched JSON-RPC payloads'
  );

  assert.match(
    serverContent,
    /resolveMcpQuotaSubject\(session,\s*result\.tenantApiKey\?\.tenantId\s*\?\?\s*null\)/,
    'POST /api/mcp must resolve metered quota subjects for tenant and tenantless Bearer callers'
  );

  assert.match(
    serverContent,
    /err\s+instanceof\s+McpQuotaUnavailableError/,
    'POST /api/mcp session initialization must fail closed with HTTP 503 on McpQuotaUnavailableError'
  );
});
