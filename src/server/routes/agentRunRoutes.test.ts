/**
 * ============================================================
 * FILE: src/server/routes/agentRunRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for `POST /api/agent/run`
 *   (`src/server/routes/agentRunRoutes.ts`), verifying parity with
 *   `POST /api/agent/stream` on HTTP 401 identity rejection, live
 *   `identity.tenantId` precedence, mandatory `resolveHost` wiring,
 *   and `req.on('close')` / client disconnect `AbortController` propagation.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 401 `UNAUTHENTICATED` for missing, empty, whitespace,
 *     and `anonymous` UIDs without constructing `AgentEngine`.
 *   - Verify live `identity.tenantId` takes precedence over stale
 *     `decodedToken.tenantId` and `decodedToken.uid`.
 *   - Verify `req.on('close')` aborts `ctx.signal` and in-flight tool
 *     fetches wrapped by `createAbortableFetch`.
 *   - Verify existing HTTP 400 (`INVALID_QUERY`), 413 (`PAYLOAD_TOO_LARGE`),
 *     and 200 `{ run }` contracts remain unchanged.
 *
 * ARCHITECTURE ROLE:
 *   Offline HTTP integration and unit test suite for `agentRunRoutes.ts`.
 *
 * KEY ELEMENTS:
 *   - HTTP 401 auth parity tests
 *   - Live identity.tenantId precedence test
 *   - req.on('close') and HTTP disconnect abort propagation tests
 *   - Input validation contract tests (400 / 413 / 200)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:events, node:http, express
 *   - ./agentRunRoutes.ts
 *   - ../../agent-core/index.ts
 *
 * DATA FLOW:
 *   Input: JSON POST requests and synthetic req/res EventEmitters.
 *   Output: Assertions verifying status codes, tenant propagation, and abort signals.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial test suite for extracted agentRunRoutes.ts.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline with stubbed auth middleware and fake engines.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import type { Server } from 'node:http';
import express from 'express';
import type { Request, Response as ExpressResponse } from 'express';
import {
  createAgentRunHandler,
  type AgentRunRouteDeps,
} from './agentRunRoutes.ts';
import type {
  AgentEngineDeps,
  AgentRunResult,
  AgentToolContext,
  RunRequest,
} from '../../agent-core/index.ts';

function makeFakeRunResult(query: string): AgentRunResult {
  return {
    traceId: 'trace-run-1',
    plan: {
      intent: 'zoning_at_point',
      query,
      steps: [],
    },
    stepResults: [],
    answer: `Completed ${query}`,
    evidence: [],
    totalCostCent: 0,
    converged: true,
    badges: [],
  };
}

async function withRunTestServer(
  deps: AgentRunRouteDeps,
  authInjector: (req: Request) => void,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    authInjector(req);
    next();
  });

  app.post('/api/agent/run', createAgentRunHandler(deps));

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  assert.ok(address && typeof address !== 'string');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('agentRunRoutes (POST /api/agent/run)', () => {
  test('returns HTTP 401 UNAUTHENTICATED for missing, empty, whitespace, or anonymous UIDs', async () => {
    let engineCreated = false;
    const fakeCreateEngine = (() => {
      engineCreated = true;
      throw new Error('createEngine must not be called for unauthenticated callers');
    }) as unknown as NonNullable<AgentRunRouteDeps['createEngine']>;

    await withRunTestServer(
      { createEngine: fakeCreateEngine },
      (req) => {
        const mode = req.headers['x-auth-mode'];
        if (mode === 'anonymous') {
          (req as unknown as { auth: unknown }).auth = {
            decodedToken: { uid: 'anonymous', tenantId: 'tenant-a' },
            identity: { tenantId: 'tenant-a' },
          };
        } else if (mode === 'empty') {
          (req as unknown as { auth: unknown }).auth = {
            decodedToken: { uid: '   ', tenantId: 'tenant-a' },
            identity: { tenantId: 'tenant-a' },
          };
        } else if (mode === 'blank') {
          (req as unknown as { auth: unknown }).auth = {
            decodedToken: { uid: '', tenantId: 'tenant-a' },
            identity: { tenantId: 'tenant-a' },
          };
        }
        // mode === 'missing' leaves req.auth undefined
      },
      async (baseUrl) => {
        for (const authMode of ['missing', 'anonymous', 'empty', 'blank']) {
          const res = await fetch(`${baseUrl}/api/agent/run`, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              'x-auth-mode': authMode,
            },
            body: JSON.stringify({ query: 'Check zoning at Cape Town CBD' }),
          });
          assert.equal(res.status, 401, `Expected 401 for authMode=${authMode}`);
          const payload = (await res.json()) as { error?: string; code?: string };
          assert.equal(payload.code, 'UNAUTHENTICATED');
          assert.equal(payload.error, 'Authentication required');
        }
        assert.equal(engineCreated, false);
      }
    );
  });

  test('prioritizes live identity.tenantId over stale decodedToken.tenantId and wires resolveHost', async () => {
    let observedCtx: AgentToolContext | undefined;
    let observedResolveHost: unknown;

    const fakeCreateEngine = ((engineDeps: AgentEngineDeps) => {
      observedResolveHost = engineDeps.resolveHost;
      return {
        run: async (request: RunRequest, ctx: AgentToolContext) => {
          observedCtx = ctx;
          return makeFakeRunResult(request.query);
        },
      };
    }) as unknown as NonNullable<AgentRunRouteDeps['createEngine']>;

    await withRunTestServer(
      { createEngine: fakeCreateEngine },
      (req) => {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: 'user-42', tenantId: 'stale-jwt-tenant' },
          identity: { tenantId: 'live-claims-tenant', role: 'tenant_admin' },
        };
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            query: 'Check zoning',
            center: { lng: 18.4241, lat: -33.9249 },
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as { run?: AgentRunResult };
        assert.equal(body.run?.converged, true);
        assert.equal(observedCtx?.userId, 'user-42');
        assert.equal(observedCtx?.tenantId, 'live-claims-tenant');
        assert.ok(observedCtx?.signal instanceof AbortSignal);
        assert.equal(observedCtx?.signal?.aborted, false);
        assert.equal(typeof observedResolveHost, 'function');
      }
    );
  });

  test('preserves HTTP 400 INVALID_QUERY and HTTP 413 PAYLOAD_TOO_LARGE contracts', async () => {
    const fakeCreateEngine = (() => ({
      run: async (request: RunRequest) => makeFakeRunResult(request.query),
    })) as unknown as NonNullable<AgentRunRouteDeps['createEngine']>;

    await withRunTestServer(
      { createEngine: fakeCreateEngine },
      (req) => {
        (req as unknown as { auth: unknown }).auth = {
          decodedToken: { uid: 'user-1', tenantId: 'tenant-1' },
          identity: { tenantId: 'tenant-1' },
        };
      },
      async (baseUrl) => {
        const emptyRes = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: '   ' }),
        });
        assert.equal(emptyRes.status, 400);
        const emptyPayload = (await emptyRes.json()) as { code?: string };
        assert.equal(emptyPayload.code, 'INVALID_QUERY');

        const longRes = await fetch(`${baseUrl}/api/agent/run`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ query: 'a'.repeat(2001) }),
        });
        assert.equal(longRes.status, 413);
        const longPayload = (await longRes.json()) as { code?: string };
        assert.equal(longPayload.code, 'PAYLOAD_TOO_LARGE');
      }
    );
  });

  test('propagates req.on("close") abort to ctx.signal and in-flight abortable fetch', async () => {
    let ctxSignalAborted = false;
    let fetchSignalAborted = false;
    let releaseEngine!: () => void;
    const engineStarted = new Promise<void>((resolve) => {
      releaseEngine = resolve;
    });

    let finishEngine!: () => void;
    const engineHold = new Promise<void>((resolve) => {
      finishEngine = resolve;
    });

    const fakeFetch: typeof fetch = ((_input, init) => {
      return new Promise<globalThis.Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          fetchSignalAborted = true;
          reject(new Error('Aborted'));
          return;
        }
        sig?.addEventListener(
          'abort',
          () => {
            fetchSignalAborted = true;
            reject(new Error('Aborted'));
          },
          { once: true }
        );
      });
    }) as typeof fetch;

    const fakeCreateEngine = ((engineDeps: AgentEngineDeps) => ({
      run: async (_request: RunRequest, ctx: AgentToolContext) => {
        ctx.signal?.addEventListener(
          'abort',
          () => {
            ctxSignalAborted = true;
            finishEngine();
          },
          { once: true }
        );
        const inflight = engineDeps.fetch('https://services6.arcgis.com/query').catch(() => {});
        releaseEngine();
        await engineHold;
        await inflight;
        return makeFakeRunResult('aborted');
      },
    })) as unknown as NonNullable<AgentRunRouteDeps['createEngine']>;

    const handler = createAgentRunHandler({
      createEngine: fakeCreateEngine,
      fetchImpl: fakeFetch,
      resolveHost: async () => [{ address: '104.18.2.3', family: 4 }],
    });

    const reqEmitter = new EventEmitter() as unknown as Request & EventEmitter;
    Object.assign(reqEmitter, {
      body: { query: 'Check zoning' },
      auth: {
        decodedToken: { uid: 'user-abort', tenantId: 'tenant-abort' },
        identity: { tenantId: 'tenant-abort' },
      },
    });

    const resEmitter = new EventEmitter() as unknown as ExpressResponse & EventEmitter;
    Object.assign(resEmitter, {
      writableEnded: false,
      headersSent: false,
      status: () => resEmitter,
      json: () => resEmitter,
    });

    const runPromise = Promise.resolve(handler(reqEmitter, resEmitter, () => {}));
    await engineStarted;

    // Emit req 'close' to simulate client disconnect
    reqEmitter.emit('close');
    await runPromise;

    assert.equal(ctxSignalAborted, true, 'ctx.signal must abort on req.on("close")');
    assert.equal(fetchSignalAborted, true, 'in-flight tool fetch must abort on req.on("close")');
  });
});
