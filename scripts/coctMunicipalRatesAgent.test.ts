/**
 * ============================================================
 * FILE: scripts/coctMunicipalRatesAgent.test.ts
 * PURPOSE:
 *   Unit and integration tests for the chained parcel-to-rates agent
 *   workflow: coct_municipal_rates tool, zoning-to-category inference,
 *   FY2025 vs FY2026/27 post-SAPOA delta arithmetic, sanity warnings,
 *   missing-valuation parcel prompting, and graceful fallback when
 *   cct_zoning fails due to authentication or network errors.
 *
 * RESPONSIBILITIES:
 *   - Verify single-step non-spatial rates comparison (R9.5m residential)
 *   - Verify two-step cct_zoning -> coct_municipal_rates $step chaining
 *   - Verify DMS zoning-to-category inference (GB*, MU*, GI*, CO*, IN*, SR*)
 *   - Verify parcel-anchored query missing market value prompts cleanly
 *   - Verify unauthenticated and offline cct_zoning failures fall back gracefully
 *   - Verify checkValuationSanityZar warnings and ANNEXURE6 gating
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/loop (AgentEngine)
 *   - @/agent-core/tools/registry (createDefaultRegistry, findTool)
 *   - @/agent-core/planner/deterministicPlanner (plan, classifyIntent, extractRatesInputs)
 *   - @/agent-core/tools/coctMunicipalRates (isCoctMunicipalRatesPayload)
 *   - @/services/municipalRatesService (classifyCoctZoningToCategory, coctFY2025, computeCoctRates)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added AgentEngine regression coverage verifying non-spatial
 *     community/PBO queries reach the statutory MPRA s17(1)(i)/s19(1)(b) gate
 *     rather than failing pre-handler inputSchema enum validation.
 *   - 2026-12-30: Replaced CO1 commercial assertion with fail-closed CoCT DMS
 *     zoning classifier coverage across AG, RU, LB1, LB2, RI, CO1, CO2, OS1,
 *     TR1, UT, unrecognized codes, computeValuationMatrix, and planner
 *     agricultural/community keyword extraction.
 *   - 2026-12-29: Initial creation for parcel-to-rates workflow acceptance criteria.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { AgentEngine } from '@/agent-core/loop';
import { createDefaultRegistry, findTool } from '@/agent-core/tools/registry';
import {
  classifyIntent,
  extractRatesInputs,
  plan,
} from '@/agent-core/planner/deterministicPlanner';
import { isCoctMunicipalRatesPayload } from '@/agent-core/tools/coctMunicipalRates';
import {
  classifyCoctZoning,
  classifyCoctZoningToCategory,
  coctFY2025,
  computeCoctRates,
  computeValuationMatrix,
  COCT_POST_SAPOA_2026_27_FACTORS,
} from '@/services/municipalRatesService';
import type { AgentEngineDeps, AgentToolContext } from '@/agent-core/types';

function makeAuthCtx(overrides: Partial<AgentToolContext> = {}): AgentToolContext {
  return {
    userId: 'user-rates-test',
    tenantId: 'tenant-rates-test',
    sessionId: 'sess-rates-1',
    traceId: 'trace-rates-1',
    budgetRemainingCent: 1000,
    ...overrides,
  };
}

function makeArcGisZoningFetch(zoneCode: string): typeof fetch {
  return (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes('Zoning') || url.includes('zoning') || url.includes('ODP')) {
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.42, -33.92],
                    [18.43, -33.92],
                    [18.43, -33.93],
                    [18.42, -33.93],
                    [18.42, -33.92],
                  ],
                ],
              },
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
    return new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: {
              PRTY_NMBR: '1234',
              ZONING: zoneCode,
              OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
            },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;
}

describe('zoning-to-category inference', () => {
  it('maps verified urban CoCT DMS codes accurately and fails closed on non-standard or unrecognized codes', () => {
    // Verified residential zones
    assert.strictEqual(classifyCoctZoningToCategory('SR1'), 'residential');
    assert.strictEqual(classifyCoctZoningToCategory('Single Residential 1'), 'residential');
    assert.strictEqual(classifyCoctZoningToCategory('GR4'), 'residential');

    // Verified commercial zones (including Local Business LB1/LB2)
    assert.strictEqual(classifyCoctZoningToCategory('GB1'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('GB7'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('MU2'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('LB1'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('LB2'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('Commercial'), 'commercial');

    // Verified industrial zones (including Risk Industry RI)
    assert.strictEqual(classifyCoctZoningToCategory('GI1'), 'industrial');
    assert.strictEqual(classifyCoctZoningToCategory('IN2'), 'industrial');
    assert.strictEqual(classifyCoctZoningToCategory('RI'), 'industrial');
    assert.strictEqual(classifyCoctZoningToCategory('RI1'), 'industrial');

    // Gated agricultural & rural zones
    for (const code of ['AG', 'AG1', 'RU', 'RU1', 'Agricultural', 'Rural']) {
      assert.strictEqual(classifyCoctZoningToCategory(code), null);
      const res = classifyCoctZoning(code);
      assert.strictEqual(res.status, 'gated');
      assert.strictEqual(res.classification, 'agricultural');
      assert.match(res.gateReason ?? '', /1:0\.25/);
    }

    // Gated community zones (CO1/CO2 must NEVER map to commercial)
    for (const code of ['CO1', 'CO2', 'Community 1', 'Place of Worship']) {
      assert.strictEqual(classifyCoctZoningToCategory(code), null);
      const res = classifyCoctZoning(code);
      assert.strictEqual(res.status, 'gated');
      assert.strictEqual(res.classification, 'community');
      assert.match(res.gateReason ?? '', /MPRA s17\(1\)\(i\)/);
      assert.match(res.gateReason ?? '', /MPRA s19\(1\)\(b\)/);
    }

    // Gated special zones (OS, TR, UT) and unrecognized/missing codes
    assert.strictEqual(classifyCoctZoning('OS1').classification, 'open_space');
    assert.strictEqual(classifyCoctZoning('OS1').status, 'gated');
    assert.strictEqual(classifyCoctZoningToCategory('OS1'), null);

    assert.strictEqual(classifyCoctZoning('TR1').classification, 'transport');
    assert.strictEqual(classifyCoctZoning('TR1').status, 'gated');
    assert.strictEqual(classifyCoctZoningToCategory('TR1'), null);

    assert.strictEqual(classifyCoctZoning('UT').classification, 'utility');
    assert.strictEqual(classifyCoctZoning('UT').status, 'gated');
    assert.strictEqual(classifyCoctZoningToCategory('UT'), null);

    for (const unknownCode of ['ZZ99', 'UNKNOWN', 'RIVER', '', null]) {
      assert.strictEqual(classifyCoctZoningToCategory(unknownCode), null);
      const res = classifyCoctZoning(unknownCode);
      assert.strictEqual(res.status, 'gated');
      assert.strictEqual(res.classification, 'unclassified');
    }
  });

  it('surfaces structured classification status on computeValuationMatrix for LB1, LB2, RI, and gated zones without throwing', () => {
    const valuation = 5_000_000;
    const expectedCommercialFy2025 = computeValuationMatrix(valuation, 'GB1', '2025');

    for (const code of ['LB1', 'LB2', 'RI']) {
      const matrix = computeValuationMatrix(valuation, code, '2025');
      assert.strictEqual(matrix.zoningClassificationStatus, 'resolved');
      assert.strictEqual(matrix.isCommercial, true);
      assert.strictEqual(matrix.exemptValueZar, 0);
      assert.strictEqual(matrix.taxableValueZar, valuation);
      assert.strictEqual(
        matrix.monthlyPropertyRatesZar,
        expectedCommercialFy2025.monthlyPropertyRatesZar
      );
    }
    assert.strictEqual(computeValuationMatrix(valuation, 'LB1', '2025').zoningClassification, 'commercial');
    assert.strictEqual(computeValuationMatrix(valuation, 'RI', '2025').zoningClassification, 'industrial');

    for (const code of ['AG', 'RU', 'CO1', 'CO2', 'OS1', 'TR1', 'UT', 'ZZ99']) {
      const matrix = computeValuationMatrix(valuation, code, '2025');
      assert.strictEqual(matrix.zoningClassificationStatus, 'gated');
      assert.strictEqual(matrix.isCommercial, false);
      assert.strictEqual(matrix.monthlyPropertyRatesZar, 0);
      assert.strictEqual(matrix.taxableValueZar, 0);
      assert.ok(matrix.zoningGateReason && matrix.zoningGateReason.length > 0);
    }
  });
});

describe('deterministicPlanner municipal_rates_estimate routing', () => {
  it('routes rates queries to municipal_rates_estimate and extracts ZAR values without mistaking fiscal years', () => {
    assert.strictEqual(
      classifyIntent('Compare FY2025 and FY2026/27 rates for a R9.5m residential home'),
      'municipal_rates_estimate'
    );
    const extracted = extractRatesInputs(
      'Compare FY2025 and FY2026/27 rates for a R9.5m residential home'
    );
    assert.strictEqual(extracted.marketValueZar, 9_500_000);
    assert.strictEqual(extracted.category, 'residential');

    const nonSpatialPlan = plan({
      query: 'Compare FY2025 and FY2026/27 rates for a R9.5m residential home',
    });
    assert.strictEqual(nonSpatialPlan.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      nonSpatialPlan.steps.map((s) => s.toolName),
      ['coct_municipal_rates', 'evidence_compile']
    );
  });

  it('chains [cct_zoning, coct_municipal_rates, evidence_compile] when center is present and category is omitted', () => {
    const chainedPlan = plan({
      query: 'Estimate monthly municipal rates at a R6.2m market value',
      center: [18.4241, -33.9249],
    });
    assert.strictEqual(chainedPlan.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      chainedPlan.steps.map((s) => s.toolName),
      ['cct_zoning', 'coct_municipal_rates', 'evidence_compile']
    );
    assert.deepStrictEqual(chainedPlan.steps[1].input.zoningCode, {
      $step: '1',
      field: 'zoneCode',
      optional: true,
    });
    assert.strictEqual(chainedPlan.steps[1].input.marketValueZar, 6_200_000);
  });

  it('plans [cct_zoning, cct_valuations, coct_municipal_rates, evidence_compile] when center is present and market value is missing', () => {
    const missingValPlan = plan({
      query: 'What are the municipal rates for this parcel?',
      center: [18.4241, -33.9249],
    });
    assert.strictEqual(missingValPlan.intent, 'municipal_rates_estimate');
    assert.deepStrictEqual(
      missingValPlan.steps.map((s) => s.toolName),
      ['cct_zoning', 'cct_valuations', 'coct_municipal_rates', 'evidence_compile']
    );
    assert.strictEqual(missingValPlan.steps[2].input.marketValueZar, undefined);
  });

  it('extracts agricultural and community/PBO categories from natural-language queries so non-spatial queries trigger the gate', () => {
    assert.strictEqual(
      extractRatesInputs('What are the municipal rates on a R10m farm in Cape Town?').category,
      'agricultural'
    );
    assert.strictEqual(
      extractRatesInputs('Estimate property rates for a R6m agricultural smallholding').category,
      'agricultural'
    );
    assert.strictEqual(
      extractRatesInputs('Calculate rates on a R5m rural property').category,
      'agricultural'
    );
    assert.strictEqual(
      extractRatesInputs('What are the property rates for a R8m PBO community facility?').category,
      'community'
    );
    assert.strictEqual(
      extractRatesInputs('Estimate municipal rates for a R4m church / place of worship').category,
      'community'
    );
  });
});

describe('coct_municipal_rates tool & AgentEngine execution', () => {
  it('computes single-step FY2025 vs FY2026/27 comparison for R9.5m residential home with rebateCapExceeded and exact deltas', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      now: () => new Date('2026-12-29T10:00:00Z'),
      newId: () => 'id-1',
    };
    const registry = createDefaultRegistry(deps);
    const ratesTool = findTool(registry, 'coct_municipal_rates');
    assert.strictEqual(ratesTool.costEstimateCent, 0);
    assert.strictEqual(ratesTool.requiresAuth, false);
    assert.deepStrictEqual(ratesTool.egress, []);

    const engine = new AgentEngine(registry, deps);
    const run = await engine.run(
      { query: 'Compare FY2025 and FY2026/27 rates for a R9.5m residential home' },
      makeAuthCtx()
    );

    assert.strictEqual(run.converged, true);
    const ratesStep = run.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
    assert.ok(ratesStep?.ok);

    const jsonBlock = ratesStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.ok(isCoctMunicipalRatesPayload(jsonBlock.data));

    const payload = jsonBlock.data;
    const expectedFy2026 = computeCoctRates({
      marketValueZar: 9_500_000,
      category: 'residential',
      includeFixedUtilities: true,
    });
    const expectedFy2025 = coctFY2025(9_500_000, 'Single Residential 1');
    const expectedFy2025Annual = Math.round(expectedFy2025.monthlyPropertyRatesZar * 12);

    assert.strictEqual(payload.status, 'calculated');
    assert.strictEqual(payload.category, 'residential');
    assert.strictEqual(payload.rebateCapExceeded, true);
    assert.strictEqual(payload.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(payload.fy2026PostSapoa?.monthlyRatesZar, expectedFy2026.monthlyRatesZar);
    assert.strictEqual(payload.fy2026PostSapoa?.annualRatesZar, expectedFy2026.annualRatesZar);
    assert.strictEqual(payload.fy2026PostSapoa?.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(payload.fy2025?.monthlyRatesZar, expectedFy2025.monthlyPropertyRatesZar);
    assert.strictEqual(payload.fy2025?.annualRatesZar, expectedFy2025Annual);
    assert.strictEqual(
      payload.monthlyDeltaZar,
      expectedFy2026.monthlyRatesZar - expectedFy2025.monthlyPropertyRatesZar
    );
    assert.strictEqual(
      payload.annualDeltaZar,
      expectedFy2026.annualRatesZar - expectedFy2025Annual
    );
    assert.ok(payload.disclaimers.length >= 2);
  });

  it('executes two-step cct_zoning -> coct_municipal_rates $step chain and infers commercial from GB1', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('GB1'),
      now: () => new Date('2026-12-29T10:00:00Z'),
      newId: () => 'id-2',
    };
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'Estimate monthly municipal rates at a R6.2m market value',
        center: [18.4241, -33.9249],
      },
      makeAuthCtx()
    );

    assert.strictEqual(run.converged, true);
    assert.deepStrictEqual(
      run.stepResults.map((s) => s.toolName),
      ['cct_zoning', 'coct_municipal_rates', 'evidence_compile']
    );

    const ratesStep = run.stepResults[1];
    assert.strictEqual(ratesStep.ok, true);
    const jsonBlock = ratesStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));

    const payload = jsonBlock.data;
    assert.strictEqual(payload.zoningCode, 'GB1');
    assert.strictEqual(payload.category, 'commercial');
    assert.strictEqual(payload.categorySource, 'zoning_inferred');
    const expectedCommercial = computeCoctRates({
      marketValueZar: 6_200_000,
      category: 'commercial',
      includeFixedUtilities: true,
    });
    assert.strictEqual(payload.fy2026PostSapoa?.monthlyRatesZar, expectedCommercial.monthlyRatesZar);
  });

  it('reports inferred category and prompts for ZAR market value when parcel-anchored query omits valuation', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('MU2'),
      now: () => new Date('2026-12-29T10:00:00Z'),
      newId: () => 'id-3',
    };
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    const run = await engine.run(
      {
        query: 'What are the municipal rates for this parcel?',
        center: [18.4241, -33.9249],
      },
      makeAuthCtx()
    );

    assert.strictEqual(run.converged, true);
    const ratesStep = run.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
    assert.ok(ratesStep?.ok);
    const jsonBlock = ratesStep.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));

    assert.strictEqual(jsonBlock.data.status, 'needs_market_value');
    assert.strictEqual(jsonBlock.data.category, 'commercial');
    assert.strictEqual(jsonBlock.data.zoningCode, 'MU2');
    assert.ok(jsonBlock.data.promptForMarketValue?.includes('does not publish statutory valuation figures'));
  });

  it('falls back gracefully when cct_zoning fails due to unauthenticated userId or ArcGIS failure', async () => {
    const failingFetch = (async () => {
      throw new Error('ArcGIS FeatureServer offline');
    }) as unknown as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: failingFetch,
      now: () => new Date('2026-12-29T10:00:00Z'),
      newId: () => 'id-4',
    };
    const registry = createDefaultRegistry(deps);
    const engine = new AgentEngine(registry, deps);

    // Unauthenticated run: cct_zoning is blocked by requiresAuth, but coct_municipal_rates still completes.
    const unauthRun = await engine.run(
      {
        query: 'Estimate monthly municipal rates at a R6.2m market value',
        center: [18.4241, -33.9249],
      },
      makeAuthCtx({ userId: 'anonymous' })
    );

    assert.strictEqual(unauthRun.stepResults[0].toolName, 'cct_zoning');
    assert.strictEqual(unauthRun.stepResults[0].ok, false);
    assert.strictEqual(unauthRun.stepResults[1].toolName, 'coct_municipal_rates');
    assert.strictEqual(unauthRun.stepResults[1].ok, true);

    const jsonBlock = unauthRun.stepResults[1].result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));
    assert.strictEqual(jsonBlock.data.status, 'calculated');
    assert.strictEqual(jsonBlock.data.categorySource, 'default');
    assert.strictEqual(jsonBlock.data.category, 'residential');

    // Authenticated but offline ArcGIS run: coct_municipal_rates still completes.
    const offlineRun = await engine.run(
      {
        query: 'Estimate monthly municipal rates at a R6.2m market value',
        center: [18.4241, -33.9249],
      },
      makeAuthCtx({ userId: 'user-authed' })
    );
    assert.strictEqual(offlineRun.stepResults[0].ok, false);
    assert.strictEqual(offlineRun.stepResults[1].ok, true);
  });

  it('surfaces checkValuationSanityZar warnings for millions shorthand and unusually low ZAR amounts', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      now: () => new Date('2026-12-29T10:00:00Z'),
      newId: () => 'id-5',
    };
    const registry = createDefaultRegistry(deps);
    const tool = findTool(registry, 'coct_municipal_rates');

    const shorthandRes = await tool.handler(
      { marketValueZar: 4.5, category: 'residential' },
      makeAuthCtx()
    );
    const shorthandJson = shorthandRes.content.find((c) => c.type === 'json');
    assert.ok(shorthandJson && shorthandJson.type === 'json' && isCoctMunicipalRatesPayload(shorthandJson.data));
    assert.strictEqual(shorthandJson.data.sanityCheck?.suspicious, true);
    assert.strictEqual(shorthandJson.data.sanityCheck?.reason, 'MILLIONS_SHORTHAND');
    assert.strictEqual(shorthandJson.data.sanityCheck?.suggestedZar, 4_500_000);

    const lowRes = await tool.handler(
      { marketValueZar: 12_000, category: 'residential' },
      makeAuthCtx()
    );
    const lowJson = lowRes.content.find((c) => c.type === 'json');
    assert.ok(lowJson && lowJson.type === 'json' && isCoctMunicipalRatesPayload(lowJson.data));
    assert.strictEqual(lowJson.data.sanityCheck?.suspicious, true);
    assert.strictEqual(lowJson.data.sanityCheck?.reason, 'UNUSUALLY_LOW_ZAR');
  });

  it('triggers the agricultural tariff gate for AG and RU zoning codes and non-spatial farm queries with zero residential bill', async () => {
    for (const agZone of ['AG', 'RU']) {
      const deps: AgentEngineDeps = {
        fetch: makeArcGisZoningFetch(agZone),
        now: () => new Date('2026-12-30T10:00:00Z'),
        newId: () => `id-${agZone}`,
      };
      const registry = createDefaultRegistry(deps);
      const engine = new AgentEngine(registry, deps);
      const run = await engine.run(
        {
          query: 'Estimate monthly municipal rates at a R10m market value',
          center: [18.4241, -33.9249],
        },
        makeAuthCtx()
      );

      const ratesStep = run.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
      assert.ok(ratesStep);
      assert.strictEqual(ratesStep.ok, false);
      assert.strictEqual(ratesStep.result, undefined);
      assert.match(ratesStep.error ?? '', /Agricultural rating category is gated/i);
      assert.match(ratesStep.error ?? '', /MPRA 1:0\.25/i);
    }

    // Non-spatial farm query via deterministicPlanner
    const nonSpatialDeps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      now: () => new Date('2026-12-30T10:00:00Z'),
      newId: () => 'id-farm-nl',
    };
    const nonSpatialEngine = new AgentEngine(createDefaultRegistry(nonSpatialDeps), nonSpatialDeps);
    const farmRun = await nonSpatialEngine.run(
      { query: 'Estimate municipal rates on a R10m farm' },
      makeAuthCtx()
    );
    const farmStep = farmRun.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
    assert.ok(farmStep);
    assert.strictEqual(farmStep.ok, false);
    assert.strictEqual(farmStep.result, undefined);
    assert.match(farmStep.error ?? '', /Agricultural rating category is gated/i);
  });

  it('applies commercial/industrial FY2026/27 rate factor (0.016910) with zero exemption for LB1, LB2, and RI', async () => {
    const cases: Array<{ zone: string; expectedCategory: 'commercial' | 'industrial' }> = [
      { zone: 'LB1', expectedCategory: 'commercial' },
      { zone: 'LB2', expectedCategory: 'commercial' },
      { zone: 'RI', expectedCategory: 'industrial' },
    ];
    for (const { zone, expectedCategory } of cases) {
      const deps: AgentEngineDeps = {
        fetch: makeArcGisZoningFetch(zone),
        now: () => new Date('2026-12-30T10:00:00Z'),
        newId: () => `id-${zone}`,
      };
      const engine = new AgentEngine(createDefaultRegistry(deps), deps);
      const run = await engine.run(
        {
          query: 'Estimate monthly municipal rates at a R5m market value',
          center: [18.4241, -33.9249],
        },
        makeAuthCtx()
      );
      assert.strictEqual(run.converged, true);
      const ratesStep = run.stepResults.find((s) => s.toolName === 'coct_municipal_rates');
      assert.ok(ratesStep?.ok);
      const jsonBlock = ratesStep.result?.content.find((c) => c.type === 'json');
      assert.ok(jsonBlock && jsonBlock.type === 'json' && isCoctMunicipalRatesPayload(jsonBlock.data));
      assert.strictEqual(jsonBlock.data.category, expectedCategory);
      assert.strictEqual(jsonBlock.data.categorySource, 'zoning_inferred');
      assert.strictEqual(
        jsonBlock.data.fy2026PostSapoa?.rateFactor,
        COCT_POST_SAPOA_2026_27_FACTORS.commercial
      );
      assert.strictEqual(jsonBlock.data.fy2026PostSapoa?.exemptValueZar, 0);
      assert.strictEqual(jsonBlock.data.fy2025?.exemptValueZar, 0);
    }
  });

  it('fails closed on CO1, CO2, OS1, TR1, UT, and unrecognized zoning codes with statutory verification notices and zero fabricated ZAR totals', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      now: () => new Date('2026-12-30T10:00:00Z'),
      newId: () => 'id-gated',
    };
    const tool = findTool(createDefaultRegistry(deps), 'coct_municipal_rates');

    for (const coZone of ['CO1', 'CO2']) {
      await assert.rejects(
        async () => {
          await tool.handler({ marketValueZar: 5_000_000, zoningCode: coZone }, makeAuthCtx());
        },
        (err: unknown) => {
          assert.ok(err instanceof Error);
          assert.match(err.message, /MPRA s17\(1\)\(i\)/);
          assert.match(err.message, /MPRA s19\(1\)\(b\)/);
          return true;
        }
      );
    }

    for (const specialZone of ['OS1', 'TR1', 'UT', 'ZZ99', 'UNKNOWN']) {
      await assert.rejects(
        async () => {
          await tool.handler({ marketValueZar: 5_000_000, zoningCode: specialZone }, makeAuthCtx());
        },
        /confirm an explicit/i
      );
    }

    // Explicit residential/commercial/industrial overrides still succeed
    const explicitOverride = await tool.handler(
      { marketValueZar: 5_000_000, zoningCode: 'CO1', category: 'commercial' },
      makeAuthCtx()
    );
    const overrideJson = explicitOverride.content.find((c) => c.type === 'json');
    assert.ok(overrideJson && overrideJson.type === 'json' && isCoctMunicipalRatesPayload(overrideJson.data));
    assert.strictEqual(overrideJson.data.status, 'calculated');
    assert.strictEqual(overrideJson.data.category, 'commercial');
    assert.strictEqual(overrideJson.data.categorySource, 'explicit');
  });

  it('routes non-spatial community/PBO queries through AgentEngine to the statutory MPRA gate instead of generic enum rejection', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      now: () => new Date('2027-01-01T10:00:00Z'),
      newId: () => 'id-community-nl',
    };
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);
    const communityRun = await engine.run(
      { query: 'What are the property rates for a R8m PBO community facility?' },
      makeAuthCtx()
    );
    const communityStep = communityRun.stepResults.find(
      (s) => s.toolName === 'coct_municipal_rates'
    );
    assert.ok(communityStep);
    assert.strictEqual(communityStep.ok, false);
    assert.strictEqual(communityStep.result, undefined);
    assert.match(communityStep.error ?? '', /Community rating category is gated/i);
    assert.match(communityStep.error ?? '', /MPRA s17\(1\)\(i\)/);
    assert.match(communityStep.error ?? '', /MPRA s19\(1\)\(b\)/);
  });
});
