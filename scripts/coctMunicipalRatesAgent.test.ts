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
  classifyCoctZoningToCategory,
  coctFY2025,
  computeCoctRates,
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
  it('maps CoCT DMS codes consistently with computeValuationMatrix rules', () => {
    assert.strictEqual(classifyCoctZoningToCategory('GB1'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('GB7'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('MU2'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('CO1'), 'commercial');
    assert.strictEqual(classifyCoctZoningToCategory('GI1'), 'industrial');
    assert.strictEqual(classifyCoctZoningToCategory('IN2'), 'industrial');
    assert.strictEqual(classifyCoctZoningToCategory('SR1'), 'residential');
    assert.strictEqual(classifyCoctZoningToCategory('Single Residential 1'), 'residential');
    assert.strictEqual(classifyCoctZoningToCategory('GR4'), 'residential');
    assert.strictEqual(classifyCoctZoningToCategory(null), 'residential');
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
});

describe('coct_municipal_rates tool & AgentEngine execution', () => {
  it('computes single-step FY2025 vs FY2026/27 comparison for R9.5m residential home with rebateCapExceeded and exact deltas', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeArcGisZoningFetch('SR1'),
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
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
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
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
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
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
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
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
      resolveHost: async () => [{ address: '93.184.216.34', family: 4 }],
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
});
