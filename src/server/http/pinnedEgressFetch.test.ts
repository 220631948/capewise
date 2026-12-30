/**
 * ============================================================
 * FILE: src/server/http/pinnedEgressFetch.test.ts
 * PURPOSE:
 *   Verifies socket-level DNS IP pinning and DNS-rebinding rejection in
 *   `createPinnedEgressFetch`, plus route parity for `POST /api/agent/run`
 *   (HTTP 401 on empty/anonymous UIDs, live `identity.tenantId` precedence
 *   over stale `decodedToken.tenantId`, and disconnect abort propagation to
 *   `ctx.signal` and tool `fetch`).
 *
 * RESPONSIBILITIES:
 *   - Confirm DNS rebinding from public IP to private IP is blocked inside
 *     the `undici` `Agent` custom `lookup` hook before any socket connects.
 *   - Confirm outbound fetches dial the exact IP returned by the lookup hook
 *     while preserving the original hostname in the `Host` header.
 *   - Confirm `POST /api/agent/run` identity, tenant binding, and disconnect
 *     abort semantics and verify `server.ts` wiring parity.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite under `src/server/http/` run by `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - createPinnedEgressFetch DNS rebinding & IP pinning tests
 *   - POST /api/agent/run route parity tests (401, live tenantId, disconnect abort)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:path
 *   - express
 *   - ./pinnedEgressFetch.ts
 *   - ../routes/agentStreamRoutes.ts
 *   - ../../agent-core/index.ts
 *
 * DATA FLOW:
 *   Input: Local loopback HTTP test servers, mock HostResolver, Express app.
 *   Output: Deterministic pass/fail assertions without external network access.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite for pinned egress fetch and /api/agent/run parity.
 *
 * AI AGENT NOTES:
 *   - Uses 127.0.0.1:0 ephemeral servers only; zero external network calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http, { type Server } from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import { createPinnedEgressFetch } from './pinnedEgressFetch.ts';
import {
  createAbortableFetch,
  extractAgentCallerIdentity,
} from '../routes/agentStreamRoutes.ts';
import {
  createToolEgressFetch,
  EgressPolicyError,
  type AgentToolContext,
  type HostResolver,
} from '../../agent-core/index.ts';

function startLocalEchoServer(): Promise<{
  server: Server;
  port: number;
  getHits: () => number;
}> {
  let hits = 0;
  const server = http.createServer((req, res) => {
    hits += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        host: req.headers.host ?? '',
        url: req.url ?? '',
      })
    );
  });

  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      assert.ok(addr && typeof addr !== 'string');
      resolve({ server, port: addr.port, getHits: () => hits });
    });
  });
}

describe('createPinnedEgressFetch (undici Agent lookup IP pinning)', () => {
  it('blocks DNS rebinding from public IP to private IP inside the socket lookup hook', async () => {
    const { server, port, getHits } = await startLocalEchoServer();
    let callCount = 0;
    const rebindingResolver: HostResolver = async () => {
      callCount += 1;
      // 1st call (pre-check in createToolEgressFetch) returns public IP;
      // 2nd call (inside undici Agent lookup hook) rebinds to loopback 127.0.0.1.
      if (callCount === 1) {
        return [{ address: '93.184.216.34', family: 4 }];
      }
      return [{ address: '127.0.0.1', family: 4 }];
    };

    const pinned = createPinnedEgressFetch({ resolveHost: rebindingResolver });
    const guardedFetch = createToolEgressFetch({
      toolName: 'cct_parcels',
      allowedHosts: ['rebind.example.test'],
      baseFetch: pinned.fetch,
      resolveHost: rebindingResolver,
    });

    try {
      await assert.rejects(
        () => guardedFetch(`https://rebind.example.test:${port}/query`),
        (err: unknown) => {
          const cause = (err as { cause?: unknown } | null)?.cause;
          return (
            (err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP') ||
            (cause instanceof EgressPolicyError && cause.code === 'EGRESS_PRIVATE_IP')
          );
        }
      );
      assert.equal(callCount, 2, 'Both pre-check and socket lookup hook must execute');
      assert.equal(getHits(), 0, 'Local server must never receive a socket connection');
    } finally {
      await pinned.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('connects directly to the pinned IP from the lookup hook while preserving the Host header', async () => {
    const { server, port, getHits } = await startLocalEchoServer();
    const lookupHostnames: string[] = [];

    // Use a test-only IP validator override that treats 127.0.0.1 as allowed so we can
    // exercise a real TCP connection against our local echo server without internet access,
    // while still proving undici dials the exact IP returned by lookup and preserves Host.
    const pinned = createPinnedEgressFetch({
      resolveHost: async (hostname) => {
        lookupHostnames.push(hostname);
        return [{ address: '127.0.0.1', family: 4 }];
      },
      isPrivateIp: (address) => address !== '127.0.0.1',
    });

    try {
      const res = await pinned.fetch(`http://pinned-host.example.test:${port}/parcel`);
      assert.equal(res.status, 200);
      const body = (await res.json()) as { host: string; url: string };
      assert.equal(body.host, `pinned-host.example.test:${port}`);
      assert.equal(body.url, '/parcel');
      assert.deepEqual(lookupHostnames, ['pinned-host.example.test']);
      assert.equal(getHits(), 1);
    } finally {
      await pinned.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('blocks private IPv6 NAT64 and expanded IPv4-mapped IPv6 inside the lookup hook', async () => {
    for (const badRecord of [
      { address: '64:ff9b::169.254.169.254', family: 6 },
      { address: '0:0:0:0:0:ffff:127.0.0.1', family: 6 },
      { address: '198.18.0.1', family: 4 },
    ]) {
      const pinned = createPinnedEgressFetch({
        resolveHost: async () => [badRecord],
      });
      try {
        await assert.rejects(
          () => pinned.fetch('http://blocked.example.test/data'),
          (err: unknown) => {
            const cause = (err as { cause?: unknown } | null)?.cause;
            return (
              (err instanceof EgressPolicyError && err.code === 'EGRESS_PRIVATE_IP') ||
              (cause instanceof EgressPolicyError && cause.code === 'EGRESS_PRIVATE_IP')
            );
          }
        );
      } finally {
        await pinned.close();
      }
    }
  });
});

describe('POST /api/agent/run parity (identity, live tenantId, and disconnect abort)', () => {
  function buildAgentRunParityApp(onEngineRun: (ctx: AgentToolContext, toolFetch: typeof fetch) => Promise<unknown>) {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      const mode = req.headers['x-auth-mode'];
      if (mode === 'anonymous') {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: 'anonymous', tenantId: 'stale-tenant' },
          identity: { tenantId: 'live-tenant' },
        };
      } else if (mode === 'empty') {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: '   ', tenantId: 'stale-tenant' },
          identity: { tenantId: 'live-tenant' },
        };
      } else if (mode === 'live-tenant') {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: '  user-42  ', tenantId: 'stale-token-tenant' },
          identity: { tenantId: 'live-claim-tenant' },
        };
      } else if (mode === 'token-fallback') {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: 'user-42', tenantId: 'token-tenant' },
          identity: { tenantId: null },
        };
      }
      next();
    });

    app.post('/api/agent/run', async (req, res) => {
      const caller = extractAgentCallerIdentity(req);
      if (!caller) {
        return res.status(401).json({
          error: 'Authentication required',
          code: 'UNAUTHENTICATED',
        });
      }

      const abortController = new AbortController();
      const onClientClose = () => {
        if (!res.writableEnded && !abortController.signal.aborted) {
          abortController.abort(new Error('Client disconnected'));
        }
      };
      res.on('close', onClientClose);

      try {
        const toolFetch = createAbortableFetch(
          (async (_input, init) => {
            await new Promise<void>((resolve, reject) => {
              const signal = init?.signal;
              if (signal?.aborted) {
                reject(new Error('Aborted'));
                return;
              }
              signal?.addEventListener('abort', () => reject(new Error('Aborted')), { once: true });
              setTimeout(resolve, 5000).unref();
            });
            return new Response('{}', { status: 200 });
          }) as unknown as typeof fetch,
          abortController.signal
        );

        const run = await onEngineRun(
          {
            userId: caller.verifiedUserId,
            tenantId: caller.verifiedTenantId,
            sessionId: 'cli',
            traceId: 'trace-1',
            budgetRemainingCent: 200,
            signal: abortController.signal,
          },
          toolFetch
        );

        if (abortController.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }
        res.json({ run });
      } catch (err) {
        if (abortController.signal.aborted || res.writableEnded || res.headersSent) {
          return;
        }
        const message = err instanceof Error ? err.message : String(err);
        res.status(500).json({ error: 'Agent run failed', code: 'AGENT_RUN_ERROR', message });
      } finally {
        res.off('close', onClientClose);
      }
    });

    return app;
  }

  it('rejects missing, empty, and anonymous UIDs with HTTP 401 before running engine', async () => {
    let engineRuns = 0;
    const app = buildAgentRunParityApp(async () => {
      engineRuns += 1;
      return { ok: true };
    });

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      for (const mode of ['missing', 'empty', 'anonymous']) {
        const res = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-auth-mode': mode },
          body: JSON.stringify({ query: 'Check zoning' }),
        });
        assert.equal(res.status, 401, `Expected 401 for auth mode=${mode}`);
        const payload = (await res.json()) as { code?: string };
        assert.equal(payload.code, 'UNAUTHENTICATED');
      }
      assert.equal(engineRuns, 0);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('prefers live identity.tenantId over stale decodedToken.tenantId and trims uid', async () => {
    const seenContexts: Array<{ userId: string; tenantId: string }> = [];
    const app = buildAgentRunParityApp(async (ctx) => {
      seenContexts.push({ userId: ctx.userId, tenantId: ctx.tenantId });
      return { ok: true };
    });

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');
    const baseUrl = `http://127.0.0.1:${addr.port}`;

    try {
      const liveRes = await fetch(`${baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-auth-mode': 'live-tenant' },
        body: JSON.stringify({ query: 'Check zoning' }),
      });
      assert.equal(liveRes.status, 200);
      await liveRes.json();

      const fallbackRes = await fetch(`${baseUrl}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-auth-mode': 'token-fallback' },
        body: JSON.stringify({ query: 'Check zoning' }),
      });
      assert.equal(fallbackRes.status, 200);
      await fallbackRes.json();

      assert.deepEqual(seenContexts, [
        { userId: 'user-42', tenantId: 'live-claim-tenant' },
        { userId: 'user-42', tenantId: 'token-tenant' },
      ]);
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('propagates client disconnect to ctx.signal and wrapped tool fetch', async () => {
    let signalAborted = false;
    let toolFetchAborted = false;
    let resolveStarted!: () => void;
    const started = new Promise<void>((r) => {
      resolveStarted = r;
    });
    let resolveAborted!: () => void;
    const aborted = new Promise<void>((r) => {
      resolveAborted = r;
    });

    const app = buildAgentRunParityApp(async (ctx, toolFetch) => {
      resolveStarted();
      ctx.signal?.addEventListener('abort', () => {
        signalAborted = true;
      });
      try {
        await toolFetch('https://services6.arcgis.com/query');
      } catch {
        toolFetchAborted = true;
        resolveAborted();
      }
      return { ok: false };
    });

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    try {
      const clientAbort = new AbortController();
      const reqPromise = fetch(`http://127.0.0.1:${addr.port}/api/agent/run`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-auth-mode': 'live-tenant' },
        body: JSON.stringify({ query: 'Long running query' }),
        signal: clientAbort.signal,
      }).catch(() => {});

      await started;
      clientAbort.abort();
      await aborted;
      await reqPromise;

      assert.equal(signalAborted, true, 'ctx.signal must abort on client disconnect');
      assert.equal(toolFetchAborted, true, 'wrapped tool fetch must abort on client disconnect');
    } finally {
      server.closeAllConnections?.();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('server.ts wires extractAgentCallerIdentity, createPinnedEgressFetch, createAbortableFetch, and disconnect abort on POST /api/agent/run', () => {
    const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
    const routeIdx = serverSrc.indexOf("app.post('/api/agent/run'");
    assert.ok(routeIdx > 0, 'POST /api/agent/run route must exist in server.ts');
    const routeSlice = serverSrc.slice(routeIdx, routeIdx + 4000);

    assert.match(routeSlice, /extractAgentCallerIdentity\(req\)/);
    assert.match(routeSlice, /res\.status\(401\)\.json/);
    assert.match(routeSlice, /new AbortController\(\)/);
    assert.match(routeSlice, /res\.on\('close'/);
    assert.match(routeSlice, /!res\.writableEnded/);
    assert.match(routeSlice, /createAbortableFetch\(pinnedAgentEgress\.fetch,\s*abortController\.signal\)/);
    assert.match(routeSlice, /signal:\s*abortController\.signal/);
    assert.match(routeSlice, /res\.off\('close'/);
  });
});
