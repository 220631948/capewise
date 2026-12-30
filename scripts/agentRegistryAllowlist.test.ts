/**
 * ============================================================
 * FILE: scripts/agentRegistryAllowlist.test.ts
 * PURPOSE:
 *   Pins the contract between the tool registry and the DAG planner's allowlist.
 *
 * RESPONSIBILITIES:
 *   - REGISTERED_TOOL_NAMES lists every tool createDefaultRegistry builds
 *   - REGISTERED_TOOL_NAMES contains no name no tool provides
 *   - ALLOWED_TOOL_NAMES (the planner's gate) is that same set
 *   - validateDagPlan accepts a plan using a previously-unreachable tool
 *   - validateDagPlan still rejects an unregistered tool name
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../../planner/dagValidator (validateDagPlan, ALLOWED_TOOL_NAMES)
 *   - ../../tools/registry (REGISTERED_TOOL_NAMES, createDefaultRegistry)
 *   - ../../types (AgentEngineDeps)
 *
 * CHANGE NOTES:
 *   - 2026-11-27: Created. The planner carried its own hardcoded 10-name allowlist
 *     that had drifted from the registry: 8 registered tools (parcel_lookup,
 *     cct_comparables, flood_risk, neighborhood_profile, tax_udz_simulator,
 *     gemini_area_summary, env_airquality, env_solar) were rejected as
 *     un-plannable, so natural-language questions needing them failed validation.
 *     The allowlist is now derived from the registry, and createDefaultRegistry
 *     asserts both directions of drift at construction.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALLOWED_TOOL_NAMES, validateDagPlan } from '@/agent-core/planner/dagValidator';
import { LLM_PLANNER_SYSTEM_PROMPT } from '@/agent-core/planner/llmPlanner';
import { classifyIntent, plan } from '@/agent-core/planner/deterministicPlanner';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry, findTool } from '@/agent-core/tools/registry';
import type { AgentEngineDeps, AgentToolContext } from '@/agent-core/types';

const stubDeps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date(),
  newId: () => 'stub-id',
};

describe('registry ↔ planner allowlist', () => {
  it('ALLOWED_TOOL_NAMES is the registry set, not a private copy', () => {
    assert.strictEqual(ALLOWED_TOOL_NAMES, REGISTERED_TOOL_NAMES);
  });

  it('lists every tool createDefaultRegistry actually builds', () => {
    const registry = createDefaultRegistry(stubDeps);
    for (const tool of registry) {
      assert.ok(
        REGISTERED_TOOL_NAMES.has(tool.name),
        `registry builds "${tool.name}" but REGISTERED_TOOL_NAMES omits it`
      );
    }
  });

  it('lists no phantom name the registry cannot build', () => {
    const registry = createDefaultRegistry(stubDeps);
    const built = new Set(registry.map((t) => t.name));
    for (const name of REGISTERED_TOOL_NAMES) {
      assert.ok(built.has(name), `REGISTERED_TOOL_NAMES lists "${name}" but no tool has that name`);
    }
  });

  it('covers the eight tools that had drifted out of planner reach', () => {
    for (const name of [
      'parcel_lookup',
      'cct_comparables',
      'flood_risk',
      'neighborhood_profile',
      'tax_udz_simulator',
      'gemini_area_summary',
      'env_airquality',
      'env_solar',
    ]) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be plannable`);
    }
  });

  it('createDefaultRegistry throws when a built tool is absent from the set', () => {
    // Mutating the exported set is how the drift guard is exercised; restore it
    // so no other test in this process observes the change.
    const mutable = REGISTERED_TOOL_NAMES as Set<string>;
    const victim = 'parcel_lookup';
    const had = mutable.has(victim);
    mutable.delete(victim);
    try {
      assert.throws(() => createDefaultRegistry(stubDeps), /registry drift.*parcel_lookup/);
    } finally {
      if (had) mutable.add(victim);
    }
  });
});

describe('validateDagPlan', () => {
  it('accepts a plan whose step uses a previously-unreachable tool', () => {
    const result = validateDagPlan({
      query: 'what is on the parcel at this point?',
      steps: [
        {
          stepId: 's1',
          toolName: 'parcel_lookup',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'resolve the parcel at the queried point',
        },
        {
          stepId: 's2',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'assemble the evidence table',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('accepts cct_comparables in a plan', () => {
    const result = validateDagPlan({
      query: 'what have similar plots sold for nearby?',
      steps: [
        {
          stepId: 's1',
          toolName: 'cct_comparables',
          input: { center: [18.4241, -33.9249] },
          rationale: 'find comparable sales nearby',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('accepts coct_municipal_rates chained after cct_zoning in a plan', () => {
    assert.ok(
      REGISTERED_TOOL_NAMES.has('coct_municipal_rates'),
      'coct_municipal_rates must be in REGISTERED_TOOL_NAMES'
    );
    const result = validateDagPlan({
      query: 'estimate monthly municipal rates for a R6.2m property at this parcel',
      steps: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'resolve parcel zoning code',
        },
        {
          stepId: '2',
          toolName: 'coct_municipal_rates',
          input: {
            marketValueZar: 6_200_000,
            zoningCode: { $step: '1', field: 'zoneCode', optional: true },
            compareFy2025: true,
          },
          rationale: 'estimate FY2025 vs FY2026/27 municipal rates from zoning',
        },
        {
          stepId: '3',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('still rejects a tool name that is registered nowhere', () => {
    const result = validateDagPlan({
      steps: [
        {
          stepId: 's1',
          toolName: 'delete_all_the_data',
          input: {},
          rationale: 'not a tool',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
  });

  it('still rejects Null-Island coordinates', () => {
    const result = validateDagPlan({
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_buffer',
          input: { center: [0, 0], radiusMeters: 500 },
          rationale: 'buffer around nothing',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
  });

  it('still rejects a forward $step reference', () => {
    const result = validateDagPlan({
      steps: [
        {
          stepId: 's1',
          toolName: 'spatial_intersection',
          input: { buffer: '$step2', parcels: {} },
          rationale: 'backwards reference',
        },
        {
          stepId: 's2',
          toolName: 'cct_parcels',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'parcels',
        },
      ],
    });
    assert.strictEqual(result.valid, false);
  });
  it('accepts plans calling valuation_estimate, site_assembly_evaluate, consolidation_yield, parcel_mcda_compare, and planning_prescreen', () => {
    const result = validateDagPlan({
      query: 'Underwrite valuation, site assembly bulk lift, consolidation yield, MCDA ranking, and planning prescreen for candidate Cape Town parcels',
      steps: [
        {
          stepId: 's1',
          toolName: 'valuation_estimate',
          input: { parcelAreaSqm: 600, zoning: 'GR4', coordinates: [18.4241, -33.9249] },
          rationale: 'estimate market valuation from comparables',
        },
        {
          stepId: 's2',
          toolName: 'site_assembly_evaluate',
          input: { parcels: [], proposedZoningCode: 'MU2' },
          rationale: 'evaluate rezoning bulk lift',
        },
        {
          stepId: 's3',
          toolName: 'consolidation_yield',
          input: { parcels: [] },
          rationale: 'evaluate consolidation yield ladder',
        },
        {
          stepId: 's4',
          toolName: 'parcel_mcda_compare',
          input: { items: [] },
          rationale: 'rank candidate parcels by MCDA score',
        },
        {
          stepId: 's5',
          toolName: 'planning_prescreen',
          input: { parcel: {}, proposal: { proposedLandUse: 'Residential', estimatedFloorAreaM2: 400, proposedHeightM: 9 } },
          rationale: 'run statutory prescreen',
        },
        {
          stepId: 's6',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile underwriting evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });
});

describe('governed underwriting and prescreen tools (26-tool registry)', () => {
  const NEW_TOOLS = [
    'valuation_estimate',
    'site_assembly_evaluate',
    'consolidation_yield',
    'parcel_mcda_compare',
    'planning_prescreen',
  ] as const;

  const toolCtx: AgentToolContext = {
    userId: 'analyst-1',
    tenantId: 'tenant-capewise-test',
    sessionId: 'sess-1',
    traceId: 'trace-underwriting-1',
    budgetRemainingCent: 5000,
  };

  it('builds 26 tools matching REGISTERED_TOOL_NAMES and syncs LLM_PLANNER_SYSTEM_PROMPT', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.strictEqual(registry.length, 26);
    assert.strictEqual(REGISTERED_TOOL_NAMES.size, 26);
    assert.ok(REGISTERED_TOOL_NAMES.has('coct_municipal_rates'));
    assert.ok(REGISTERED_TOOL_NAMES.has('bylaw_rag_search'));

    for (const name of NEW_TOOLS) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      assert.ok(
        LLM_PLANNER_SYSTEM_PROMPT.includes(name),
        `LLM_PLANNER_SYSTEM_PROMPT must document ${name}`
      );
      const tool = findTool(registry, name);
      assert.strictEqual(tool.costEstimateCent, 0, `${name} must have costEstimateCent 0`);
      assert.deepStrictEqual(tool.egress, [], `${name} must be egress-free`);
    }
  });

  it('executes valuation_estimate deterministically with Tier-0 evidence and rejects Null-Island', async () => {
    const registry = createDefaultRegistry(stubDeps);
    const tool = findTool(registry, 'valuation_estimate');

    const res = await tool.handler(
      {
        parcelAreaSqm: 540,
        zoning: 'SR1',
        parcelCoordinates: [18.472, -34.058],
        landValue: 1_200_000,
        improvementValue: 250_000,
        recentSalesNearby: [
          {
            id: 'comp-1',
            price: 1_800_000,
            areaSqm: 500,
            date: '2026-01-15',
            distanceMeter: 180,
            zoning: 'SR1',
            coordinates: [18.4725, -34.0582],
          },
          {
            id: 'comp-2',
            price: 1_950_000,
            areaSqm: 520,
            date: '2026-02-10',
            distanceMeter: 240,
            zoning: 'SR1',
            coordinates: [18.4718, -34.0578],
          },
        ],
      },
      toolCtx
    );

    const jsonBlock = res.content.find((c) => c.type === 'json') as { type: 'json'; data: { valuation: { estimatedValue: number }; comparableAnalysis: { filteredCount: number } } };
    assert.ok(jsonBlock && jsonBlock.data.valuation.estimatedValue > 0);
    assert.strictEqual(jsonBlock.data.comparableAnalysis.filteredCount, 2);
    assert.ok(res.evidence.length >= 1 && res.evidence[0].tier === 0);

    await assert.rejects(
      async () =>
        tool.handler({ parcelAreaSqm: 540, coordinates: [0, 0] }, toolCtx),
      /Null-Island/i
    );
  });

  it('executes site_assembly_evaluate and consolidation_yield deterministically with Tier-0 evidence', async () => {
    const registry = createDefaultRegistry(stubDeps);
    const poly1 = {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: [[
          [18.4715, -34.0580],
          [18.4720, -34.0580],
          [18.4720, -34.0575],
          [18.4715, -34.0575],
          [18.4715, -34.0580],
        ]],
      },
    };
    const poly2 = {
      type: 'Feature' as const,
      properties: {},
      geometry: {
        type: 'Polygon' as const,
        coordinates: [[
          [18.4720, -34.0580],
          [18.4725, -34.0580],
          [18.4725, -34.0575],
          [18.4720, -34.0575],
          [18.4720, -34.0580],
        ]],
      },
    };

    const assemblyTool = findTool(registry, 'site_assembly_evaluate');
    const assemblyRes = await assemblyTool.handler(
      {
        parcels: [
          {
            id: 'p1',
            erfNumber: '1029',
            suburb: 'Retreat',
            municipality: 'City of Cape Town',
            areaSqm: 500,
            currentZoning: 'SR1',
            currentValuationZar: 1_450_000,
            geometry: poly1,
          },
          {
            id: 'p2',
            erfNumber: '1030',
            suburb: 'Retreat',
            municipality: 'City of Cape Town',
            areaSqm: 550,
            currentZoning: 'SR1',
            currentValuationZar: 1_550_000,
            geometry: poly2,
          },
        ],
        proposedZoningCode: 'GR4',
      },
      toolCtx
    );

    const assemblyJson = assemblyRes.content.find((c) => c.type === 'json') as {
      type: 'json';
      data: { combinedAreaSqm: number; comparison: { glaDeltaSqm: number } };
    };
    assert.ok(assemblyJson.data.combinedAreaSqm > 0);
    assert.ok(assemblyJson.data.comparison.glaDeltaSqm > 0);
    assert.ok(assemblyRes.evidence.length >= 1 && assemblyRes.evidence[0].tier === 0);

    const yieldTool = findTool(registry, 'consolidation_yield');
    const yieldRes = await yieldTool.handler(
      {
        parcels: [
          {
            sg26: 'C0160000000010290000000000',
            erfNumber: '1029',
            allotmentArea: 'Retreat',
            zoningCode: 'SR1',
            areaSqm: 500,
            geometry: poly1,
          },
          {
            sg26: 'C0160000000010300000000000',
            erfNumber: '1030',
            allotmentArea: 'Retreat',
            zoningCode: 'SR1',
            areaSqm: 550,
            geometry: poly2,
          },
        ],
      },
      toolCtx
    );

    const yieldJson = yieldRes.content.find((c) => c.type === 'json') as {
      type: 'json';
      data: { ok: boolean; consolidated: { consolidatedAreaSqm: number }; rezoningLadder: unknown[] };
    };
    assert.strictEqual(yieldJson.data.ok, true);
    assert.strictEqual(yieldJson.data.consolidated.consolidatedAreaSqm, 1050);
    assert.ok(yieldJson.data.rezoningLadder.length > 0);
    assert.ok(yieldRes.evidence.length >= 1 && yieldRes.evidence[0].tier === 0);
  });

  it('executes parcel_mcda_compare and planning_prescreen with statutory disclaimers and Tier-0 evidence', async () => {
    const registry = createDefaultRegistry(stubDeps);
    const mcdaTool = findTool(registry, 'parcel_mcda_compare');
    const mcdaRes = await mcdaTool.handler(
      {
        items: [
          {
            id: 'erf-1029',
            type: 'parcel',
            title: 'Erf 1029 Retreat',
            projectId: null,
            data: { extentM2: 495, valuationZar: 1_450_000, zoningCode: 'SR1', center: { lng: 18.472, lat: -34.058 } },
          },
          {
            id: 'erf-2045',
            type: 'parcel',
            title: 'Erf 2045 Green Point',
            projectId: null,
            data: { extentM2: 720, valuationZar: 4_850_000, zoningCode: 'GR4', center: { lng: 18.411, lat: -33.908 } },
          },
        ],
      },
      toolCtx
    );

    const mcdaJson = mcdaRes.content.find((c) => c.type === 'json') as {
      type: 'json';
      data: { scores: Array<{ rank: number }>; statutoryDisclaimer: string };
    };
    assert.strictEqual(mcdaJson.data.scores.length, 2);
    assert.strictEqual(mcdaJson.data.scores[0].rank, 1);
    assert.match(mcdaJson.data.statutoryDisclaimer, /Not a formal municipal zoning certificate/i);
    assert.ok(mcdaRes.evidence.length >= 1 && mcdaRes.evidence[0].tier === 0);

    const prescreenTool = findTool(registry, 'planning_prescreen');
    const prescreenRes = await prescreenTool.handler(
      {
        parcel: {
          id: 'wcgp-1029',
          erfNumber: '1029',
          suburb: 'Retreat',
          zoning: 'SR1',
          areaSqm: 495,
          center: { lng: 18.472, lat: -34.058 },
        },
        proposal: {
          proposedLandUse: 'Residential Multi-Unit',
          estimatedFloorAreaM2: 650,
          proposedHeightM: 12,
        },
      },
      toolCtx
    );

    const prescreenJson = prescreenRes.content.find((c) => c.type === 'json') as {
      type: 'json';
      data: { overallStatus: string; advisoryDisclaimer: string; tenantId: string };
    };
    assert.strictEqual(prescreenJson.data.overallStatus, 'constraint_identified');
    assert.strictEqual(prescreenJson.data.tenantId, toolCtx.tenantId);
    assert.match(prescreenJson.data.advisoryDisclaimer, /not constitute formal municipal approval/i);
    assert.ok(prescreenRes.evidence.length >= 1 && prescreenRes.evidence[0].tier === 0);

    await assert.rejects(
      async () =>
        prescreenTool.handler(
          {
            parcel: { id: 'bad', erfNumber: '0', center: { lng: 0, lat: 0 } },
            proposal: { proposedLandUse: 'Residential', estimatedFloorAreaM2: 200, proposedHeightM: 8 },
          },
          toolCtx
        ),
      /Null-Island/i
    );
  });

  it('routes deterministicPlanner intents to valid DAGs for all 5 new tools', () => {
    const cases: Array<{ query: string; expectedIntent: string; expectedTool: string }> = [
      {
        query: 'Run a valuation estimate for a 600sqm SR1 parcel',
        expectedIntent: 'valuation_estimate',
        expectedTool: 'valuation_estimate',
      },
      {
        query: 'Run site assembly to merge parcels and check GR4 rezoning lift',
        expectedIntent: 'site_assembly_evaluate',
        expectedTool: 'site_assembly_evaluate',
      },
      {
        query: 'Calculate consolidation yield and rezoning ladder for adjacent erven',
        expectedIntent: 'consolidation_yield',
        expectedTool: 'consolidation_yield',
      },
      {
        query: 'Rank candidate sites with MCDA comparison dossier',
        expectedIntent: 'parcel_mcda_compare',
        expectedTool: 'parcel_mcda_compare',
      },
      {
        query: 'Run a development prescreen for erf 1029 in Retreat',
        expectedIntent: 'planning_prescreen',
        expectedTool: 'planning_prescreen',
      },
    ];

    for (const c of cases) {
      assert.strictEqual(classifyIntent(c.query), c.expectedIntent);
      const dag = plan({ query: c.query, center: [18.472, -34.058] });
      assert.strictEqual(dag.steps[0].toolName, c.expectedTool);
      assert.strictEqual(dag.steps[dag.steps.length - 1].toolName, 'evidence_compile');
      const validation = validateDagPlan(dag);
      assert.strictEqual(validation.valid, true, `DAG rejected for "${c.query}": ${validation.error}`);
    }
  });

  it('parses area and height in linear time without polynomial ReDoS on repeated zeros', () => {
    const valDag = plan({ query: 'Estimate market value for a 650.5 m² GR2 parcel', center: [18.472, -34.058] });
    assert.strictEqual((valDag.steps[0].input as { parcelAreaSqm: number }).parcelAreaSqm, 651);

    const preDag = plan({ query: 'Run development prescreen for 480m2 erf 1029 at 12.5m height', center: [18.472, -34.058] });
    const preInput = preDag.steps[0].input as {
      parcel: { areaSqm: number };
      proposal: { estimatedFloorAreaM2: number; proposedHeightM: number };
    };
    assert.strictEqual(preInput.parcel.areaSqm, 480);
    assert.strictEqual(preInput.proposal.estimatedFloorAreaM2, 480);
    assert.strictEqual(preInput.proposal.proposedHeightM, 12.5);

    const zeros = '0'.repeat(40_000);
    const t0 = performance.now();
    plan({ query: `valuation estimate ${zeros}` });
    plan({ query: `development prescreen ${zeros}` });
    const elapsedMs = performance.now() - t0;
    assert.ok(elapsedMs < 250, `Expected linear-time planning (<250ms), took ${elapsedMs.toFixed(1)}ms`);
  });
});