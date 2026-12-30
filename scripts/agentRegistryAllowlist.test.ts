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
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import type { AgentEngineDeps } from '@/agent-core/types';

const stubDeps: AgentEngineDeps = {
  fetch: (async () => new Response('{}')) as unknown as typeof fetch,
  now: () => new Date(),
  newId: () => 'stub-id',
};

const fullWiredDeps: AgentEngineDeps = {
  ...stubDeps,
  parcelLookup: async () => null,
  neighborhoodLookup: async () => ({
    status: 'unavailable',
    places: [],
    provider: 'none',
    reason: 'stub',
  }),
  solarLookup: async (input) => ({
    status: 'unavailable',
    provider: 'google-solar',
    center: input.center,
    retrievedAt: new Date().toISOString(),
    reason: 'stub',
  }),
  areaSummary: async (input) => ({
    status: 'unavailable',
    center: input.center,
    generatedAt: new Date().toISOString(),
    reason: 'stub',
  }),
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

  it('lists no phantom name the registry cannot build when all optional adapters are wired', () => {
    const registry = createDefaultRegistry(fullWiredDeps);
    const built = new Set(registry.map((t) => t.name));
    for (const name of REGISTERED_TOOL_NAMES) {
      assert.ok(built.has(name), `REGISTERED_TOOL_NAMES lists "${name}" but no tool has that name`);
    }
  });

  it('omits unwired optional adapter tools when deps omit them', () => {
    const registry = createDefaultRegistry(stubDeps);
    const built = new Set(registry.map((t) => t.name));
    for (const optionalTool of [
      'parcel_lookup',
      'neighborhood_profile',
      'env_solar',
      'gemini_area_summary',
    ]) {
      assert.strictEqual(
        built.has(optionalTool),
        false,
        `unwired optional tool "${optionalTool}" must be omitted`
      );
    }
    assert.strictEqual(built.has('env_airquality'), true, 'env_airquality uses deps.fetch and remains registered');
    assert.strictEqual(registry.length, REGISTERED_TOOL_NAMES.size - 4);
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
      assert.throws(() => createDefaultRegistry(fullWiredDeps), /registry drift.*parcel_lookup/);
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

  it('builds 24 tools matching REGISTERED_TOOL_NAMES including the 3 underwriting adapters, coct_municipal_rates, and bylaw_rag_search', () => {
    const registry = createDefaultRegistry(fullWiredDeps);
    assert.strictEqual(registry.length, 24);
    assert.strictEqual(REGISTERED_TOOL_NAMES.size, 24);
    for (const name of ['valuation_estimate', 'site_assembly_evaluate', 'parcel_mcda_compare']) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      const tool = registry.find((t) => t.name === name);
      assert.ok(tool, `${name} must be built by createDefaultRegistry`);
      assert.strictEqual(tool.costEstimateCent, 0, `${name} must have costEstimateCent 0`);
      assert.deepStrictEqual(tool.egress, [], `${name} must have zero egress`);
    }
  });

  it('accepts plans calling valuation_estimate, site_assembly_evaluate, and parcel_mcda_compare', () => {
    const result = validateDagPlan({
      query: 'Underwrite valuation, site assembly bulk lift, and MCDA ranking for candidate Cape Town parcels',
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
          toolName: 'parcel_mcda_compare',
          input: { items: [] },
          rationale: 'rank candidate parcels by MCDA score',
        },
        {
          stepId: 's4',
          toolName: 'evidence_compile',
          input: { items: [] },
          rationale: 'compile underwriting evidence',
        },
      ],
    });
    assert.strictEqual(result.valid, true, `rejected: ${result.error}`);
  });

  it('executes valuation_estimate, site_assembly_evaluate, and parcel_mcda_compare with Tier-0 evidence', async () => {
    const registry = createDefaultRegistry(stubDeps);
    const ctx = {
      userId: 'analyst-1',
      tenantId: 'tenant-1',
      sessionId: 'sess-1',
      traceId: 'trace-underwriting-1',
      budgetRemainingCent: 100,
    };

    const valuationTool = registry.find((t) => t.name === 'valuation_estimate')!;
    const valRes = await valuationTool.handler(
      {
        parcelAreaSqm: 500,
        zoning: 'SR1',
        coordinates: [18.4241, -33.9249],
        municipalValuationZar: 2_500_000,
        recentSales: [
          {
            id: 'comp-1',
            price: 3_000_000,
            areaSqm: 500,
            date: '2026-06-01',
            distanceMeter: 180,
            zoning: 'SR1',
            coordinates: [18.425, -33.925],
          },
          {
            id: 'comp-2',
            price: 3_300_000,
            areaSqm: 550,
            date: '2026-08-15',
            distanceMeter: 240,
            zoning: 'SR1',
            coordinates: [18.4235, -33.9245],
          },
        ],
      },
      ctx,
    );
    assert.strictEqual(valRes.evidence.length, 1);
    assert.strictEqual(valRes.evidence[0].tier, 0);
    assert.strictEqual(valRes.evidence[0].toolName, 'valuation_estimate');

    const assemblyTool = registry.find((t) => t.name === 'site_assembly_evaluate')!;
    const asmRes = await assemblyTool.handler(
      {
        proposedZoningCode: 'GR4',
        parcels: [
          {
            id: 'p1',
            erfNumber: '1001',
            suburb: 'Sea Point',
            municipality: 'City of Cape Town',
            areaSqm: 500,
            currentZoning: 'SR1',
            currentValuationZar: 3_000_000,
            geometry: {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.388, -33.918], [18.3885, -33.918], [18.3885, -33.9175], [18.388, -33.9175], [18.388, -33.918]]],
              },
            },
          },
          {
            id: 'p2',
            erfNumber: '1002',
            suburb: 'Sea Point',
            municipality: 'City of Cape Town',
            areaSqm: 500,
            currentZoning: 'SR1',
            currentValuationZar: 3_100_000,
            geometry: {
              type: 'Feature',
              properties: {},
              geometry: {
                type: 'Polygon',
                coordinates: [[[18.3885, -33.918], [18.389, -33.918], [18.389, -33.9175], [18.3885, -33.9175], [18.3885, -33.918]]],
              },
            },
          },
        ],
      },
      ctx,
    );
    assert.strictEqual(asmRes.evidence.length, 1);
    assert.strictEqual(asmRes.evidence[0].tier, 0);
    assert.strictEqual(asmRes.evidence[0].toolName, 'site_assembly_evaluate');

    const mcdaTool = registry.find((t) => t.name === 'parcel_mcda_compare')!;
    const mcdaRes = await mcdaTool.handler(
      {
        items: [
          {
            id: 'cand-1',
            type: 'parcel',
            title: 'Erf 1001 Sea Point',
            projectId: null,
            data: { extentM2: 600, valuationZar: 3_200_000, zoningCode: 'GR4' },
          },
          {
            id: 'cand-2',
            type: 'parcel',
            title: 'Erf 2002 Woodstock',
            projectId: null,
            data: { extentM2: 900, valuationZar: 2_800_000, zoningCode: 'MU2' },
          },
        ],
      },
      ctx,
    );
    assert.strictEqual(mcdaRes.evidence.length, 1);
    assert.strictEqual(mcdaRes.evidence[0].tier, 0);
    assert.strictEqual(mcdaRes.evidence[0].toolName, 'parcel_mcda_compare');
  });
});