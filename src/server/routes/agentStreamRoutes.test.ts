/**
 * ============================================================
 * FILE: src/server/routes/agentStreamRoutes.test.ts
 * PURPOSE:
 *   Integration tests for POST /api/agent/stream and POST /api/agent/stream/cancel.
 *   Verifies explicit run vs resume modes, SHA-256 request fingerprinting,
 *   structured session_status terminal events on completed/canceled/missing
 *   sessions, tenant/user isolation, and AbortController propagation into
 *   AgentEngine.run.
 *
 * RESPONSIBILITIES:
 *   - Verify resuming a completed session emits a structured session_status
 *     event instead of closing silently with zero events.
 *   - Verify resuming with a changed center or query fails with
 *     RUN_FINGERPRINT_MISMATCH and never replays stale location data.
 *   - Verify canceling an active run aborts the server AbortController, marks
 *     the session canceled, and halts further onStreamEvent emissions.
 *   - Verify tenant/user authorization checks on both resume and cancel.
 *   - Verify fresh mode: 'run' always executes a new run.
 *
 * ARCHITECTURE ROLE:
 *   Offline HTTP integration suite for agentStreamRoutes.ts using Express on an
 *   ephemeral port with stubbed auth middleware and deterministic fake engines.
 *
 * KEY ELEMENTS:
 *   - parseSseFrames helper
 *   - HTTP integration tests via node:test + node:assert/strict
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./agentStreamRoutes.ts
 *   - ../../agent-core/index.ts (AgentEngine, AgentStreamEvent, CapeWiseTool)
 *
 * DATA FLOW:
 *   Input: JSON POSTs to /api/agent/stream and /api/agent/stream/cancel.
 *   Output: Parsed SSE frames and JSON cancellation responses.
 *
 * CHANGE NOTES:
 *   - 2026-12-25: Initial integration test suite covering replay, fingerprinting,
 *     structured terminal status events, and server-side cancellation.
 *   - 2026-12-28: Added integration tests for global/per-tenant session caps,
 *     per-session event count and byte caps, periodic unref()'d sweeps, shutdown
 *     cleanup, tenantless UID isolation with scoped runIds, and PAYLOAD_TOO_LARGE.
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
    if (req.headers['x-test-unauth'] === '1') {
      (req as unknown as { auth: unknown }).auth = {
        decodedToken: {},
        identity: {},
      };
      next();
      return;
    }
    const userId = (req.headers['x-test-user'] as string) || 'user-a';
    if (req.headers['x-test-no-tenant'] === '1') {
      (req as unknown as { auth: unknown }).auth = {
        decodedToken: { uid: userId },
        identity: {},
      };
      next();
      return;
    }
    const tenantId = (req.headers['x-test-tenant'] as string) || 'tenant-a';
    (req as unknown as { auth: unknown }).auth = {
      decodedToken: { uid: userId, tenantId },
      identity: { tenantId },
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
      const runId = 'run-completed-1';
      const payload = {
        mode: 'run',
        query: 'Heritage HPOZ check',
        center: { lng: 18.4241, lat: -33.9249 },
        runId,
      };

      const firstRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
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
          runId,
          lastEventId: 2,
        }),
      });
      const resumeFrames = parseSseFrames(await resumeRes.text());
      assert.equal(resumeFrames.length, 1, 'Must emit explicit terminal status event, not zero events');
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

  test('resuming with a changed center or query fails with RUN_FINGERPRINT_MISMATCH and never returns stale data', async () => {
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
      const runId = 'run-fp-1';
      await (
        await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            mode: 'run',
            query: 'Full planning due diligence',
            center: { lng: 18.4241, lat: -33.9249 },
            runId,
          }),
        })
      ).text();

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
      const movedFrames = parseSseFrames(await movedCenterRes.text());
      assert.equal(movedFrames.length, 1);
      assert.equal(movedFrames[0].data.type, 'error');
      if (movedFrames[0].data.type === 'error') {
        assert.equal(movedFrames[0].data.code, 'RUN_FINGERPRINT_MISMATCH');
      }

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
      const changedFrames = parseSseFrames(await changedQueryRes.text());
      assert.equal(changedFrames.length, 1);
      assert.equal(changedFrames[0].data.type, 'error');
      if (changedFrames[0].data.type === 'error') {
        assert.equal(changedFrames[0].data.code, 'RUN_FINGERPRINT_MISMATCH');
      }
    });
  });

  test('explicit mode: run executes a fresh run even after the same query completed', async () => {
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
          runId: 'shared-id',
        }),
      });
      const firstFrames = parseSseFrames(await firstRes.text());
      assert.equal(firstFrames[0].data.type, 'done');

      const secondRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Full planning due diligence near current center',
          center: { lng: 18.5123, lat: -33.9789 },
          runId: 'shared-id',
        }),
      });
      const secondFrames = parseSseFrames(await secondRes.text());
      assert.equal(secondFrames[0].data.type, 'done');
      if (secondFrames[0].data.type === 'done') {
        assert.ok(secondFrames[0].data.result.answer.includes('18.5123'));
      }
      assert.equal(seenCenters.length, 2);
      assert.deepEqual(seenCenters[1], [18.5123, -33.9789]);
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
      const runId = 'run-cancel-1';
      const streamPromise = fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Long running spatial analysis',
          center: { lng: 18.4241, lat: -33.9249 },
          runId,
        }),
      }).then((r) => r.text());

      await runStartedPromise;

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
      const rawStream = await streamPromise;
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
      const canceledFrames = parseSseFrames(await resumeCanceled.text());
      assert.equal(canceledFrames.length, 1);
      assert.equal(canceledFrames[0].data.type, 'session_status');
      if (canceledFrames[0].data.type === 'session_status') {
        assert.equal(canceledFrames[0].data.status, 'canceled');
        assert.equal(canceledFrames[0].data.code, 'RUN_CANCELED');
      }
    });
  });

  test('enforces tenant/user isolation on resume and emits not_found for missing sessions', async () => {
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
      const runId = 'run-auth-1';
      await (
        await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            mode: 'run',
            query: 'Zoning check',
            runId,
          }),
        })
      ).text();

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
      const forbiddenFrames = parseSseFrames(await forbiddenResume.text());
      assert.equal(forbiddenFrames.length, 1);
      assert.equal(forbiddenFrames[0].data.type, 'error');
      if (forbiddenFrames[0].data.type === 'error') {
        assert.equal(forbiddenFrames[0].data.code, 'FORBIDDEN');
      }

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
      const missingFrames = parseSseFrames(await missingResume.text());
      assert.equal(missingFrames.length, 1);
      assert.equal(missingFrames[0].data.type, 'session_status');
      if (missingFrames[0].data.type === 'session_status') {
        assert.equal(missingFrames[0].data.status, 'not_found');
        assert.equal(missingFrames[0].data.code, 'SESSION_NOT_FOUND');
      }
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
      !emittedEvents.some((e) => e.type === 'step_complete' || e.type === 'done' || e.type === 'error'),
      'No step_complete, done, or error events should be emitted after abort'
    );
  });

  test('enforces global session cap by evicting oldest completed sessions and rejecting over-capacity active runs', async () => {
    let clock = 1000;
    const releases: Array<() => void> = [];
    let startedCount = 0;
    let notifyStarted: (() => void) | null = null;
    let blockRuns = false;

    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date(clock).toISOString();
        await onEvent?.({
          type: 'run_start',
          runId: ctx.sessionId,
          traceId: ctx.traceId,
          plan: result.plan,
          timestamp: ts,
        });
        startedCount += 1;
        notifyStarted?.();
        if (blockRuns) {
          await new Promise<void>((resolve) => {
            releases.push(resolve);
            ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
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

    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        now: () => clock,
        maxSessions: 2,
        maxActiveSessionsPerTenant: 5,
        sweepIntervalMs: 0,
      },
      async ({ baseUrl, handlers }) => {
        // 3 sequential completed runs should keep sessions.size <= 2 by evicting oldest completed
        for (let i = 1; i <= 3; i += 1) {
          clock += 100;
          const res = await fetch(`${baseUrl}/api/agent/stream`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              mode: 'run',
              query: `Completed run ${i}`,
              runId: `completed-${i}`,
            }),
          });
          const frames = parseSseFrames(await res.text());
          assert.equal(frames[frames.length - 1].data.type, 'done');
        }
        assert.equal(handlers.sessions.size, 2);
        assert.equal(handlers.sessions.get('completed-1'), undefined);
        assert.ok(handlers.sessions.get('completed-2'));
        assert.ok(handlers.sessions.get('completed-3'));

        // Now fill both global slots with active runs
        blockRuns = true;
        startedCount = 0;
        const twoStarted = new Promise<void>((resolve) => {
          notifyStarted = () => {
            if (startedCount >= 2) resolve();
          };
        });

        const active1 = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u1',
            'x-test-tenant': 't1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Active 1', runId: 'active-1' }),
        }).then((r) => r.text());

        const active2 = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u2',
            'x-test-tenant': 't2',
          },
          body: JSON.stringify({ mode: 'run', query: 'Active 2', runId: 'active-2' }),
        }).then((r) => r.text());

        await twoStarted;
        assert.equal(handlers.sessions.size, 2);

        // 3rd concurrent run from a 3rd tenant must fail with CAPACITY_EXCEEDED on HTTP 200 SSE
        const rejectedRes = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u3',
            'x-test-tenant': 't3',
          },
          body: JSON.stringify({ mode: 'run', query: 'Active 3', runId: 'active-3' }),
        });
        assert.equal(rejectedRes.status, 200);
        const rejectedFrames = parseSseFrames(await rejectedRes.text());
        assert.equal(rejectedFrames.length, 1);
        assert.equal(rejectedFrames[0].data.type, 'error');
        if (rejectedFrames[0].data.type === 'error') {
          assert.equal(rejectedFrames[0].data.code, 'CAPACITY_EXCEEDED');
        }

        for (const release of releases) release();
        await Promise.all([active1, active2]);
      }
    );
  });

  test('enforces per-tenant active session cap without blocking other tenants', async () => {
    const releases: Array<() => void> = [];
    let firstStarted!: () => void;
    const firstStartedPromise = new Promise<void>((resolve) => {
      firstStarted = resolve;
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
        if (request.query === 'Tenant A active') {
          firstStarted();
          await new Promise<void>((resolve) => {
            releases.push(resolve);
            ctx.signal?.addEventListener('abort', () => resolve(), { once: true });
          });
        }
        await onEvent?.({
          type: 'done',
          runId: ctx.sessionId,
          result,
          timestamp: new Date().toISOString(),
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        maxSessions: 10,
        maxActiveSessionsPerTenant: 1,
        sweepIntervalMs: 0,
      },
      async ({ baseUrl }) => {
        const tenantARun = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u-a1',
            'x-test-tenant': 'tenant-a',
          },
          body: JSON.stringify({ mode: 'run', query: 'Tenant A active', runId: 'ta-1' }),
        }).then((r) => r.text());

        await firstStartedPromise;

        // Second concurrent run for tenant-a is rejected with CAPACITY_EXCEEDED
        const tenantASecond = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u-a2',
            'x-test-tenant': 'tenant-a',
          },
          body: JSON.stringify({ mode: 'run', query: 'Tenant A second', runId: 'ta-2' }),
        });
        assert.equal(tenantASecond.status, 200);
        const taFrames = parseSseFrames(await tenantASecond.text());
        assert.equal(taFrames.length, 1);
        assert.equal(taFrames[0].data.type, 'error');
        if (taFrames[0].data.type === 'error') {
          assert.equal(taFrames[0].data.code, 'CAPACITY_EXCEEDED');
        }

        // Tenant B is still allowed to run
        const tenantBRes = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'u-b1',
            'x-test-tenant': 'tenant-b',
          },
          body: JSON.stringify({ mode: 'run', query: 'Tenant B ok', runId: 'tb-1' }),
        });
        const tbFrames = parseSseFrames(await tenantBRes.text());
        assert.equal(tbFrames[tbFrames.length - 1].data.type, 'done');

        for (const release of releases) release();
        await tenantARun;
      }
    );
  });

  test('caps buffered events by count and byte size and omits unused finalResult on session', async () => {
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        const result = makeFakeResult(request.query, request.center);
        const ts = new Date().toISOString();
        for (let i = 1; i <= 5; i += 1) {
          await onEvent?.({
            type: 'reasoning_token',
            runId: ctx.sessionId,
            token: `token-${i}-${'x'.repeat(20)}`,
            timestamp: ts,
          });
        }
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    // Count cap test
    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        maxEventsPerSession: 2,
        maxEventBytesPerSession: 1024 * 1024,
        sweepIntervalMs: 0,
      },
      async ({ baseUrl, handlers }) => {
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'run', query: 'Count cap test', runId: 'count-cap-1' }),
        });
        const liveFrames = parseSseFrames(await res.text());
        assert.equal(liveFrames.length, 5, 'Live listener must still receive all 5 events');

        const session = handlers.sessions.get('count-cap-1');
        assert.ok(session);
        assert.equal('finalResult' in session, false, 'Unused finalResult must not be retained');
        assert.equal(session.events.length, 2, 'Only the newest 2 events should be buffered');
        assert.deepEqual(
          session.events.map((e) => e.eventId),
          [4, 5]
        );
      }
    );

    // Byte cap test
    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        maxEventsPerSession: 100,
        maxEventBytesPerSession: 250,
        sweepIntervalMs: 0,
      },
      async ({ baseUrl, handlers }) => {
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'run', query: 'Byte cap test', runId: 'byte-cap-1' }),
        });
        const liveFrames = parseSseFrames(await res.text());
        assert.equal(liveFrames.length, 5);

        const session = handlers.sessions.get('byte-cap-1');
        assert.ok(session);
        assert.ok(
          session.bufferedBytes <= 250,
          `Buffered bytes (${session.bufferedBytes}) must stay within 250-byte cap`
        );
        assert.ok(session.events.length < 5, 'Oldest events should have been evicted by byte cap');
      }
    );
  });

  test('periodic sweep timer automatically evicts expired idle sessions without new HTTP traffic', async () => {
    let clock = 10_000;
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
          timestamp: new Date(clock).toISOString(),
        });
        return result;
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer(
      {
        createEngine: fakeCreateEngine,
        now: () => clock,
        ttlMs: 100,
        sweepIntervalMs: 25,
      },
      async ({ baseUrl, handlers }) => {
        await (
          await fetch(`${baseUrl}/api/agent/stream`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: 'run', query: 'Sweep test', runId: 'sweep-1' }),
          })
        ).text();

        assert.equal(handlers.sessions.size, 1);

        // Advance logical clock past TTL without making any HTTP calls
        clock += 500;
        await new Promise<void>((resolve) => setTimeout(resolve, 80));

        assert.equal(
          handlers.sessions.size,
          0,
          'Periodic sweep timer must evict expired idle sessions automatically'
        );
      }
    );
  });

  test('shutdown aborts active runs, closes open SSE responses, and clears sessions', async () => {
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

    await withTestServer(
      { createEngine: fakeCreateEngine, sweepIntervalMs: 50 },
      async ({ baseUrl, handlers }) => {
        const streamPromise = fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ mode: 'run', query: 'Long run for shutdown', runId: 'shutdown-1' }),
        }).then((r) => r.text());

        await runStartedPromise;
        assert.equal(handlers.sessions.size, 1);

        handlers.shutdown();

        const rawStream = await streamPromise;
        const frames = parseSseFrames(rawStream);
        assert.ok(observedSignal?.aborted, 'Active run AbortSignal must be aborted on shutdown');
        assert.equal(handlers.sessions.size, 0, 'All sessions must be cleared on shutdown');
        assert.equal(frames[0].data.type, 'run_start');
      }
    );
  });

  test('isolates tenantless users by decodedToken.uid, namespaces runIds, and rejects unauthenticated requests', async () => {
    const observedContexts: Array<{ userId: string; tenantId: string }> = [];
    const fakeCreateEngine = (() => ({
      run: async (
        request: RunRequest,
        ctx: AgentToolContext,
        onEvent?: AgentStreamCallback
      ) => {
        observedContexts.push({ userId: ctx.userId, tenantId: ctx.tenantId });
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

    await withTestServer(
      { createEngine: fakeCreateEngine, sweepIntervalMs: 0 },
      async ({ baseUrl, handlers }) => {
        // Missing decodedToken.uid must be rejected with 401 on both stream and cancel
        const unauthStream = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-unauth': '1',
          },
          body: JSON.stringify({ mode: 'run', query: 'No auth', runId: 'unauth-1' }),
        });
        assert.equal(unauthStream.status, 401);

        const unauthCancel = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-unauth': '1',
          },
          body: JSON.stringify({ runId: 'unauth-1' }),
        });
        assert.equal(unauthCancel.status, 401);

        // Two tenantless users submit the exact same client-minted runId
        const sharedRunId = 'client-minted-shared-run';
        const res1 = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'uid-alpha',
            'x-test-no-tenant': '1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Alpha parcel check', runId: sharedRunId }),
        });
        const frames1 = parseSseFrames(await res1.text());
        assert.equal(frames1[0].data.type, 'done');

        const res2 = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'uid-beta',
            'x-test-no-tenant': '1',
          },
          body: JSON.stringify({ mode: 'run', query: 'Beta parcel check', runId: sharedRunId }),
        });
        const frames2 = parseSseFrames(await res2.text());
        assert.equal(frames2[0].data.type, 'done');

        assert.deepEqual(observedContexts, [
          { userId: 'uid-alpha', tenantId: 'uid-alpha' },
          { userId: 'uid-beta', tenantId: 'uid-beta' },
        ]);
        assert.equal(handlers.sessions.size, 2, 'Scoped session keys must keep both runs distinct');

        // Each user resumes their own run with their own query without fingerprint collision
        const resumeAlpha = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'uid-alpha',
            'x-test-no-tenant': '1',
          },
          body: JSON.stringify({
            mode: 'resume',
            query: 'Alpha parcel check',
            runId: sharedRunId,
            lastEventId: 1,
          }),
        });
        const resumeAlphaFrames = parseSseFrames(await resumeAlpha.text());
        assert.equal(resumeAlphaFrames[0].data.type, 'session_status');
        if (resumeAlphaFrames[0].data.type === 'session_status') {
          assert.equal(resumeAlphaFrames[0].data.status, 'completed');
        }

        // A third tenantless user trying to cancel sharedRunId gets 403 FORBIDDEN
        const foreignCancel = await fetch(`${baseUrl}/api/agent/stream/cancel`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user': 'uid-gamma',
            'x-test-no-tenant': '1',
          },
          body: JSON.stringify({ runId: sharedRunId }),
        });
        assert.equal(foreignCancel.status, 403);
      }
    );
  });

  test('rejects queries over 2000 characters with a structured PAYLOAD_TOO_LARGE SSE error frame', async () => {
    let engineCalled = false;
    const fakeCreateEngine = (() => ({
      run: async (request: RunRequest) => {
        engineCalled = true;
        return makeFakeResult(request.query, request.center);
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer(
      { createEngine: fakeCreateEngine, sweepIntervalMs: 0 },
      async ({ baseUrl }) => {
        const oversizedQuery = 'a'.repeat(2001);
        const res = await fetch(`${baseUrl}/api/agent/stream`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({
            mode: 'run',
            query: oversizedQuery,
            runId: 'oversized-1',
          }),
        });
        assert.equal(res.status, 200);
        const frames = parseSseFrames(await res.text());
        assert.equal(frames.length, 1);
        assert.equal(frames[0].data.type, 'error');
        if (frames[0].data.type === 'error') {
          assert.equal(frames[0].data.code, 'PAYLOAD_TOO_LARGE');
        }
        assert.equal(engineCalled, false, 'Oversized query must not invoke AgentEngine');
      }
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
      handlers.shutdown();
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
