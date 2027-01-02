/**
 * ============================================================
 * FILE: src/agent-core/__tests__/underwritingIntentsAndAdapters.test.ts
 * PURPOSE:
 *   Offline unit and end-to-end AgentEngine tests for deterministic
 *   underwriting intents (valuation_estimate, site_assembly, parcel_comparison),
 *   SUPPORTED_PLANNER_INTENTS exhaustiveness, cct_parcels geodesic area
 *   enrichment, and typed $step parcel chaining adapters.
 *
 * RESPONSIBILITIES:
 *   - Assert SUPPORTED_PLANNER_INTENTS and Gemini responseSchema intent enum
 *     match every value in AgentIntent (20 non-unknown + unknown) with zero omissions.
 *   - Verify underwriting keyword precedence over valuation_lookup,
 *     zoning_at_point, comparable_sales, and parcels_in_buffer while keeping
 *     plain lookup queries on their existing intents.
 *   - Verify query parameter extractors for target/as-is zoning, ZAR values,
 *     parcel area overrides, and MCDA weights.
 *   - Verify cct_parcels computes geodesic areaSqm and emits normalized parcel
 *     metadata alongside features, featureCount, and bbox.
 *   - Verify AgentEngine.run() executes valuation_estimate, site_assembly_evaluate,
 *     and parcel_mcda_compare end-to-end from natural language with mocked
 *     cct_parcels and cct_zoning responses and returns converged: true.
 *   - Verify valuation_estimate returns an explicit needs_market_value advisory
 *     without fabricating prices when upstream CoCT tools omit sale prices and
 *     municipal roll values.
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered offline unit suite for agent-core underwriting workflows.
 *
 * KEY ELEMENTS:
 *   - Intent exhaustiveness & Gemini responseSchema tests
 *   - Deterministic intent routing & extractor tests
 *   - cct_parcels enrichment & AgentEngine.run() chaining tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../types, ../loop, ../tools/registry
 *   - ../planner/deterministicPlanner, ../planner/llmPlanner, ../planner/dagValidator
 *
 * DATA FLOW:
 *   Input: synthetic natural language queries and mocked ArcGIS GeoJSON responses.
 *   Output: assertions on plans, converged runs, Tier-0/1 evidence, and payloads.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation covering Rank 1 deterministic underwriting
 *     intents and typed $step parcel chaining adapters.
 *
 * AI AGENT NOTES:
 *   - Keep 100% offline using mocked fetch; never hit live ArcGIS or Gemini.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { AGENT_INTENTS, type AgentEngineDeps, type AgentIntent, type AgentToolContext } from '../types';
import { AgentEngine } from '../loop';
import { createDefaultRegistry, findTool } from '../tools/registry';
import {
  classifyIntent,
  extractAsIsZoningCode,
  extractMcdaWeights,
  extractParcelAreaSqm,
  extractTargetZoningCode,
  extractUnderwritingValuationInputs,
  plan,
} from '../planner/deterministicPlanner';
import {
  SUPPORTED_PLANNER_INTENTS,
  buildPlannerResponseSchema,
} from '../planner/llmPlanner';
import { validateDagPlan } from '../planner/dagValidator';
import type { ValuationEstimateOutput } from '../tools/valuationEstimate';
import type { SiteAssemblyEvaluateOutput } from '../tools/siteAssemblyEvaluate';
import type { ParcelMcdaCompareOutput } from '../tools/parcelMcdaCompare';

const SEA_POINT_CENTER: [number, number] = [18.3885, -33.9178];

const authCtx: AgentToolContext = {
  userId: 'analyst-underwriting-1',
  tenantId: 'tenant-underwriting-1',
  sessionId: 'sess-uw-1',
  traceId: 'trace-uw-1',
  budgetRemainingCent: 1000,
};

const MOCK_PARCELS_FC = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.388, -33.918],
            [18.3883, -33.918],
            [18.3883, -33.9177],
            [18.388, -33.9177],
            [18.388, -33.918],
          ],
        ],
      },
      properties: {
        SL_LAND_PRCL_KEY: 100101,
        SG26_CODE: 'C01600070000100100000',
        PRTY_NMBR: '1001',
        ZONING: 'SR1',
        ADR_NO: '12',
        STR_NAME: 'BEACH ROAD',
        OFC_SBRB_NAME: 'SEA POINT',
        WARD_NAME: 'Ward 54',
      },
    },
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.3883, -33.918],
            [18.3887, -33.918],
            [18.3887, -33.9177],
            [18.3883, -33.9177],
            [18.3883, -33.918],
          ],
        ],
      },
      properties: {
        SL_LAND_PRCL_KEY: 100102,
        SG26_CODE: 'C01600070000100200000',
        PRTY_NMBR: '1002',
        ZONING: 'GR2',
        ADR_NO: '14',
        STR_NAME: 'BEACH ROAD',
        OFC_SBRB_NAME: 'SEA POINT',
        WARD_NAME: 'Ward 54',
      },
    },
    {
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.3887, -33.918],
            [18.389, -33.918],
            [18.389, -33.9176],
            [18.3887, -33.9176],
            [18.3887, -33.918],
          ],
        ],
      },
      properties: {
        SL_LAND_PRCL_KEY: 100103,
        SG26_CODE: 'C01600070000100300000',
        PRTY_NMBR: '1003',
        ZONING: 'MU1',
        ADR_NO: '16',
        STR_NAME: 'BEACH ROAD',
        OFC_SBRB_NAME: 'SEA POINT',
        WARD_NAME: 'Ward 54',
      },
    },
  ],
};

function makeMockArcGisFetch(zoneCode = 'SR1'): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('Zoning/FeatureServer')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: MOCK_PARCELS_FC.features[0].geometry,
              properties: {
                CODE: zoneCode,
                ZONING_CODE: zoneCode,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(JSON.stringify(MOCK_PARCELS_FC), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

function makeDeps(zoneCode = 'SR1'): AgentEngineDeps {
  return {
    fetch: makeMockArcGisFetch(zoneCode),
    now: () => new Date('2026-12-30T10:00:00.000Z'),
    newId: () => 'uw-test-id',
    resolveHost: async () => [{ address: '34.120.0.1', family: 4 }],
  };
}

describe('SUPPORTED_PLANNER_INTENTS exhaustiveness', () => {
  it('matches every AgentIntent value (20 non-unknown + unknown) with zero omissions', () => {
    // Compile-time exhaustiveness guard: fails tsc if any AgentIntent is missing.
    const exhaustiveMap: Record<AgentIntent, true> = {
      parcels_in_buffer: true,
      zoning_at_point: true,
      valuation_lookup: true,
      municipal_rates_estimate: true,
      tax_udz_inquiry: true,
      development_precedent: true,
      heritage_status: true,
      flood_risk_check: true,
      comparable_sales: true,
      development_pipeline: true,
      grid_capacity: true,
      spectral_vegetation: true,
      parcel_due_diligence: true,
      bylaw_rag_inquiry: true,
      valuation_estimate: true,
      site_assembly: true,
      parcel_comparison: true,
      development_charges_estimate: true,
      permitwise_prescreen: true,
      parcel_potential_score: true,
      corridor_screening: true,
      inclusionary_housing: true,
      parcel_signage_control: true,
      adaptive_reuse: true,
      industrial_siting: true,
      micro_developer_yield: true,
      social_facility_siting: true,
      unknown: true,
    };

    const allExpected = Object.keys(exhaustiveMap) as AgentIntent[];
    const nonUnknownExpected = allExpected.filter((i) => i !== 'unknown');
    assert.strictEqual(nonUnknownExpected.length, 27);

    assert.deepStrictEqual(
      new Set(AGENT_INTENTS),
      new Set(allExpected),
      'AGENT_INTENTS must cover every AgentIntent value'
    );
    assert.deepStrictEqual(
      new Set(SUPPORTED_PLANNER_INTENTS),
      new Set(allExpected),
      'SUPPORTED_PLANNER_INTENTS must cover every AgentIntent value'
    );
    assert.strictEqual(SUPPORTED_PLANNER_INTENTS.length, allExpected.length);

    const schema = buildPlannerResponseSchema({
      OBJECT: 'OBJECT',
      STRING: 'STRING',
      ARRAY: 'ARRAY',
    });
    assert.deepStrictEqual(
      schema.properties.intent.enum,
      [...SUPPORTED_PLANNER_INTENTS]
    );
  });
});

describe('deterministic underwriting intent classification and extractors', () => {
  it('routes underwriting queries to valuation_estimate, site_assembly, and parcel_comparison', () => {
    assert.strictEqual(
      classifyIntent('Assemble nearby parcels around this point and evaluate a rezoning lift to GR4'),
      'site_assembly'
    );
    assert.strictEqual(
      classifyIntent('Consolidate parcels and rezone from SR1 to MU2'),
      'site_assembly'
    );
    assert.strictEqual(
      classifyIntent('Compare and rank candidate parcels within 300m by extent, affordability, and evidence'),
      'parcel_comparison'
    );
    assert.strictEqual(
      classifyIntent('Run MCDA comparison for nearby parcels'),
      'parcel_comparison'
    );
    assert.strictEqual(
      classifyIntent('Estimate market value for this parcel'),
      'valuation_estimate'
    );
    assert.strictEqual(
      classifyIntent('Estimate market value for a 650 m2 GR4 parcel with municipal value R4.2m'),
      'valuation_estimate'
    );
  });

  it('preserves existing single-step intents for plain lookup queries without underwriting verbs', () => {
    assert.strictEqual(classifyIntent('valuation'), 'valuation_lookup');
    assert.strictEqual(
      classifyIntent('Look up the municipal valuation roll record for this parcel'),
      'valuation_lookup'
    );
    assert.strictEqual(classifyIntent('zoning'), 'zoning_at_point');
    assert.strictEqual(classifyIntent('what is the zoning at this point'), 'zoning_at_point');
    assert.strictEqual(classifyIntent('comparable parcels'), 'comparable_sales');
    assert.strictEqual(classifyIntent('Find comparable parcels within 800m'), 'comparable_sales');
    assert.strictEqual(
      classifyIntent('Compare FY2025 and FY2026/27 rates for a R9.5m residential home'),
      'municipal_rates_estimate'
    );
  });

  it('extracts target zoning, as-is zoning, parcel area, ZAR values, and MCDA weights', () => {
    assert.strictEqual(
      extractTargetZoningCode('Assemble parcels and evaluate rezoning lift to GR4'),
      'GR4'
    );
    assert.strictEqual(
      extractTargetZoningCode('Consolidate parcels and rezone from SR1 to MU2'),
      'MU2'
    );
    assert.strictEqual(
      extractAsIsZoningCode('Consolidate parcels and rezone from SR1 to MU2'),
      'SR1'
    );
    assert.strictEqual(extractParcelAreaSqm('Estimate market value for a 650 m2 parcel'), 650);
    assert.strictEqual(extractParcelAreaSqm('Estimate valuation for 1,250.5 sqm site'), 1250.5);

    const valInputs = extractUnderwritingValuationInputs(
      'Estimate market value for erf 1001 650 m² GR4 parcel with municipal value R4.2m'
    );
    assert.strictEqual(valInputs.parcelAreaSqm, 650);
    assert.strictEqual(valInputs.zoning, 'GR4');
    assert.strictEqual(valInputs.municipalValuationZar, 4_200_000);

    const splitInputs = extractUnderwritingValuationInputs(
      'Estimate property value with land value R1.5m and improvement value R2.1m'
    );
    assert.strictEqual(splitInputs.landValueZar, 1_500_000);
    assert.strictEqual(splitInputs.improvementValueZar, 2_100_000);

    assert.deepStrictEqual(
      extractMcdaWeights('Compare parcels with extent 6, affordability 2, evidence 2'),
      { extent: 6, affordability: 2, evidence: 2 }
    );
    assert.deepStrictEqual(
      extractMcdaWeights('Compare and rank candidate parcels prioritizing extent'),
      { extent: 6, affordability: 2, evidence: 2 }
    );
    assert.strictEqual(
      extractMcdaWeights('Compare and rank candidate parcels by extent, affordability, and evidence'),
      undefined
    );
  });

  it('emits valid multi-step DAG plans within MAX_STEPS = 8', () => {
    const queries = [
      'Assemble nearby parcels and evaluate rezoning lift to GR4',
      'Compare and rank candidate parcels within 300m by extent, affordability, and evidence',
      'Estimate market value for this parcel with municipal value R3.8m',
    ];
    for (const query of queries) {
      const generated = plan({ query, center: SEA_POINT_CENTER });
      assert.ok(generated.steps.length <= 8);
      assert.strictEqual(generated.steps[generated.steps.length - 1].toolName, 'evidence_compile');
      const validation = validateDagPlan(generated);
      assert.strictEqual(validation.valid, true, validation.error);
    }
  });
});

describe('cct_parcels geodesic enrichment and underwriting $step chaining via AgentEngine.run()', () => {
  it('enriches cct_parcels with geodesic areaSqm and normalized parcel metadata alongside features, featureCount, and bbox', async () => {
    const deps = makeDeps('SR1');
    const registry = createDefaultRegistry(deps);
    const parcelsTool = findTool(registry, 'cct_parcels');

    const res = await parcelsTool.handler({ lngLat: SEA_POINT_CENTER, maxFeatures: 5 }, authCtx);
    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as {
      features: Array<{ properties: Record<string, unknown> }>;
      parcels: Array<{ id: string; erfNumber: string; areaSqm: number; currentZoning: string; geometry: unknown }>;
      primaryAreaSqm?: number;
      featureCount: number;
      bbox: number[] | null;
    };

    assert.strictEqual(data.featureCount, 3);
    assert.strictEqual(data.features.length, 3);
    assert.ok(Array.isArray(data.bbox) && data.bbox.length === 4);
    assert.strictEqual(data.parcels.length, 3);
    assert.ok(typeof data.primaryAreaSqm === 'number' && data.primaryAreaSqm > 500);
    for (const feature of data.features) {
      assert.ok(
        typeof feature.properties.areaSqm === 'number' && feature.properties.areaSqm > 500,
        'every polygon feature must carry positive geodesic areaSqm'
      );
    }
    assert.strictEqual(data.parcels[0].erfNumber, '1001');
    assert.strictEqual(data.parcels[0].currentZoning, 'SR1');
    assert.ok(data.parcels[0].geometry !== null);
  });

  it('executes site_assembly_evaluate end-to-end from natural language with Tier-0 and Tier-1 evidence', async () => {
    const deps = makeDeps('SR1');
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'Assemble nearby parcels around this point and evaluate a rezoning lift to GR4',
        center: SEA_POINT_CENTER,
      },
      authCtx
    );

    assert.strictEqual(run.plan.intent, 'site_assembly');
    assert.strictEqual(run.converged, true);
    assert.deepStrictEqual(
      run.stepResults.map((s) => s.toolName),
      ['spatial_buffer', 'cct_parcels', 'cct_zoning', 'site_assembly_evaluate', 'evidence_compile']
    );

    const asmStep = run.stepResults[3];
    assert.strictEqual(asmStep.ok, true);
    const jsonBlock = asmStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as SiteAssemblyEvaluateOutput;
    assert.strictEqual(payload.parcelCount, 3);
    assert.ok(payload.combinedAreaSqm > 1500);
    assert.strictEqual(payload.asIsScenario.zoningCode, 'SR1');
    assert.strictEqual(payload.proposedScenario.zoningCode, 'GR4');
    assert.ok(payload.comparison.glaDeltaSqm > 0);

    assert.ok(run.evidence.some((e) => e.tier === 0 && e.toolName === 'site_assembly_evaluate'));
    assert.ok(run.evidence.some((e) => e.tier === 1 && e.toolName === 'cct_parcels'));
    assert.ok(run.evidence.some((e) => e.tier === 1 && e.toolName === 'cct_zoning'));
  });

  it('executes parcel_mcda_compare end-to-end from natural language with requested weight hints', async () => {
    const deps = makeDeps('SR1');
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query:
          'Compare and rank candidate parcels within 300m with extent 6, affordability 2, evidence 2',
        center: SEA_POINT_CENTER,
      },
      authCtx
    );

    assert.strictEqual(run.plan.intent, 'parcel_comparison');
    assert.strictEqual(run.converged, true);
    assert.deepStrictEqual(
      run.stepResults.map((s) => s.toolName),
      ['spatial_buffer', 'cct_parcels', 'parcel_mcda_compare', 'evidence_compile']
    );

    const mcdaStep = run.stepResults[2];
    assert.strictEqual(mcdaStep.ok, true);
    const jsonBlock = mcdaStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as ParcelMcdaCompareOutput;
    assert.strictEqual(payload.scores.length, 3);
    assert.deepStrictEqual(payload.dossier.weights, {
      extent: 6,
      affordability: 2,
      evidence: 2,
    });
    assert.strictEqual(payload.scores[0].rank, 1);
    // Must not fabricate valuationZar from CoCT Property FeatureServer
    for (const entry of payload.dossier.entries) {
      assert.strictEqual(entry.valuationZar, null);
      assert.ok(typeof entry.extentM2 === 'number' && entry.extentM2 > 500);
    }
    assert.ok(run.evidence.some((e) => e.tier === 0 && e.toolName === 'parcel_mcda_compare'));
    assert.ok(run.evidence.some((e) => e.tier === 1 && e.toolName === 'cct_parcels'));
  });

  it('executes valuation_estimate end-to-end with stated ZAR municipal value at a map point', async () => {
    const deps = makeDeps('GR4');
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'Estimate market value for this parcel with municipal value R4.2m',
        center: SEA_POINT_CENTER,
      },
      authCtx
    );

    assert.strictEqual(run.plan.intent, 'valuation_estimate');
    assert.strictEqual(run.converged, true);
    assert.deepStrictEqual(
      run.stepResults.map((s) => s.toolName),
      ['cct_parcels', 'cct_zoning', 'valuation_estimate', 'evidence_compile']
    );

    const valStep = run.stepResults[2];
    assert.strictEqual(valStep.ok, true);
    const jsonBlock = valStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as ValuationEstimateOutput;
    assert.strictEqual(payload.status, 'estimated');
    assert.strictEqual(payload.zoning, 'GR4');
    assert.ok(typeof payload.parcelAreaSqm === 'number' && payload.parcelAreaSqm > 500);
    assert.strictEqual(payload.valuation.estimatedValue, 4_200_000);
    assert.strictEqual(payload.valuation.valuationMethod, 'Municipal Valuation Roll');
  });

  it('returns an explicit non-crashing needs_market_value advisory when cct_parcels supplies areaSqm but no sale prices exist', async () => {
    const deps = makeDeps('GR4');
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'Estimate market value for this parcel',
        center: SEA_POINT_CENTER,
      },
      authCtx
    );

    assert.strictEqual(run.plan.intent, 'valuation_estimate');
    assert.strictEqual(run.converged, true);
    assert.deepStrictEqual(
      run.stepResults.map((s) => s.toolName),
      ['cct_parcels', 'cct_zoning', 'valuation_estimate', 'evidence_compile']
    );

    const valStep = run.stepResults[2];
    assert.strictEqual(valStep.ok, true);
    const jsonBlock = valStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as ValuationEstimateOutput;
    assert.strictEqual(payload.status, 'needs_market_value');
    assert.strictEqual(payload.valuation.estimatedValue, null);
    assert.ok(typeof payload.parcelAreaSqm === 'number' && payload.parcelAreaSqm > 500);
    assert.strictEqual(payload.zoning, 'GR4');
    assert.match(
      payload.promptForMarketValue ?? '',
      /does not publish statutory valuation figures/i
    );
    assert.match(run.answer, /does not publish statutory valuation figures/i);
  });

  it('keeps costEstimateCent: 0 and egress: [] on all three underwriting tools', () => {
    const registry = createDefaultRegistry(makeDeps('SR1'));
    for (const name of ['valuation_estimate', 'site_assembly_evaluate', 'parcel_mcda_compare']) {
      const tool = findTool(registry, name);
      assert.strictEqual(tool.costEstimateCent, 0);
      assert.deepStrictEqual(tool.egress, []);
    }
  });
});
