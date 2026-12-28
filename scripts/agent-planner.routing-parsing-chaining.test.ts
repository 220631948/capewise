/**
 * ============================================================
 * FILE: scripts/agent-planner.routing-parsing-chaining.test.ts
 * PURPOSE:
 *   Unit and end-to-end tests for deterministic planner routing, word-boundary
 *   intent matching, multi-intent LLM delegation, kilometer/meter radius
 *   parsing, currency-first UDZ CapEx extraction, valuation_lookup missing-
 *   center guard, and development_precedent step chaining via AgentEngine.
 *
 * RESPONSIBILITIES:
 *   - Verify classifyIntent enforces word boundaries so unrelated words
 *     ("taxi", "syntax", "separates") never trigger short keywords.
 *   - Verify countMatchedIntents and planHybrid delegate unknown and
 *     multi-intent queries to planWithLlm while keeping single-intent,
 *     parcel_due_diligence, and comparable_sales + radius on the fast path.
 *   - Verify planHybrid falls back safely to planDeterministic when
 *     planWithLlm returns null or has no API key.
 *   - Verify extractRadiusMeters parses integer and decimal km/m units.
 *   - Verify extractTaxInputs prefers R/ZAR prefixed amounts and skips parcel
 *     or statute identifiers such as erf or section numbers.
 *   - Verify valuation_lookup returns fallback() when center is omitted.
 *   - Verify AgentEngine chains cct_valuations -> development_precedent on
 *     coordinate queries (both populated records and empty-record fallback).
 *
 * ARCHITECTURE ROLE:
 *   Automatically discovered by `npm run test:discover` (`scripts/**\/*.test.ts`).
 *
 * KEY ELEMENTS:
 *   - Word-boundary & multi-intent routing suite
 *   - Radius & CapEx parsing suite
 *   - Valuation guard & development_precedent chaining suite
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/planner/deterministicPlanner
 *   - @/agent-core/planner/hybridPlanner
 *   - @/agent-core/planner/dagValidator
 *   - @/agent-core/loop
 *   - @/agent-core/tools/registry
 *
 * DATA FLOW:
 *   Input: Natural-language queries, RunRequest hints, scripted fetch stubs
 *   Output: Pass/fail assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to lock planner routing, parsing, guard, and
 *     development_precedent chaining behavior.
 *
 * AI AGENT NOTES:
 *   - Keep tests offline-safe with injected fetch/llmPlanner stubs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  DEFAULT_TAX_CAPEX_ZAR,
  classifyIntent,
  countMatchedIntents,
  extractRadiusMeters,
  extractTaxInputs,
  plan,
} from '@/agent-core/planner/deterministicPlanner';
import { planHybrid, planSync } from '@/agent-core/planner/hybridPlanner';
import { validateDagPlan } from '@/agent-core/planner/dagValidator';
import { AgentEngine } from '@/agent-core/loop';
import { createDefaultRegistry } from '@/agent-core/tools/registry';
import type { AgentEngineDeps, AgentPlan } from '@/agent-core/types';

describe('Deterministic planner word-boundary intent classification', () => {
  it('does not match short keywords as substrings inside unrelated words', () => {
    const nonMatchingQueries = [
      'Where is the nearest taxi rank?',
      'Check the syntax of this parcel note',
      'This fence separates the two gardens',
      'This report generates a summary',
      'What is the weather in Cape Town?',
      'Find properties withingroup boundaries',
    ];

    for (const query of nonMatchingQueries) {
      assert.equal(
        classifyIntent(query),
        'unknown',
        `Expected "${query}" to classify as unknown`
      );
      assert.equal(
        countMatchedIntents(query),
        0,
        `Expected "${query}" to have 0 matched intents`
      );
    }
  });

  it('continues matching valid single-intent queries with word boundaries', () => {
    assert.equal(classifyIntent('What is the zoning at this point?'), 'zoning_at_point');
    assert.equal(classifyIntent('Check municipal rates for this property'), 'valuation_lookup');
    assert.equal(classifyIntent('Calculate UDZ tax write-off'), 'tax_udz_inquiry');
    assert.equal(classifyIntent('Find parcels within 500m'), 'parcels_in_buffer');
    assert.equal(classifyIntent('Find comparable parcels within 800m'), 'comparable_sales');
    assert.equal(
      classifyIntent('Full planning due diligence for erf 20488-RE in Hunters Creek'),
      'parcel_due_diligence'
    );
  });
});

describe('Hybrid planner multi-intent delegation and fast-path preservation', () => {
  const SYNTHETIC_LLM_PLAN: AgentPlan = {
    intent: 'multi_criteria_spatial',
    query: 'synthetic',
    steps: [
      {
        stepId: '1',
        toolName: 'cct_zoning',
        input: { lngLat: [18.4241, -33.9249] },
        rationale: 'Check zoning',
      },
      {
        stepId: '2',
        toolName: 'flood_risk',
        input: { center: [18.4241, -33.9249], includeCoastalSetback: true },
        rationale: 'Check flood risk',
      },
      {
        stepId: '3',
        toolName: 'evidence_compile',
        input: { items: [], notes: 'LLM composite plan' },
        rationale: 'Compile evidence',
      },
    ],
  };

  it('delegates multi-intent and unknown queries to planWithLlm', async () => {
    const multiQuery = 'Check zoning and flood risk at this location';
    assert.equal(countMatchedIntents(multiQuery), 2);

    let llmCalls = 0;
    const stubLlm = async () => {
      llmCalls++;
      return { ...SYNTHETIC_LLM_PLAN, query: multiQuery };
    };

    const result = await planHybrid(
      { query: multiQuery, center: [18.4241, -33.9249] },
      'fake-key',
      undefined,
      stubLlm
    );

    assert.equal(llmCalls, 1);
    assert.equal(result.intent, 'multi_criteria_spatial');
    assert.equal(result.steps.length, 3);

    // Unknown intent also delegates to LLM
    const unknownQuery = 'Where is the nearest taxi rank?';
    let unknownCalls = 0;
    const unknownResult = await planHybrid(
      { query: unknownQuery, center: [18.4241, -33.9249] },
      'fake-key',
      undefined,
      async () => {
        unknownCalls++;
        return { ...SYNTHETIC_LLM_PLAN, query: unknownQuery };
      }
    );
    assert.equal(unknownCalls, 1);
    assert.equal(unknownResult.intent, 'multi_criteria_spatial');
  });

  it('keeps single-intent, parcel_due_diligence, and comparable_sales + radius on the fast path', async () => {
    const fastPathQueries = [
      'What is the zoning at this point?',
      'Find parcels within 2km',
      'Find comparable parcels within 800m',
      'Full planning due diligence with zoning and flood check',
    ];

    for (const query of fastPathQueries) {
      assert.equal(
        countMatchedIntents(query),
        1,
        `Expected "${query}" to count as 1 deterministic intent`
      );
      let llmCalls = 0;
      const result = await planHybrid(
        { query, center: [18.4241, -33.9249] },
        'fake-key',
        undefined,
        async () => {
          llmCalls++;
          return SYNTHETIC_LLM_PLAN;
        }
      );
      assert.equal(llmCalls, 0, `Expected fast path (0 LLM calls) for "${query}"`);
      assert.deepEqual(result, planSync({ query, center: [18.4241, -33.9249] }));
    }
  });

  it('delegates comparable_sales when combined with another independent domain intent', async () => {
    const query = 'Find comparable parcels within 800m and check flood risk';
    assert.equal(countMatchedIntents(query), 2);

    let llmCalls = 0;
    const result = await planHybrid(
      { query, center: [18.4241, -33.9249] },
      'fake-key',
      undefined,
      async () => {
        llmCalls++;
        return { ...SYNTHETIC_LLM_PLAN, query };
      }
    );
    assert.equal(llmCalls, 1);
    assert.equal(result.intent, 'multi_criteria_spatial');
  });

  it('falls back safely to planDeterministic when planWithLlm returns null or has no API key', async () => {
    const query = 'Check zoning and flood risk at this location';
    const request = { query, center: [18.4241, -33.9249] as [number, number] };

    const nullFallback = await planHybrid(request, undefined, undefined, async () => null);
    assert.deepEqual(nullFallback, planSync(request));

    const prevKey = process.env.GEMINI_API_KEY;
    delete process.env.GEMINI_API_KEY;
    try {
      const noKeyFallback = await planHybrid(request);
      assert.deepEqual(noKeyFallback, planSync(request));
    } finally {
      if (prevKey !== undefined) {
        process.env.GEMINI_API_KEY = prevKey;
      }
    }
  });
});

describe('Radius extraction with kilometer and meter units', () => {
  it('parses integer and decimal kilometer and meter radii accurately', () => {
    assert.equal(extractRadiusMeters('parcels within 2km'), 2000);
    assert.equal(extractRadiusMeters('parcels within 2 km'), 2000);
    assert.equal(extractRadiusMeters('parcels within 1.5km'), 1500);
    assert.equal(extractRadiusMeters('parcels within 1.5 kilometers'), 1500);
    assert.equal(extractRadiusMeters('parcels within 0.75 kilometres'), 750);
    assert.equal(extractRadiusMeters('parcels within 1 kilometer'), 1000);
    assert.equal(extractRadiusMeters('parcels within 500m'), 500);
    assert.equal(extractRadiusMeters('parcels within 500 meters'), 500);
    assert.equal(extractRadiusMeters('parcels within 500 metres'), 500);
    assert.equal(extractRadiusMeters('parcels within 750'), 750);
    assert.equal(extractRadiusMeters('parcels within 2miles'), undefined);
    assert.equal(extractRadiusMeters('parcels within 0km'), undefined);
  });

  it('propagates converted kilometer radius into planned spatial_buffer step', () => {
    const generated = plan({
      query: 'Find parcels within 2km of rail stations',
      center: [18.4241, -33.9249],
    });
    assert.equal(generated.intent, 'parcels_in_buffer');
    assert.equal(generated.steps[0].toolName, 'spatial_buffer');
    assert.equal((generated.steps[0].input as { radiusMeters: number }).radiusMeters, 2000);
  });
});

describe('Currency-first UDZ CapEx extraction', () => {
  it('prefers R and ZAR prefixed amounts over earlier parcel or bare numbers', () => {
    assert.equal(
      extractTaxInputs('Calculate UDZ tax for erf 12345 with R50m refurbishment').capexZar,
      50_000_000
    );
    assert.equal(
      extractTaxInputs('Calculate UDZ tax for erf 20488-RE with ZAR 25 million new erection').capexZar,
      25_000_000
    );
    assert.equal(
      extractTaxInputs('UDZ tax depreciation for 5 units at ZAR2.5m refurbishment').capexZar,
      2_500_000
    );
  });

  it('skips erf and statute numbers when no currency-prefixed amount is given', () => {
    assert.equal(
      extractTaxInputs('Calculate UDZ tax for erf 12345 refurbishment').capexZar,
      DEFAULT_TAX_CAPEX_ZAR
    );
    assert.equal(
      extractTaxInputs('UDZ tax depreciation under Section 13 quat refurbishment').capexZar,
      DEFAULT_TAX_CAPEX_ZAR
    );
    assert.equal(
      extractTaxInputs('UDZ tax for erf 12345 with 15 million refurbishment').capexZar,
      15_000_000
    );
  });
});

describe('valuation_lookup missing-center guard', () => {
  it('returns fallback plan without scheduling cct_valuations when center is missing', () => {
    const generated = plan({ query: 'What is the market value of this parcel?' });
    assert.equal(generated.intent, 'valuation_lookup');
    assert.equal(generated.steps.length, 1);
    assert.equal(generated.steps[0].toolName, 'evidence_compile');
    assert.match(generated.steps[0].rationale, /center coordinates are required/i);
  });

  it('schedules cct_valuations when center is provided', () => {
    const generated = plan({
      query: 'What is the market value of this parcel?',
      center: [18.4241, -33.9249],
    });
    assert.equal(generated.intent, 'valuation_lookup');
    assert.equal(generated.steps[0].toolName, 'cct_valuations');
    assert.deepEqual((generated.steps[0].input as { lngLat: [number, number] }).lngLat, [
      18.4241,
      -33.9249,
    ]);
  });
});

describe('development_precedent coordinate chaining via AgentEngine', () => {
  it('plans cct_valuations -> development_precedent -> evidence_compile for coordinate-only queries', () => {
    const generated = plan({
      query: 'Check building plan precedent here',
      center: [18.408, -33.91],
    });
    assert.equal(generated.intent, 'development_precedent');
    assert.deepEqual(
      generated.steps.map((s) => s.toolName),
      ['cct_valuations', 'development_precedent', 'evidence_compile']
    );
    assert.deepEqual(generated.steps[1].input, { parcelRecords: { $step: '1' } });
    const validation = validateDagPlan(generated);
    assert.equal(validation.valid, true, validation.error);
  });

  it('chains PRTY_NMBR, OFC_SBRB_NAME, and SG26_CODE from cct_valuations into development_precedent', async () => {
    let precedentUrl = '';
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('Property/FeatureServer')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  PRTY_NMBR: '20488-RE',
                  OFC_SBRB_NAME: 'HUNTERS CREEK',
                  SG26_CODE: 'C0670013000204880000000000',
                  WARD_NAME: 'Ward 57',
                },
                geometry: { type: 'Point', coordinates: [18.408, -33.91] },
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.includes('Building_Plan_Approvals_2014_to_2025')) {
        precedentUrl = url;
        return new Response(
          JSON.stringify({
            features: [
              {
                attributes: {
                  OBJECTID: 1,
                  ERF_Number: '20488',
                  Suburb: 'HUNTERS CREEK',
                  Case_ID: '70499999',
                  Submission_Date: 1590883200000,
                  Approval_Date: 1745798400000,
                  Area_of_New_Work: 120,
                  Number_of_Units: 1,
                  Building_Work_Value: 1278862,
                  Financial_Year: '2024/2025',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-28T10:00:00Z'),
      newId: () => 'chain-test-1',
    };
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    const run = await engine.run(
      {
        query: 'Check building plan precedent at this point',
        center: [18.408, -33.91],
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-chain-1',
        budgetRemainingCent: 500,
      }
    );

    assert.equal(run.converged, true);
    assert.ok(precedentUrl.includes('ERF_Number'), 'Expected building-plan register to be queried');
    const precedentStep = run.stepResults.find((s) => s.toolName === 'development_precedent');
    assert.ok(precedentStep?.ok);
    const jsonBlock = precedentStep?.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as {
      evidenceTier: string;
      erfNumber: string;
      suburb: string;
      parcelSg26: string;
    };
    assert.equal(payload.evidenceTier, 'TIER_1_OFFICIAL_REGISTER');
    assert.equal(payload.erfNumber, '20488');
    assert.equal(payload.suburb, 'HUNTERS CREEK');
    assert.equal(payload.parcelSg26, 'C0670013000204880000000000');
    assert.ok(run.evidence.some((e) => e.toolName === 'development_precedent' && e.tier === 1));
  });

  it('returns INVALID_PARCEL_IDENTITY without querying the register when cct_valuations returns zero records', async () => {
    let precedentFetchCalls = 0;
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('Property/FeatureServer')) {
        return new Response(
          JSON.stringify({ type: 'FeatureCollection', features: [] }),
          { status: 200 }
        );
      }
      if (url.includes('Building_Plan_Approvals_2014_to_2025')) {
        precedentFetchCalls++;
      }
      return new Response('{}', { status: 404 });
    }) as unknown as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-28T10:00:00Z'),
      newId: () => 'chain-test-empty',
    };
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    const run = await engine.run(
      {
        query: 'Check building plan precedent at this point',
        center: [18.408, -33.91],
      },
      {
        userId: 'u1',
        tenantId: 't1',
        sessionId: 's1',
        traceId: 'trace-chain-empty',
        budgetRemainingCent: 500,
      }
    );

    assert.equal(run.converged, true);
    assert.equal(
      precedentFetchCalls,
      0,
      'Must never query building-plan register when cct_valuations returns 0 records'
    );
    const precedentStep = run.stepResults.find((s) => s.toolName === 'development_precedent');
    assert.ok(precedentStep?.ok);
    const jsonBlock = precedentStep?.result?.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const payload = jsonBlock.data as { evidenceTier: string; reason: string };
    assert.equal(payload.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(payload.reason, 'INVALID_PARCEL_IDENTITY');
  });
});
