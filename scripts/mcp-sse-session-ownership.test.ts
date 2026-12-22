/**
 * ============================================================
 * FILE: scripts/mcp-sse-session-ownership.test.ts
 * PURPOSE:
 *   Unit, HTTP/SSE integration, and static contract regression tests for
 *   MCP SSE caller-to-session ownership binding (CWE-639 mitigation).
 *
 * RESPONSIBILITIES:
 *   - Verify extractMcpCallerPrincipal, isMcpSessionOwner, and isMcpSessionExpired
 *   - Verify cross-user, cross-tenant, and mismatched-auth-mode POSTs receive HTTP 403
 *     on both POST /api/mcp/messages and POST /api/mcp/message without delivering
 *     messages to the session owner's SSE stream
 *   - Verify same-user Bearer and same-mode API-key flows continue working
 *   - Verify Bearer ownerUid binding still holds if identity resolution fails
 *   - Verify server.ts wires ownership enforcement and session cleanup on close/error
 *
 * ARCHITECTURE ROLE:
 *   Authorization regression gate executed by `npm run test:authz`.
 *
 * KEY ELEMENTS:
 *   - Unit suite for src/server/mcpSessionOwnership.ts
 *   - Live Express + SSEServerTransport integration suite
 *   - Static wiring assertions against server.ts
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http
 *   - express, @modelcontextprotocol/sdk/server/sse.js
 *   - src/server/mcpSessionOwnership.ts, src/mcp/capewiseMcpServer.ts
 *
 * DATA FLOW:
 *   Input: Synthetic Bearer tokens (User A / User B) and API-key requests against local Express SSE server
 *   Output: Verified HTTP 202 (owner) / HTTP 403 (non-owner) / HTTP 404 (closed) responses
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Initial regression suite for MCP SSE session ownership binding.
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
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { createCapewiseMcpServer } from '../src/mcp/capewiseMcpServer.ts';
import {
  type McpSseSessionRecord,
  DEFAULT_MCP_SSE_SESSION_TTL_MS,
  MCP_SESSION_FORBIDDEN_BODY,
  extractMcpCallerPrincipal,
  isMcpSessionOwner,
  isMcpSessionExpired,
} from '../src/server/mcpSessionOwnership.ts';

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
  });

  test('isMcpSessionExpired detects expired sessions by TTL', () => {
    const now = 1_700_000_000_000;
    assert.equal(isMcpSessionExpired({ expiresAt: now + 1000 }, now), false);
    assert.equal(isMcpSessionExpired({ expiresAt: now }, now), false);
    assert.equal(isMcpSessionExpired({ expiresAt: now - 1 }, now), true);
  });
});

// ---------------------------------------------------------------------------
// 2. HTTP/SSE integration tests mirroring server.ts MCP SSE handlers
// ---------------------------------------------------------------------------
interface TestUser {
  uid: string;
  tenantId: string;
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
};

const TEST_API_KEY = 'test-mcp-api-key';

interface SseConnection {
  sessionId: string;
  events: string[];
  close: () => void;
}

function openSseStream(baseUrl: string, headers: Record<string, string>): Promise<SseConnection> {
  return new Promise((resolve, reject) => {
    const url = new URL('/api/mcp/sse', baseUrl);
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path: url.pathname,
        method: 'GET',
        headers,
      },
      (res) => {
        if (res.statusCode !== 200) {
          reject(new Error(`Expected 200 from /api/mcp/sse, got ${res.statusCode}`));
          res.resume();
          return;
        }

        const events: string[] = [];
        let buffer = '';
        let resolved = false;

        res.setEncoding('utf8');
        res.on('data', (chunk: string) => {
          buffer += chunk;
          const parts = buffer.split('\n\n');
          buffer = parts.pop() ?? '';
          for (const frame of parts) {
            events.push(frame);
            if (!resolved && frame.includes('event: endpoint')) {
              const match = frame.match(/sessionId=([^\s]+)/);
              if (match) {
                resolved = true;
                resolve({
                  sessionId: decodeURIComponent(match[1]),
                  events,
                  close: () => {
                    req.destroy();
                    res.destroy();
                  },
                });
              }
            }
          }
        });

        res.on('error', (err) => {
          if (!resolved) reject(err);
        });
      }
    );

    req.on('error', (err) => {
      reject(err);
    });
    req.end();
  });
}

function createTestMcpApp(opts: { failIdentityResolution?: boolean } = {}) {
  const app = express();
  app.use(express.json());

  const mcpSseTransports = new Map<string, McpSseSessionRecord<SSEServerTransport>>();

  const authenticateMcp = async (
    req: express.Request,
    res: express.Response
  ): Promise<{ authed: boolean; decoded?: TestUser }> => {
    const apiKey = (req.headers['x-capewise-api-key'] || req.query.apiKey) as string | undefined;
    const authHeader = req.headers.authorization;

    if (apiKey === TEST_API_KEY) {
      return { authed: true };
    }

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice(7);
      const decoded = TEST_TOKENS[token];
      if (decoded) {
        return { authed: true, decoded };
      }
      res
        .status(401)
        .json({ error: 'Invalid or expired Firebase Auth token', code: 'UNAUTHORIZED_MCP' });
      return { authed: false };
    }

    res.status(401).json({
      error: 'Unauthorized: Valid X-CapeWise-API-Key or Bearer token required for MCP access',
      code: 'UNAUTHORIZED_MCP',
    });
    return { authed: false };
  };

  app.get('/api/mcp/sse', async (req, res) => {
    const result = await authenticateMcp(req, res);
    if (!result.authed) return;

    const initialPrincipal = extractMcpCallerPrincipal(result.decoded);
    if (initialPrincipal.authMode === 'bearer' && !initialPrincipal.ownerUid) {
      res
        .status(401)
        .json({ error: 'Invalid Firebase Auth token: missing uid', code: 'UNAUTHORIZED_MCP' });
      return;
    }

    let sessionId: string | null = null;
    try {
      const transport = new SSEServerTransport('/api/mcp/messages', res);
      sessionId = transport.sessionId;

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
            sessionId,
          };
        } catch {
          actorContext = null;
        }
      }

      const ownerPrincipal = extractMcpCallerPrincipal(
        result.decoded,
        actorContext?.tenantId ?? null
      );
      const now = Date.now();
      mcpSseTransports.set(sessionId, {
        transport,
        authMode: ownerPrincipal.authMode,
        ownerUid: ownerPrincipal.ownerUid,
        tenantId: ownerPrincipal.tenantId,
        createdAt: now,
        expiresAt: now + DEFAULT_MCP_SSE_SESSION_TTL_MS,
      });

      req.on('close', () => {
        if (sessionId) {
          mcpSseTransports.delete(sessionId);
        }
      });

      const mcpServer = createCapewiseMcpServer(actorContext);
      await mcpServer.connect(transport);
    } catch {
      if (sessionId) {
        mcpSseTransports.delete(sessionId);
      }
      if (!res.headersSent) {
        res.status(500).json({ error: 'Failed to initialize MCP SSE connection' });
      }
    }
  });

  const handleMcpPost = async (req: express.Request, res: express.Response) => {
    const result = await authenticateMcp(req, res);
    if (!result.authed) return;

    const sessionId = String(req.query.sessionId ?? '');
    const session = mcpSseTransports.get(sessionId);

    if (!session || isMcpSessionExpired(session)) {
      if (session) {
        mcpSseTransports.delete(sessionId);
      }
      return res
        .status(404)
        .json({ error: `MCP SSE session '${sessionId}' not found or has expired.` });
    }

    const caller = extractMcpCallerPrincipal(result.decoded);
    if (!isMcpSessionOwner(session, caller)) {
      return res.status(403).json(MCP_SESSION_FORBIDDEN_BODY);
    }

    await session.transport.handlePostMessage(req, res, req.body);
  };

  app.post('/api/mcp/messages', handleMcpPost);
  app.post('/api/mcp/message', handleMcpPost);

  return { app, mcpSseTransports };
}

async function startEphemeralServer(
  app: express.Express
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = await new Promise<http.Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const addr = server.address();
  assert.ok(addr && typeof addr !== 'string');
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

describe('MCP SSE session ownership HTTP integration', () => {
  test('User B and API-key callers receive HTTP 403 on User A session while User A succeeds', async () => {
    const { app } = createTestMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);
    let sseA: SseConnection | null = null;

    try {
      // 1. User A opens GET /api/mcp/sse -> captures sessionId
      sseA = await openSseStream(baseUrl, { Authorization: 'Bearer token-user-a' });
      const { sessionId } = sseA;
      assert.ok(sessionId.length > 0, 'User A should receive a sessionId');
      const initialEventCount = sseA.events.length;

      const initPayload = {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'verify-client', version: '1.0.0' },
        },
      };

      const toolCallPayload = {
        jsonrpc: '2.0',
        id: 2,
        method: 'tools/call',
        params: {
          name: 'compute_zoning_envelope',
          arguments: { zoningCode: 'SR1', parcelAreaM2: 500 },
        },
      };

      // 2. User B posts to /api/mcp/messages -> must be 403
      const userBMessagesRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-b',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(userBMessagesRes.status, 403);
      assert.deepEqual(await userBMessagesRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      // 3. User B posts to legacy alias /api/mcp/message -> must be 403
      const userBAliasRes = await fetch(
        `${baseUrl}/api/mcp/message?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-b',
          },
          body: JSON.stringify(toolCallPayload),
        }
      );
      assert.equal(userBAliasRes.status, 403);
      assert.deepEqual(await userBAliasRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      // 4. API-key caller posts to User A's Bearer-owned session -> must be 403 on both routes
      for (const route of ['/api/mcp/messages', '/api/mcp/message']) {
        const apiKeyRes = await fetch(
          `${baseUrl}${route}?sessionId=${encodeURIComponent(sessionId)}`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              'x-capewise-api-key': TEST_API_KEY,
            },
            body: JSON.stringify(initPayload),
          }
        );
        assert.equal(apiKeyRes.status, 403, `API-key POST to ${route} must be rejected with 403`);
        assert.deepEqual(await apiKeyRes.json(), MCP_SESSION_FORBIDDEN_BODY);
      }

      // Give SSE stream a brief tick and confirm NO unauthorized messages were delivered to User A
      await new Promise((r) => setTimeout(r, 50));
      assert.equal(
        sseA.events.length,
        initialEventCount,
        'No messages should be delivered to User A SSE stream from rejected POSTs'
      );

      // 5. User A posts initialize & tools/call to User A's own session -> must succeed (202)
      const userAInitRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-a',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(userAInitRes.status, 202);

      const userAToolRes = await fetch(
        `${baseUrl}/api/mcp/message?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-a',
          },
          body: JSON.stringify(toolCallPayload),
        }
      );
      assert.equal(userAToolRes.status, 202);

      // Wait for SSE response to arrive on User A's stream
      await new Promise((r) => setTimeout(r, 100));
      const allSseData = sseA.events.join('\n');
      assert.match(allSseData, /"id":1/, 'User A should receive initialize response over SSE');
      assert.match(allSseData, /"id":2/, 'User A should receive tool call response over SSE');
      assert.match(allSseData, /user-a-admin/, 'Tool response should carry User A actorContext');

      // 6. Closing User A's SSE stream cleans up the session (subsequent POST -> 404)
      sseA.close();
      sseA = null;
      await new Promise((r) => setTimeout(r, 50));

      const afterCloseRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-a',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(afterCloseRes.status, 404);
    } finally {
      sseA?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('API-key session allows API-key POSTs and rejects Bearer POSTs with HTTP 403', async () => {
    const { app } = createTestMcpApp();
    const { server, baseUrl } = await startEphemeralServer(app);
    let sseApiKey: SseConnection | null = null;

    try {
      sseApiKey = await openSseStream(baseUrl, { 'x-capewise-api-key': TEST_API_KEY });
      const { sessionId } = sseApiKey;

      const initPayload = {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'api-key-client', version: '1.0.0' },
        },
      };

      // Bearer caller posting to API-key session -> 403
      const bearerRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-a',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(bearerRes.status, 403);
      assert.deepEqual(await bearerRes.json(), MCP_SESSION_FORBIDDEN_BODY);

      // API-key caller posting to API-key session -> 202
      const apiKeyRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-capewise-api-key': TEST_API_KEY,
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(apiKeyRes.status, 202);
    } finally {
      sseApiKey?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('Bearer session remains bound to ownerUid even when resolveRequesterIdentity fails', async () => {
    const { app } = createTestMcpApp({ failIdentityResolution: true });
    const { server, baseUrl } = await startEphemeralServer(app);
    let sseA: SseConnection | null = null;

    try {
      sseA = await openSseStream(baseUrl, { Authorization: 'Bearer token-user-a' });
      const { sessionId } = sseA;

      const initPayload = {
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: {
          protocolVersion: '2024-11-05',
          capabilities: {},
          clientInfo: { name: 'fallback-client', version: '1.0.0' },
        },
      };

      // User B must still be rejected with 403
      const userBRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-b',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(userBRes.status, 403);

      // API-key caller must still be rejected with 403
      const apiKeyRes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-capewise-api-key': TEST_API_KEY,
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(apiKeyRes.status, 403);

      // User A can still POST to their own session
      const userARes = await fetch(
        `${baseUrl}/api/mcp/messages?sessionId=${encodeURIComponent(sessionId)}`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: 'Bearer token-user-a',
          },
          body: JSON.stringify(initPayload),
        }
      );
      assert.equal(userARes.status, 202);
    } finally {
      sseA?.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

// ---------------------------------------------------------------------------
// 3. Static contract assertions verifying server.ts wires the ownership guard
// ---------------------------------------------------------------------------
test('server.ts binds MCP SSE sessions to their opening caller and enforces 403 in handleMcpPost', () => {
  const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');

  assert.match(
    serverContent,
    /new Map<string,\s*McpSseSessionRecord<SSEServerTransport>>\(\)/,
    'mcpSseTransports must store McpSseSessionRecord<SSEServerTransport> rather than bare SSEServerTransport'
  );

  assert.match(
    serverContent,
    /extractMcpCallerPrincipal\(result\.decoded,\s*actorContext\?\.tenantId\s*\?\?\s*null\)/,
    'GET /api/mcp/sse must bind ownerPrincipal from result.decoded and actorContext?.tenantId'
  );

  assert.match(
    serverContent,
    /if\s*\(!isMcpSessionOwner\(session,\s*caller\)\)\s*\{\s*return res\.status\(403\)\.json\(MCP_SESSION_FORBIDDEN_BODY\);/s,
    'handleMcpPost must reject non-owners with HTTP 403 and MCP_SESSION_FORBIDDEN_BODY'
  );

  assert.match(
    serverContent,
    /isMcpSessionExpired\(session\)/,
    'handleMcpPost must enforce session TTL expiration'
  );
});
