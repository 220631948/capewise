/**
 * ============================================================
 * FILE: src/server/routes/agentStreamRoutes.test.ts
 * PURPOSE:
 *   Integration tests for POST /api/agent/stream, POST /api/agent/stream/cancel,
 *   and AgentStreamSessionStore. Verifies pre-SSE HTTP validation (400/401/403/
 *   404/409/413/429 with Retry-After), global/tenant/user capacity caps, bounded
 *   event count and serialized byte replay buffers with payload compaction,
 *   periodic background sweep eviction, graceful shutdown cleanup, fail-closed
 *   and UID-isolated identity extraction, server-minted runIds, and
 *   AbortController cancellation propagation.
 *
 * RESPONSIBILITIES:
 *   - Verify pre-SSE HTTP status codes and JSON error payloads prior to SSE.
 *   - Verify global, per-tenant, and per-user session caps reject with HTTP 429
 *     and Retry-After.
 *   - Verify per-session event count and byte bounds, replay compaction of
 *     duplicate tool payloads, and absence of session.finalResult.
 *   - Verify periodic sweep timer evicts expired sessions automatically.
 *   - Verify shutdown() aborts active runs, closes open SSE listeners, clears
 *     timers, and empties the store.
 *   - Verify tenantless callers isolate by decodedToken.uid instead of 'default'
 *     and missing auth fails closed with HTTP 401.
 *   - Verify fresh runs mint server-side UUIDs returned in X-Agent-Run-Id and
 *     run_start instead of inserting raw caller body.runId as map keys.
 *
 * ARCHITECTURE ROLE:
 *   Offline HTTP integration suite for agentStreamRoutes.ts and
 *   agentStreamSessionStore.ts using Express on an ephemeral port with stubbed
 *   auth middleware and deterministic fake engines.
 *
 * KEY ELEMENTS:
 *   - parseSseFrames helper
 *   - withTestServer helper supporting optional auth/tenantless headers
 *   - HTTP integration and store tests via node:test + node:assert/strict
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./agentStreamRoutes.ts
 *   - ../../agent-core/index.ts (AgentEngine, AgentStreamEvent, CapeWiseTool)
 *
 * DATA FLOW:
 *   Input: JSON POSTs to /api/agent/stream and /api/agent/stream/cancel.
 *   Output: Verified HTTP status codes, headers, JSON errors, and SSE frames.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial integration test suite covering replay, fingerprinting,
 *     structured terminal status events, and server-side cancellation.
 *   - 2026-12-28: Updated for pre-SSE HTTP status codes, server-minted runIds,
 *     capacity caps, bounded/compacted replay buffers, periodic sweep timer,
 *     shutdown cleanup, and tenantless UID isolation.
 *
 * AI AGENT NOTES:
 *   - All tests run fully offline without external network calls or Gemini keys.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { Server } from 'node:http';
import {
  createAgentStreamHandlers,
  computeAgentRequestFingerprint,
  type AgentStreamRouteDeps,
} from './agentStreamRoutes.ts';
import {
  AgentEngine,
  type AgentRunResult,
  type AgentStreamCallback,
  type AgentStreamEvent,
  type AgentToolContext,
  type CapeWiseTool,
  type RunRequest,
} from '../../agent-core/index.ts';

interface ParsedSseFrame {
  id: number | null;
  event: string;
  data: AgentStreamEvent;
}

function parseSseFrames(raw: string): ParsedSseFrame[] {
  const frames: ParsedSseFrame[] = [];
  const blocks = raw.split('\n\n').filter((b) => b.trim().length > 0);
  for (const block of blocks) {
    const lines = block.split('\n');
    let id: number | null = null;
    let event = '';
    let dataStr = '';
    for (const line of lines) {
      if (line.startsWith(':')) continue;
      if (line.startsWith('id: ')) {
        const parsed = Number(line.slice(4));
        if (Number.isFinite(parsed)) id = parsed;
      } else if (line.startsWith('event: ')) {
        event = line.slice(7);
      } else if (line.startsWith('data: ')) {
        dataStr = line.slice(6);
      }
    }
    if (dataStr) {
      frames.push({ id, event, data: JSON.parse(dataStr) as AgentStreamEvent });
    }
  }
  return frames;
}

async function withTestServer(
  deps: AgentStreamRouteDeps,
  fn: (ctx: {
    baseUrl: string;
    handlers: ReturnType<typeof createAgentStreamHandlers>;
  }) => Promise<void>
) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.headers['x-test-no-auth'] === 'true') {
      next();
      return;
    }
    const userId = (req.headers['x-test-user'] as string) || 'user-a';
    const tenantless = req.headers['x-test-tenantless'] === 'true';
    const tenantId = tenantless
      ? undefined
      : (req.headers['x-test-tenant'] as string) || 'tenant-a';
    const decodedToken: Record<string, unknown> = { uid: userId };
    const identity: Record<string, unknown> = {};
    if (tenantId) {
      decodedToken.tenantId = tenantId;
      identity.tenantId = tenantId;
    }
    (req as unknown as { auth: unknown }).auth = {
      decodedToken,
      identity,
    };
    next();
  });

  const handlers = createAgentStreamHandlers(deps);
  app.post('/api/agent/stream', handlers.streamHandler);
  app.post('/api/agent/stream/cancel', handlers.cancelHandler);

  const server = await new Promise<Server>((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });
  const address = server.address();
  if (!address || typeof address === 'string') {
    handlers.shutdown();
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn({ baseUrl, handlers });
  } finally {
    handlers.shutdown();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function makeFakeResult(query: string, center?: [number, number]): AgentRunResult {
  const centerLabel = center ? `${center[0].toFixed(4)}, ${center[1].toFixed(4)}` : 'default';
  return {
    traceId: 'trace-1',
    plan: {
      intent: 'zoning_at_point',
      query,
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          input: { lngLat: center ?? [18.4241, -33.9249] },
          rationale: `Inspect zoning near ${centerLabel}`,
        },
      ],
    },
    stepResults: [
      {
        stepId: '1',
        toolName: 'cct_zoning',
        ok: true,
        result: {
          content: [{ type: 'text', text: `Result for ${centerLabel}` }],
          evidence: [],
        },
      },
    ],
    answer: `Completed analysis for ${query} at ${centerLabel}`,
    evidence: [],
    totalCostCent: 0,
    converged: true,
    badges: [],
  };
}

describe('agentStreamRoutes integration', () => {
  test('computeAgentRequestFingerprint normalizes query whitespace/case and center precision', () => {
    const a = computeAgentRequestFingerprint({
      query: '  Full   Planning Due Diligence ',
      center: [18.4241001, -33.9249004],
      radiusMeters: 500,
      erfNo: ' ERF-123 ',
      suburb: 'Sea Point',
    });
    const b = computeAgentRequestFingerprint({
      query: 'full planning due diligence',
      center: [18.4241002, -33.9249001],
      radiusMeters: 500,
      erfNo: 'erf-123',
      suburb: 'sea point',
    });
    const c = computeAgentRequestFingerprint({
      query: 'full planning due diligence',
      center: [18.5001, -33.9801],
      radiusMeters: 500,
      erfNo: 'erf-123',
      suburb: 'sea point',
    });

    assert.equal(a, b);
    assert.notEqual(a, c);
  });

  test('mints server-side runId in X-Agent-Run-Id and run_start, ignoring caller body.runId on fresh runs', async () => {
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        await onEvent?.({
          type: 'run_start',
          runId: `${ctx.sessionId}-engine-suffix`,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        await onEvent?.({
          type: 'done',
          runId: `${ctx.sessionId}-engine-suffix`,
          result,
          timestamp: ts,
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl, handlers }) => {
      const res = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Heritage HPOZ check',
          runId: 'caller-supplied-id',
        }),
      });
      assert.equal(res.status, 200);
      const serverRunId = res.headers.get('x-agent-run-id');
      assert.ok(serverRunId, 'X-Agent-Run-Id header must be set');
      assert.notEqual(serverRunId, 'caller-supplied-id');
      assert.equal(handlers.sessions.has('caller-supplied-id'), false);
      assert.equal(handlers.sessions.has(serverRunId), true);

      const frames = parseSseFrames(await res.text());
      assert.equal(frames.length, 2);
      assert.equal(frames[0].data.type, 'run_start');
      assert.equal(frames[0].data.runId, serverRunId);
      assert.equal(frames[1].data.runId, serverRunId);
      // Unused finalResult must not be stored on session
      const session = handlers.sessions.get(serverRunId)!;
      assert.equal('finalResult' in session, false);
    });
  });

  test('validates query presence (400), query length > 2000 (413), and missing auth (401) before SSE headers flush', async () => {
    await withTestServer({}, async ({ baseUrl }) => {
      const unauthStream = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-no-auth': 'true',
        },
        body: JSON.stringify({ mode: 'run', query: 'Zoning check' }),
      });
      assert.equal(unauthStream.status, 401);
      assert.ok(unauthStream.headers.get('content-type')?.includes('application/json'));
      const unauthBody = (await unauthStream.json()) as Record<string, unknown>;
      assert.equal(unauthBody.code, 'UNAUTHENTICATED');

      const unauthCancel = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-no-auth': 'true',
        },
        body: JSON.stringify({ runId: 'any' }),
      });
      assert.equal(unauthCancel.status, 401);

      const emptyQuery = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'run', query: '   ' }),
      });
      assert.equal(emptyQuery.status, 400);
      assert.ok(emptyQuery.headers.get('content-type')?.includes('application/json'));
      const emptyBody = (await emptyQuery.json()) as Record<string, unknown>;
      assert.equal(emptyBody.code, 'INVALID_QUERY');

      const oversizedQuery = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'run', query: 'a'.repeat(2001) }),
      });
      assert.equal(oversizedQuery.status, 413);
      assert.ok(oversizedQuery.headers.get('content-type')?.includes('application/json'));
      const oversizedBody = (await oversizedQuery.json()) as Record<string, unknown>;
      assert.equal(oversizedBody.code, 'PAYLOAD_TOO_LARGE');
    });
  });

  test('resuming a completed session emits a structured session_status event instead of closing with zero events', async () => {
    let runCount = 0;
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        runCount += 1;
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: ts,
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      const payload = {
        mode: 'run',
        query: 'Heritage HPOZ check',
        center: { lng: 18.4241, lat: -33.9249 },
      };

      const firstRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      assert.equal(firstRes.status, 200);
      const serverRunId = firstRes.headers.get('x-agent-run-id')!;
      assert.ok(serverRunId);
      const firstFrames = parseSseFrames(await firstRes.text());
      assert.equal(firstFrames.length, 2);
      assert.equal(firstFrames[0].data.type, 'run_start');
      assert.equal(firstFrames[1].data.type, 'done');
      assert.equal(runCount, 1);

      // Resume after already having seen the last event (eventId = 2)
      const resumeRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'resume',
          query: payload.query,
          center: payload.center,
          runId: serverRunId,
          lastEventId: 2,
        }),
      });
      assert.equal(resumeRes.status, 200);
      const resumeFrames = parseSseFrames(await resumeRes.text());
      assert.equal(
        resumeFrames.length,
        1,
        'Must emit explicit terminal status event, not zero events'
      );
      assert.equal(resumeFrames[0].data.type, 'session_status');
      if (resumeFrames[0].data.type === 'session_status') {
        assert.equal(resumeFrames[0].data.status, 'completed');
        assert.equal(resumeFrames[0].data.code, 'RUN_COMPLETED');
        assert.equal(resumeFrames[0].data.replayedCount, 0);
        assert.equal(resumeFrames[0].data.totalEvents, 2);
      }
      assert.equal(runCount, 1);
    });
  });

  test('resuming with a changed center or query fails pre-SSE with HTTP 409 RUN_FINGERPRINT_MISMATCH', async () => {
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: ts,
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      const initialRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Full planning due diligence',
          center: { lng: 18.4241, lat: -33.9249 },
        }),
      });
      const runId = initialRes.headers.get('x-agent-run-id')!;
      await initialRes.text();

      // Changed center with explicit mode: 'resume'
      const movedCenterRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'resume',
          query: 'Full planning due diligence',
          center: { lng: 18.4999, lat: -33.9888 },
          runId,
          lastEventId: -1,
        }),
      });
      assert.equal(movedCenterRes.status, 409);
      assert.ok(movedCenterRes.headers.get('content-type')?.includes('application/json'));
      const movedBody = (await movedCenterRes.json()) as Record<string, unknown>;
      assert.equal(movedBody.code, 'RUN_FINGERPRINT_MISMATCH');

      // Changed query with backwards-compatible omitted mode
      const changedQueryRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          query: 'Different query altogether',
          center: { lng: 18.4241, lat: -33.9249 },
          runId,
          lastEventId: -1,
        }),
      });
      assert.equal(changedQueryRes.status, 409);
      assert.ok(changedQueryRes.headers.get('content-type')?.includes('application/json'));
      const changedBody = (await changedQueryRes.json()) as Record<string, unknown>;
      assert.equal(changedBody.code, 'RUN_FINGERPRINT_MISMATCH');
    });
  });

  test('explicit mode: run executes a fresh run with a distinct server-minted runId', async () => {
    const seenCenters: Array<[number, number] | undefined> = [];
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        seenCenters.push(request.center);
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: ts,
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      const firstRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Full planning due diligence near current center',
          center: { lng: 18.4241, lat: -33.9249 },
        }),
      });
      const firstRunId = firstRes.headers.get('x-agent-run-id');
      const firstFrames = parseSseFrames(await firstRes.text());
      assert.equal(firstFrames[0].data.type, 'done');

      const secondRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Full planning due diligence near current center',
          center: { lng: 18.5123, lat: -33.9789 },
        }),
      });
      const secondRunId = secondRes.headers.get('x-agent-run-id');
      assert.ok(firstRunId && secondRunId);
      assert.notEqual(firstRunId, secondRunId);

      const secondFrames = parseSseFrames(await secondRes.text());
      assert.equal(secondFrames[0].data.type, 'done');
      if (secondFrames[0].data.type === 'done') {
        assert.ok(secondFrames[0].data.result.answer.includes('18.5123'));
      }
      assert.equal(seenCenters.length, 2);
      assert.deepEqual(seenCenters[1], [18.5123, -33.9789]);
    });
  });

  test('enforces per-user, per-tenant, and global capacity caps with HTTP 429 and Retry-After', async () => {
    const releasers: Array<() => void> = [];
    const startedSignals: Array<() => void> = [];
    const waitForStarted = () =>
      new Promise<void>((resolve) => {
        startedSignals.push(resolve);
      });

    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: new Date().toISOString(),
        });
        const notify = startedSignals.shift();
        notify?.();

        await new Promise<void>((resolve) => {
          releasers.push(resolve);
          ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        maxActiveRunsPerUser: 1,
        maxActiveRunsPerTenant: 2,
        maxTotalSessions: 3,
        retryAfterSeconds: 20,
      },
      async ({ baseUrl }) => {
        const s1Started = waitForStarted();
        const stream1 = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u1',
            'x-test-tenant': 't1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 1' }),
        }).then((r) => r.text());
        await s1Started;

        // Second concurrent run for same user hits per-user limit -> 429
        const userCapRes = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u1',
            'x-test-tenant': 't1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 2 same user' }),
        });
        assert.equal(userCapRes.status, 429);
        assert.equal(userCapRes.headers.get('retry-after'), '20');
        const userCapBody = (await userCapRes.json()) as Record<string, unknown>;
        assert.equal(userCapBody.code, 'CAPACITY_EXCEEDED');

        // Different user in same tenant succeeds (activeTenantRuns = 2)
        const s2Started = waitForStarted();
        const stream2 = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u2',
            'x-test-tenant': 't1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 2 tenant t1' }),
        }).then((r) => r.text());
        await s2Started;

        // Third user in same tenant hits per-tenant limit -> 429
        const tenantCapRes = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u3',
            'x-test-tenant': 't1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 3 tenant t1' }),
        });
        assert.equal(tenantCapRes.status, 429);
        assert.equal(tenantCapRes.headers.get('retry-after'), '20');

        // User in another tenant succeeds (total sessions = 3)
        const s3Started = waitForStarted();
        const stream3 = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u4',
            'x-test-tenant': 't2',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 1 tenant t2' }),
        }).then((r) => r.text());
        await s3Started;

        // Another tenant hits global limit (maxTotalSessions = 3) -> 429
        const globalCapRes = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u5',
            'x-test-tenant': 't3',
          },
          body: JSON.stringify({ mode: 'run', query: 'Run 1 tenant t3' }),
        });
        assert.equal(globalCapRes.status, 429);
        assert.equal(globalCapRes.headers.get('retry-after'), '20');

        for (const release of releasers) {
          release();
        }
        await Promise.all([stream1, stream2, stream3]);
      }
    );
  });

  test('bounds replay buffer by event count and byte size and compacts duplicate tool results', async () => {
    const hugeFeaturePayload = 'x'.repeat(4000);
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const ts = new Date().toISOString();
        const result: AgentRunResult = {
          ...makeFakeResult(request.query, request.center),
          stepResults: [
            {
              stepId: '1',
              toolName: 'cct_parcels',
              ok: true,
              result: {
                content: [{ type: 'text', text: hugeFeaturePayload }],
                evidence: [],
              },
            },
          ],
        };

        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        for (let i = 1; i <= 5; i += 1) {
          await onEvent?.({
            type: 'step_complete',
            runId: ctx.sessionId,
            stepId: String(i),
            toolName: 'cct_parcels',
            ok: true,
            durationMs: 10,
            result: {
              content: [{ type: 'text', text: hugeFeaturePayload }],
              evidence: [],
            },
            evidenceCount: 0,
            timestamp: ts,
          });
        }
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: ts,
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    const maxEvents = 3;
    const maxBytes = 1500;
    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        maxEventsPerSession: maxEvents,
        maxBytesPerSession: maxBytes,
      },
      async ({ baseUrl, handlers }) => {
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'run', query: 'Large spatial query' }),
        });
        assert.equal(res.status, 200);
        const runId = res.headers.get('x-agent-run-id')!;
        const liveFrames = parseSseFrames(await res.text());
        // Live stream still receives all 7 events with original payloads
        assert.equal(liveFrames.length, 7);

        const session = handlers.sessions.get(runId)!;
        assert.ok(session);
        assert.ok(
          session.events.length <= maxEvents,
          `Expected <= ${maxEvents} buffered events, got ${session.events.length}`
        );
        assert.ok(
          session.bufferedBytes <= maxBytes,
          `Expected <= ${maxBytes} buffered bytes, got ${session.bufferedBytes}`
        );

        const bufferedDone = session.events.find((e) => e.event.type === 'done');
        assert.ok(bufferedDone, 'Done event should be retained in compacted replay buffer');
        if (bufferedDone.event.type === 'done') {
          // Duplicate stepResults[].result payload must be stripped from buffered done event
          assert.equal(bufferedDone.event.result.stepResults[0]?.result, undefined);
        }
      }
    );
  });

  test('periodic background sweep timer automatically evicts expired sessions during idle periods', async () => {
    let fakeNow = 1_000_000;
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: new Date(fakeNow).toISOString(),
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        now: () => fakeNow,
        ttlMs: 50,
        sweepIntervalMs: 15,
      },
      async ({ baseUrl, handlers }) => {
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'run', query: 'Expiring query' }),
        });
        const runId = res.headers.get('x-agent-run-id')!;
        await res.text();
        assert.equal(handlers.sessions.has(runId), true);

        // Advance injected clock past TTL and wait for background timer sweep
        fakeNow += 100;
        await new Promise((r) => setTimeout(r, 60));

        assert.equal(
          handlers.sessions.has(runId),
          false,
          'Background sweep timer must evict expired sessions without lazy route calls'
        );
        assert.equal(handlers.sessions.size, 0);
      }
    );
  });

  test('shutdown() aborts active AbortControllers, closes open SSE listeners, and empties store', async () => {
    let observedSignal: AbortSignal | undefined;
    let runStarted!: () => void;
    const runStartedPromise = new Promise<void>((resolve) => {
      runStarted = resolve;
    });

    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        observedSignal = ctx.signal;
        const result = makeFakeResult(request.query, request.center);
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: new Date().toISOString(),
        });
        runStarted();

        await new Promise<void>((resolve) => {
          ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
        });
        const abortErr = new Error('Server shutting down');
        abortErr.name = 'AbortError';
        throw abortErr;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl, handlers }) => {
      const streamPromise = fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ mode: 'run', query: 'In-flight query at shutdown' }),
      }).then((r) => r.text());

      await runStartedPromise;
      assert.equal(handlers.sessions.size, 1);

      handlers.shutdown();

      const rawStream = await streamPromise;
      const frames = parseSseFrames(rawStream);
      assert.equal(observedSignal?.aborted, true, 'Active AbortController must be aborted');
      assert.equal(handlers.sessions.size, 0, 'Store must be emptied on shutdown');
      assert.ok(
        frames.some(
          (f) => f.data.type === 'session_status' && f.data.code === 'SERVER_SHUTDOWN'
        ),
        'Open SSE listener should receive SERVER_SHUTDOWN status before closing'
      );
    });
  });

  test('isolates tenantless authenticated users by decodedToken.uid instead of shared default tenant', async () => {
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: new Date().toISOString(),
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl, handlers }) => {
      const resA = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'uid-alpha',
          'x-test-tenantless': 'true',
        },
        body: JSON.stringify({ mode: 'run', query: 'Tenantless check A' }),
      });
      const runIdA = resA.headers.get('x-agent-run-id')!;
      await resA.text();

      const resB = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'uid-beta',
          'x-test-tenantless': 'true',
        },
        body: JSON.stringify({ mode: 'run', query: 'Tenantless check B' }),
      });
      const runIdB = resB.headers.get('x-agent-run-id')!;
      await resB.text();

      const sessionA = handlers.sessions.get(runIdA)!;
      const sessionB = handlers.sessions.get(runIdB)!;
      assert.equal(sessionA.tenantId, 'uid-alpha');
      assert.equal(sessionB.tenantId, 'uid-beta');
      assert.notEqual(sessionA.tenantId, 'default');
      assert.notEqual(sessionA.tenantId, sessionB.tenantId);

      // uid-beta cannot resume or cancel uid-alpha's session
      const crossResume = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'uid-beta',
          'x-test-tenantless': 'true',
        },
        body: JSON.stringify({
          mode: 'resume',
          query: 'Tenantless check A',
          runId: runIdA,
        }),
      });
      assert.equal(crossResume.status, 403);

      const crossCancel = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'uid-beta',
          'x-test-tenantless': 'true',
        },
        body: JSON.stringify({ runId: runIdA }),
      });
      assert.equal(crossCancel.status, 403);
    });
  });

  test('cancel aborts server AbortController, marks session canceled, and stops further onStreamEvent emissions', async () => {
    let observedSignal: AbortSignal | undefined;
    let eventsAttemptedAfterCancel = 0;
    let releaseBlockedRun!: () => void;
    let runStarted!: () => void;
    const runStartedPromise = new Promise<void>((resolve) => {
      runStarted = resolve;
    });

    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        observedSignal = ctx.signal;
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        runStarted();

        await new Promise<void>((resolve) => {
          releaseBlockedRun = resolve;
          ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
        });

        // Simulate a rogue/late emission attempt after cancellation
        eventsAttemptedAfterCancel += 1;
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: new Date().toISOString(),
        });

        const abortErr = new Error('Agent run aborted');
        abortErr.name = 'AbortError';
        throw abortErr;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl, handlers }) => {
      const streamResPromise = fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Long running spatial analysis',
          center: { lng: 18.4241, lat: -33.9249 },
        }),
      });

      await runStartedPromise;
      const runId = Array.from(handlers.sessions.keys())[0];
      assert.ok(runId);

      // Cross-tenant cancel must be rejected with 403
      const forbiddenCancel = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'user-b',
          'x-test-tenant': 'tenant-b',
        },
        body: JSON.stringify({ runId }),
      });
      assert.equal(forbiddenCancel.status, 403);

      // Authorized cancel succeeds
      const cancelRes = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ runId }),
      });
      assert.equal(cancelRes.status, 200);
      const cancelBody = (await cancelRes.json()) as Record<string, unknown>;
      assert.equal(cancelBody.ok, true);
      assert.equal(cancelBody.status, 'canceled');

      releaseBlockedRun();
      const streamRes = await streamResPromise;
      const rawStream = await streamRes.text();
      const frames = parseSseFrames(rawStream);

      assert.ok(observedSignal?.aborted, 'Server AbortController signal must be aborted');
      assert.equal(eventsAttemptedAfterCancel, 1);

      const session = handlers.sessions.get(runId);
      assert.ok(session);
      assert.equal(session.canceled, true);
      assert.equal(session.completed, true);
      // Only run_start should be buffered; the late 'done' must have been suppressed
      assert.equal(session.events.length, 1);
      assert.equal(session.events[0].event.type, 'run_start');
      assert.ok(
        frames.some(
          (f) => f.data.type === 'session_status' && f.data.status === 'canceled'
        ),
        'Active stream should receive canceled session_status event'
      );

      // Resuming a canceled session emits structured canceled status
      const resumeCanceled = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'resume',
          query: 'Long running spatial analysis',
          center: { lng: 18.4241, lat: -33.9249 },
          runId,
          lastEventId: 1,
        }),
      });
      assert.equal(resumeCanceled.status, 200);
      const canceledFrames = parseSseFrames(await resumeCanceled.text());
      assert.equal(canceledFrames.length, 1);
      assert.equal(canceledFrames[0].data.type, 'session_status');
      if (canceledFrames[0].data.type === 'session_status') {
        assert.equal(canceledFrames[0].data.status, 'canceled');
        assert.equal(canceledFrames[0].data.code, 'RUN_CANCELED');
      }
    });
  });

  test('enforces tenant/user isolation on resume (HTTP 403) and returns HTTP 404 for missing sessions', async () => {
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: new Date().toISOString(),
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      const initialRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Zoning check',
        }),
      });
      const runId = initialRes.headers.get('x-agent-run-id')!;
      await initialRes.text();

      const forbiddenResume = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-test-user': 'other-user',
          'x-test-tenant': 'tenant-a',
        },
        body: JSON.stringify({
          mode: 'resume',
          query: 'Zoning check',
          runId,
          lastEventId: -1,
        }),
      });
      assert.equal(forbiddenResume.status, 403);
      assert.ok(forbiddenResume.headers.get('content-type')?.includes('application/json'));
      const forbiddenBody = (await forbiddenResume.json()) as Record<string, unknown>;
      assert.equal(forbiddenBody.code, 'FORBIDDEN');

      const missingResume = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'resume',
          query: 'Zoning check',
          runId: 'non-existent-run',
          lastEventId: -1,
        }),
      });
      assert.equal(missingResume.status, 404);
      assert.ok(missingResume.headers.get('content-type')?.includes('application/json'));
      const missingBody = (await missingResume.json()) as Record<string, unknown>;
      assert.equal(missingBody.code, 'SESSION_NOT_FOUND');
    });
  });

  test('AgentEngine.run stops executing remaining steps and emits no post-abort events when signal aborts', async () => {
    const controller = new AbortController();
    const executedTools: string[] = [];
    const emittedEvents: AgentStreamEvent[] = [];

    const tools: CapeWiseTool[] = [
      {
        name: 'spatial_buffer',
        description: 'test buffer',
        inputSchema: {},
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async (_input, ctx) => {
          executedTools.push('spatial_buffer');
          assert.equal(ctx.signal, controller.signal);
          controller.abort();
          return { content: [{ type: 'json', data: { type: 'Feature' } }], evidence: [] };
        },
      },
      {
        name: 'cct_parcels',
        description: 'test parcels',
        inputSchema: {},
        tier: 'spatial',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          executedTools.push('cct_parcels');
          return { content: [{ type: 'text', text: 'should not run' }], evidence: [] };
        },
      },
      {
        name: 'evidence_compile',
        description: 'test compile',
        inputSchema: {},
        tier: 'evidence',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async () => {
          executedTools.push('evidence_compile');
          return { content: [{ type: 'text', text: 'should not run' }], evidence: [] };
        },
      },
    ];

    const engine = new AgentEngine(tools, {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date(),
      newId: () => 'id-1',
    });

    await assert.rejects(
      () =>
        engine.run(
          {
            query: '500m buffer around Cape Town Station with land parcels',
            center: [18.4241, -33.9249],
            radiusMeters: 500,
          },
          {
            userId: 'u1',
            tenantId: 't1',
            sessionId: 's1',
            traceId: 'trace-1',
            budgetRemainingCent: 200,
            signal: controller.signal,
          },
          (event) => {
            emittedEvents.push(event);
          }
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError'
    );

    assert.deepEqual(executedTools, ['spatial_buffer']);
    assert.ok(
      !emittedEvents.some(
        (e) => e.type === 'step_complete' || e.type === 'done' || e.type === 'error'
      ),
      'No step_complete, done, or error events should be emitted after abort'
    );
  });

  test('returns HTTP 401 and creates no session when decodedToken.uid is missing or anonymous', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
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
      }
      // When mode === 'missing', req.auth is undefined
      next();
    });

    let engineCreated = false;
    const handlers = createAgentStreamHandlers({
      createEngine: (() => {
        engineCreated = true;
        throw new Error('createEngine must not be called for unauthenticated requests');
      }) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>,
    });

    app.post('/api/agent/stream', handlers.streamHandler);
    app.post('/api/agent/stream/cancel', handlers.cancelHandler);

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const baseUrl = `http://127.0.0.1:${address.port}`;

    try {
      for (const authMode of ['missing', 'anonymous', 'empty']) {
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-auth-mode': authMode,
          },
          body: JSON.stringify({ query: 'Check zoning', center: { lng: 18.42, lat: -33.92 } }),
        });
        assert.equal(res.status, 401, `Expected 401 for authMode=${authMode}`);
        const payload = (await res.json()) as { code?: string };
        assert.equal(payload.code, 'UNAUTHENTICATED');

        const cancelRes = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-auth-mode': authMode,
          },
          body: JSON.stringify({ runId: 'run-1' }),
        });
        assert.equal(cancelRes.status, 401, `Expected 401 on cancel for authMode=${authMode}`);
      }

      assert.equal(handlers.sessions.size, 0, 'No session should be created for 401 requests');
      assert.equal(engineCreated, false, 'Engine must not be created for 401 requests');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  test('wires resolveHost DNS hook into createEngine for SSRF validation', async () => {
    let seenResolveHost: unknown;
    const fakeCreateEngine = ((deps: { resolveHost?: unknown }) => {
      seenResolveHost = deps.resolveHost;
      return {
        run: async (
          request: RunRequest,
          _ctx: AgentToolContext,
          onEvent?: AgentStreamCallback
        ) => {
          const result = makeFakeResult(request.query, request.center);
          await onEvent?.({
            type: 'done',
            runId: 'run-dns',
            result,
            timestamp: new Date().toISOString(),
          });
          return result;
        },
      };
    }) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      const res = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'Check zoning', center: { lng: 18.42, lat: -33.92 } }),
      });
      assert.equal(res.status, 200);
      await res.text();
      assert.equal(typeof seenResolveHost, 'function');
    });
  });
});
