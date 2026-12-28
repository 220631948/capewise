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
  plan,
  type AgentRunResult,
  type AgentStreamCallback,
  type AgentStreamEvent,
  type AgentToolContext,
  type CapeWiseTool,
  type Polygon,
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
    const userId = (req.headers['x-test-user'] as string) || 'user-a';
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
    server.close();
    throw new Error('Failed to bind ephemeral port');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    await fn({ baseUrl, handlers });
  } finally {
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

  test('computeAgentRequestFingerprint includes visibleBounds, activeLayers, aoiGeometry, and stepOverrides', () => {
    const aoiA: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.41, -33.93],
          [18.43, -33.93],
          [18.43, -33.91],
          [18.41, -33.91],
          [18.41, -33.93],
        ],
      ],
    };
    const aoiB: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.42, -33.93],
          [18.44, -33.93],
          [18.44, -33.91],
          [18.42, -33.91],
          [18.42, -33.93],
        ],
      ],
    };

    const base = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.39, -33.95],
        [18.46, -33.9],
      ],
      activeLayers: ['zoning', 'flood_risk'],
      aoiGeometry: aoiA,
      stepOverrides: { '1': { radiusMeters: 1000, suburb: 'Sea Point' } },
    });

    // Layer order and override key order normalize identically
    const equivalent = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.39, -33.95],
        [18.46, -33.9],
      ],
      activeLayers: ['flood_risk', 'zoning'],
      aoiGeometry: aoiA,
      stepOverrides: { '1': { suburb: 'Sea Point', radiusMeters: 1000 } },
    });

    const changedBounds = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.35, -33.98],
        [18.5, -33.88],
      ],
      activeLayers: ['zoning', 'flood_risk'],
      aoiGeometry: aoiA,
      stepOverrides: { '1': { radiusMeters: 1000, suburb: 'Sea Point' } },
    });

    const changedLayers = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.39, -33.95],
        [18.46, -33.9],
      ],
      activeLayers: ['zoning'],
      aoiGeometry: aoiA,
      stepOverrides: { '1': { radiusMeters: 1000, suburb: 'Sea Point' } },
    });

    const changedAoi = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.39, -33.95],
        [18.46, -33.9],
      ],
      activeLayers: ['zoning', 'flood_risk'],
      aoiGeometry: aoiB,
      stepOverrides: { '1': { radiusMeters: 1000, suburb: 'Sea Point' } },
    });

    const changedOverride = computeAgentRequestFingerprint({
      query: '500m buffer around Cape Town Station',
      center: [18.4241, -33.9249],
      visibleBounds: [
        [18.39, -33.95],
        [18.46, -33.9],
      ],
      activeLayers: ['zoning', 'flood_risk'],
      aoiGeometry: aoiA,
      stepOverrides: { '1': { radiusMeters: 750, suburb: 'Sea Point' } },
    });

    assert.equal(base, equivalent);
    assert.notEqual(base, changedBounds);
    assert.notEqual(base, changedLayers);
    assert.notEqual(base, changedAoi);
    assert.notEqual(base, changedOverride);
  });

  test('rejects invalid or oversized aoiGeometry with INVALID_AOI_GEOMETRY error event', async () => {
    let engineCalled = false;
    const fakeCreateEngine = (() => ({
      run: async () => {
        engineCalled = true;
        return makeFakeResult('never');
      },
    })) as unknown as NonNullable<AgentStreamRouteDeps['createEngine']>;

    await withTestServer({ createEngine: fakeCreateEngine }, async ({ baseUrl }) => {
      // Out-of-bounds WGS84 polygon
      const badBoundsRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Parcels within drawn boundary',
          aoiGeometry: {
            type: 'Polygon',
            coordinates: [
              [
                [210, -33.93],
                [18.43, -33.93],
                [18.43, -33.91],
                [210, -33.93],
              ],
            ],
          },
        }),
      });
      const badBoundsFrames = parseSseFrames(await badBoundsRes.text());
      assert.equal(badBoundsFrames.length, 1);
      assert.equal(badBoundsFrames[0].data.type, 'error');
      if (badBoundsFrames[0].data.type === 'error') {
        assert.equal(badBoundsFrames[0].data.code, 'INVALID_AOI_GEOMETRY');
      }
      assert.equal(engineCalled, false);

      // Oversized vertex count (> 500 vertices)
      const hugeRing: [number, number][] = [];
      for (let i = 0; i < 520; i += 1) {
        hugeRing.push([18.4 + i * 0.0001, -33.92]);
      }
      hugeRing.push(hugeRing[0]);
      const oversizedRes = await fetch(`${baseUrl}/api/agent/stream`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          mode: 'run',
          query: 'Parcels within drawn boundary',
          aoiGeometry: {
            type: 'Polygon',
            coordinates: [hugeRing],
          },
        }),
      });
      const oversizedFrames = parseSseFrames(await oversizedRes.text());
      assert.equal(oversizedFrames.length, 1);
      assert.equal(oversizedFrames[0].data.type, 'error');
      if (oversizedFrames[0].data.type === 'error') {
        assert.equal(oversizedFrames[0].data.code, 'INVALID_AOI_GEOMETRY');
      }
      assert.equal(engineCalled, false);
    });
  });

  test('AgentEngine.run applies stepOverrides while enforcing BudgetGovernor limits and planner scopes to aoiGeometry', async () => {
    const aoi: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.41, -33.93],
          [18.43, -33.93],
          [18.43, -33.91],
          [18.41, -33.91],
          [18.41, -33.93],
        ],
      ],
    };

    const aoiPlan = plan({
      query: 'parcels within drawn boundary',
      aoiGeometry: aoi,
    });
    assert.equal(aoiPlan.steps[0].toolName, 'cct_parcels');
    assert.deepEqual(aoiPlan.steps[0].input.polygonJson, aoi);

    const observedInputs: Record<string, unknown>[] = [];
    const tools: CapeWiseTool[] = [
      {
        name: 'spatial_buffer',
        description: 'buffer tool',
        inputSchema: {},
        tier: 'spatial',
        costEstimateCent: 10,
        requiresAuth: false,
        egress: [],
        handler: async (input) => {
          observedInputs.push(input as Record<string, unknown>);
          return {
            content: [
              { type: 'text', text: `Buffered ${(input as Record<string, unknown>).radiusMeters}m` },
              { type: 'json', data: { geometry: aoi } },
            ],
            evidence: [],
          };
        },
      },
      {
        name: 'cct_parcels',
        description: 'parcels tool',
        inputSchema: {},
        tier: 'spatial',
        costEstimateCent: 50,
        requiresAuth: false,
        egress: [],
        handler: async () => ({
          content: [{ type: 'text', text: 'parcels fetched' }],
          evidence: [],
        }),
      },
      {
        name: 'spatial_intersection',
        description: 'intersect tool',
        inputSchema: {},
        tier: 'spatial',
        costEstimateCent: 5,
        requiresAuth: false,
        egress: [],
        handler: async () => ({
          content: [{ type: 'text', text: 'intersected' }],
          evidence: [],
        }),
      },
      {
        name: 'evidence_compile',
        description: 'compile tool',
        inputSchema: {},
        tier: 'evidence',
        costEstimateCent: 0,
        requiresAuth: false,
        egress: [],
        handler: async () => ({
          content: [{ type: 'text', text: 'compiled' }],
          evidence: [],
        }),
      },
    ];

    const engine = new AgentEngine(tools, {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date(),
      newId: () => 'id-override-1',
    });

    // Budget = 20 cents: step 1 (10c) succeeds with overridden radiusMeters=1000,
    // step 2 (50c) is blocked by BudgetGovernor!
    const result = await engine.run(
      {
        query: '500m buffer around Cape Town Station',
        center: [18.4241, -33.9249],
        stepOverrides: {
          '1': { radiusMeters: 1000 },
        },
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's-override',
        traceId: 'trace-override',
        budgetRemainingCent: 20,
      }
    );

    assert.equal(observedInputs.length, 1);
    assert.equal(observedInputs[0].radiusMeters, 1000);
    assert.ok(result.badges.includes('budget-limited'));
    assert.equal(result.totalCostCent, 10);
  });
});
