/**
 * ============================================================
 * FILE: src/agent-core/loop.waveScheduler.test.ts
 * PURPOSE:
 *   Unit and runtime tests for the wave-based topological DAG scheduler in
 *   AgentEngine (src/agent-core/loop.ts) and extractStepReferences
 *   (src/agent-core/planner/dagValidator.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify partitionStepsIntoWaves groups independent parcel_due_diligence
 *     steps into wave 1 and pins terminal evidence_compile to wave 2.
 *   - Verify dependent chains (parcels_in_buffer) execute in 4 strictly
 *     sequential waves with zero overlap across dependent steps.
 *   - Verify diamond/multi-branch DAGs respect $step wave barriers.
 *   - Verify determinism under reversed artificial delays: stepResults,
 *     evidence deduplication, answer, and step_complete order match planned
 *     step order.
 *   - Verify bounded concurrency <= 4 on 5-step waves.
 *   - Verify synchronous BudgetGovernor reservations respect
 *     ctx.budgetRemainingCent, badge skipped steps with 'budget-limited',
 *     and roll back failed step reservations.
 *   - Verify one tool failure in a wave does not cancel sibling tools.
 *   - Verify mid-wave AbortSignal cancellation stops pending waves and
 *     suppresses further onEvent callbacks.
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - partitionStepsIntoWaves tests
 *   - AgentEngine.run wave concurrency, determinism, budget, and abort tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./loop (AgentEngine, partitionStepsIntoWaves, DEFAULT_MAX_CONCURRENCY)
 *   - ./planner/deterministicPlanner (plan)
 *   - ./planner/dagValidator (extractStepReferences)
 *   - ./types
 *
 * DATA FLOW:
 *   Input: Synthetic RunRequests and stubbed CapeWiseTool registries.
 *   Output: Assertions on wave partitions, concurrency, ordering, budget, and events.
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial test suite for wave-based topological DAG scheduler.
 *
 * AI AGENT NOTES:
 *   - Runs completely offline without external HTTP calls or Gemini API keys.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  DEFAULT_MAX_CONCURRENCY,
  partitionStepsIntoWaves,
} from './loop';
import { plan as planSync } from './planner/deterministicPlanner';
import { extractStepReferences } from './planner/dagValidator';
import type {
  AgentEngineDeps,
  AgentPlanStep,
  AgentStreamEvent,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
} from './types';

const BASE_DEPS: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date('2026-12-27T00:00:00Z'),
  newId: () => 'trace-wave-test',
};

function makeCtx(overrides?: Partial<AgentToolContext>): AgentToolContext {
  return {
    userId: 'user-wave',
    tenantId: 'tenant-wave',
    sessionId: 'sess-wave',
    traceId: 'trace-wave',
    budgetRemainingCent: 500,
    ...overrides,
  };
}

function makeEvidence(id: string, toolName: string, source: string): EvidenceItem {
  return {
    id,
    source,
    sourceUrl: `https://example.test/${toolName}`,
    toolName,
    capturedAt: '2026-12-27T00:00:00Z',
    geometryType: 'point',
    confidence: 'high',
    tier: 1,
    assertions: [`assertion from ${toolName}`],
  };
}

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      const err = new Error('Aborted');
      err.name = 'AbortError';
      reject(err);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

describe('extractStepReferences & partitionStepsIntoWaves', () => {
  it('groups parcel_due_diligence independent data steps into wave 1 and pins evidence_compile to wave 2', () => {
    const planned = planSync({
      query: 'Full due diligence for Erf 1234 Sea Point built in 1950',
      center: [18.3892, -33.9178],
      erfNo: '1234',
      suburb: 'Sea Point',
    });

    assert.equal(planned.intent, 'parcel_due_diligence');
    const waves = partitionStepsIntoWaves(planned.steps);
    assert.equal(waves.length, 2);
    assert.deepEqual(
      waves[0].map((s) => s.toolName),
      ['cct_zoning', 'cct_valuations', 'heritage_lookup', 'flood_risk', 'development_precedent']
    );
    assert.deepEqual(
      waves[1].map((s) => s.toolName),
      ['evidence_compile']
    );
  });

  it('partitions parcels_in_buffer strictly into four sequential waves', () => {
    const planned = planSync({
      query: 'parcels within 500m of Cape Town Station',
      center: [18.4241, -33.9249],
      radiusMeters: 500,
    });

    assert.equal(planned.intent, 'parcels_in_buffer');
    const waves = partitionStepsIntoWaves(planned.steps);
    assert.equal(waves.length, 4);
    assert.deepEqual(
      waves.map((w) => w.map((s) => s.toolName)),
      [
        ['spatial_buffer'],
        ['cct_parcels'],
        ['spatial_intersection'],
        ['evidence_compile'],
      ]
    );
  });

  it('handles multi-branch diamond DAGs using extractStepReferences', () => {
    const steps: AgentPlanStep[] = [
      { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.4, -33.9] }, rationale: 'a' },
      { stepId: '2', toolName: 'cct_valuations', input: { lngLat: [18.4, -33.9] }, rationale: 'b' },
      { stepId: '3', toolName: 'spatial_buffer', input: { source: { $step: '1' } }, rationale: 'c' },
      { stepId: '4', toolName: 'flood_risk', input: { nested: [{ $step: '2', field: 'id' }] }, rationale: 'd' },
      { stepId: '5', toolName: 'spatial_intersection', input: { a: { $step: '3' }, b: { $step: '4' } }, rationale: 'e' },
      { stepId: '6', toolName: 'evidence_compile', input: { items: [] }, rationale: 'f' },
    ];

    assert.deepEqual(extractStepReferences(steps[3].input), ['2']);
    assert.deepEqual(extractStepReferences(steps[4].input), ['3', '4']);

    const waves = partitionStepsIntoWaves(steps);
    assert.deepEqual(
      waves.map((w) => w.map((s) => s.stepId)),
      [['1', '2'], ['3', '4'], ['5'], ['6']]
    );
  });
});

describe('AgentEngine wave execution', () => {
  it('runs parcels_in_buffer strictly sequentially across its four waves', async () => {
    let active = 0;
    let maxActive = 0;
    const executionOrder: string[] = [];

    const makeTool = (name: string, payload: unknown): CapeWiseTool => ({
      name,
      description: name,
      inputSchema: {},
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: async () => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        executionOrder.push(`start:${name}`);
        await delay(15);
        executionOrder.push(`end:${name}`);
        active -= 1;
        return {
          content: [
            { type: 'json', data: payload },
            ...(name === 'evidence_compile' ? [] : [{ type: 'text' as const, text: `ok:${name}` }]),
          ],
          evidence: name === 'evidence_compile' ? [] : [makeEvidence(`ev-${name}`, name, name)],
        };
      },
    });

    const registry: CapeWiseTool[] = [
      makeTool('spatial_buffer', { geometry: { type: 'Polygon', coordinates: [] } }),
      makeTool('cct_parcels', { features: [] }),
      makeTool('spatial_intersection', { count: 0 }),
      makeTool('evidence_compile', { count: 0, items: [] }),
    ];

    const engine = new AgentEngine(registry, BASE_DEPS);
    const result = await engine.run(
      {
        query: 'parcels within 500m of Cape Town Station',
        center: [18.4241, -33.9249],
        radiusMeters: 500,
      },
      makeCtx()
    );

    assert.equal(result.converged, true);
    assert.equal(maxActive, 1, 'Dependent serial chain must never overlap');
    assert.deepEqual(executionOrder, [
      'start:spatial_buffer',
      'end:spatial_buffer',
      'start:cct_parcels',
      'end:cct_parcels',
      'start:spatial_intersection',
      'end:spatial_intersection',
      'start:evidence_compile',
      'end:evidence_compile',
    ]);
  });

  it('preserves deterministic planned order for stepResults, evidence, answer, and events under reversed artificial delays while capping concurrency at 4', async () => {
    let active = 0;
    let maxActive = 0;
    let evidenceCompileStartedAfterAllData = false;
    const completedDataTools = new Set<string>();

    const delaysMs: Record<string, number> = {
      cct_zoning: 90,
      cct_valuations: 70,
      heritage_lookup: 50,
      flood_risk: 10,
      development_precedent: 30,
      evidence_compile: 5,
    };

    const makeTool = (name: string): CapeWiseTool => ({
      name,
      description: name,
      inputSchema: {},
      tier: name === 'evidence_compile' ? 'evidence' : 'planning',
      costEstimateCent: 0,
      requiresAuth: false,
      egress: [],
      handler: async () => {
        if (name === 'evidence_compile') {
          evidenceCompileStartedAfterAllData = completedDataTools.size === 5;
        }
        active += 1;
        maxActive = Math.max(maxActive, active);
        await delay(delaysMs[name]);
        active -= 1;
        if (name !== 'evidence_compile') {
          completedDataTools.add(name);
        }

        if (name === 'evidence_compile') {
          return {
            content: [{ type: 'json', data: { count: 0, items: [] } }],
            evidence: [],
          };
        }

        // cct_zoning and heritage_lookup both emit 'ev-shared' to verify planned-order dedup
        const evidence: EvidenceItem[] = [makeEvidence(`ev-${name}`, name, `src-${name}`)];
        if (name === 'cct_zoning' || name === 'heritage_lookup') {
          evidence.push(makeEvidence('ev-shared', name, `shared-from-${name}`));
        }
        return {
          content: [{ type: 'text', text: `Finding from ${name}` }],
          evidence,
        };
      },
    });

    const registry = Object.keys(delaysMs).map(makeTool);
    const events: AgentStreamEvent[] = [];
    const engine = new AgentEngine(registry, BASE_DEPS);

    const result = await engine.run(
      {
        query: 'Full due diligence for Erf 1234 Sea Point',
        center: [18.3892, -33.9178],
        erfNo: '1234',
        suburb: 'Sea Point',
      },
      makeCtx(),
      (event) => {
        events.push(event);
      }
    );

    assert.equal(result.converged, true);
    assert.equal(evidenceCompileStartedAfterAllData, true, 'evidence_compile must run after all wave-1 data steps finish');
    assert.ok(maxActive > 1, `Expected concurrent execution, got maxActive=${maxActive}`);
    assert.ok(
      maxActive <= DEFAULT_MAX_CONCURRENCY,
      `Expected concurrency <= ${DEFAULT_MAX_CONCURRENCY}, got ${maxActive}`
    );

    const expectedOrder = [
      'cct_zoning',
      'cct_valuations',
      'heritage_lookup',
      'flood_risk',
      'development_precedent',
      'evidence_compile',
    ];
    assert.deepEqual(
      result.stepResults.map((s) => s.toolName),
      expectedOrder
    );

    // step_complete events must be emitted in deterministic planned order
    const completedEvents = events
      .filter((e): e is Extract<AgentStreamEvent, { type: 'step_complete' }> => e.type === 'step_complete')
      .map((e) => e.toolName);
    assert.deepEqual(completedEvents, expectedOrder);

    // Deduplicated shared evidence must keep the first planned tool (cct_zoning), not faster heritage_lookup
    const shared = result.evidence.find((e) => e.id === 'ev-shared');
    assert.ok(shared);
    assert.equal(shared.source, 'shared-from-cct_zoning');

    // Answer text lines must appear in exact planned order
    const idxZoning = result.answer.indexOf('Finding from cct_zoning');
    const idxVal = result.answer.indexOf('Finding from cct_valuations');
    const idxHeritage = result.answer.indexOf('Finding from heritage_lookup');
    const idxFlood = result.answer.indexOf('Finding from flood_risk');
    const idxPrec = result.answer.indexOf('Finding from development_precedent');
    assert.ok(idxZoning >= 0 && idxZoning < idxVal && idxVal < idxHeritage && idxHeritage < idxFlood && idxFlood < idxPrec);
  });

  it('respects ctx.budgetRemainingCent during concurrent reservations, marks skipped steps budget-limited, and rolls back failed reservations', async () => {
    const executed: string[] = [];

    const makeBudgetTool = (name: string, cost: number, shouldFail = false): CapeWiseTool => ({
      name,
      description: name,
      inputSchema: {},
      tier: 'planning',
      costEstimateCent: cost,
      requiresAuth: false,
      egress: [],
      handler: async () => {
        executed.push(name);
        await delay(20);
        if (shouldFail) {
          throw new Error(`${name} upstream failure`);
        }
        return {
          content: [{ type: 'text', text: `${name} ok` }],
          evidence: [makeEvidence(`ev-${name}`, name, name)],
        };
      },
    });

    // Budget = 100c:
    //   step 1 cct_zoning (40c) -> reserved (rem 60c), fails -> rolled back!
    //   step 2 cct_valuations (50c) -> reserved (rem 10c), succeeds -> committed (spent 50c)
    //   step 3 heritage_lookup (30c) -> checkStep fails (10c < 30c) -> skipped, badge 'budget-limited'
    //   step 4 flood_risk (0c) -> skipped because wave stopped scheduling after budget limit
    //   step 5 evidence_compile (0c) -> skipped because budgetLimited broke wave loop
    const registry: CapeWiseTool[] = [
      makeBudgetTool('cct_zoning', 40, true),
      makeBudgetTool('cct_valuations', 50, false),
      makeBudgetTool('heritage_lookup', 30, false),
      makeBudgetTool('flood_risk', 0, false),
      makeBudgetTool('evidence_compile', 0, false),
    ];

    const engine = new AgentEngine(registry, BASE_DEPS);
    const result = await engine.run(
      {
        query: 'Full due diligence for this parcel',
        center: [18.3892, -33.9178],
      },
      makeCtx({ budgetRemainingCent: 100 })
    );

    assert.deepEqual(executed.sort(), ['cct_valuations', 'cct_zoning']);
    assert.equal(result.totalCostCent, 50, 'Failed cct_zoning reservation (40c) must be rolled back');
    assert.ok(result.badges.includes('budget-limited'), 'Skipped steps must add budget-limited badge');
    assert.ok(result.badges.includes('partial'), 'Failed sibling step must add partial badge');
    assert.equal(result.stepResults.length, 2);
    assert.equal(result.stepResults[0].toolName, 'cct_zoning');
    assert.equal(result.stepResults[0].ok, false);
    assert.equal(result.stepResults[1].toolName, 'cct_valuations');
    assert.equal(result.stepResults[1].ok, true);
  });

  it('aborts mid-wave on ctx.signal, stops pending waves, and suppresses further onEvent callbacks', async () => {
    const controller = new AbortController();
    const executed: string[] = [];
    const events: AgentStreamEvent[] = [];

    const makeAbortableTool = (name: string, delayMs: number, triggerAbort = false): CapeWiseTool => ({
      name,
      description: name,
      inputSchema: {},
      tier: 'planning',
      costEstimateCent: 25,
      requiresAuth: false,
      egress: [],
      handler: async (_input, ctx) => {
        executed.push(name);
        if (triggerAbort) {
          await delay(delayMs, ctx.signal);
          controller.abort();
          return {
            content: [{ type: 'text', text: `${name} finished just as abort fired` }],
            evidence: [makeEvidence(`ev-${name}`, name, name)],
          };
        }
        await delay(delayMs, ctx.signal);
        return {
          content: [{ type: 'text', text: `${name} ok` }],
          evidence: [makeEvidence(`ev-${name}`, name, name)],
        };
      },
    });

    const registry: CapeWiseTool[] = [
      makeAbortableTool('cct_zoning', 15, true),
      makeAbortableTool('cct_valuations', 200, false),
      makeAbortableTool('heritage_lookup', 200, false),
      makeAbortableTool('flood_risk', 200, false),
      makeAbortableTool('evidence_compile', 10, false),
    ];

    const engine = new AgentEngine(registry, BASE_DEPS);
    await assert.rejects(
      () =>
        engine.run(
          {
            query: 'Full due diligence for this parcel',
            center: [18.3892, -33.9178],
          },
          makeCtx({ signal: controller.signal }),
          (event) => {
            events.push(event);
          }
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError'
    );

    assert.ok(!executed.includes('evidence_compile'), 'Wave 2 must not run after mid-wave abort');
    assert.ok(
      !events.some(
        (e) =>
          e.type === 'evidence_captured' ||
          e.type === 'step_complete' ||
          e.type === 'done' ||
          e.type === 'error'
      ),
      'No evidence_captured, step_complete, done, or error events may be emitted after abort'
    );
  });
});
