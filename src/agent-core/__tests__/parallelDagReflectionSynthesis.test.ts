/**
 * ============================================================
 * FILE: src/agent-core/__tests__/parallelDagReflectionSynthesis.test.ts
 * PURPOSE:
 *   Unit and integration tests for:
 *   - Parallel DAG wave execution and $step dependency ordering
 *   - BudgetGovernor atomic pre-wave reservation, rollback on failure,
 *     and MAX_STEPS / budget-limited reflection halting
 *   - Bounded 2-iteration observe-reflect-replan loop with validateDagPlan
 *   - Citation-enforced Gemini synthesis, reasoning_token streaming,
 *     JSON-only prose synthesis, SCRUB_KEYS PII scrubbing, D9 grounding
 *     rejection & fallback, and AbortSignal propagation.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  MAX_REFLECTION_ITERATIONS,
  MAX_STEPS,
  partitionPlanIntoWaves,
  validateDagPlan,
  verifyD9Grounding,
  type AgentEngineDeps,
  type AgentPlan,
  type AgentStreamEvent,
  type CapeWiseTool,
  type EvidenceItem,
  type ToolResult,
} from '../index';

const baseCtx = {
  userId: 'analyst-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-parallel-1',
  budgetRemainingCent: 500,
};

function makeDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T10:00:00Z'),
    newId: () => 'id-1',
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    id: 'ev-tier1-1',
    source: 'cct-open-data',
    sourceUrl: 'https://citymaps.capetown.gov.za',
    toolName: 'cct_zoning',
    capturedAt: '2026-12-28T10:00:00Z',
    geometryType: 'point',
    confidence: 'high',
    tier: 1,
    assertions: ['Zoning is MU2'],
    ...overrides,
  };
}

function makeTool(
  name: string,
  handler: CapeWiseTool['handler'],
  costEstimateCent: number = 0
): CapeWiseTool {
  return {
    name,
    description: `test stub ${name}`,
    inputSchema: { type: 'object', properties: {} },
    tier: 'spatial',
    costEstimateCent,
    requiresAuth: true,
    egress: [],
    handler,
  };
}

describe('Parallel DAG waves & $step dependencies', () => {
  it('partitions independent steps into wave 0, $step dependents into later waves, and trailing evidence_compile last', () => {
    const plan: AgentPlan = {
      intent: 'parcel_due_diligence',
      query: 'full due diligence',
      steps: [
        { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'zoning' },
        { stepId: '2', toolName: 'flood_risk', input: { center: [18.42, -33.92] }, rationale: 'flood' },
        { stepId: '3', toolName: 'spatial_buffer', input: { center: [18.42, -33.92], radiusMeters: 500 }, rationale: 'buf' },
        { stepId: '4', toolName: 'cct_parcels', input: { polygonJson: { $step: '3', field: 'geometry' } }, rationale: 'parcels' },
        { stepId: '5', toolName: 'spatial_intersection', input: { parcels: { $step: '4' }, buffer: { $step: '3' } }, rationale: 'intersect' },
        { stepId: '6', toolName: 'evidence_compile', input: { items: [] }, rationale: 'compile' },
      ],
    };

    const waves = partitionPlanIntoWaves(plan.steps);
    assert.equal(waves.length, 4);
    assert.deepEqual(waves[0].map((s) => s.stepId), ['1', '2', '3']);
    assert.deepEqual(waves[1].map((s) => s.stepId), ['4']);
    assert.deepEqual(waves[2].map((s) => s.stepId), ['5']);
    assert.deepEqual(waves[3].map((s) => s.stepId), ['6']);
  });

  it('executes independent wave steps concurrently while $step-dependent steps wait for upstream waves', async () => {
    let activeConcurrent = 0;
    let maxObservedConcurrent = 0;
    const executionOrder: string[] = [];

    const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

    const registry: CapeWiseTool[] = [
      makeTool('cct_zoning', async () => {
        activeConcurrent += 1;
        maxObservedConcurrent = Math.max(maxObservedConcurrent, activeConcurrent);
        await wait(35);
        executionOrder.push('cct_zoning');
        activeConcurrent -= 1;
        return {
          content: [{ type: 'json', data: { zoning: 'MU2' } }],
          evidence: [makeEvidence({ id: 'ev-zoning', toolName: 'cct_zoning', tier: 1 })],
        };
      }),
      makeTool('flood_risk', async () => {
        activeConcurrent += 1;
        maxObservedConcurrent = Math.max(maxObservedConcurrent, activeConcurrent);
        await wait(35);
        executionOrder.push('flood_risk');
        activeConcurrent -= 1;
        return {
          content: [{ type: 'json', data: { riskLevel: 'low' } }],
          evidence: [makeEvidence({ id: 'ev-flood', toolName: 'flood_risk', source: 'computed', tier: 0 })],
        };
      }),
      makeTool('spatial_intersection', async (input) => {
        executionOrder.push('spatial_intersection');
        assert.equal(input.zoningCode, 'MU2');
        return {
          content: [{ type: 'text', text: 'Intersection confirmed for MU2 parcel.' }],
          evidence: [makeEvidence({ id: 'ev-int', toolName: 'spatial_intersection', source: 'computed', tier: 0 })],
        };
      }),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'parcel_due_diligence',
          query: 'parallel due diligence',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'zoning' },
            { stepId: '2', toolName: 'flood_risk', input: { center: [18.42, -33.92] }, rationale: 'flood' },
            { stepId: '3', toolName: 'spatial_intersection', input: { zoningCode: { $step: '1', field: 'zoning' } }, rationale: 'join' },
          ],
        }),
      })
    );

    const run = await engine.run({ query: 'parallel due diligence', center: [18.42, -33.92] }, baseCtx);
    assert.equal(run.converged, true);
    assert.equal(maxObservedConcurrent, 2, 'Wave 0 steps must run concurrently');
    assert.equal(executionOrder[2], 'spatial_intersection', 'Dependent step must run after upstream wave');
  });

  it('fails fast when a step references a missing $step dependency', async () => {
    const registry: CapeWiseTool[] = [
      makeTool('cct_parcels', async () => ({
        content: [{ type: 'text', text: 'should not run' }],
        evidence: [],
      })),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'parcels_in_buffer',
          query: 'missing ref',
          steps: [
            {
              stepId: '1',
              toolName: 'cct_parcels',
              input: { polygonJson: { $step: '99', field: 'geometry' } },
              rationale: 'broken ref',
            },
          ],
        }),
      })
    );

    const run = await engine.run({ query: 'missing ref', center: [18.42, -33.92] }, baseCtx);
    assert.equal(run.converged, false);
    assert.equal(run.stepResults[0].ok, false);
    assert.match(run.stepResults[0].error ?? '', /references step 99 which is unavailable/);
    assert.ok(run.badges.includes('partial'));
  });
});

describe('BudgetGovernor parallel rollback & bounded reflection loop', () => {
  it('rolls back failed parallel reservations and prevents concurrent waves from exceeding budgetRemainingCent', async () => {
    const registry: CapeWiseTool[] = [
      makeTool(
        'cct_zoning',
        async () => ({
          content: [{ type: 'text', text: 'Zoning: SR1' }],
          evidence: [makeEvidence({ id: 'ev-z1', tier: 1 })],
        }),
        60
      ),
      makeTool(
        'flood_risk',
        async () => {
          throw new Error('Transient flood service timeout');
        },
        60
      ),
      makeTool(
        'heritage_lookup',
        async () => ({
          content: [{ type: 'text', text: 'Heritage: none' }],
          evidence: [makeEvidence({ id: 'ev-h1', toolName: 'heritage_lookup', tier: 1 })],
        }),
        60
      ),
    ];

    // Budget = 120 cents: steps 1 (60c) and 2 (60c) fit in wave 0; step 3 (60c) exceeds 120c and is budget-limited.
    // Step 2 fails, so its 60c reservation is rolled back -> totalCostCent must be 60 (only step 1 committed).
    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'parcel_due_diligence',
          query: 'budget test',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'zoning' },
            { stepId: '2', toolName: 'flood_risk', input: { center: [18.42, -33.92] }, rationale: 'flood' },
            { stepId: '3', toolName: 'heritage_lookup', input: { center: [18.42, -33.92] }, rationale: 'heritage' },
          ],
        }),
      })
    );

    const run = await engine.run(
      { query: 'budget test', center: [18.42, -33.92] },
      { ...baseCtx, budgetRemainingCent: 120 }
    );

    assert.equal(run.totalCostCent, 60, 'Failed step reservation must be rolled back');
    assert.equal(run.stepResults.length, 2, 'Third step must not run when wave reservation exceeds budget');
    assert.ok(run.badges.includes('budget-limited'));
    assert.ok(run.badges.includes('partial'));
  });

  it('recovers from a failed/empty wave via bounded reflection and caps reflection at 2 iterations', async () => {
    let reflectCalls = 0;
    let attempt = 0;

    const registry: CapeWiseTool[] = [
      makeTool('cct_zoning', async () => {
        attempt += 1;
        if (attempt === 1) {
          return {
            content: [{ type: 'json', data: { features: [] } }],
            evidence: [],
          };
        }
        return {
          content: [{ type: 'json', data: { zoning: 'GB5', erfNo: '20488' } }],
          evidence: [makeEvidence({ id: 'ev-recovered', toolName: 'cct_zoning', tier: 1 })],
        };
      }),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'zoning_at_point',
          query: 'recover empty zoning',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'initial' },
          ],
        }),
        reflect: async (input) => {
          reflectCalls += 1;
          assert.equal(input.iteration, 1);
          assert.ok(input.reasons.some((r) => r.includes('empty data')));
          return {
            intent: 'zoning_at_point',
            query: input.request.query,
            steps: [
              {
                stepId: 'r1_1',
                toolName: 'cct_zoning',
                input: { lngLat: [18.421, -33.921] },
                rationale: 'retry with offset centroid',
              },
            ],
          };
        },
      })
    );

    const events: AgentStreamEvent[] = [];
    const run = await engine.run(
      { query: 'recover empty zoning', center: [18.42, -33.92] },
      baseCtx,
      (ev) => {
        events.push(ev);
      }
    );

    assert.equal(reflectCalls, 1);
    assert.equal(run.stepResults.length, 2);
    assert.ok(run.evidence.some((e) => e.id === 'ev-recovered'));
    assert.ok(
      events.some((e) => e.type === 'reasoning_token' && e.token.includes('Reflecting')),
      'Reflection must emit reasoning_token'
    );
  });

  it('halts reflection after MAX_REFLECTION_ITERATIONS (2) and when MAX_STEPS is reached', async () => {
    let reflectCalls = 0;
    const registry: CapeWiseTool[] = [
      makeTool('cct_zoning', async () => {
        throw new Error('Upstream 503');
      }, 10),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'zoning_at_point',
          query: 'persistent failure',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'initial' },
          ],
        }),
        reflect: async (input) => {
          reflectCalls += 1;
          return {
            intent: 'zoning_at_point',
            query: input.request.query,
            steps: [
              {
                stepId: `r${input.iteration}_1`,
                toolName: 'cct_zoning',
                input: { lngLat: [18.42, -33.92] },
                rationale: `retry ${input.iteration}`,
              },
            ],
          };
        },
      })
    );

    const run = await engine.run({ query: 'persistent failure', center: [18.42, -33.92] }, baseCtx);
    assert.equal(reflectCalls, MAX_REFLECTION_ITERATIONS);
    assert.equal(run.stepResults.length, 1 + MAX_REFLECTION_ITERATIONS);
    assert.equal(run.totalCostCent, 0, 'All failed steps rolled back');
    assert.ok(run.badges.includes('partial'));

    // Also test halting reflection when MAX_STEPS is already reached
    let reflectAfterMaxSteps = 0;
    const eightSteps = Array.from({ length: MAX_STEPS }, (_, idx) => ({
      stepId: String(idx + 1),
      toolName: 'cct_zoning',
      input: { lngLat: [18.42, -33.92] },
      rationale: `step ${idx + 1}`,
    }));
    const maxStepEngine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'zoning_at_point',
          query: 'max steps reached',
          steps: eightSteps,
        }),
        reflect: async () => {
          reflectAfterMaxSteps += 1;
          return null;
        },
      })
    );
    const maxStepRun = await maxStepEngine.run(
      { query: 'max steps reached', center: [18.42, -33.92] },
      baseCtx
    );
    assert.equal(reflectAfterMaxSteps, 0);
    assert.equal(maxStepRun.stepResults.length, MAX_STEPS);
    assert.ok(maxStepRun.badges.includes('budget-limited'));
  });

  it('rejects invalid replanned DAGs via validateDagPlan', async () => {
    const validation = validateDagPlan(
      {
        intent: 'zoning_at_point',
        query: 'bad replan',
        steps: [
          { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'dup id' },
        ],
      },
      new Set(['1'])
    );
    assert.equal(validation.valid, false);
    assert.match(validation.error ?? '', /Duplicate stepId/);

    const registry: CapeWiseTool[] = [
      makeTool('cct_zoning', async () => {
        throw new Error('fail once');
      }),
    ];
    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'zoning_at_point',
          query: 'invalid replan',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'initial' },
          ],
        }),
        reflect: async () => ({
          intent: 'zoning_at_point',
          query: 'invalid replan',
          steps: [
            { stepId: 'r1_1', toolName: 'cct_zoning', input: { lngLat: [0, 0] }, rationale: 'null island' },
          ],
        }),
      })
    );

    const run = await engine.run({ query: 'invalid replan', center: [18.42, -33.92] }, baseCtx);
    assert.equal(run.stepResults.length, 1, 'Invalid replan must not execute');
    assert.ok(run.badges.includes('partial'));
  });
});

describe('Grounded synthesis, reasoning_token streaming, PII scrubbing, & D9 fallback', () => {
  it('strips SCRUB_KEYS PII fields before synthesis/reflection, synthesizes JSON-only outputs, and streams reasoning_token events', async () => {
    let seenBySynthesizer: unknown = null;
    const emittedTokens: string[] = [];

    const registry: CapeWiseTool[] = [
      makeTool('cct_valuations', async (): Promise<ToolResult> => ({
        content: [
          {
            type: 'json',
            data: {
              erfNo: '14920',
              suburb: 'CLAREMONT',
              zoning: 'GB1',
              owner: 'Jane Private Owner',
              ownerName: 'Jane Private Owner',
              idNumber: '8001015009087',
              owner_email: 'jane@example.com',
              titleDeedNumber: 'T12345/2020',
              bondAmount: 3500000,
              marketValue: 5200000,
              purchasePrice: 4100000,
            },
          },
        ],
        evidence: [makeEvidence({ id: 'ev-val-1', toolName: 'cct_valuations', tier: 1 })],
      })),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'valuation_lookup',
          query: 'summarize parcel 14920',
          steps: [
            { stepId: '1', toolName: 'cct_valuations', input: { lngLat: [18.46, -33.98] }, rationale: 'lookup' },
          ],
        }),
        synthesizer: async (input) => {
          seenBySynthesizer = input.stepResults;
          await input.onToken?.('Parcel ERF 14920 in CLAREMONT ');
          await input.onToken?.('is zoned GB1 [ev-val-1].');
          return 'Parcel ERF 14920 in CLAREMONT is zoned GB1 [ev-val-1].';
        },
      })
    );

    const run = await engine.run(
      { query: 'summarize parcel 14920', center: [18.46, -33.98] },
      baseCtx,
      (ev) => {
        if (ev.type === 'reasoning_token') {
          emittedTokens.push(ev.token);
        }
      }
    );

    const serialized = JSON.stringify(seenBySynthesizer);
    for (const forbidden of [
      'Jane Private Owner',
      '8001015009087',
      'jane@example.com',
      'T12345/2020',
      'bondAmount',
      'marketValue',
      'purchasePrice',
      'ownerName',
      'idNumber',
    ]) {
      assert.ok(!serialized.includes(forbidden), `PII/financial field leaked to LLM: ${forbidden}`);
    }
    assert.ok(serialized.includes('14920'));
    assert.ok(serialized.includes('GB1'));
    assert.deepEqual(emittedTokens, [
      'Parcel ERF 14920 in CLAREMONT ',
      'is zoned GB1 [ev-val-1].',
    ]);
    assert.match(run.answer, /ev-val-1/);
    assert.match(run.answer, /Sources \(1\):/);
    assert.match(run.answer, /Always verify against official municipal certificates/);
  });

  it('synthesizes JSON-only tool outputs into readable prose when Gemini is unavailable', async () => {
    const registry: CapeWiseTool[] = [
      makeTool('cct_parcels', async () => ({
        content: [
          {
            type: 'json',
            data: {
              type: 'FeatureCollection',
              features: [
                { type: 'Feature', properties: { erfNo: '101', owner: 'Secret Owner' }, geometry: null },
                { type: 'Feature', properties: { erfNo: '102' }, geometry: null },
              ],
            },
          },
        ],
        evidence: [makeEvidence({ id: 'ev-parcels-1', toolName: 'cct_parcels', tier: 1 })],
      })),
    ];

    const tokens: string[] = [];
    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'parcels_in_buffer',
          query: 'json only parcels',
          steps: [
            { stepId: '1', toolName: 'cct_parcels', input: { lngLat: [18.42, -33.92] }, rationale: 'parcels' },
          ],
        }),
        synthesizer: async () => null, // Simulate Gemini unavailable
      })
    );

    const run = await engine.run(
      { query: 'json only parcels', center: [18.42, -33.92] },
      baseCtx,
      (ev) => {
        if (ev.type === 'reasoning_token') tokens.push(ev.token);
      }
    );

    assert.match(run.answer, /returned 2 geospatial features/);
    assert.match(run.answer, /ev-parcels-1/);
    assert.ok(!run.answer.includes('Secret Owner'));
    assert.ok(tokens.length > 0, 'Must emit reasoning_token even on deterministic fallback');
  });

  it('rejects D9-violating ungrounded numeric/zoning/area/coordinate synthesis and falls back cleanly', async () => {
    assert.equal(verifyD9Grounding('Estimated value is R 4,500,000.', []).ok, false);
    assert.equal(verifyD9Grounding('The site is zoned MU2.', []).ok, false);
    assert.equal(verifyD9Grounding('Plot size is 850 m2.', []).ok, false);
    assert.equal(verifyD9Grounding('Located at [18.4241, -33.9249].', []).ok, false);
    assert.equal(verifyD9Grounding('General policy requires municipal approval.', []).ok, true);

    const registry: CapeWiseTool[] = [
      makeTool('gemini_area_summary', async () => ({
        content: [{ type: 'json', data: { note: 'No municipal records returned' } }],
        evidence: [makeEvidence({ id: 'ev-t2', source: 'gemini-area-summary', tier: 2 })],
      })),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'unknown',
          query: 'what is the valuation and zoning policy',
          steps: [
            { stepId: '1', toolName: 'gemini_area_summary', input: { center: [18.42, -33.92] }, rationale: 'summary' },
          ],
        }),
        synthesizer: async () => 'The parcel is zoned SR1 and valued at R 3,200,000.',
      })
    );

    const run = await engine.run(
      { query: 'what is the valuation and zoning policy', center: [18.42, -33.92] },
      baseCtx
    );

    assert.ok(!run.answer.includes('R 3,200,000'), 'Ungrounded valuation must be rejected');
    assert.ok(run.badges.includes('general-knowledge'));
    assert.match(run.answer, /Sources: none/);
    assert.match(run.answer, /unverified/);
    assert.match(run.answer, /Always verify against official municipal certificates/);
  });

  it('honors AbortSignal during parallel execution and streaming synthesis', async () => {
    const controller = new AbortController();
    const registry: CapeWiseTool[] = [
      makeTool('cct_zoning', async () => ({
        content: [{ type: 'text', text: 'Zoning: SR1' }],
        evidence: [makeEvidence({ id: 'ev-abort', tier: 1 })],
      })),
    ];

    const engine = new AgentEngine(
      registry,
      makeDeps({
        planner: async () => ({
          intent: 'zoning_at_point',
          query: 'abort during synthesis',
          steps: [
            { stepId: '1', toolName: 'cct_zoning', input: { lngLat: [18.42, -33.92] }, rationale: 'zoning' },
          ],
        }),
        synthesizer: async (input) => {
          await input.onToken?.('first ');
          controller.abort();
          await input.onToken?.('second');
          return 'first second';
        },
      })
    );

    const events: AgentStreamEvent[] = [];
    await assert.rejects(
      () =>
        engine.run(
          { query: 'abort during synthesis', center: [18.42, -33.92] },
          { ...baseCtx, signal: controller.signal },
          (ev) => {
            events.push(ev);
          }
        ),
      (err: unknown) => err instanceof Error && err.name === 'AbortError'
    );

    assert.ok(!events.some((e) => e.type === 'done'), 'Must not emit done after abort');
  });
});
