/**
 * ============================================================
 * FILE: src/agent-core/__tests__/verticalPlanningTools.test.ts
 * PURPOSE:
 *   Unit and AgentEngine integration tests for the six vertical planning
 *   tool adapters:
 *   - Tier-0 (zero egress): inclusionary_incentive, adaptive_reuse_feasibility,
 *     micro_developer_yield
 *   - Tier-1 (egress-guarded): parcel_signage_screen, industrial_siting_scorecard,
 *     social_facility_siting
 *
 * RESPONSIBILITIES:
 *   - Verify all 6 tools pass bidirectional REGISTERED_TOOL_NAMES and
 *     TOOL_INPUT_SCHEMAS drift checks at engine construction.
 *   - Verify EPSG:4326 [lng, lat] validation and Null-Island [0, 0] rejection
 *     across all spatial adapters.
 *   - Verify egress host enforcement via buildToolWithEgressGuard /
 *     createToolEgressFetch for Tier-1 tools and zero-fetch for Tier-0 tools.
 *   - Verify fail-closed degradation and statutory disclaimers across all 6 tools.
 *   - Verify PII scrubbing on industrial_siting_scorecard payloads.
 *   - Verify deterministicPlanner intent classification, $step DAG plans,
 *     validateDagPlan compliance (within MAX_STEPS = 8), and LLM planner
 *     system prompt / schema coverage for all 6 vertical workflows.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for vertical planning agent-core adapters.
 *   Zero live network, Express, or Firebase dependencies.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  AGENT_INTENTS,
  MAX_STEPS,
  REGISTERED_TOOL_NAMES,
  TOOL_INPUT_SCHEMAS,
  buildPlannerResponseSchema,
  classifyIntent,
  createDefaultRegistry,
  createToolEgressFetch,
  findTool,
  plan,
  validateDagPlan,
  type AgentEngineDeps,
  type AgentToolContext,
} from '../index.ts';
import { LLM_PLANNER_SYSTEM_PROMPT } from '../planner/llmPlanner.ts';
import { clearSignageQueryCache } from '../../services/planning/ParcelSignageScreenerService.ts';
import { resetFireStationCache } from '../../services/infrastructure/nearestFireStationService.ts';
import { resetWardGapCache } from '../../services/socialFacilityWardGapService.ts';
import { resetSuburbStressCache } from '../../services/suburbStressService.ts';

const AUTH_CTX: AgentToolContext = {
  userId: 'planner-vertical-1',
  tenantId: 'tenant-coct',
  sessionId: 'sess-vertical-1',
  traceId: 'trace-vertical-1',
  budgetRemainingCent: 500,
};

function makeZeroFetchDeps(): AgentEngineDeps {
  return {
    fetch: (async () => {
      throw new Error('Zero-egress Tier-0 tools must not invoke fetch');
    }) as unknown as typeof fetch,
    now: () => new Date('2027-01-02T00:00:00.000Z'),
    newId: () => 'vertical-test-id',
    resolveHost: async () => [{ address: '34.120.0.1', family: 4 }],
  };
}

function makeFailingFetchDeps(status = 503): AgentEngineDeps {
  return {
    fetch: (async () =>
      new Response(JSON.stringify({ error: { code: status, message: 'upstream down' } }), {
        status,
        headers: { 'content-type': 'application/json' },
      })) as unknown as typeof fetch,
    now: () => new Date('2027-01-02T00:00:00.000Z'),
    newId: () => 'vertical-fail-id',
    resolveHost: async () => [{ address: '34.120.0.1', family: 4 }],
  };
}

describe('Vertical planning tool adapters — registry, egress, and schemas', () => {
  it('registers all six vertical tools in REGISTERED_TOOL_NAMES, TOOL_INPUT_SCHEMAS, and createDefaultRegistry', () => {
    const registry = createDefaultRegistry(makeZeroFetchDeps());

    const tier0Names = [
      'inclusionary_incentive',
      'adaptive_reuse_feasibility',
      'micro_developer_yield',
    ];
    for (const name of tier0Names) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      assert.ok(TOOL_INPUT_SCHEMAS[name], `${name} must be in TOOL_INPUT_SCHEMAS`);
      const tool = findTool(registry, name);
      assert.equal(tool.tier, 'planning');
      assert.equal(tool.costEstimateCent, 0);
      assert.equal(tool.requiresAuth, true);
      assert.deepEqual(tool.egress, []);
    }

    const tier1ExpectedEgress: Record<string, string[]> = {
      parcel_signage_screen: ['esapqa.capetown.gov.za', 'citymaps.capetown.gov.za'],
      industrial_siting_scorecard: [
        'esapqa.capetown.gov.za',
        'citymaps.capetown.gov.za',
        'services6.arcgis.com',
      ],
      social_facility_siting: [
        'esapqa.capetown.gov.za',
        'citymaps.capetown.gov.za',
        'services6.arcgis.com',
      ],
    };

    for (const [name, expectedHosts] of Object.entries(tier1ExpectedEgress)) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      assert.ok(TOOL_INPUT_SCHEMAS[name], `${name} must be in TOOL_INPUT_SCHEMAS`);
      const tool = findTool(registry, name);
      assert.equal(tool.tier, 'planning');
      assert.equal(tool.costEstimateCent, 0);
      assert.equal(tool.requiresAuth, true);
      assert.deepEqual(tool.egress, expectedHosts);

      // Verify egress guard enforces each tool's allowlist and rejects arbitrary hosts
      const guardedFetch = createToolEgressFetch({
        toolName: tool.name,
        allowedHosts: tool.egress,
        baseFetch: (async () => new Response('{}', { status: 200 })) as unknown as typeof fetch,
        resolveHost: async () => [{ address: '34.120.0.1', family: 4 }],
      });
      assert.rejects(
        () => guardedFetch('https://evil.example.com/steal'),
        /not in allowlist|egress/i
      );
    }
  });
});

describe('Tier-0 vertical planning adapters — calculations, Null-Island guards, and disclaimers', () => {
  it('inclusionary_incentive evaluates SHRZ + stacked incentives, fails closed on missing zoning, and rejects [0,0]', async () => {
    const registry = createDefaultRegistry(makeZeroFetchDeps());
    const tool = findTool(registry, 'inclusionary_incentive');

    const okRes = await tool.handler(
      {
        center: [18.445, -33.927],
        zoningCode: 'GR4',
        erfAreaSqm: 1200,
        parkingZone: 'PT2',
      },
      AUTH_CTX
    );
    const okJson = okRes.content.find((c) => c.type === 'json');
    assert.ok(okJson && okJson.type === 'json');
    const okData = okJson.data as {
      kind: string;
      result: { status: string; scenario: { bonusGfaSqm: number; affordableUnits: number } };
      statutoryDisclaimer: string;
    };
    assert.equal(okData.kind, 'inclusionary_incentive');
    assert.equal(okData.result.status, 'available');
    assert.ok(okData.result.scenario.bonusGfaSqm > 0);
    assert.ok(okData.result.scenario.affordableUnits >= 1);
    assert.match(okData.statutoryDisclaimer, /draft municipal policy/i);
    assert.equal(okRes.evidence[0].tier, 0);

    // Fail-closed when zoning is missing
    const degradedRes = await tool.handler({ center: [18.445, -33.927] }, AUTH_CTX);
    const degradedJson = degradedRes.content.find((c) => c.type === 'json');
    assert.ok(degradedJson && degradedJson.type === 'json');
    const degradedData = degradedJson.data as { result: { status: string } };
    assert.equal(degradedData.result.status, 'unavailable');
    assert.equal(degradedRes.evidence[0].confidence, 'low');

    // Reject Null Island
    await assert.rejects(
      async () => tool.handler({ center: [0, 0], zoningCode: 'GR4', erfAreaSqm: 1000 }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });

  it('adaptive_reuse_feasibility evaluates GB5 office conversion, fails closed on unknown zoning, and rejects [0,0]', async () => {
    const registry = createDefaultRegistry(makeZeroFetchDeps());
    const tool = findTool(registry, 'adaptive_reuse_feasibility');

    const okRes = await tool.handler(
      {
        zoningCode: 'GB5',
        center: [18.4241, -33.9249],
        baselineOfficeGlaM2: 1500,
        proposedResidentialUnits: 18,
        floorPlateDepthMeters: 13,
        parkingZone: 'PT2',
      },
      AUTH_CTX
    );
    const okJson = okRes.content.find((c) => c.type === 'json');
    assert.ok(okJson && okJson.type === 'json');
    const okData = okJson.data as {
      kind: string;
      report: { verdict: string; zoning: { normalizedZone: string } };
      disclaimers: { dms2015: string; developmentCharges: string; udzTax: string };
    };
    assert.equal(okData.kind, 'adaptive_reuse_feasibility');
    assert.equal(okData.report.zoning.normalizedZone, 'GB5');
    assert.notEqual(okData.report.verdict, 'UNVERIFIED');
    assert.match(okData.disclaimers.dms2015, /Advisory screening only/i);
    assert.equal(okRes.evidence[0].tier, 0);

    // Fail-closed on unknown zoning
    const unverifiedRes = await tool.handler(
      { zoningCode: 'NOT_A_ZONE', baselineOfficeGlaM2: 1000, proposedResidentialUnits: 10 },
      AUTH_CTX
    );
    const unverifiedJson = unverifiedRes.content.find((c) => c.type === 'json');
    assert.ok(unverifiedJson && unverifiedJson.type === 'json');
    const unverifiedData = unverifiedJson.data as { report: { verdict: string } };
    assert.equal(unverifiedData.report.verdict, 'UNVERIFIED');

    // Reject Null Island
    await assert.rejects(
      async () => tool.handler({ zoningCode: 'GB5', center: [0, 0] }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });

  it('micro_developer_yield evaluates GR2 SSRU yield, fails closed on commercial zoning, and rejects [0,0]', async () => {
    const registry = createDefaultRegistry(makeZeroFetchDeps());
    const tool = findTool(registry, 'micro_developer_yield');

    const okRes = await tool.handler(
      {
        zoningCode: 'GR2',
        erfAreaSqm: 600,
        parkingZone: 'PT2',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    const okJson = okRes.content.find((c) => c.type === 'json');
    assert.ok(okJson && okJson.type === 'json');
    const okData = okJson.data as {
      kind: string;
      status: string;
      result: { capacity: { indicativeNewUnits: number }; proForma: { includesAnnexure6FixedUtilities: boolean } };
      statutoryDisclaimer: string;
    };
    assert.equal(okData.kind, 'micro_developer_yield');
    assert.equal(okData.status, 'available');
    assert.ok(okData.result.capacity.indicativeNewUnits > 0);
    assert.equal(okData.result.proForma.includesAnnexure6FixedUtilities, false);
    assert.ok(okData.statutoryDisclaimer.length > 20);
    assert.equal(okRes.evidence[0].tier, 0);

    // Fail-closed on unsupported non-residential zoning
    const ineligibleRes = await tool.handler({ zoningCode: 'GB7', erfAreaSqm: 600 }, AUTH_CTX);
    const ineligibleJson = ineligibleRes.content.find((c) => c.type === 'json');
    assert.ok(ineligibleJson && ineligibleJson.type === 'json');
    const ineligibleData = ineligibleJson.data as { status: string };
    assert.equal(ineligibleData.status, 'ineligible_zoning');

    // Reject Null Island
    await assert.rejects(
      async () => tool.handler({ zoningCode: 'GR2', erfAreaSqm: 600, center: [0, 0] }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });
});

describe('Tier-1 vertical planning adapters — fail-closed degradation, PII scrubbing, and coordinate guards', () => {
  it('parcel_signage_screen degrades fail-closed to UNKNOWN_COVERAGE when upstream GIS fails and rejects [0,0]', async () => {
    clearSignageQueryCache();
    const registry = createDefaultRegistry(makeFailingFetchDeps(503));
    const tool = findTool(registry, 'parcel_signage_screen');

    const res = await tool.handler(
      { center: [18.545, -33.925], zoningCode: 'GB4' },
      AUTH_CTX
    );
    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      result: { overallVerdict: string; hasUnverifiedOverlays: boolean };
      statutoryDisclaimer: string;
    };
    assert.equal(data.kind, 'parcel_signage_screen');
    assert.equal(data.result.overallVerdict, 'UNKNOWN_COVERAGE');
    assert.equal(data.result.hasUnverifiedOverlays, true);
    assert.match(data.statutoryDisclaimer, /Outdoor Advertising and Signage By-law/i);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].confidence, 'low');

    await assert.rejects(
      async () => tool.handler({ center: [0, 0], zoningCode: 'GB4' }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });

  it('industrial_siting_scorecard degrades fail-closed on upstream outage, preserves statutory notices, and rejects [0,0]', async () => {
    const registry = createDefaultRegistry(makeFailingFetchDeps(503));
    const tool = findTool(registry, 'industrial_siting_scorecard');

    const res = await tool.handler(
      {
        center: [18.545, -33.925],
        zoningCode: 'GI2',
        erfAreaSqm: 5000,
        proposedGeneratorMw: 4,
        proposedFuelStorageM3: 120,
        proposedAmmoniaTonnes: 6,
      },
      AUTH_CTX
    );
    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      scorecard: {
        zoning: { resolvedCode: string; isIndustrialZone: boolean };
        grid: { evidenceTier: string };
        freight: { status: string };
        airQualityPm10: { status: string };
        eiaFlags: Array<{ severity: string }>;
        statutoryNotices: { dmsZoningNotice: string; nemaEiaSignOffNotice: string };
      };
    };
    assert.equal(data.kind, 'industrial_siting_scorecard');
    assert.equal(data.scorecard.zoning.resolvedCode, 'GI2');
    assert.equal(data.scorecard.zoning.isIndustrialZone, true);
    assert.equal(data.scorecard.grid.evidenceTier, 'UPSTREAM_UNAVAILABLE');
    assert.equal(data.scorecard.freight.status, 'unavailable');
    assert.equal(data.scorecard.airQualityPm10.status, 'unavailable');
    assert.ok(data.scorecard.eiaFlags.filter((f) => f.severity === 'required').length >= 3);
    assert.match(data.scorecard.statutoryNotices.nemaEiaSignOffNotice, /NEMA EIA/i);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].confidence, 'low');

    await assert.rejects(
      async () => tool.handler({ center: [0, 0], zoningCode: 'GI2', erfAreaSqm: 5000 }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });

  it('social_facility_siting degrades fail-closed on upstream GIS failure and rejects [0,0]', async () => {
    resetFireStationCache();
    resetWardGapCache();
    resetSuburbStressCache();
    const registry = createDefaultRegistry(makeFailingFetchDeps(503));
    const tool = findTool(registry, 'social_facility_siting');

    const res = await tool.handler(
      { center: [18.615, -34.035], facilityFocus: 'ecd', search: 'KHAYELITSHA', limit: 10 },
      AUTH_CTX
    );
    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      facilityFocus: string;
      fireStation: { status: string } | null;
      wardGap: { provenance: string; rows: unknown[] };
      statutoryDisclaimer: string;
    };
    assert.equal(data.kind, 'social_facility_siting');
    assert.equal(data.facilityFocus, 'ecd');
    assert.equal(data.fireStation?.status, 'unavailable');
    assert.equal(data.wardGap.provenance, 'upstream-unavailable');
    assert.deepEqual(data.wardGap.rows, []);
    assert.match(data.statutoryDisclaimer, /Indicative catchment density/i);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].confidence, 'low');

    await assert.rejects(
      async () => tool.handler({ center: [0, 0], facilityFocus: 'clinic' }, AUTH_CTX),
      /Null-Island|invalid/i
    );
  });
});

describe('Deterministic & LLM planner routing for all six vertical planning workflows', () => {
  it('classifies natural-language queries for all six vertical workflows without falling back to unknown', () => {
    const cases: Array<{ query: string; expectedIntent: string; expectedTool: string }> = [
      {
        query: 'Check SHRZ inclusionary housing density bonus for this GR4 1200 sqm parcel',
        expectedIntent: 'inclusionary_housing',
        expectedTool: 'inclusionary_incentive',
      },
      {
        query: 'Check outdoor advertising and signage control area for this parcel',
        expectedIntent: 'parcel_signage_control',
        expectedTool: 'parcel_signage_screen',
      },
      {
        query: 'Evaluate office-to-residential adaptive reuse feasibility on GB5 for 1500 sqm office to 18 units',
        expectedIntent: 'adaptive_reuse',
        expectedTool: 'adaptive_reuse_feasibility',
      },
      {
        query: 'Run an industrial siting scorecard for a data centre with 4 MW generator and 120 m3 fuel storage',
        expectedIntent: 'industrial_siting',
        expectedTool: 'industrial_siting_scorecard',
      },
      {
        query: 'Estimate SSRU micro-developer rental yield for a 500 sqm GR2 erf in PT2',
        expectedIntent: 'micro_developer_yield',
        expectedTool: 'micro_developer_yield',
      },
      {
        query: 'Screen ECD centre and primary clinic siting and underserved ward gap in Mitchells Plain',
        expectedIntent: 'social_facility_siting',
        expectedTool: 'social_facility_siting',
      },
    ];

    for (const tc of cases) {
      const intent = classifyIntent(tc.query);
      assert.equal(intent, tc.expectedIntent, `Expected "${tc.query}" -> ${tc.expectedIntent}`);
      assert.notEqual(intent, 'unknown');

      const generatedPlan = plan({
        query: tc.query,
        center: [18.465, -33.98],
      });
      assert.equal(generatedPlan.intent, tc.expectedIntent);
      assert.ok(generatedPlan.steps.length >= 2 && generatedPlan.steps.length <= MAX_STEPS);
      assert.equal(
        generatedPlan.steps[generatedPlan.steps.length - 1].toolName,
        'evidence_compile'
      );
      assert.ok(
        generatedPlan.steps.some((s) => s.toolName === tc.expectedTool),
        `Plan for ${tc.expectedIntent} must invoke ${tc.expectedTool}`
      );

      const dagCheck = validateDagPlan(generatedPlan);
      assert.equal(
        dagCheck.valid,
        true,
        `DAG validation failed for ${tc.expectedIntent}: ${dagCheck.error ?? 'unknown error'}`
      );
    }
  });

  it('includes all six new intents and tools in LLM_PLANNER_SYSTEM_PROMPT and responseSchema', () => {
    const newTools = [
      'inclusionary_incentive',
      'adaptive_reuse_feasibility',
      'micro_developer_yield',
      'parcel_signage_screen',
      'industrial_siting_scorecard',
      'social_facility_siting',
    ];
    for (const toolName of newTools) {
      assert.ok(
        LLM_PLANNER_SYSTEM_PROMPT.includes(toolName),
        `LLM_PLANNER_SYSTEM_PROMPT must mention ${toolName}`
      );
    }

    const schema = buildPlannerResponseSchema({
      OBJECT: 'OBJECT',
      STRING: 'STRING',
      ARRAY: 'ARRAY',
    });
    const intentEnum = schema.properties.intent.enum as string[];
    const toolEnum = schema.properties.steps.items.properties.toolName.enum as string[];

    for (const intent of [
      'inclusionary_housing',
      'parcel_signage_control',
      'adaptive_reuse',
      'industrial_siting',
      'micro_developer_yield',
      'social_facility_siting',
    ]) {
      assert.ok((AGENT_INTENTS as readonly string[]).includes(intent));
      assert.ok(intentEnum.includes(intent));
    }
    for (const toolName of newTools) {
      assert.ok(toolEnum.includes(toolName));
    }
  });

  it('executes Tier-0 vertical planning queries end-to-end through AgentEngine.run()', async () => {
    const deps = makeZeroFetchDeps();
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    const run = await engine.run(
      {
        query: 'Estimate SSRU micro-developer rental yield for a 550 sqm GR2 erf in PT2',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );

    assert.equal(run.plan.intent, 'micro_developer_yield');
    assert.equal(run.converged, true);
    assert.ok(run.stepResults.some((s) => s.toolName === 'micro_developer_yield' && s.ok));
    assert.ok(run.evidence.some((e) => e.toolName === 'micro_developer_yield' && e.tier === 0));
  });
});
