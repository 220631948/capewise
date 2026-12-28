/**
 * ============================================================
 * FILE: scripts/d9GroundingEnforcement.test.ts
 * PURPOSE:
 *   Comprehensive unit and integration test suite verifying D9 grounding
 *   enforcement across agent-core tools, evidence_compile injection,
 *   AgentEngine claim verification, conditional Tier 2 labeling,
 *   general-knowledge badging, and production parcelLookup route wiring.
 *
 * RESPONSIBILITIES:
 *   - Verify stub, fixture, and zero-feature tools emit zero Tier 1 evidence.
 *   - Verify multi-step runs inject prior step evidence into evidence_compile
 *     with deduplication and tier counts.
 *   - Verify D9 claim verification flags ungrounded valuations, zoning codes,
 *     areas, and coordinates with general-knowledge badge and unverified notice.
 *   - Verify Tier 2 runs include 'AI-generated insight' while Tier 0/1-only
 *     runs omit it.
 *   - Verify createLiveParcelLookup and route wiring in server.ts and
 *     agentStreamRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path, node:http, express
 *   - @/agent-core/loop, @/agent-core/tools/*
 *   - @/server/services/agentParcelLookup
 *   - @/server/routes/agentStreamRoutes
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial suite for D9 grounding enforcement.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Server } from 'node:http';
import express from 'express';

import { AgentEngine, detectProtectedClaims } from '@/agent-core/loop';
import { envAirQualityTool } from '@/agent-core/tools/envAirQuality';
import { createNeighborhoodProfileTool } from '@/agent-core/tools/neighborhoodProfile';
import { createCctFeatureTools } from '@/agent-core/tools/cctFeatureTools';
import { createCctComparablesTool } from '@/agent-core/tools/cctComparables';
import { evidenceCompileTool } from '@/agent-core/tools/evidenceCompile';
import { createParcelLookupTool } from '@/agent-core/tools/parcelLookup';
import { createLiveParcelLookup } from '@/server/services/agentParcelLookup';
import { createAgentStreamHandlers } from '@/server/routes/agentStreamRoutes';
import type {
  AgentEngineDeps,
  AgentRunResult,
  AgentToolContext,
  CapeWiseTool,
  EvidenceItem,
} from '@/agent-core/types';

const BASE_CTX: AgentToolContext = {
  userId: 'user-d9',
  tenantId: 'tenant-d9',
  sessionId: 'session-d9',
  traceId: 'trace-d9',
  budgetRemainingCent: 500,
};

function makeDeps(overrides: Partial<AgentEngineDeps> = {}): AgentEngineDeps {
  return {
    fetch: (async () =>
      new Response(JSON.stringify({ type: 'FeatureCollection', features: [] }), {
        status: 200,
      })) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'id-d9',
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceItem> = {}): EvidenceItem {
  return {
    id: 'ev-1',
    source: 'cct-open-data',
    sourceUrl: 'https://services6.arcgis.com/example',
    toolName: 'cct_zoning',
    capturedAt: '2026-12-28T00:00:00Z',
    geometryType: 'polygon',
    confidence: 'high',
    tier: 1,
    assertions: ['Verified municipal record'],
    ...overrides,
  };
}

function stubTool(
  name: string,
  text: string,
  evidence: EvidenceItem[],
  jsonData?: unknown
): CapeWiseTool {
  return {
    name,
    description: `stub ${name}`,
    inputSchema: { type: 'object', properties: {} },
    tier: 'spatial',
    costEstimateCent: 0,
    requiresAuth: true,
    egress: [],
    handler: () => ({
      content: [
        ...(jsonData !== undefined ? [{ type: 'json' as const, data: jsonData }] : []),
        { type: 'text' as const, text },
      ],
      evidence,
    }),
  };
}

// ---------------------------------------------------------------------------
// Requirement 1: Strip false Tier 1 evidence from stub/fixture/empty tools
// ---------------------------------------------------------------------------

describe('Requirement 1 — Tool evidence hygiene (D9)', () => {
  it('env_airquality returns status not-executed and empty evidence while preserving guards', async () => {
    const res = await envAirQualityTool.handler(
      { center: [18.4241, -33.9249] },
      BASE_CTX
    );
    assert.deepEqual(res.evidence, []);
    const json = res.content.find((c) => c.type === 'json');
    assert.ok(json && json.type === 'json');
    const data = json.data as Record<string, unknown>;
    assert.equal(data.status, 'not-executed');
    assert.equal(data.endpoint, '/api/context/air-quality');

    await assert.rejects(
      () => envAirQualityTool.handler({ center: [0, 0] }, BASE_CTX),
      /Null-Island/
    );
  });

  it('neighborhood_profile in fixture mode emits no evidence and discloses fixture provenance', async () => {
    const failingFetch = (async () => {
      throw new Error('network down');
    }) as unknown as typeof fetch;

    const tool = createNeighborhoodProfileTool(makeDeps({ fetch: failingFetch }));
    const res = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      BASE_CTX
    );

    assert.deepEqual(res.evidence, []);
    const json = res.content.find((c) => c.type === 'json');
    assert.ok(json && json.type === 'json');
    const data = json.data as Record<string, unknown>;
    assert.equal(data.provider, 'fixture');
    assert.equal(data.isFixtureFallback, true);
    assert.equal(data.provenance, 'fixture-fallback');

    const text = res.content.find((c) => c.type === 'text');
    assert.ok(text && text.type === 'text');
    assert.match(text.text, /Fixture fallback/i);
  });

  it('neighborhood_profile with live provider still emits Tier 0 and Tier 1 evidence', async () => {
    const liveFetch = (async () =>
      new Response(
        JSON.stringify({
          provider: 'google-places',
          places: [
            {
              id: 'place-1',
              name: 'Cape Town Primary',
              category: 'education',
              primaryType: 'school',
              types: ['school'],
              formattedAddress: '1 Long St',
              location: [18.4245, -33.925],
              straightLineDistanceMeters: 50,
              routeDistanceMeters: null,
              routeDurationMinutes: null,
              routeUnavailableReason: 'routes_api_unconfigured',
              source: 'google-places',
              tier: 'provider',
              fetchedAt: '2026-12-28T00:00:00Z',
            },
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const tool = createNeighborhoodProfileTool(makeDeps({ fetch: liveFetch }));
    const res = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 1500 },
      BASE_CTX
    );

    assert.ok(res.evidence.some((e) => e.tier === 0));
    assert.ok(res.evidence.some((e) => e.tier === 1 && e.source === 'google-places'));
  });

  it('cct_parcels, cct_zoning, and cct_valuations emit empty evidence on zero features or unknown zoning', async () => {
    const emptyFetch = (async () =>
      new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200 }
      )) as unknown as typeof fetch;

    const tools = createCctFeatureTools(emptyFetch);
    const parcels = tools.find((t) => t.name === 'cct_parcels')!;
    const zoning = tools.find((t) => t.name === 'cct_zoning')!;
    const valuations = tools.find((t) => t.name === 'cct_valuations')!;

    const pRes = await parcels.handler({ lngLat: [18.4241, -33.9249] }, BASE_CTX);
    assert.deepEqual(pRes.evidence, []);

    const zRes = await zoning.handler({ lngLat: [18.4241, -33.9249] }, BASE_CTX);
    assert.deepEqual(zRes.evidence, []);

    const vRes = await valuations.handler({ lngLat: [18.4241, -33.9249] }, BASE_CTX);
    assert.deepEqual(vRes.evidence, []);

    // Also test cct_zoning when a feature exists but zoneCode is 'unknown'
    const unknownZoneFetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { CODE: 'unknown' },
            },
          ],
        }),
        { status: 200 }
      )) as unknown as typeof fetch;
    const unknownZoning = createCctFeatureTools(unknownZoneFetch).find(
      (t) => t.name === 'cct_zoning'
    )!;
    const zUnknownRes = await unknownZoning.handler(
      { lngLat: [18.4241, -33.9249] },
      BASE_CTX
    );
    assert.deepEqual(zUnknownRes.evidence, []);
  });

  it('cct_comparables emits empty evidence when 0 comparables match', async () => {
    const emptyFetch = (async () =>
      new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200 }
      )) as unknown as typeof fetch;
    const tool = createCctComparablesTool(emptyFetch);
    const res = await tool.handler(
      { center: [18.4241, -33.9249], radiusMeters: 500 },
      BASE_CTX
    );
    assert.deepEqual(res.evidence, []);
  });
});

// ---------------------------------------------------------------------------
// Requirement 2: Wire evidence_compile with prior step evidence
// ---------------------------------------------------------------------------

describe('Requirement 2 — evidence_compile injection and tier counts', () => {
  it('injects prior step collectedEvidence into evidence_compile and reports deduplicated tier counts', async () => {
    const ev1 = makeEvidence({ id: 'ev-zoning', tier: 1, source: 'cct-open-data' });
    const ev0 = makeEvidence({ id: 'ev-flood', tier: 0, source: 'computed-flood' });
    const ev2 = makeEvidence({ id: 'ev-ai', tier: 2, source: 'gemini-area-summary' });

    const registry: CapeWiseTool[] = [
      stubTool('cct_zoning', 'Zoning code at point: SR1', [ev1]),
      stubTool('cct_valuations', 'Resolved 1 parcel registry record(s)', [ev1, ev0]),
      stubTool('heritage_lookup', 'Not inside mapped HPOZ', [ev2]),
      stubTool('flood_risk', 'Low flood risk', [ev0]),
      evidenceCompileTool as unknown as CapeWiseTool,
    ];

    const engine = new AgentEngine(registry, makeDeps());
    const run = await engine.run(
      {
        query: 'Run full planning due diligence',
        center: [18.4241, -33.9249],
      },
      BASE_CTX
    );

    const compileStep = run.stepResults.find((s) => s.toolName === 'evidence_compile');
    assert.ok(compileStep && compileStep.ok && compileStep.result);

    const jsonBlock = compileStep.result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as {
      count: number;
      verifiedCount: number;
      tierCounts: { tier0: number; tier1: number; tier2: number };
      items: EvidenceItem[];
    };

    assert.equal(data.count, 3);
    assert.equal(data.verifiedCount, 2);
    assert.deepEqual(data.tierCounts, { tier0: 1, tier1: 1, tier2: 1 });
    assert.equal(data.items.length, 3);
  });
});

// ---------------------------------------------------------------------------
// Requirement 3: D9 claim checker, general-knowledge badge, Tier 2 label
// ---------------------------------------------------------------------------

describe('Requirement 3 — D9 grounding enforcement, badges, and Tier 2 labeling', () => {
  it('detectProtectedClaims detects valuations, zoning codes, areas, and coordinates', () => {
    assert.deepEqual(detectProtectedClaims('Estimated value R2,450,000'), ['valuation']);
    assert.deepEqual(detectProtectedClaims('Zoning is SR1 under DMS'), ['zoning_code']);
    assert.deepEqual(detectProtectedClaims('Extent is 495 m²'), ['area']);
    assert.deepEqual(detectProtectedClaims('Located at [18.4241, -33.9249]'), ['coordinate']);
    assert.deepEqual(detectProtectedClaims('No figures asserted here.'), []);
  });

  it('attaches general-knowledge badge and unverified warning when zero Tier 0/1 evidence exists', async () => {
    const registry: CapeWiseTool[] = [
      stubTool('cct_zoning', 'Zoning code at point: unknown', []),
      evidenceCompileTool as unknown as CapeWiseTool,
    ];

    const engine = new AgentEngine(registry, makeDeps());
    const run = await engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      BASE_CTX
    );

    assert.ok(run.badges.includes('general-knowledge'));
    assert.match(run.answer, /Sources: none/);
    assert.match(run.answer, /unverified/i);
    assert.doesNotMatch(run.answer, /AI-generated insight/i);
  });

  it('fails closed when a step asserts protected figures without Tier 0/1 evidence even if another step has Tier 1', async () => {
    // Parcel due diligence plan runs cct_zoning, cct_valuations, heritage_lookup, flood_risk, evidence_compile.
    // cct_zoning has Tier 1, but cct_valuations asserts R3,200,000 and 495 m² with zero evidence and no $step ref.
    const registry: CapeWiseTool[] = [
      stubTool('cct_zoning', 'Zoning code at point: SR1', [
        makeEvidence({ id: 'ev-z', tier: 1, toolName: 'cct_zoning' }),
      ]),
      stubTool(
        'cct_valuations',
        'Estimated valuation R3,200,000 for 495 m² parcel at [18.4241, -33.9249]',
        []
      ),
      stubTool('heritage_lookup', 'Outside HPOZ', [
        makeEvidence({ id: 'ev-h', tier: 1, toolName: 'heritage_lookup' }),
      ]),
      stubTool('flood_risk', 'Low flood risk', [
        makeEvidence({ id: 'ev-f', tier: 0, toolName: 'flood_risk' }),
      ]),
      evidenceCompileTool as unknown as CapeWiseTool,
    ];

    const engine = new AgentEngine(registry, makeDeps());
    const run = await engine.run(
      { query: 'Run full planning due diligence', center: [18.4241, -33.9249] },
      BASE_CTX
    );

    assert.ok(run.badges.includes('general-knowledge'));
    assert.match(run.answer, /Unverified claim warning \(D9\)/);
    assert.match(run.answer, /cct_valuations/);
    assert.match(run.answer, /valuation/);
    assert.match(run.answer, /area/);
    assert.match(run.answer, /coordinate/);
  });

  it('allows protected claims when backed by Tier 0/1 evidence via a referenced $step', async () => {
    // parcels_in_buffer plan: spatial_buffer (step 1) -> cct_parcels (step 2, refs $step 1) -> spatial_intersection (step 3, refs $step 1 & 2) -> evidence_compile
    const registry: CapeWiseTool[] = [
      stubTool(
        'spatial_buffer',
        'Buffered 500m radius',
        [makeEvidence({ id: 'ev-buf', tier: 0, source: 'computed-turf', toolName: 'spatial_buffer' })],
        { geometry: { type: 'Polygon', coordinates: [[[18.4, -33.9], [18.41, -33.9], [18.41, -33.91], [18.4, -33.9]]] } }
      ),
      stubTool(
        'cct_parcels',
        'Parcel area 495 m² zoned SR1 at [18.4241, -33.9249]',
        [],
        { features: [] }
      ),
      stubTool('spatial_intersection', 'Intersection complete', [], { features: [] }),
      evidenceCompileTool as unknown as CapeWiseTool,
    ];

    const engine = new AgentEngine(registry, makeDeps());
    const run = await engine.run(
      { query: 'parcels within 500m of rail stations', center: [18.4241, -33.9249] },
      BASE_CTX
    );

    assert.ok(!run.badges.includes('general-knowledge'));
    assert.doesNotMatch(run.answer, /Unverified claim warning \(D9\)/);
  });

  it('displays AI-generated insight label only when Tier 2 evidence is present', async () => {
    const tier1OnlyEngine = new AgentEngine(
      [
        stubTool('cct_zoning', 'Zoning code at point: SR1', [
          makeEvidence({ id: 'ev-1', tier: 1 }),
        ]),
        evidenceCompileTool as unknown as CapeWiseTool,
      ],
      makeDeps()
    );
    const tier1Run = await tier1OnlyEngine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      BASE_CTX
    );
    assert.doesNotMatch(tier1Run.answer, /AI-generated insight/i);

    const tier2Engine = new AgentEngine(
      [
        stubTool('cct_zoning', 'Zoning code at point: SR1', [
          makeEvidence({ id: 'ev-1', tier: 1 }),
          makeEvidence({ id: 'ev-2', tier: 2, source: 'gemini-area-summary' }),
        ]),
        evidenceCompileTool as unknown as CapeWiseTool,
      ],
      makeDeps()
    );
    const tier2Run = await tier2Engine.run(
      { query: 'what is the zoning at this point', center: [18.4241, -33.9249] },
      BASE_CTX
    );
    assert.match(tier2Run.answer, /AI-generated insight/);
  });
});

// ---------------------------------------------------------------------------
// Requirement 4: Live parcelLookup adapter & production route wiring
// ---------------------------------------------------------------------------

describe('Requirement 4 — Live parcelLookup adapter and route wiring', () => {
  it('createLiveParcelLookup resolves erf and coordinate queries without fixture fallback', async () => {
    const requestedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = String(input);
      requestedUrls.push(url);
      if (url.includes('PRTY_NMBR+%3D+%271029%27') || url.includes('esriGeometryPoint')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: {
                  type: 'Polygon',
                  coordinates: [[[18.47, -34.05], [18.48, -34.05], [18.48, -34.06], [18.47, -34.05]]],
                },
                properties: {
                  PRTY_NMBR: '1029',
                  ZONING: 'SR1',
                  OFC_SBRB_NAME: 'RETREAT',
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response(
        JSON.stringify({ type: 'FeatureCollection', features: [] }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const parcelLookup = createLiveParcelLookup(mockFetch);
    const tool = createParcelLookupTool(makeDeps({ fetch: mockFetch, parcelLookup }));

    // 1. Live erf lookup succeeds with Tier 1 evidence
    const erfResult = await tool.handler({ erfNo: '1029' }, BASE_CTX);
    assert.equal(erfResult.evidence.length, 1);
    assert.equal(erfResult.evidence[0].tier, 1);
    assert.equal(erfResult.evidence[0].toolName, 'parcel_lookup');

    // 2. Live coordinate lookup succeeds with Tier 1 evidence
    const coordResult = await tool.handler({ lngLat: [18.472, -34.058] }, BASE_CTX);
    assert.equal(coordResult.evidence.length, 1);
    assert.equal(coordResult.evidence[0].tier, 1);

    // 3. Unmatched erf returns null / empty evidence (no demo fixture fallback)
    const missResult = await tool.handler({ erfNo: '99999999' }, BASE_CTX);
    assert.deepEqual(missResult.evidence, []);

    // 4. Null-Island coordinate is rejected
    await assert.rejects(
      () => parcelLookup({ lngLat: [0, 0] }, BASE_CTX),
      /Null-Island/
    );

    assert.equal(requestedUrls.length, 3);
    assert.ok(
      requestedUrls.every((u) => {
        const parsed = new URL(u);
        return parsed.protocol === 'https:' && parsed.hostname === 'services6.arcgis.com';
      })
    );
  });

  it('agentStreamRoutes passes a working parcelLookup dependency into createEngine', async () => {
    let capturedDeps: AgentEngineDeps | undefined;
    const fakeCreateEngine = ((engineDeps: AgentEngineDeps) => {
      capturedDeps = engineDeps;
      return {
        run: async (): Promise<AgentRunResult> => ({
          traceId: 'trace-wire',
          plan: { intent: 'unknown', query: 'test', steps: [] },
          stepResults: [],
          answer: 'ok',
          evidence: [],
          totalCostCent: 0,
          converged: true,
          badges: [],
        }),
      };
    }) as unknown as NonNullable<Parameters<typeof createAgentStreamHandlers>[0]['createEngine']>;

    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      (req as unknown as { auth: unknown }).auth = {
        decodedToken: { uid: 'u1', tenantId: 't1' },
        identity: { tenantId: 't1' },
      };
      next();
    });
    const handlers = createAgentStreamHandlers({ createEngine: fakeCreateEngine });
    app.post('/api/agent/stream', handlers.streamHandler);

    const server = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const addr = server.address();
    assert.ok(addr && typeof addr !== 'string');

    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/agent/stream`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: 'what is the zoning here', mode: 'run' }),
      });
      await res.text();
      assert.equal(res.status, 200);
      assert.ok(capturedDeps, 'createEngine should have been called');
      assert.equal(typeof capturedDeps.parcelLookup, 'function');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('server.ts wires createLiveParcelLookup into POST /api/agent/run createEngine call', () => {
    const repoRoot = join(new URL(import.meta.url).pathname, '..', '..');
    const serverSrc = readFileSync(join(repoRoot, 'server.ts'), 'utf8');
    assert.match(serverSrc, /import \{ createLiveParcelLookup \} from '\.\/src\/server\/services\/agentParcelLookup\.ts';/);
    assert.match(serverSrc, /parcelLookup:\s*createLiveParcelLookup\(/);
  });
});
