/**
 * ============================================================
 * FILE: src/agent-core/__tests__/planningTier0Tools.test.ts
 * PURPOSE:
 *   Unit and AgentEngine integration tests for the three zero-egress
 *   Tier-0 planning engine adapters:
 *   - coct_development_charges
 *   - permitwise_prescreen
 *   - parcel_potential_score
 *
 * RESPONSIBILITIES:
 *   - Verify bidirectional registry drift guards pass with all 3 new tools.
 *   - Verify deterministic calculations, zoning inference, Null-Island [0,0]
 *     rejection, and preservation of statutory advisory disclaimers.
 *   - Verify AgentEngine.run routes natural-language queries through
 *     deterministicPlanner to each tool and returns Tier-0 EvidenceItem[].
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for agent-core Tier-0 planning engines.
 *
 * KEY ELEMENTS:
 *   - coct_development_charges unit & AgentEngine tests
 *   - permitwise_prescreen unit & AgentEngine tests
 *   - parcel_potential_score unit & AgentEngine tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../index.ts
 *
 * DATA FLOW:
 *   Input: Natural-language RunRequest and direct tool inputs.
 *   Output: Assertions verifying ToolResult payloads, disclaimers, and Tier-0 evidence.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for Tier-0 planning engine adapters.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  AgentEngine,
  REGISTERED_TOOL_NAMES,
  createDefaultRegistry,
  findTool,
  type AgentEngineDeps,
  type AgentToolContext,
} from '../index.ts';

function makeDeps(): AgentEngineDeps {
  return {
    fetch: (async () => {
      throw new Error('Zero-egress Tier-0 tools must not invoke fetch');
    }) as unknown as typeof fetch,
    now: () => new Date('2026-12-30T00:00:00.000Z'),
    newId: () => 'tier0-test-id',
  };
}

const AUTH_CTX: AgentToolContext = {
  userId: 'planner-1',
  tenantId: 'tenant-coct',
  sessionId: 'sess-1',
  traceId: 'trace-tier0-1',
  budgetRemainingCent: 500,
};

describe('Tier-0 planning engine agent-core tools', () => {
  it('registers all three Tier-0 tools in REGISTERED_TOOL_NAMES and createDefaultRegistry', () => {
    const registry = createDefaultRegistry(makeDeps());
    for (const name of [
      'coct_development_charges',
      'permitwise_prescreen',
      'parcel_potential_score',
    ]) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} must be in REGISTERED_TOOL_NAMES`);
      const tool = findTool(registry, name);
      assert.equal(tool.costEstimateCent, 0);
      assert.deepEqual(tool.egress, []);
      assert.equal(tool.tier, 'planning');
      assert.equal(tool.requiresAuth, true);
    }
  });

  it('coct_development_charges infers land-use from zoning, applies exemptions, and preserves MPBL Item 139 disclaimer', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'coct_development_charges');

    const res = await tool.handler(
      {
        zoningCode: 'GR2',
        baselineUnits: 2,
        proposedUnits: 12,
        ssruOrAffordableExemption: false,
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      landUseCategory: string;
      landUseSource: string;
      estimate: {
        netAdditionalUnits: number;
        netPayableZar: number;
        netPayableInclVatZar: number;
        items: unknown[];
      };
      disclaimer: string;
    };

    assert.equal(data.kind, 'coct_development_charges');
    assert.equal(data.landUseCategory, 'general_residential');
    assert.equal(data.landUseSource, 'zoning_inferred');
    assert.equal(data.estimate.netAdditionalUnits, 10);
    assert.equal(data.estimate.items.length, 6);
    assert.ok(data.estimate.netPayableZar > 0);
    assert.ok(data.estimate.netPayableInclVatZar > data.estimate.netPayableZar);
    assert.match(data.disclaimer, /MPBL Item 139/i);
    assert.match(data.disclaimer, /Advisory estimate only/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'coct_development_charges');
  });

  it('permitwise_prescreen runs orchestrator + DMS 2015 screening, preserves disclaimers, and rejects Null Island [0,0]', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'permitwise_prescreen');

    const res = await tool.handler(
      {
        erfNumber: '1029',
        suburb: 'CLAREMONT',
        zoningCode: 'GR2',
        areaSqm: 800,
        center: [18.465, -33.98],
        proposedLandUse: 'Residential Flats',
        proposedUnits: 10,
        estimatedFloorAreaM2: 750,
        proposedHeightM: 12,
        proposedParkingBays: 12,
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      hardBlockerAssessment: { verdict: string; advisoryDisclaimer: string };
      dmsScreeningAssessment: { overallStatus: string; ruleEvaluations: unknown[]; advisoryDisclaimer: string };
      disclaimers: string[];
    };

    assert.equal(data.kind, 'permitwise_prescreen');
    assert.ok(data.hardBlockerAssessment.verdict);
    assert.ok(data.dmsScreeningAssessment.ruleEvaluations.length > 0);
    assert.ok(data.disclaimers.length >= 1);
    assert.match(data.dmsScreeningAssessment.advisoryDisclaimer, /does not constitute formal municipal approval/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'permitwise_prescreen');

    await assert.rejects(
      async () =>
        tool.handler(
          {
            erfNumber: '1029',
            center: [0, 0],
          },
          AUTH_CTX
        ),
      /Null[- ]Island|coordinate/i
    );
  });

  it('parcel_potential_score evaluates composite 0-100 score and rejects Null Island [0,0]', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'parcel_potential_score');

    const res = await tool.handler(
      {
        erfNumber: '1042',
        suburb: 'CLAREMONT',
        zoningCode: 'GB1',
        areaSqm: 1200,
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      kind: string;
      profile: { developmentPotentialScore: number; currentZoning: string; maxPermissibleFloorAreaM2: number };
      advisoryDisclaimer: string;
    };

    assert.equal(data.kind, 'parcel_potential_score');
    assert.ok(data.profile.developmentPotentialScore >= 0 && data.profile.developmentPotentialScore <= 100);
    assert.equal(data.profile.currentZoning, 'GB1');
    assert.equal(data.profile.maxPermissibleFloorAreaM2, 3000);
    assert.match(data.advisoryDisclaimer, /Advisory/i);
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].tier, 0);
    assert.equal(res.evidence[0].toolName, 'parcel_potential_score');

    await assert.rejects(
      async () =>
        tool.handler(
          {
            erfNumber: '1042',
            center: [0, 0],
          },
          AUTH_CTX
        ),
      /Null[- ]Island|coordinate/i
    );
  });

  it('AgentEngine.run routes natural-language queries for development charges, PermitWise, and parcel potential to Tier-0 tools', async () => {
    const deps = makeDeps();
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    const dcRun = await engine.run(
      { query: 'Estimate CoCT development charges for 12 new apartments on GR2 zoning under MPBL Item 139' },
      AUTH_CTX
    );
    assert.equal(dcRun.plan.intent, 'development_charges_estimate');
    assert.equal(dcRun.stepResults[0].toolName, 'coct_development_charges');
    assert.equal(dcRun.stepResults[0].ok, true);
    assert.ok(dcRun.evidence.some((e) => e.toolName === 'coct_development_charges' && e.tier === 0));

    const pwRun = await engine.run(
      {
        query: 'Run PermitWise hard blockers pre-screen for Erf 1029 in Claremont GR2 with 600m2 floor area',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(pwRun.plan.intent, 'permitwise_prescreen');
    assert.deepEqual(
      pwRun.stepResults.map((s) => s.toolName),
      ['cct_zoning', 'cct_parcels', 'permitwise_prescreen', 'evidence_compile']
    );
    // Optional $step refs allow Tier-0 permitwise_prescreen to succeed even when ArcGIS fetch fails.
    assert.equal(pwRun.stepResults[2].ok, true);
    assert.ok(pwRun.evidence.some((e) => e.toolName === 'permitwise_prescreen' && e.tier === 0));

    const potRun = await engine.run(
      {
        query: 'Score development potential for Erf 1042 in Claremont GB1 1200m2',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(potRun.plan.intent, 'parcel_potential_score');
    assert.equal(potRun.stepResults[0].toolName, 'parcel_potential_score');
    assert.equal(potRun.stepResults[0].ok, true);
    assert.ok(potRun.evidence.some((e) => e.toolName === 'parcel_potential_score' && e.tier === 0));
  });

  it('permitwise_prescreen runs local heritage and environmental sub-screeners on valid center while keeping fail-closed provenance and disclosing omitted proposal defaults', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'permitwise_prescreen');

    const res = await tool.handler(
      {
        erfNumber: '1029',
        suburb: 'CLAREMONT',
        zoningCode: 'GR2',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );

    const jsonPart = res.content.find((c) => c.type === 'json');
    assert.ok(jsonPart && jsonPart.type === 'json');
    const data = jsonPart.data as {
      attestedEvidence: {
        evidenceProvenance: string;
        layers: {
          heritage: { status: string; provenance: string; attested: boolean };
          coastal: { status: string; provenance: string; attested: boolean };
          flood: { status: string; provenance: string; attested: boolean };
        };
        spatialContext: {
          subScreeners?: {
            heritageScreener?: { verdict?: string };
            environmentalScreener?: { verdict?: string };
          };
        };
      };
      hardBlockerAssessment: { verdict: string };
      defaultAssumptions: string[];
    };

    assert.equal(data.attestedEvidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(data.attestedEvidence.layers.heritage.status, 'ATTESTED');
    assert.equal(data.attestedEvidence.layers.heritage.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(data.attestedEvidence.layers.coastal.status, 'ATTESTED');
    assert.equal(data.attestedEvidence.layers.coastal.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(data.attestedEvidence.layers.flood.status, 'ATTESTED');
    assert.equal(data.attestedEvidence.layers.flood.provenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.ok(data.attestedEvidence.spatialContext.subScreeners?.heritageScreener?.verdict);
    assert.ok(data.attestedEvidence.spatialContext.subScreeners?.environmentalScreener?.verdict);
    assert.notEqual(data.hardBlockerAssessment.verdict, 'AUTHORITATIVE_FATAL_BLOCKER');

    // Omitted proposal metrics and areaSqm must be disclosed in payload, assertions, and summary text
    assert.ok(data.defaultAssumptions.length >= 5);
    assert.ok(
      res.evidence[0].assertions.some((a) => /Default assumptions applied/i.test(a)),
      'Evidence assertions must disclose fallback defaults'
    );
    const textPart = res.content.find((c) => c.type === 'text');
    assert.ok(textPart && textPart.type === 'text');
    assert.match(textPart.text, /Default Assumptions/i);
  });

  it('parcel_potential_score discloses 500 sqm fallback when areaSqm is omitted and omits disclosure when provided', async () => {
    const registry = createDefaultRegistry(makeDeps());
    const tool = findTool(registry, 'parcel_potential_score');

    const fallbackRes = await tool.handler(
      {
        erfNumber: '1042',
        suburb: 'CLAREMONT',
        zoningCode: 'GB1',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    const fallbackJson = fallbackRes.content.find((c) => c.type === 'json');
    assert.ok(fallbackJson && fallbackJson.type === 'json');
    const fallbackData = fallbackJson.data as { defaultAssumptions: string[] };
    assert.equal(fallbackData.defaultAssumptions.length, 1);
    assert.match(fallbackData.defaultAssumptions[0], /500 m²/);
    assert.ok(
      fallbackRes.evidence[0].assertions.some((a) => /Default assumptions applied.*500 m²/i.test(a))
    );

    const explicitRes = await tool.handler(
      {
        erfNumber: '1042',
        suburb: 'CLAREMONT',
        zoningCode: 'GB1',
        areaSqm: 1200,
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    const explicitJson = explicitRes.content.find((c) => c.type === 'json');
    assert.ok(explicitJson && explicitJson.type === 'json');
    const explicitData = explicitJson.data as { defaultAssumptions: string[] };
    assert.deepEqual(explicitData.defaultAssumptions, []);
  });

  it('chains cct_zoning and cct_parcels via optional $step references for map-anchored development charges, PermitWise, and parcel potential plans', async () => {
    const parcelPolygon = {
      type: 'Polygon' as const,
      coordinates: [
        [
          [18.4648, -33.9802],
          [18.4652, -33.9802],
          [18.4652, -33.9798],
          [18.4648, -33.9798],
          [18.4648, -33.9802],
        ],
      ],
    };

    const mockFetch = (async (input: string | URL) => {
      const url = String(input);
      if (url.includes('Zoning')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: { CODE: 'GB1', INT_ZONE_DESC: 'General Business 1' },
                geometry: parcelPolygon,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (url.includes('Property')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                properties: {
                  SL_LAND_PRCL_KEY: 'LP-1042',
                  SG26_CODE: 'C01600070000104200000',
                  PRTY_NMBR: '1042',
                  OFC_SBRB_NAME: 'CLAREMONT',
                  ZONING: 'GB1',
                },
                geometry: parcelPolygon,
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      throw new Error(`Unexpected fetch URL: ${url}`);
    }) as unknown as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-30T00:00:00.000Z'),
      newId: () => 'chained-test-id',
    };
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);

    // 1. Map-anchored development charges without explicit category or zoning -> chains cct_zoning
    const dcRun = await engine.run(
      {
        query: 'Estimate CoCT development charges for 6 new units under MPBL Item 139',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(dcRun.plan.intent, 'development_charges_estimate');
    assert.deepEqual(
      dcRun.stepResults.map((s) => s.toolName),
      ['cct_zoning', 'coct_development_charges', 'evidence_compile']
    );
    assert.equal(dcRun.stepResults[1].ok, true);
    const dcJson = dcRun.stepResults[1].result?.content.find((c) => c.type === 'json');
    assert.ok(dcJson && dcJson.type === 'json');
    const dcData = dcJson.data as { landUseSource: string; zoningCode: string | null };
    assert.equal(dcData.landUseSource, 'zoning_inferred');
    assert.equal(dcData.zoningCode, 'GB1');

    // 2. Map-anchored parcel potential score without explicit zoningCode or areaSqm -> chains cct_zoning + cct_parcels
    const potRun = await engine.run(
      {
        query: 'Score development potential for this parcel',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(potRun.plan.intent, 'parcel_potential_score');
    assert.deepEqual(
      potRun.stepResults.map((s) => s.toolName),
      ['cct_zoning', 'cct_parcels', 'parcel_potential_score', 'evidence_compile']
    );
    assert.equal(potRun.stepResults[2].ok, true);
    const potJson = potRun.stepResults[2].result?.content.find((c) => c.type === 'json');
    assert.ok(potJson && potJson.type === 'json');
    const potData = potJson.data as {
      profile: { currentZoning: string; maxPermissibleFloorAreaM2: number };
      defaultAssumptions: string[];
    };
    assert.equal(potData.profile.currentZoning, 'GB1');
    // Polygon is ~1640 sqm (far from 500 sqm fallback), and GB1 FAR is 2.5 -> maxPermissibleFloorAreaM2 > 3000
    assert.ok(potData.profile.maxPermissibleFloorAreaM2 > 3000);
    assert.deepEqual(potData.defaultAssumptions, []);

    // 3. Map-anchored PermitWise prescreen -> chains cct_zoning + cct_parcels + permitwise_prescreen
    const prescreenRun = await engine.run(
      {
        query: 'Run PermitWise statutory prescreen for this parcel',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(prescreenRun.plan.intent, 'permitwise_prescreen');
    assert.deepEqual(
      prescreenRun.stepResults.map((s) => s.toolName),
      ['cct_zoning', 'cct_parcels', 'permitwise_prescreen', 'evidence_compile']
    );
    assert.equal(prescreenRun.stepResults[2].ok, true);
    const prescreenJson = prescreenRun.stepResults[2].result?.content.find((c) => c.type === 'json');
    assert.ok(prescreenJson && prescreenJson.type === 'json');
    const prescreenData = prescreenJson.data as {
      sg26: string;
      attestedEvidence: {
        evidenceProvenance: string;
        layers: {
          heritage: { status: string };
          coastal: { status: string };
          flood: { status: string };
        };
      };
    };
    assert.equal(prescreenData.sg26, 'C01600070000104200000');
    assert.equal(prescreenData.attestedEvidence.evidenceProvenance, 'USER_SUPPLIED_UNVERIFIED');
    assert.equal(prescreenData.attestedEvidence.layers.heritage.status, 'ATTESTED');
    assert.equal(prescreenData.attestedEvidence.layers.coastal.status, 'ATTESTED');
    assert.equal(prescreenData.attestedEvidence.layers.flood.status, 'ATTESTED');
    assert.equal(prescreenRun.stepResults[2].result?.evidence[0].geometryType, 'polygon');
  });

  it('degrades safely when upstream ArcGIS lookups fail for chained map-anchored plans', async () => {
    const offlineDeps = makeDeps();
    const engine = new AgentEngine(createDefaultRegistry(offlineDeps), offlineDeps);

    const dcRun = await engine.run(
      {
        query: 'Estimate CoCT development charges for 4 new units under MPBL Item 139',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(dcRun.stepResults[0].ok, false);
    assert.equal(dcRun.stepResults[1].toolName, 'coct_development_charges');
    assert.equal(dcRun.stepResults[1].ok, true);

    const potRun = await engine.run(
      {
        query: 'Score development potential for this parcel',
        center: [18.465, -33.98],
      },
      AUTH_CTX
    );
    assert.equal(potRun.stepResults[0].ok, false);
    assert.equal(potRun.stepResults[1].ok, false);
    assert.equal(potRun.stepResults[2].toolName, 'parcel_potential_score');
    assert.equal(potRun.stepResults[2].ok, true);
    const potJson = potRun.stepResults[2].result?.content.find((c) => c.type === 'json');
    assert.ok(potJson && potJson.type === 'json');
    assert.ok((potJson.data as { defaultAssumptions: string[] }).defaultAssumptions.length > 0);
  });
});
