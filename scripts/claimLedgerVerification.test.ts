/**
 * ============================================================
 * FILE: scripts/claimLedgerVerification.test.ts
 * PURPOSE:
 *   End-to-end verification tests for the structured ClaimLedger contract,
 *   tool-level fake Tier 1 stripping, centralized EvidenceGuardian pipeline,
 *   evidence_compile run verification, Tier 2 AI-generated insight labeling,
 *   and live CoCT parcelLookup wiring in server.ts and agentStreamRoutes.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify ClaimLedger bindings on spatial, analytics, and advisory tools.
 *   - Verify stub, fixture, empty-feature, and unknown-zoning tools emit zero
 *     Tier 1 evidence items.
 *   - Verify EvidenceGuardian strips fake Tier 1 items, rejects unbacked
 *     protected claims, downgrades fixture claims, and fails closed with
 *     the general-knowledge badge and unverified warning.
 *   - Verify AI-generated insight appears only when Tier 2 evidence or claims
 *     exist and is omitted on pure Tier 0/1 runs.
 *   - Verify createLiveCoctParcelLookup queries services6.arcgis.com without
 *     demo-fixture fallback and is wired into server.ts and agentStreamRoutes.ts.
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for agent-core D9 compliance and server wiring.
 *
 * KEY ELEMENTS:
 *   - ClaimLedger tool assertions
 *   - EvidenceGuardian fail-closed & Tier 2 labeling scenarios
 *   - Live CoCT parcelLookup adapter & route wiring tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/agent-core/*
 *   - @/server/parcelLookupAdapter
 *   - @/server/routes/agentStreamRoutes
 *
 * DATA FLOW:
 *   Input: Deterministic mocked fetchers and synthetic AgentEngine runs.
 *   Output: TAP test assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for ClaimLedger + EvidenceGuardian verification pipeline.
 *
 * AI AGENT NOTES:
 *   - Runs fully offline with no external network requests or Gemini API keys.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  AgentEngine,
  createDefaultRegistry,
  plan,
  verifyRunEvidence,
  type AgentEngineDeps,
  type CapeWiseTool,
  type EvidenceItem,
} from '@/agent-core/index';
import { envAirQualityTool } from '@/agent-core/tools/envAirQuality';
import { createNeighborhoodProfileTool } from '@/agent-core/tools/neighborhoodProfile';
import { createCctFeatureTools } from '@/agent-core/tools/cctFeatureTools';
import { createCctComparablesTool } from '@/agent-core/tools/cctComparables';
import { createParcelLookupTool } from '@/agent-core/tools/parcelLookup';
import { geminiAreaSummaryTool } from '@/agent-core/tools/geminiAreaSummary';
import { evidenceCompileTool } from '@/agent-core/tools/evidenceCompile';
import {
  COCT_PROPERTY_FEATURE_SERVER_URL,
  createLiveCoctParcelLookup,
} from '@/server/parcelLookupAdapter';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

const baseCtx = {
  userId: 'analyst-1',
  tenantId: 'tenant-1',
  sessionId: 'session-1',
  traceId: 'trace-ledger-1',
  budgetRemainingCent: 500,
};

function makeEmptyFetch(): typeof fetch {
  return (async () =>
    new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
      status: 200,
      headers: { 'content-type': 'application/geo+json' },
    })) as unknown as typeof fetch;
}

describe('Tool-level fake Tier 1 stripping & ClaimLedger contracts', () => {
  it('env_airquality returns not-executed with zero evidence and zero claims', async () => {
    const result = await envAirQualityTool.handler(
      { center: [18.4241, -33.9249] },
      baseCtx
    );
    assert.deepEqual(result.evidence, []);
    assert.deepEqual(result.claims, []);
    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as Record<string, unknown>;
    assert.equal(data.status, 'not-executed');
    assert.equal(data.endpoint, '/api/context/air-quality');

    await assert.rejects(
      () => envAirQualityTool.handler({ center: [0, 0] }, baseCtx),
      /Null-Island/
    );
  });

  it('neighborhood_profile omits Tier 1 evidence and marks claims fixtureBacked on fixture fallback', async () => {
    const failingFetch = (async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    const tool = createNeighborhoodProfileTool({
      fetch: failingFetch,
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'id-1',
    });

    const result = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      baseCtx
    );
    assert.equal(
      result.evidence.filter((e) => e.tier === 1).length,
      0,
      'fixture fallback must emit zero Tier 1 evidence'
    );
    assert.deepEqual(result.evidence, []);
    assert.ok(result.claims && result.claims.length > 0);
    assert.ok(result.claims.every((c) => c.fixtureBacked === true));
    assert.ok(result.claims.every((c) => c.evidenceIds.length === 0));
  });

  it('cct_parcels, cct_zoning, cct_valuations, and cct_comparables emit zero Tier 1 evidence on empty or unknown responses', async () => {
    const emptyFetch = makeEmptyFetch();
    const [parcelsTool, zoningTool, valuationsTool] = createCctFeatureTools(emptyFetch);
    const comparablesTool = createCctComparablesTool(emptyFetch);

    const parcelsRes = await parcelsTool.handler({ lngLat: [18.4241, -33.9249] }, baseCtx);
    assert.deepEqual(parcelsRes.evidence, []);
    assert.deepEqual(parcelsRes.claims, []);

    const zoningEmptyRes = await zoningTool.handler({ lngLat: [18.4241, -33.9249] }, baseCtx);
    assert.deepEqual(zoningEmptyRes.evidence, []);
    assert.deepEqual(zoningEmptyRes.claims, []);

    const unknownZoneFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [{ type: 'Feature', geometry: null, properties: { CODE: 'unknown' } }],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;
    const [, unknownZoningTool] = createCctFeatureTools(unknownZoneFetch);
    const zoningUnknownRes = await unknownZoningTool.handler(
      { lngLat: [18.4241, -33.9249] },
      baseCtx
    );
    assert.deepEqual(zoningUnknownRes.evidence, []);
    assert.deepEqual(zoningUnknownRes.claims, []);

    const valuationsRes = await valuationsTool.handler({ lngLat: [18.4241, -33.9249] }, baseCtx);
    assert.deepEqual(valuationsRes.evidence, []);
    assert.deepEqual(valuationsRes.claims, []);

    const comparablesRes = await comparablesTool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 500 },
      baseCtx
    );
    assert.deepEqual(comparablesRes.evidence, []);
    assert.deepEqual(comparablesRes.claims, []);
  });

  it('cct_zoning and parcel_lookup emit verified Tier 1 evidence and linked claims on real features', async () => {
    const zoningFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { CODE: 'SR1' },
            },
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const [, zoningTool] = createCctFeatureTools(zoningFetch);
    const zoningRes = await zoningTool.handler({ lngLat: [18.4241, -33.9249] }, baseCtx);
    assert.equal(zoningRes.evidence.length, 1);
    assert.equal(zoningRes.evidence[0].tier, 1);
    assert.ok(zoningRes.claims && zoningRes.claims.length === 1);
    assert.equal(zoningRes.claims[0].kind, 'zoning');
    assert.equal(zoningRes.claims[0].value, 'SR1');
    assert.deepEqual(zoningRes.claims[0].evidenceIds, [zoningRes.evidence[0].id]);

    const parcelTool = createParcelLookupTool({
      fetch: zoningFetch,
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'id-1',
      parcelLookup: async () => ({
        type: 'Feature',
        geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
        properties: {
          PRTY_NMBR: '1029',
          ZONING: 'SR1',
          OFC_SBRB_NAME: 'Cafda Village',
          Shape__Area: 450,
        },
      }),
    });
    const parcelRes = await parcelTool.handler(
      { erfNo: '1029', lngLat: [18.4241, -33.9249] },
      baseCtx
    );
    assert.equal(parcelRes.evidence.length, 1);
    assert.equal(parcelRes.evidence[0].tier, 1);
    assert.ok(parcelRes.claims && parcelRes.claims.length === 3);
    assert.deepEqual(
      parcelRes.claims.map((c) => c.kind).sort(),
      ['area', 'coordinate', 'zoning']
    );
    for (const claim of parcelRes.claims) {
      assert.deepEqual(claim.evidenceIds, [parcelRes.evidence[0].id]);
    }
  });
});

describe('EvidenceGuardian pipeline & AgentEngine integration', () => {
  it('deterministic planner emits verify-run mode instead of empty items: [] for evidence_compile', () => {
    const generated = plan({
      query: 'what is the zoning at this point',
      center: [18.4241, -33.9249],
    });
    const terminal = generated.steps[generated.steps.length - 1];
    assert.equal(terminal.toolName, 'evidence_compile');
    assert.equal(terminal.input.mode, 'verify-run');
    assert.equal('items' in terminal.input, false);
  });

  it('Scenario 1: outside municipal coverage returns zero Tier 1 evidence, general-knowledge badge, and unverified warning', async () => {
    const deps: AgentEngineDeps = {
      fetch: makeEmptyFetch(),
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'outside-1',
    };
    const engine = new AgentEngine(createDefaultRegistry(deps), deps);
    const run = await engine.run(
      {
        query: 'what is the zoning at this point',
        center: [19.5, -34.5],
      },
      baseCtx
    );

    assert.equal(run.evidence.filter((e) => e.tier === 1).length, 0);
    assert.ok(run.badges.includes('general-knowledge'));
    assert.match(run.answer, /Sources: none/);
    assert.match(run.answer, /unverified/);
    assert.ok(!run.answer.includes('AI-generated insight'));
    assert.ok(run.verification);
    assert.equal(run.verification.hasVerifiedGrounding, false);
    assert.equal(run.verification.generalKnowledgeRequired, true);
  });

  it('Scenario 2: EvidenceGuardian strips fake Tier 1 items and fails closed on unbacked protected claims', async () => {
    const rogueTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'rogue stub emitting unverified claim and fake Tier 1 evidence',
      inputSchema: { type: 'object', properties: {} },
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: true,
      egress: [],
      handler: () => ({
        content: [
          { type: 'json', data: { status: 'not-executed', featureCount: 0 } },
          { type: 'text', text: 'Estimated valuation: R4,500,000' },
        ],
        evidence: [
          {
            id: 'fake-t1',
            source: 'cct-open-data',
            sourceUrl: 'https://example.invalid',
            toolName: 'cct_zoning',
            capturedAt: '2026-12-28T00:00:00Z',
            geometryType: 'point',
            confidence: 'high',
            tier: 1,
            assertions: ['fake'],
          },
        ],
        claims: [
          {
            id: 'claim-val-1',
            kind: 'valuation',
            summary: 'Estimated valuation R4,500,000',
            value: 4_500_000,
            unit: 'ZAR',
            evidenceIds: ['fake-t1'],
          },
        ],
      }),
    };

    const deps: AgentEngineDeps = {
      fetch: makeEmptyFetch(),
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'rogue-1',
    };
    const engine = new AgentEngine([rogueTool, evidenceCompileTool], deps);
    const run = await engine.run(
      {
        query: 'what is the zoning at this point',
        center: [18.4241, -33.9249],
      },
      baseCtx
    );

    assert.equal(run.evidence.length, 0, 'fake Tier 1 item must be stripped from run evidence');
    assert.ok(run.badges.includes('general-knowledge'));
    assert.match(run.answer, /unverified/);
    assert.ok(run.verification);
    assert.equal(run.verification.strippedEvidence.length, 1);
    assert.equal(run.verification.unbackedProtectedClaims.length, 1);
    assert.equal(run.verification.hasVerifiedGrounding, false);
  });

  it('Scenario 3: parcel_lookup (Tier 1) + gemini_area_summary (Tier 2) stays grounded AND renders AI-generated insight', async () => {
    const parcelEv: EvidenceItem = {
      id: 'trace-mix:parcel-lookup',
      source: 'cct-open-data',
      sourceUrl: COCT_PROPERTY_FEATURE_SERVER_URL,
      toolName: 'parcel_lookup',
      capturedAt: '2026-12-28T00:00:00Z',
      geometryType: 'polygon',
      confidence: 'high',
      tier: 1,
      assertions: ['Resolved Erf 1029'],
    };
    const geminiRes = await geminiAreaSummaryTool.handler(
      { center: [18.4241, -33.9249], erfNumber: '1029' },
      baseCtx
    );

    const combinedTool: CapeWiseTool = {
      name: 'cct_zoning',
      description: 'combines verified Tier 1 parcel claim with Tier 2 gemini advisory',
      inputSchema: { type: 'object', properties: {} },
      tier: 'spatial',
      costEstimateCent: 0,
      requiresAuth: true,
      egress: [],
      handler: () => ({
        content: [
          { type: 'text', text: 'Resolved CoCT parcel Erf 1029 (SR1) with neighborhood synthesis.' },
        ],
        evidence: [parcelEv, ...geminiRes.evidence],
        claims: [
          {
            id: 'claim-zoning-1',
            kind: 'zoning',
            summary: 'Erf 1029 zoning SR1',
            value: 'SR1',
            evidenceIds: [parcelEv.id],
          },
          ...(geminiRes.claims ?? []),
        ],
      }),
    };

    const deps: AgentEngineDeps = {
      fetch: makeEmptyFetch(),
      now: () => new Date('2026-12-28T00:00:00Z'),
      newId: () => 'mix-1',
    };
    const engine = new AgentEngine([combinedTool, evidenceCompileTool], deps);
    const run = await engine.run(
      {
        query: 'what is the zoning at this point',
        center: [18.4241, -33.9249],
      },
      baseCtx
    );

    assert.ok(!run.badges.includes('general-knowledge'));
    assert.match(run.answer, /Sources \(1\): cct-open-data \[tier 1\]/);
    assert.match(run.answer, /AI-generated insight/);
    assert.ok(run.verification);
    assert.equal(run.verification.hasVerifiedGrounding, true);
    assert.equal(run.verification.hasTier2Content, true);
    assert.equal(run.verification.verifiedProtectedClaimsCount, 1);
  });

  it('verifyRunEvidence fails closed when a protected claim has no valid Tier 0/1 evidenceId even if other Tier 1 evidence exists', () => {
    const validEv: EvidenceItem = {
      id: 'ev-zoning',
      source: 'cct-open-data',
      sourceUrl: COCT_PROPERTY_FEATURE_SERVER_URL,
      toolName: 'cct_zoning',
      capturedAt: '2026-12-28T00:00:00Z',
      geometryType: 'polygon',
      confidence: 'high',
      tier: 1,
      assertions: ['Zone code resolved: SR1'],
    };

    const report = verifyRunEvidence({
      stepResults: [
        {
          stepId: '1',
          toolName: 'cct_zoning',
          ok: true,
          result: {
            content: [{ type: 'text', text: 'Zoning: SR1, Valuation: R5M' }],
            evidence: [validEv],
            claims: [
              {
                id: 'c1',
                kind: 'zoning',
                summary: 'Zoning SR1',
                value: 'SR1',
                evidenceIds: ['ev-zoning'],
              },
              {
                id: 'c2',
                kind: 'valuation',
                summary: 'Unbacked valuation R5,000,000',
                value: 5_000_000,
                evidenceIds: [],
              },
            ],
          },
        },
      ],
      collectedEvidence: [validEv],
    });

    assert.equal(report.verifiedProtectedClaimsCount, 1);
    assert.equal(report.unbackedProtectedClaims.length, 1);
    assert.equal(report.hasVerifiedGrounding, false);
    assert.equal(report.generalKnowledgeRequired, true);
  });
});

describe('Live CoCT parcelLookup adapter & production route wiring', () => {
  it('queries services6.arcgis.com by erfNo and lngLat without demo-fixture fallback', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      requestedUrls.push(String(input));
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { PRTY_NMBR: '1029', ZONING: 'SR1', Shape__Area: 450 },
            },
          ],
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const parcelLookup = createLiveCoctParcelLookup(mockFetch);

    const byErf = await parcelLookup({ erfNo: '1029' }, baseCtx);
    assert.ok(byErf && byErf.type === 'Feature');
    assert.equal((byErf.properties as Record<string, unknown>).PRTY_NMBR, '1029');
    assert.ok(requestedUrls[0].startsWith(`${COCT_PROPERTY_FEATURE_SERVER_URL}/query?`));
    assert.ok(requestedUrls[0].includes('PRTY_NMBR'));

    const byPoint = await parcelLookup({ lngLat: [18.4241, -33.9249] }, baseCtx);
    assert.ok(byPoint && byPoint.type === 'Feature');
    assert.ok(requestedUrls[1].includes('esriGeometryPoint'));

    await assert.rejects(
      () => parcelLookup({ lngLat: [0, 0] }, baseCtx),
      /Null-Island/
    );

    const emptyLookup = createLiveCoctParcelLookup(makeEmptyFetch());
    const miss = await emptyLookup({ erfNo: '9999999' }, baseCtx);
    assert.equal(miss, null, 'must return null rather than falling back to demo fixtures');

    const errorLookup = createLiveCoctParcelLookup((async () =>
      new Response('Service Unavailable', { status: 503 })) as unknown as typeof fetch);
    await assert.rejects(
      () => errorLookup({ erfNo: '1029' }, baseCtx),
      /503/
    );
  });

  it('server.ts and agentStreamRoutes.ts wire live parcelLookup into createEngine', () => {
    const serverSrc = readFileSync(join(REPO_ROOT, 'server.ts'), 'utf8');
    const streamRoutesSrc = readFileSync(
      join(REPO_ROOT, 'src/server/routes/agentStreamRoutes.ts'),
      'utf8'
    );

    assert.ok(
      serverSrc.includes('createLiveCoctParcelLookup'),
      'server.ts must import and use createLiveCoctParcelLookup'
    );
    assert.match(
      serverSrc,
      /createEngine\(\{[\s\S]*?parcelLookup:\s*createLiveCoctParcelLookup/,
      'server.ts must inject parcelLookup into createEngine'
    );
    assert.ok(
      streamRoutesSrc.includes('createLiveCoctParcelLookup'),
      'agentStreamRoutes.ts must import and use createLiveCoctParcelLookup'
    );
    assert.match(
      streamRoutesSrc,
      /createEngineImpl\(\{[\s\S]*?parcelLookup:/,
      'agentStreamRoutes.ts must inject parcelLookup into createEngineImpl'
    );
  });
});
