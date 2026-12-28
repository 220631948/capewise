/**
 * ============================================================
 * FILE: src/agent-core/__tests__/parallelGroups.test.ts
 * PURPOSE:
 *   Unit and integration tests for explicit parallel step groups:
 *     - validateDagPlan parallelGroup invariants (intra-group $step rejection,
 *       contiguity/non-interleaving, group size cap, backwards compatibility)
 *     - deterministicPlanner parcel_due_diligence parallelGroup tagging
 *     - AgentEngine.run bounded concurrency (cap 4), deterministic post-group
 *       ordering of stepResults/evidence/answer, BudgetGovernor reserve/commit/
 *       rollback, and AbortSignal mid-group cancellation.
 * ============================================================
 */

import { describe, it, mock } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  BudgetGovernor,
  MAX_PARALLEL_CONCURRENCY,
  MAX_PARALLEL_GROUP_SIZE,
  plan,
  validateDagPlan,
  type AgentStreamEvent,
  type CapeWiseTool,
  type EvidenceItem,
} from '../index';
import { LLM_PLANNER_SYSTEM_PROMPT } from '../planner/llmPlanner';

function makeEvidence(id: string, toolName: string, tier: 0 | 1 | 2 = 1): EvidenceItem {
  return {
    id,
    source: `${toolName} source`,
    sourceUrl: `https://example.test/${toolName}`,
    toolName,
    capturedAt: '2026-12-27T00:00:00.000Z',
    geometryType: 'point',
    confidence: 'high',
    tier,
    assertions: [`assertion from ${toolName}`],
  };
}

function makeTool(
  name: string,
  handler: CapeWiseTool['handler'],
  costEstimateCent = 0
): CapeWiseTool {
  return {
    name,
    description: `test tool ${name}`,
    inputSchema: {},
    tier: 'planning',
    costEstimateCent,
    requiresAuth: false,
    egress: [],
    handler,
  };
}

describe('parallelGroups — validateDagPlan', () => {
  it('rejects plans where two steps in the same parallelGroup have a $step dependency between them', () => {
    const res = validateDagPlan({
      intent: 'parcel_due_diligence',
      query: 'Check parcel',
      steps: [
        {
          stepId: '1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 500 },
          rationale: 'Create buffer',
          parallelGroup: 'grp_a',
        },
        {
          stepId: '2',
          toolName: 'cct_parcels',
          input: { polygonJson: { $step: '1', field: 'geometry' } },
          rationale: 'Fetch parcels inside buffer',
          parallelGroup: 'grp_a',
        },
        {
          stepId: '3',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'Compile evidence',
        },
      ],
    });

    assert.equal(res.valid, false);
    assert.match(res.error ?? '', /same parallelGroup/);
  });

  it('rejects non-contiguous / interleaved parallelGroup definitions', () => {
    const res = validateDagPlan({
      intent: 'parcel_due_diligence',
      query: 'Check parcel',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'Zoning',
          parallelGroup: 'grp_a',
        },
        {
          stepId: '2',
          toolName: 'flood_risk',
          input: { center: [18.4241, -33.9249] },
          rationale: 'Ungrouped barrier',
        },
        {
          stepId: '3',
          toolName: 'cct_valuations',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'Valuations',
          parallelGroup: 'grp_a',
        },
      ],
    });

    assert.equal(res.valid, false);
    assert.match(res.error ?? '', /contiguous/i);
  });

  it('rejects empty or whitespace-only parallelGroup values', () => {
    const res = validateDagPlan({
      intent: 'zoning_at_point',
      query: 'Zoning',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'Zoning',
          parallelGroup: '   ',
        },
      ],
    });

    assert.equal(res.valid, false);
    assert.match(res.error ?? '', /invalid parallelGroup/i);
  });

  it('rejects a parallelGroup exceeding MAX_PARALLEL_GROUP_SIZE', () => {
    const steps = Array.from({ length: MAX_PARALLEL_GROUP_SIZE + 1 }, (_, i) => ({
      stepId: String(i + 1),
      toolName: 'cct_zoning',
      input: { lngLat: [18.4241, -33.9249] },
      rationale: `Lookup ${i + 1}`,
      parallelGroup: 'oversized',
    }));

    const res = validateDagPlan({
      intent: 'parcel_due_diligence',
      query: 'Too many concurrent steps',
      steps,
    });

    assert.equal(res.valid, false);
    assert.match(res.error ?? '', /exceeding max limit/i);
  });

  it('accepts valid parallel groups and cross-group $step references, plus legacy ungrouped plans', () => {
    const validParallel = validateDagPlan({
      intent: 'parcel_due_diligence',
      query: 'Multi-stage query',
      steps: [
        {
          stepId: '1',
          toolName: 'spatial_buffer',
          input: { center: [18.4241, -33.9249], radiusMeters: 300 },
          rationale: 'Buffer',
          parallelGroup: 'stage_1',
        },
        {
          stepId: '2',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'Zoning',
          parallelGroup: 'stage_1',
        },
        {
          stepId: '3',
          toolName: 'cct_parcels',
          input: { polygonJson: { $step: '1', field: 'geometry' } },
          rationale: 'Parcels from earlier group',
        },
        {
          stepId: '4',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'Compile',
        },
      ],
    });
    assert.equal(validParallel.valid, true, validParallel.error);

    const legacyUngrouped = validateDagPlan({
      intent: 'zoning_at_point',
      query: 'Check zoning',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'Zoning',
        },
        {
          stepId: '2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'Compile',
        },
      ],
    });
    assert.equal(legacyUngrouped.valid, true, legacyUngrouped.error);
  });
});

describe('parallelGroups — planners', () => {
  it('tags parcel_due_diligence lookup steps with a shared parallelGroup and leaves evidence_compile ungrouped', () => {
    const fourLookupPlan = plan({
      query: 'Full planning due diligence here',
      center: [18.4241, -33.9249],
    });
    assert.equal(fourLookupPlan.intent, 'parcel_due_diligence');
    assert.equal(fourLookupPlan.steps.length, 5);
    const group4 = fourLookupPlan.steps[0].parallelGroup;
    assert.ok(group4 && group4.length > 0);
    for (let i = 0; i < 4; i += 1) {
      assert.equal(fourLookupPlan.steps[i].parallelGroup, group4);
    }
    assert.equal(fourLookupPlan.steps[4].toolName, 'evidence_compile');
    assert.equal(fourLookupPlan.steps[4].parallelGroup, undefined);
    assert.equal(validateDagPlan(fourLookupPlan).valid, true);

    const fiveLookupPlan = plan({
      query: 'Full planning due diligence for erf 20488-RE in Hunters Creek built in 1950',
      center: [18.4241, -33.9249],
    });
    assert.equal(fiveLookupPlan.intent, 'parcel_due_diligence');
    assert.equal(fiveLookupPlan.steps.length, 6);
    const group5 = fiveLookupPlan.steps[0].parallelGroup;
    assert.ok(group5 && group5.length > 0);
    for (let i = 0; i < 5; i += 1) {
      assert.equal(fiveLookupPlan.steps[i].parallelGroup, group5);
    }
    assert.equal(fiveLookupPlan.steps[5].toolName, 'evidence_compile');
    assert.equal(fiveLookupPlan.steps[5].parallelGroup, undefined);
    assert.equal(validateDagPlan(fiveLookupPlan).valid, true);
  });

  it('documents parallelGroup in LLM_PLANNER_SYSTEM_PROMPT', () => {
    assert.match(LLM_PLANNER_SYSTEM_PROMPT, /parallelGroup/);
  });
});

describe('parallelGroups — AgentEngine.run execution, determinism, budget & cancellation', () => {
  it('preserves deterministic stepResults, evidence, and answer order even when slower tools finish later', async () => {
    const delays: Record<string, number> = {
      cct_zoning: 90,
      cct_valuations: 65,
      heritage_lookup: 40,
      flood_risk: 10,
      development_precedent: 20,
      evidence_compile: 0,
    };

    const completionOrder: string[] = [];
    let inFlight = 0;
    let maxInFlight = 0;
    let compileStartedAfterLookups = false;

    const createTimedTool = (name: string, sharedEvidenceId?: string) =>
      makeTool(name, async () => {
        if (name === 'evidence_compile') {
          compileStartedAfterLookups = completionOrder.length === 5;
          return { content: [{ type: 'json', data: { ok: true } }], evidence: [] };
        }
        inFlight += 1;
        if (inFlight > maxInFlight) maxInFlight = inFlight;
        await new Promise((r) => setTimeout(r, delays[name]));
        inFlight -= 1;
        completionOrder.push(name);
        const ev = [
          makeEvidence(`ev-${name}`, name, name === 'flood_risk' ? 0 : 1),
          ...(sharedEvidenceId ? [makeEvidence(sharedEvidenceId, name, 1)] : []),
        ];
        return {
          content: [{ type: 'text', text: `Finding from ${name}` }],
          evidence: ev,
        };
      });

    const tools: CapeWiseTool[] = [
      createTimedTool('cct_zoning', 'ev-shared'),
      createTimedTool('cct_valuations'),
      createTimedTool('heritage_lookup'),
      createTimedTool('flood_risk', 'ev-shared'),
      createTimedTool('development_precedent'),
      createTimedTool('evidence_compile'),
    ];

    const events: AgentStreamEvent[] = [];
    const engine = new AgentEngine(tools, {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date('2026-12-27T00:00:00.000Z'),
      newId: () => 'det-1',
    });

    const result = await engine.run(
      {
        query: 'Full planning due diligence for erf 20488-RE in Hunters Creek built in 1950',
        center: [18.4241, -33.9249],
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-det',
        budgetRemainingCent: 500,
      },
      (ev) => {
        events.push(ev);
      }
    );

    assert.equal(result.converged, true);
    assert.ok(maxInFlight > 1, `Expected concurrent execution, got maxInFlight=${maxInFlight}`);
    assert.ok(
      maxInFlight <= MAX_PARALLEL_CONCURRENCY,
      `Expected maxInFlight <= ${MAX_PARALLEL_CONCURRENCY}, got ${maxInFlight}`
    );
    assert.equal(compileStartedAfterLookups, true, 'evidence_compile must run only after group settles');

    // Verify faster tools actually finished before slower tools
    assert.notDeepEqual(
      completionOrder,
      ['cct_zoning', 'cct_valuations', 'heritage_lookup', 'flood_risk', 'development_precedent']
    );

    // stepResults must strictly match declared planned.steps order
    assert.deepEqual(
      result.stepResults.map((s) => s.toolName),
      [
        'cct_zoning',
        'cct_valuations',
        'heritage_lookup',
        'flood_risk',
        'development_precedent',
        'evidence_compile',
      ]
    );

    // Evidence must follow declared step order and deduplicate ev-shared in favor of cct_zoning (step 1)
    assert.deepEqual(
      result.evidence.map((e) => e.id),
      [
        'ev-cct_zoning',
        'ev-shared',
        'ev-cct_valuations',
        'ev-heritage_lookup',
        'ev-flood_risk',
        'ev-development_precedent',
      ]
    );
    const sharedEv = result.evidence.find((e) => e.id === 'ev-shared');
    assert.equal(sharedEv?.toolName, 'cct_zoning');

    // Answer prose lines must appear in declared step order
    const expectedProse = [
      'Finding from cct_zoning',
      'Finding from cct_valuations',
      'Finding from heritage_lookup',
      'Finding from flood_risk',
      'Finding from development_precedent',
    ].join('\n');
    assert.ok(result.answer.startsWith(expectedProse), `Unexpected answer order:\n${result.answer}`);

    // SSE events carry parallelGroup on lookup steps and omit it on evidence_compile
    const stepStarts = events.filter((e) => e.type === 'step_start');
    const stepCompletes = events.filter((e) => e.type === 'step_complete');
    assert.equal(stepStarts.length, 6);
    assert.equal(stepCompletes.length, 6);
    for (const ev of [...stepStarts, ...stepCompletes]) {
      if (ev.toolName === 'evidence_compile') {
        assert.equal(ev.parallelGroup, undefined);
      } else {
        assert.equal(ev.parallelGroup, 'due_diligence_lookups');
      }
    }
  });

  it('enforces BudgetGovernor pre-flight reserve, failure rollback, and budget-limited partial scheduling', async () => {
    const tools: CapeWiseTool[] = [
      makeTool(
        'cct_zoning',
        async () => ({
          content: [{ type: 'text', text: 'Zoning ok' }],
          evidence: [makeEvidence('ev-z', 'cct_zoning')],
        }),
        60
      ),
      makeTool(
        'cct_valuations',
        async () => {
          throw new Error('Upstream 503');
        },
        60
      ),
      makeTool(
        'heritage_lookup',
        async () => ({
          content: [{ type: 'text', text: 'Heritage ok' }],
          evidence: [makeEvidence('ev-h', 'heritage_lookup')],
        }),
        60
      ),
      makeTool(
        'flood_risk',
        async () => ({
          content: [{ type: 'text', text: 'Flood should be skipped by budget' }],
          evidence: [],
        }),
        60
      ),
      makeTool('evidence_compile', async () => ({ content: [], evidence: [] }), 0),
    ];

    const engine = new AgentEngine(tools, {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date('2026-12-27T00:00:00.000Z'),
      newId: () => 'budget-1',
    });

    // Budget = 180 cents: fits 3 steps (60 * 3 = 180), skips 4th (flood_risk).
    // cct_valuations fails and rolls back its 60 cents, so totalCostCent = 120.
    const result = await engine.run(
      {
        query: 'Full planning due diligence here',
        center: [18.4241, -33.9249],
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-budget',
        budgetRemainingCent: 180,
      }
    );

    assert.equal(result.totalCostCent, 120);
    assert.equal(result.stepResults.length, 3);
    assert.deepEqual(
      result.stepResults.map((s) => ({ tool: s.toolName, ok: s.ok })),
      [
        { tool: 'cct_zoning', ok: true },
        { tool: 'cct_valuations', ok: false },
        { tool: 'heritage_lookup', ok: true },
      ]
    );
    assert.ok(result.badges.includes('partial'));
    assert.ok(result.badges.includes('budget-limited'));
  });

  it('aborts all active group requests on AbortSignal and rolls back uncommitted budget reservations', async () => {
    const controller = new AbortController();
    const abortedTools: string[] = [];
    const emittedEvents: AgentStreamEvent[] = [];
    let startedCount = 0;

    let allStartedResolve!: () => void;
    const allStarted = new Promise<void>((resolve) => {
      allStartedResolve = resolve;
    });

    const reserveSpy = mock.method(BudgetGovernor.prototype, 'reserve');
    const rollbackSpy = mock.method(BudgetGovernor.prototype, 'rollback');
    const commitSpy = mock.method(BudgetGovernor.prototype, 'commit');

    const makeAbortableTool = (name: string) =>
      makeTool(
        name,
        async (_input, ctx) =>
          new Promise((_resolve, reject) => {
            startedCount += 1;
            if (startedCount === 4) {
              allStartedResolve();
            }
            const onAbort = () => {
              abortedTools.push(name);
              const err = new Error(`Aborted ${name}`);
              err.name = 'AbortError';
              reject(err);
            };
            if (ctx.signal?.aborted) {
              onAbort();
              return;
            }
            ctx.signal?.addEventListener('abort', onAbort, { once: true });
          }),
        25
      );

    const tools: CapeWiseTool[] = [
      makeAbortableTool('cct_zoning'),
      makeAbortableTool('cct_valuations'),
      makeAbortableTool('heritage_lookup'),
      makeAbortableTool('flood_risk'),
      makeTool('evidence_compile', async () => ({ content: [], evidence: [] }), 0),
    ];

    const engine = new AgentEngine(tools, {
      fetch: globalThis.fetch.bind(globalThis),
      now: () => new Date('2026-12-27T00:00:00.000Z'),
      newId: () => 'cancel-1',
    });

    try {
      const runPromise = engine.run(
        {
          query: 'Full planning due diligence here',
          center: [18.4241, -33.9249],
        },
        {
          userId: 'u1',
          tenantId: 't1',
          sessionId: 's1',
          traceId: 'trace-cancel',
          budgetRemainingCent: 200,
          signal: controller.signal,
        },
        (ev) => {
          emittedEvents.push(ev);
        }
      );

      await allStarted;
      controller.abort();

      await assert.rejects(
        () => runPromise,
        (err: unknown) => err instanceof Error && err.name === 'AbortError'
      );

      assert.equal(abortedTools.length, 4, 'All 4 in-flight group requests must receive abort');
      assert.equal(reserveSpy.mock.callCount(), 4);
      assert.equal(rollbackSpy.mock.callCount(), 4, 'All 4 uncommitted reservations must roll back');
      assert.equal(commitSpy.mock.callCount(), 0, 'No reservations should commit after abort');
      assert.ok(
        !emittedEvents.some(
          (e) => e.type === 'step_complete' || e.type === 'done' || e.type === 'error'
        ),
        'No trailing step_complete, done, or error events after abort'
      );
    } finally {
      reserveSpy.mock.restore();
      rollbackSpy.mock.restore();
      commitSpy.mock.restore();
    }
  });
});
