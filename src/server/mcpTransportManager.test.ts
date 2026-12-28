/**
 * ============================================================
 * FILE: src/server/mcpTransportManager.test.ts
 * PURPOSE:
 *   Unit and integration tests for `src/server/mcpTransportManager.ts`
 *   verifying DNS rebinding protection (`enableDnsRebindingProtection`,
 *   `allowedHosts`, `allowedOrigins`), global and per-principal session caps
 *   (HTTP 429), `.unref()` periodic TTL pruning, and graceful `closeAll()`
 *   shutdown with open SSE streams.
 *
 * RESPONSIBILITIES:
 *   - Verify `buildTransportOptions` in production and non-production modes
 *   - Verify `StreamableHTTPServerTransport` rejects forged `Host` and
 *     disallowed `Origin` headers with HTTP 403 while allowing non-browser
 *     clients omitting `Origin` with a valid `Host`
 *   - Verify global and per-principal session caps return HTTP 429 after
 *     pruning expired entries
 *   - Verify periodic `.unref()` interval prunes expired sessions without
 *     incoming traffic
 *   - Verify `closeAll()` clears the interval, closes active transports,
 *     bounds stuck `close()` calls with a timeout, and lets `http.Server.close()`
 *     complete even while an SSE stream is open
 *   - Verify `server.ts` awaits `activeMcpTransportManager.closeAll()` in
 *     `onShutdown` before `activeHttpServer.close()`
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test regression suite for the MCP transport lifecycle module.
 *
 * KEY ELEMENTS:
 *   - Production vs non-production DNS rebinding allowlist checks
 *   - Live StreamableHTTPServerTransport Host/Origin enforcement tests
 *   - Global/per-principal session cap & TTL timer tests
 *   - Graceful shutdown with live GET /api/mcp SSE stream test
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:path, node:crypto
 *   - express, @modelcontextprotocol/sdk/server/streamableHttp.js
 *   - ./mcpTransportManager.ts, ./corsConfig.ts, ../mcp/capewiseMcpServer.ts
 *
 * DATA FLOW:
 *   Input:  Synthetic transport configs, mock/live transports, and loopback HTTP requests
 *   Output: Verified transport options, 403/429 responses, pruned state, and clean server close
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite for `src/server/mcpTransportManager.ts`.
 *
 * AI AGENT NOTES:
 *   - Always call `manager.closeAll()` in `finally` blocks so intervals never leak.
 *   - Keep tests deterministic and offline (ephemeral 127.0.0.1:0 only).
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import express from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { createCapewiseMcpServer } from '../mcp/capewiseMcpServer.ts';
import { PRODUCTION_CORS_ORIGINS } from './corsConfig.ts';
import {
  MCP_SESSION_LIMIT_EXCEEDED_CODE,
  PRODUCTION_API_HOSTS,
  buildMcpTransportOptions,
  createMcpTransportManager,
  type McpClosableTransport,
} from './mcpTransportManager.ts';

const INIT_PAYLOAD = {
  jsonrpc: '2.0',
  id: 1,
  method: 'initialize',
  params: {
    protocolVersion: '2025-03-26',
    capabilities: {},
    clientInfo: { name: 'mcp-manager-test', version: '1.0.0' },
  },
};

function createFakeTransport(): McpClosableTransport & { closed: boolean; closeCalls: number } {
  const fake = {
    closed: false,
    closeCalls: 0,
    async close() {
      fake.closed = true;
      fake.closeCalls += 1;
    },
  };
  return fake;
}

describe('buildMcpTransportOptions DNS rebinding configuration', () => {
  test('production mode enables DNS rebinding protection with exact production hosts/origins and excludes loopback', () => {
    const options = buildMcpTransportOptions({
      nodeEnv: 'production',
      port: 3000,
      corsOriginsEnv: 'https://preview.capewise.co.za, *, ',
      websiteHostname: 'capewise-prod-api.azurewebsites.net',
      apiBaseUrl: 'https://api.capewise.co.za/v1',
      allowedHostsEnv: 'mcp.capewise.co.za, *, invalid host',
    });

    assert.equal(options.enableDnsRebindingProtection, true);
    assert.ok(Array.isArray(options.allowedHosts));
    assert.ok(Array.isArray(options.allowedOrigins));

    const allowedHosts = new Set(options.allowedHosts);
    const allowedOrigins = new Set(options.allowedOrigins);

    // Production hosts present
    for (const host of PRODUCTION_API_HOSTS) {
      assert.ok(allowedHosts.has(host));
    }
    assert.ok(allowedHosts.has('capewise-prod-api.azurewebsites.net'));
    assert.ok(allowedHosts.has('api.capewise.co.za'));
    assert.ok(allowedHosts.has('mcp.capewise.co.za'));

    // Wildcards and loopback hosts excluded in production
    assert.equal(allowedHosts.has('*'), false);
    assert.equal(allowedHosts.has('localhost:3000'), false);
    assert.equal(allowedHosts.has('127.0.0.1:3000'), false);

    // Production origins + explicit CORS_ORIGINS present; dev origins & wildcards excluded
    for (const origin of PRODUCTION_CORS_ORIGINS) {
      assert.ok(allowedOrigins.has(origin));
    }
    assert.ok(allowedOrigins.has('https://preview.capewise.co.za'));
    assert.equal(allowedOrigins.has('*'), false);
    assert.equal(allowedOrigins.has('http://localhost:3000'), false);
  });

  test('non-production mode enables DNS rebinding protection and includes loopback dev hosts/origins', () => {
    const options = buildMcpTransportOptions({
      nodeEnv: 'development',
      port: 3456,
    });

    assert.equal(options.enableDnsRebindingProtection, true);
    assert.ok(Array.isArray(options.allowedHosts));
    assert.ok(Array.isArray(options.allowedOrigins));

    const allowedHosts = new Set(options.allowedHosts);
    const allowedOrigins = new Set(options.allowedOrigins);

    assert.ok(allowedHosts.has('localhost:3456'));
    assert.ok(allowedHosts.has('127.0.0.1:3456'));
    assert.ok(allowedHosts.has('[::1]:3456'));
    assert.ok(allowedHosts.has('localhost:3000'));
    assert.ok(allowedOrigins.has('http://localhost:3456'));
    assert.ok(allowedOrigins.has('http://127.0.0.1:3456'));
    assert.ok(allowedOrigins.has(PRODUCTION_CORS_ORIGINS[0]));
  });
});

describe('StreamableHTTPServerTransport live DNS rebinding enforcement', () => {
  test('rejects forged Host and disallowed Origin with HTTP 403 while allowing valid Host without Origin', async () => {
    const app = express();
    app.use(express.json());

    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = server.address() as AddressInfo;

    const manager = createMcpTransportManager<StreamableHTTPServerTransport>({
      nodeEnv: 'development',
      port,
      pruneIntervalMs: 60_000,
    });

    app.post('/api/mcp', async (req, res) => {
      if (!isInitializeRequest(req.body)) {
        return res.status(400).json({ error: 'Expected initialize' });
      }
      const sid = crypto.randomUUID();
      const transport = new StreamableHTTPServerTransport(
        manager.buildTransportOptions({
          sessionIdGenerator: () => sid,
          onsessioninitialized: (initializedId) => {
            manager.registerSession(initializedId, transport, {
              authMode: 'api_key',
              ownerUid: null,
              tenantId: null,
            });
          },
          onsessionclosed: (closedId) => {
            manager.deleteSession(closedId);
          },
        }),
      );
      const mcpServer = createCapewiseMcpServer(null);
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    const sendRawPost = (headers: Record<string, string>) =>
      new Promise<{ statusCode: number; body: string }>((resolve, reject) => {
        const payload = JSON.stringify(INIT_PAYLOAD);
        const req = http.request(
          {
            hostname: '127.0.0.1',
            port,
            path: '/api/mcp',
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              accept: 'application/json, text/event-stream',
              'content-length': Buffer.byteLength(payload),
              ...headers,
            },
          },
          (res) => {
            let body = '';
            res.setEncoding('utf8');
            res.on('data', (chunk) => {
              body += chunk;
            });
            res.on('end', () => resolve({ statusCode: res.statusCode ?? 0, body }));
          },
        );
        req.on('error', reject);
        req.write(payload);
        req.end();
      });

    try {
      // 1. Forged Host header -> 403 from StreamableHTTPServerTransport
      const forgedHost = await sendRawPost({ host: 'evil.rebind.example:3000' });
      assert.equal(forgedHost.statusCode, 403);
      assert.match(forgedHost.body, /Invalid Host header/);

      // 2. Valid Host + disallowed Origin -> 403 from StreamableHTTPServerTransport
      const badOrigin = await sendRawPost({
        host: `127.0.0.1:${port}`,
        origin: 'https://evil.example',
      });
      assert.equal(badOrigin.statusCode, 403);
      assert.match(badOrigin.body, /Invalid Origin header/);

      // 3. Valid Host + omitted Origin (non-browser MCP client) -> 200
      const nonBrowser = await sendRawPost({ host: `127.0.0.1:${port}` });
      assert.equal(nonBrowser.statusCode, 200);

      // 4. Valid Host + allowed Origin -> 200
      const allowedBrowser = await sendRawPost({
        host: `127.0.0.1:${port}`,
        origin: `http://127.0.0.1:${port}`,
      });
      assert.equal(allowedBrowser.statusCode, 200);
    } finally {
      await manager.closeAll();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('createMcpTransportManager session caps and periodic TTL pruning', () => {
  test('enforces global and per-principal session caps with HTTP 429 after pruning expired entries', async () => {
    const manager = createMcpTransportManager<ReturnType<typeof createFakeTransport>>({
      nodeEnv: 'development',
      port: 3000,
      maxSessions: 3,
      maxSessionsPerPrincipal: 2,
      sessionTtlMs: 1000,
      pruneIntervalMs: 60_000,
    });

    try {
      const now = 1_700_000_000_000;
      const userA = { authMode: 'bearer' as const, ownerUid: 'user-a', tenantId: 'tenant-1' };
      const userB = { authMode: 'bearer' as const, ownerUid: 'user-b', tenantId: 'tenant-1' };

      // User A registers 2 sessions (reaches per-principal cap of 2)
      assert.equal(manager.checkSessionCapacity(userA, now).allowed, true);
      const tA1 = createFakeTransport();
      manager.registerSession('s-a1', tA1, userA, now);

      assert.equal(manager.checkSessionCapacity(userA, now).allowed, true);
      const tA2 = createFakeTransport();
      manager.registerSession('s-a2', tA2, userA, now);

      // 3rd session for User A rejected with 429 (principal_cap)
      const capA = manager.checkSessionCapacity(userA, now);
      assert.equal(capA.allowed, false);
      if (!capA.allowed) {
        assert.equal(capA.status, 429);
        assert.equal(capA.reason, 'principal_cap');
        assert.equal(capA.body.code, MCP_SESSION_LIMIT_EXCEEDED_CODE);
      }

      // User B can still register 1 session (reaches global cap of 3)
      assert.equal(manager.checkSessionCapacity(userB, now).allowed, true);
      const tB1 = createFakeTransport();
      manager.registerSession('s-b1', tB1, userB, now);

      // Next session for User B rejected with 429 (global_cap)
      const capGlobal = manager.checkSessionCapacity(userB, now);
      assert.equal(capGlobal.allowed, false);
      if (!capGlobal.allowed) {
        assert.equal(capGlobal.status, 429);
        assert.equal(capGlobal.reason, 'global_cap');
        assert.equal(capGlobal.body.code, MCP_SESSION_LIMIT_EXCEEDED_CODE);
      }

      // Once TTL elapses, checkSessionCapacity prunes expired sessions first and allows initialize
      const afterTtl = now + 1001;
      assert.equal(manager.checkSessionCapacity(userA, afterTtl).allowed, true);
      assert.equal(manager.size, 0);
      assert.equal(tA1.closed, true);
      assert.equal(tA2.closed, true);
      assert.equal(tB1.closed, true);
    } finally {
      await manager.closeAll();
    }
  });

  test('periodic .unref() interval prunes expired sessions without incoming requests', async () => {
    const manager = createMcpTransportManager<ReturnType<typeof createFakeTransport>>({
      nodeEnv: 'development',
      port: 3000,
      sessionTtlMs: 25,
      pruneIntervalMs: 15,
    });

    try {
      assert.equal(manager.isPruneTimerActive, true);
      const transport = createFakeTransport();
      manager.registerSession('s-expiring', transport, {
        authMode: 'api_key',
        ownerUid: null,
        tenantId: null,
      });
      assert.equal(manager.size, 1);

      // Wait for TTL + timer tick without issuing any requests
      await new Promise<void>((resolve) => setTimeout(resolve, 90));

      assert.equal(manager.size, 0);
      assert.equal(manager.hasSession('s-expiring'), false);
      assert.equal(transport.closed, true);
    } finally {
      await manager.closeAll();
      assert.equal(manager.isPruneTimerActive, false);
    }
  });
});

describe('createMcpTransportManager shutdown behavior', () => {
  test('closeAll clears prune interval, closes all active transports, and bounds stuck close() calls', async () => {
    const manager = createMcpTransportManager<McpClosableTransport>({
      nodeEnv: 'development',
      port: 3000,
      pruneIntervalMs: 60_000,
      shutdownCloseTimeoutMs: 50,
    });

    const healthy = createFakeTransport();
    let stuckStarted = false;
    const stuck: McpClosableTransport = {
      close: () =>
        new Promise<void>(() => {
          stuckStarted = true;
          // Intentionally never resolves to simulate a hung socket
        }),
    };

    manager.registerSession('s-healthy', healthy, {
      authMode: 'api_key',
      ownerUid: null,
      tenantId: null,
    });
    manager.registerSession('s-stuck', stuck, {
      authMode: 'api_key',
      ownerUid: null,
      tenantId: null,
    });

    const start = Date.now();
    await manager.closeAll(50);
    const elapsedMs = Date.now() - start;

    assert.equal(manager.isPruneTimerActive, false);
    assert.equal(manager.size, 0);
    assert.equal(healthy.closed, true);
    assert.equal(stuckStarted, true);
    assert.ok(elapsedMs < 1000, `closeAll should be bounded by timeout, took ${elapsedMs}ms`);
  });

  test('onShutdown closes active MCP SSE streams so http.Server.close() finishes cleanly', async () => {
    const app = express();
    app.use(express.json());

    const server = http.createServer(app);
    await new Promise<void>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve());
    });
    const { port } = server.address() as AddressInfo;
    const baseUrl = `http://127.0.0.1:${port}`;

    const manager = createMcpTransportManager<StreamableHTTPServerTransport>({
      nodeEnv: 'development',
      port,
      pruneIntervalMs: 60_000,
    });

    app.post('/api/mcp', async (req, res) => {
      const sid = crypto.randomUUID();
      const transport = new StreamableHTTPServerTransport(
        manager.buildTransportOptions({
          sessionIdGenerator: () => sid,
          onsessioninitialized: (initializedId) => {
            manager.registerSession(initializedId, transport, {
              authMode: 'api_key',
              ownerUid: null,
              tenantId: null,
            });
          },
          onsessionclosed: (closedId) => {
            manager.deleteSession(closedId);
          },
        }),
      );
      const mcpServer = createCapewiseMcpServer(null);
      await mcpServer.connect(transport);
      await transport.handleRequest(req, res, req.body);
    });

    app.get('/api/mcp', async (req, res) => {
      const sid = typeof req.headers['mcp-session-id'] === 'string' ? req.headers['mcp-session-id'] : '';
      const session = manager.getSession(sid);
      if (!session) {
        return res.status(404).json({ error: 'Not found' });
      }
      await session.transport.handleRequest(req, res);
    });

    // 1. Initialize MCP session
    const initRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
      },
      body: JSON.stringify(INIT_PAYLOAD),
    });
    assert.equal(initRes.status, 200);
    const sessionId = initRes.headers.get('mcp-session-id');
    assert.ok(sessionId);
    await initRes.text();

    // 2. Open an active GET /api/mcp SSE stream (keeps connection open until transport closes)
    const sseController = new AbortController();
    const sseRes = await fetch(`${baseUrl}/api/mcp`, {
      method: 'GET',
      headers: {
        accept: 'text/event-stream',
        'mcp-session-id': sessionId,
        'mcp-protocol-version': '2025-03-26',
      },
      signal: sseController.signal,
    });
    assert.equal(sseRes.status, 200);
    assert.equal(manager.size, 1);

    // 3. Run the same shutdown sequence as server.ts onShutdown: closeAll() then server.close()
    const shutdownStart = Date.now();
    await manager.closeAll();
    assert.equal(manager.isPruneTimerActive, false);
    assert.equal(manager.size, 0);

    await new Promise<void>((resolve, reject) => {
      const guard = setTimeout(() => reject(new Error('http.Server.close() hung on open SSE stream')), 2000);
      guard.unref();
      server.close((err) => {
        clearTimeout(guard);
        if (err) reject(err);
        else resolve();
      });
    });

    // Drain/abort client side cleanly
    sseController.abort();
    await sseRes.body?.cancel().catch(() => {});

    const shutdownElapsedMs = Date.now() - shutdownStart;
    assert.ok(shutdownElapsedMs < 2000, `Shutdown should complete promptly, took ${shutdownElapsedMs}ms`);
  });

  test('server.ts awaits activeMcpTransportManager.closeAll() in onShutdown before activeHttpServer.close()', () => {
    const serverContent = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    assert.match(
      serverContent,
      /onShutdown:\s*async\s*\(signal\)\s*=>\s*\{[\s\S]*?await\s+activeMcpTransportManager\.closeAll\(\);[\s\S]*?activeHttpServer\?\.close\(/,
      'server.ts onShutdown must await activeMcpTransportManager.closeAll() before activeHttpServer.close()',
    );
  });
});
