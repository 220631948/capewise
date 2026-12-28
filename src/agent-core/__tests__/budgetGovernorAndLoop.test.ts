/**
 * ============================================================
 * FILE: src/agent-core/__tests__/budgetGovernorAndLoop.test.ts
 * PURPOSE:
 *   Unit and integration tests for BudgetGovernor token metering,
 *   planWithLlm / planHybrid budget enforcement and planSync fallback,
 *   registry tool cost invariants, AgentEngine step rollback, paired
 *   step_start/step_complete emission on budget rejection, per-step
 *   AbortSignal.timeout composition, and stac_sentinel_ndvi fetch/signal
 *   injection.
 *
 * RESPONSIBILITIES:
 *   - Verify planWithLlm sets maxOutputTokens, meters usageMetadata into
 *     BudgetGovernor in integer ZAR cents, rolls back on error, and falls
 *     back to planSync when budget is insufficient.
 *   - Verify every external-egress and LLM-backed tool has costEstimateCent > 0
 *     and pure local compute tools stay at 0 cents.
 *   - Verify AgentEngine stops with 'budget-limited' badge, rolls back
 *     reserved cents on throwing/timed-out tools, and emits paired
 *     step_start and step_complete on budget rejection.
 *   - Verify stac_sentinel_ndvi uses injected deps.fetch and aborts cleanly
 *     on ctx.signal timeout.
 *
 * ARCHITECTURE ROLE:
 *   Offline test suite for src/agent-core/ run via node:test + tsx.
 *
 * KEY ELEMENTS:
 *   - BudgetGovernor, estimateTokenCostCent, planWithLlm, planHybrid
 *   - AgentEngine, createDefaultRegistry, createStacSentinelNdviTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../index.ts
 *
 * DATA FLOW:
 *   Input: Synthetic RunRequests, stubbed generateContent/fetch, fake tools.
 *   Output: Deterministic assertions on costs, events, badges, and aborts.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to verify BudgetGovernor token metering, step
 *     rollbacks, paired events, tool costs, and per-step deadlines.
 *
 * AI AGENT NOTES:
 *   - Runs 100% offline with zero external network or Gemini API calls.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  BudgetGovernor,
  DEFAULT_PLANNER_MAX_OUTPUT_TOKENS,
  createDefaultRegistry,
  createStacSentinelNdviTool,
  estimateTokenCostCent,
  planHybrid,
  planWithLlm,
  type AgentEngineDeps,
  type AgentStreamEvent,
  type CapeWiseTool,
} from '../index.ts';

function makeStubDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T09:00:00Z'),
    newId: () => 'test-id-1',
    ...overrides,
  };
}

describe('BudgetGovernor token metering & planWithLlm', () => {
  it('sets maxOutputTokens and meters usageMetadata into BudgetGovernor in integer ZAR cents', async () => {
    const governor = new BudgetGovernor(200, 8);
    let capturedMaxOutputTokens: number | undefined;

    const plan = await planWithLlm(
      { query: 'Compare ecological corridors and heritage overlays near Woodstock' },
      'fake-key',
      undefined,
      {
        governor,
        maxOutputTokens: 768,
        estimatedCostCent: 20,
        generateContent: async (req) => {
          capturedMaxOutputTokens = req.config.maxOutputTokens;
          return {
            text: JSON.stringify({
              intent: 'unknown',
              query: 'Compare ecological corridors and heritage overlays near Woodstock',
              steps: [
                {
                  stepId: '1',
                  toolName: 'flood_risk',
                  rationale: 'Screen flood risk',
                  input: { center: [18.45, -33.93] },
                },
                {
                  stepId: '2',
                  toolName: 'evidence_compile',
                  rationale: 'Compile evidence',
                  input: { items: [] },
                },
              ],
            }),
            usageMetadata: {
              promptTokenCount: 800,
              candidatesTokenCount: 300,
              totalTokenCount: 1100,
            },
          };
        },
      }
    );

    assert.ok(plan, 'Expected valid DAG plan');
    assert.equal(capturedMaxOutputTokens, 768);

    const expectedCent = estimateTokenCostCent({
      promptTokenCount: 800,
      candidatesTokenCount: 300,
      totalTokenCount: 1100,
    });
    assert.ok(Number.isInteger(expectedCent) && expectedCent > 0);
    assert.equal(governor.getSpentCents(), expectedCent);
    assert.equal(governor.getRemainingCents(), 200 - expectedCent);
    assert.equal(governor.getPendingReservationCents(), 0);
    assert.equal(governor.getStepCount(), 0, 'Planning must not consume tool execution steps');
    assert.deepEqual(governor.getTokenUsage(), {
      promptTokens: 800,
      outputTokens: 300,
      totalTokens: 1100,
    });
  });

  it('defaults maxOutputTokens to DEFAULT_PLANNER_MAX_OUTPUT_TOKENS when omitted', async () => {
    let seenMaxTokens: number | undefined;
    const governor = new BudgetGovernor(200, 8);

    await planWithLlm(
      { query: 'Unusual composite spatial question' },
      'fake-key',
      undefined,
      {
        governor,
        generateContent: async (req) => {
          seenMaxTokens = req.config.maxOutputTokens;
          return { text: '' };
        },
      }
    );

    assert.equal(seenMaxTokens, DEFAULT_PLANNER_MAX_OUTPUT_TOKENS);
    assert.equal(governor.getPendingReservationCents(), 0, 'Empty response must roll back reservation');
    assert.equal(governor.getRemainingCents(), 200);
  });

  it('falls back to planSync without calling LLM when BudgetGovernor rejects reservation', async () => {
    const governor = new BudgetGovernor(5, 8);
    let llmCalled = false;

    const plan = await planHybrid(
      { query: 'Synthesize multi-criteria ecological corridor analysis in Rondebosch' },
      'fake-key',
      undefined,
      {
        governor,
        estimatedCostCent: 15,
        generateContent: async () => {
          llmCalled = true;
          return { text: '{}' };
        },
      }
    );

    assert.equal(llmCalled, false, 'LLM must not be invoked when budget is insufficient');
    assert.equal(plan.intent, 'unknown');
    assert.ok(plan.steps.length > 0, 'planSync fallback should return deterministic steps');
    assert.equal(governor.getSpentCents(), 0);
    assert.equal(governor.getRemainingCents(), 5);
  });

  it('rolls back planning reservation and falls back to planSync when generateContent throws', async () => {
    const governor = new BudgetGovernor(100, 8);

    const plan = await planHybrid(
      { query: 'Complex multi-criteria spatial question in Observatory' },
      'fake-key',
      undefined,
      {
        governor,
        estimatedCostCent: 25,
        generateContent: async () => {
          throw new Error('Upstream Gemini 503');
        },
      }
    );

    assert.ok(plan.steps.length > 0);
    assert.equal(governor.getSpentCents(), 0);
    assert.equal(governor.getPendingReservationCents(), 0);
    assert.equal(governor.getRemainingCents(), 100);
  });
});

describe('Tool registry cost estimates & AgentEngine budget governance', () => {
  it('assigns non-zero costEstimateCent to every external-egress and LLM-backed tool while keeping local compute tools at 0', () => {
    const registry = createDefaultRegistry(makeStubDeps());
    const expectedZeroCost = new Set([
      'spatial_buffer',
      'spatial_intersection',
      'tax_udz_simulator',
      'flood_risk',
      'evidence_compile',
    ]);

    for (const tool of registry) {
      assert.ok(
        Number.isInteger(tool.costEstimateCent) && tool.costEstimateCent >= 0,
        `${tool.name} costEstimateCent must be a non-negative integer`
      );
      if (expectedZeroCost.has(tool.name)) {
        assert.equal(
          tool.costEstimateCent,
          0,
          `Pure local compute tool ${tool.name} should have costEstimateCent === 0`
        );
      } else {
        assert.ok(
          tool.costEstimateCent > 0,
          `External-egress or LLM-backed tool ${tool.name} must have costEstimateCent > 0 (got ${tool.costEstimateCent})`
        );
      }
    }
  });

  it('rolls back reserved cents when a tool throws so subsequent steps remain affordable', async () => {
    const failingTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Throws after reservation',
      inputSchema: { type: 'object' },
      tier: 'spatial',
      costEstimateCent: 40,
      requiresAuth: false,
      egress: ['services6.arcgis.com'],
      handler: async () => {
        throw new Error('ArcGIS upstream 502');
      },
    };
    const compileTool: CapeWiseTool = {
      name: 'evidence_compile',
      description: 'Charged step verifying rollback restored budget',
      inputSchema: { type: 'object' },
      tier: 'evidence',
      costEstimateCent: 40,
      requiresAuth: false,
      egress: [],
      handler: async () => ({
        content: [{ type: 'text', text: 'Compiled after rollback' }],
        evidence: [],
      }),
    };

    const engine = new AgentEngine([failingTool, compileTool], makeStubDeps());
    const result = await engine.run(
      { query: 'What is the zoning at this point?', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's-rollback',
        traceId: 'trace-rollback',
        budgetRemainingCent: 50,
      }
    );

    assert.equal(result.stepResults.length, 2);
    assert.equal(result.stepResults[0].ok, false);
    assert.match(result.stepResults[0].error ?? '', /ArcGIS upstream 502/);
    assert.equal(
      result.stepResults[1].ok,
      true,
      'Second step (40c) must succeed because first step (40c) rolled back out of 50c budget'
    );
    assert.equal(result.totalCostCent, 40, 'Only the committed second step should be billed');
    assert.ok(result.badges.includes('partial'));
  });

  it('emits both step_start and step_complete and records rejected step when budget denies a step', async () => {
    const expensiveZoning: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Expensive zoning lookup',
      inputSchema: { type: 'object' },
      tier: 'spatial',
      costEstimateCent: 60,
      requiresAuth: false,
      egress: ['services6.arcgis.com'],
      handler: async () => ({
        content: [{ type: 'text', text: 'SR1' }],
        evidence: [],
      }),
    };
    const compileTool: CapeWiseTool = {
      name: 'evidence_compile',
      description: 'Compile',
      inputSchema: { type: 'object' },
      tier: 'evidence',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: async () => ({
        content: [{ type: 'text', text: 'Compiled' }],
        evidence: [],
      }),
    };

    const events: AgentStreamEvent[] = [];
    const engine = new AgentEngine([expensiveZoning, compileTool], makeStubDeps());

    const result = await engine.run(
      { query: 'What is the zoning at this point?', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's-reject',
        traceId: 'trace-reject',
        budgetRemainingCent: 20,
      },
      (event) => {
        events.push(event);
      }
    );

    const starts = events.filter((e) => e.type === 'step_start');
    const completes = events.filter((e) => e.type === 'step_complete');
    assert.equal(starts.length, 1);
    assert.equal(completes.length, 1, 'Budget-rejected step must emit paired step_complete');
    assert.equal(completes[0].type === 'step_complete' && completes[0].ok, false);
    assert.match(
      completes[0].type === 'step_complete' ? (completes[0].error ?? '') : '',
      /Insufficient budget/
    );

    assert.equal(result.stepResults.length, 1);
    assert.equal(result.stepResults[0].ok, false);
    assert.equal(result.totalCostCent, 0);
    assert.ok(result.badges.includes('budget-limited'));
  });

  it('aborts a stalled step via per-step AbortSignal.timeout, rolls back cost, and completes cleanly', async () => {
    let observedSignalAborted = false;
    const stalledZoning: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'Stalled zoning lookup',
      inputSchema: { type: 'object' },
      tier: 'spatial',
      costEstimateCent: 35,
      requiresAuth: false,
      egress: ['services6.arcgis.com'],
      handler: async (_input, ctx) =>
        new Promise((resolve, reject) => {
          const pendingIo = setTimeout(
            () => resolve({ content: [{ type: 'text', text: 'too late' }], evidence: [] }),
            5000
          );
          ctx.signal?.addEventListener('abort', () => {
            clearTimeout(pendingIo);
            observedSignalAborted = true;
            const err = new Error('Step timed out');
            err.name = 'TimeoutError';
            reject(err);
          });
        }),
    };
    const compileTool: CapeWiseTool = {
      name: 'evidence_compile',
      description: 'Compile',
      inputSchema: { type: 'object' },
      tier: 'evidence',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: async () => ({
        content: [{ type: 'text', text: 'Done after timeout' }],
        evidence: [],
      }),
    };

    const engine = new AgentEngine(
      [stalledZoning, compileTool],
      makeStubDeps({ stepTimeoutMs: 40 })
    );

    const result = await engine.run(
      { query: 'What is the zoning at this point?', center: [18.4241, -33.9249] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's-step-timeout',
        traceId: 'trace-step-timeout',
        budgetRemainingCent: 100,
      }
    );

    assert.equal(observedSignalAborted, true, 'Per-step AbortSignal.timeout must fire');
    assert.equal(result.stepResults[0].ok, false);
    assert.equal(result.totalCostCent, 0, 'Timed-out step must roll back reserved cents');
    assert.ok(result.badges.includes('partial'));
  });
});

describe('stac_sentinel_ndvi fetch injection & signal forwarding', () => {
  it('uses injected deps.fetch and forwards ctx.signal', async () => {
    let fetchCalled = false;
    let receivedSignal: AbortSignal | undefined;

    const customFetch = (async (_url: unknown, init?: RequestInit) => {
      fetchCalled = true;
      receivedSignal = init?.signal ?? undefined;
      return new Response(
        JSON.stringify({
          features: [
            {
              id: 'S2A_TEST_SCENE',
              properties: {
                datetime: '2026-12-20T08:30:00Z',
                'eo:cloud_cover': 4.2,
              },
              assets: {
                red: { href: 'https://example.test/B04.tif' },
                nir: { href: 'https://example.test/B08.tif' },
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const tool = createStacSentinelNdviTool({ fetch: customFetch });
    const controller = new AbortController();
    const res = await tool.handler(
      { bbox: [18.4, -33.95, 18.45, -33.9] },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-stac-1',
        budgetRemainingCent: 100,
        signal: controller.signal,
      }
    );

    assert.equal(fetchCalled, true);
    assert.ok(receivedSignal instanceof AbortSignal, 'Must forward an AbortSignal to STAC fetch');
    assert.equal(receivedSignal.aborted, false);
    controller.abort();
    assert.equal(
      receivedSignal.aborted,
      true,
      'Aborting caller ctx.signal must abort the composed STAC fetch signal'
    );
    assert.equal(tool.costEstimateCent, 25);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].source, 'stac-sentinel2');
  });

  it('aborts cleanly when ctx.signal times out during STAC fetch', async () => {
    const stalledFetch = ((_url: unknown, init?: RequestInit) =>
      new Promise((resolve, reject) => {
        const pendingIo = setTimeout(() => resolve(new Response('{}')), 5000);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(pendingIo);
          const err = new Error('STAC fetch aborted by timeout');
          err.name = 'TimeoutError';
          reject(err);
        });
      })) as unknown as typeof fetch;

    const tool = createStacSentinelNdviTool({ fetch: stalledFetch });
    await assert.rejects(
      async () =>
        await tool.handler(
          { bbox: [18.4, -33.95, 18.45, -33.9] },
          {
            userId: 'u1',
            tenantId: 't1',
            sessionId: 's1',
            traceId: 'trace-stac-timeout',
            budgetRemainingCent: 100,
            signal: AbortSignal.timeout(35),
          }
        ),
      (err: unknown) =>
        err instanceof Error &&
        (err.name === 'TimeoutError' || err.name === 'AbortError')
    );
  });
});
