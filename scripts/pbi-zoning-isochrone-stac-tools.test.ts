/**
 * ============================================================
 * FILE: scripts/pbi-zoning-isochrone-stac-tools.test.ts
 * PURPOSE:
 *   Comprehensive unit and integration tests for the three newly registered
 *   agent-core GeoAI tools (zoning_envelope_massing, routed_isochrone,
 *   stac_temporal_change) and the HTTP RoutingNetworkProviderAdapter wired into
 *   AccessibilityScorecardService / POST /api/accessibility/scorecard.
 *
 * RESPONSIBILITIES:
 *   - Verify registry & planner parity (22 tools, zero drift, DAG + deterministic routing)
 *   - Verify Tier-0 zoning_envelope_massing offline DMS math, 3D extrusion, and guards
 *   - Verify Valhalla, OSRM, and OpenRouteService adapters, timeouts, and polygon validation
 *   - Verify routed_isochrone and POST /api/accessibility/scorecard (available/unavailable/timeout)
 *   - Verify stac_temporal_change paired STAC search, TiTiler delta computation, allowlist,
 *     and Zero-Mock fallback (indexComputed: false) when TiTiler is absent or unreachable
 *
 * ARCHITECTURE ROLE:
 *   Node test runner suite verifying all acceptance criteria for the three GeoAI tools.
 *
 * KEY ELEMENTS:
 *   - AgentEngine end-to-end tests for all three tools
 *   - Express HTTP test for POST /api/accessibility/scorecard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, express, node:http
 *   - src/agent-core/*, src/services/urban/*, src/server/routes/accessibilityRoutes.ts
 *
 * DATA FLOW:
 *   Input:  Mocked fetch / routing / STAC / TiTiler responses (zero live network egress).
 *   Output: Assertions over ToolResult, EvidenceItem, and HTTP JSON responses.
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial test suite.
 *
 * AI AGENT NOTES:
 *   - No live network calls; every fetch is stubbed deterministically.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import type { AddressInfo } from 'node:net';
import type { Feature, FeatureCollection, Polygon } from 'geojson';
import {
  createDefaultRegistry,
  createEngine,
  findTool,
  plan,
  validateDagPlan,
  type AgentEngineDeps,
  type AgentToolContext,
} from '@/agent-core/index';
import { REGISTERED_TOOL_NAMES } from '@/agent-core/tools/registry';
import { LLM_PLANNER_SYSTEM_PROMPT } from '@/agent-core/planner/llmPlanner';
import { AccessibilityScorecardService } from '@/services/urban/AccessibilityScorecardService';
import {
  createRoutingNetworkProvider,
  createRoutingNetworkProviderFromEnv,
} from '@/services/urban/RoutingNetworkProviderAdapter';
import { createAccessibilityRouter } from '@/server/routes/accessibilityRoutes';

const CAPE_TOWN_CBD: [number, number] = [18.4241, -33.9249];

const SAMPLE_PARCEL_POLYGON: Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.4235, -33.9255],
      [18.4245, -33.9255],
      [18.4245, -33.9245],
      [18.4235, -33.9245],
      [18.4235, -33.9255],
    ],
  ],
};

function makeCtx(): AgentToolContext {
  return {
    userId: 'test-user',
    tenantId: 'test-tenant',
    sessionId: 'test-session',
    traceId: 'trace-geoai-test',
    budgetRemainingCent: 200,
  };
}

function makeContourPolygon(origin: [number, number], radiusDeg: number): Polygon {
  return {
    type: 'Polygon',
    coordinates: [
      [
        [origin[0] - radiusDeg, origin[1] - radiusDeg],
        [origin[0] + radiusDeg, origin[1] - radiusDeg],
        [origin[0] + radiusDeg, origin[1] + radiusDeg],
        [origin[0] - radiusDeg, origin[1] + radiusDeg],
        [origin[0] - radiusDeg, origin[1] - radiusDeg],
      ],
    ],
  };
}

function makeValhallaResponse(origin: [number, number]): FeatureCollection<Polygon> {
  return {
    type: 'FeatureCollection',
    features: [
      { type: 'Feature', properties: { contour: 5 }, geometry: makeContourPolygon(origin, 0.002) },
      { type: 'Feature', properties: { contour: 10 }, geometry: makeContourPolygon(origin, 0.004) },
      { type: 'Feature', properties: { contour: 15 }, geometry: makeContourPolygon(origin, 0.006) },
    ],
  };
}

function makeOrsResponse(origin: [number, number]): FeatureCollection<Polygon> & { metadata: { engine: { version: string } } } {
  return {
    type: 'FeatureCollection',
    metadata: { engine: { version: '8.1.0' } },
    features: [
      { type: 'Feature', properties: { value: 300 }, geometry: makeContourPolygon(origin, 0.002) },
      { type: 'Feature', properties: { value: 600 }, geometry: makeContourPolygon(origin, 0.004) },
      { type: 'Feature', properties: { value: 900 }, geometry: makeContourPolygon(origin, 0.006) },
    ],
  };
}

function makeStacSearchResponse(
  sceneId: string,
  datetime: string,
  cloudCover: number,
  assetHost = 'sentinel-cogs.s3.us-west-2.amazonaws.com'
) {
  return {
    type: 'FeatureCollection',
    features: [
      {
        id: sceneId,
        properties: {
          datetime,
          'eo:cloud_cover': cloudCover,
        },
        assets: {
          thumbnail: { href: `https://${assetHost}/sentinel-s2-l2a-cogs/${sceneId}/thumbnail.jpg` },
          red: { href: `https://${assetHost}/sentinel-s2-l2a-cogs/${sceneId}/B04.tif` },
          nir: { href: `https://${assetHost}/sentinel-s2-l2a-cogs/${sceneId}/B08.tif` },
          swir16: { href: `https://${assetHost}/sentinel-s2-l2a-cogs/${sceneId}/B11.tif` },
        },
      },
    ],
  };
}

describe('Registry and planner parity for the 3 new GeoAI tools', () => {
  const stubDeps: AgentEngineDeps = {
    fetch: (async () => new Response('{}')) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'id-1',
  };

  it('registers all 22 tools with zero drift and documents them in LLM_PLANNER_SYSTEM_PROMPT', () => {
    const registry = createDefaultRegistry(stubDeps);
    assert.equal(registry.length, 22);
    assert.equal(REGISTERED_TOOL_NAMES.size, 22);
    for (const name of ['zoning_envelope_massing', 'routed_isochrone', 'stac_temporal_change']) {
      assert.ok(REGISTERED_TOOL_NAMES.has(name), `${name} missing from REGISTERED_TOOL_NAMES`);
      assert.ok(findTool(registry, name), `${name} missing from registry`);
      assert.ok(LLM_PLANNER_SYSTEM_PROMPT.includes(name), `${name} missing from LLM_PLANNER_SYSTEM_PROMPT`);
    }
  });

  it('routes deterministic planner queries to zoning_envelope_massing, routed_isochrone, and stac_temporal_change', () => {
    const p1 = plan({
      query: 'Compute 3D zoning envelope and maximum GFA for a 600 m2 GR2 parcel',
      center: CAPE_TOWN_CBD,
    });
    assert.equal(p1.intent, 'zoning_envelope_massing');
    assert.equal(p1.steps[0].toolName, 'zoning_envelope_massing');
    assert.equal(validateDagPlan(p1).valid, true);

    const p2 = plan({
      query: 'Which schools lie within a 15 minute walk of this parcel?',
      center: CAPE_TOWN_CBD,
    });
    assert.equal(p2.intent, 'routed_isochrone');
    assert.equal(p2.steps[0].toolName, 'routed_isochrone');
    assert.equal(validateDagPlan(p2).valid, true);

    const p3 = plan({
      query: 'Run satellite vegetation change detection between 2024-01-01 and 2025-01-01',
      center: CAPE_TOWN_CBD,
    });
    assert.equal(p3.intent, 'stac_temporal_change');
    assert.equal(p3.steps[0].toolName, 'stac_temporal_change');
    assert.equal(validateDagPlan(p3).valid, true);
  });
});

describe('Tier-0 zoning_envelope_massing tool', () => {
  const deps: AgentEngineDeps = {
    fetch: (async () => {
      throw new Error('zoning_envelope_massing must never invoke fetch');
    }) as unknown as typeof fetch,
    now: () => new Date('2026-12-28T00:00:00.000Z'),
    newId: () => 'id-zoning',
  };

  it('computes DMS bulk, SR1 floor space cap, setbacks, and 3D MapLibre GeoJSON offline with egress: []', async () => {
    const tool = findTool(createDefaultRegistry(deps), 'zoning_envelope_massing');
    assert.deepEqual(tool.egress, []);
    assert.equal(tool.costEstimateCent, 0);

    const result = await tool.handler(
      {
        zoningCode: 'SR1',
        parcelAreaSqm: 2000,
        geometry: SAMPLE_PARCEL_POLYGON,
        center: CAPE_TOWN_CBD,
        erfNumber: '12345',
        applySetbacks: true,
      },
      makeCtx()
    );

    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].tier, 0);
    assert.equal(result.evidence[0].source, 'computed');
    assert.equal(result.evidence[0].toolName, 'zoning_envelope_massing');

    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as {
      bulk: { gfaM2: number; isFloorSpaceCapped: boolean; maxPermissibleHeightMeters: number };
      envelopeFeature: Feature<Polygon> & { properties: Record<string, unknown> };
      buildableFootprint: { buildableAreaSqm: number; setbackMeters: { street: number; common: number } };
    };

    assert.equal(data.bulk.gfaM2, 1500);
    assert.equal(data.bulk.isFloorSpaceCapped, true);
    assert.ok(data.bulk.maxPermissibleHeightMeters > 0);
    assert.equal(data.envelopeFeature.type, 'Feature');
    assert.equal(data.envelopeFeature.properties.color, '#0e98d9');
    assert.equal(data.envelopeFeature.properties.appliedSetbacks, true);
    assert.ok(data.buildableFootprint.buildableAreaSqm > 0);
  });

  it('rejects Null-Island [0, 0] and out-of-range coordinates', () => {
    const tool = findTool(createDefaultRegistry(deps), 'zoning_envelope_massing');
    assert.throws(
      () =>
        tool.handler(
          { zoningCode: 'SR1', parcelAreaSqm: 500, center: [0, 0] },
          makeCtx()
        ),
      /Null-Island/i
    );
    assert.throws(
      () =>
        tool.handler(
          {
            zoningCode: 'SR1',
            parcelAreaSqm: 500,
            geometry: {
              type: 'Polygon',
              coordinates: [[[0, 0], [0.001, 0], [0.001, 0.001], [0, 0.001], [0, 0]]],
            },
          },
          makeCtx()
        ),
      /Null-Island/i
    );
    assert.throws(
      () =>
        tool.handler(
          { zoningCode: 'SR1', parcelAreaSqm: 500, center: [200, -33.9] },
          makeCtx()
        ),
      /EPSG:4326|out-of-bounds|outside/i
    );
  });
});

describe('RoutingNetworkProviderAdapter, routed_isochrone, and POST /api/accessibility/scorecard', () => {
  it('returns undefined from createRoutingNetworkProviderFromEnv when unconfigured', () => {
    assert.equal(createRoutingNetworkProviderFromEnv({}), undefined);
  });

  it('supports Valhalla, OSRM, and OpenRouteService mocked endpoints', async () => {
    const valhalla = createRoutingNetworkProvider({
      provider: 'valhalla',
      baseUrl: 'https://valhalla.example.org',
      fetchImpl: (async (url) => {
        assert.equal(String(url), 'https://valhalla.example.org/isochrone');
        return new Response(JSON.stringify(makeValhallaResponse(CAPE_TOWN_CBD)), { status: 200 });
      }) as typeof fetch,
    });
    assert.equal(valhalla.host, 'valhalla.example.org');
    const vRes = await valhalla.getContours({
      origin: CAPE_TOWN_CBD,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 2000,
    });
    assert.equal(vRes.status, 'available');
    assert.equal(vRes.contours.networkVersion, 'valhalla:valhalla.example.org');

    const ors = createRoutingNetworkProvider({
      provider: 'openrouteservice',
      baseUrl: 'https://api.openrouteservice.org',
      apiKey: 'demo-key-placeholder',
      fetchImpl: (async (url, init) => {
        assert.equal(String(url), 'https://api.openrouteservice.org/v2/isochrones/foot-walking');
        assert.equal((init?.headers as Record<string, string>)?.Authorization, 'demo-key-placeholder');
        return new Response(JSON.stringify(makeOrsResponse(CAPE_TOWN_CBD)), { status: 200 });
      }) as typeof fetch,
    });
    const oRes = await ors.getContours({
      origin: CAPE_TOWN_CBD,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 2000,
    });
    assert.equal(oRes.status, 'available');
    assert.equal(oRes.contours.networkVersion, 'openrouteservice:8.1.0');

    const osrm = createRoutingNetworkProvider({
      provider: 'osrm',
      baseUrl: 'https://router.project-osrm.org',
      fetchImpl: (async (url) => {
        assert.ok(String(url).startsWith('https://router.project-osrm.org/isochrone/v1/foot/'));
        return new Response(JSON.stringify(makeValhallaResponse(CAPE_TOWN_CBD)), { status: 200 });
      }) as typeof fetch,
    });
    const osrmRes = await osrm.getContours({
      origin: CAPE_TOWN_CBD,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 2000,
    });
    assert.equal(osrmRes.status, 'available');
  });

  it('returns explicit timeout status without fabricating contours when routing engine exceeds timeout', async () => {
    const slowProvider = createRoutingNetworkProvider({
      provider: 'valhalla',
      baseUrl: 'https://valhalla.example.org',
      fetchImpl: (async (_url, init) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }) as typeof fetch,
    });

    const result = await slowProvider.getContours({
      origin: CAPE_TOWN_CBD,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 15,
    });
    assert.equal(result.status, 'timeout');
  });

  it('routed_isochrone declares host in tool.egress, emits Tier-1 evidence when configured, and returns unavailable when unconfigured', async () => {
    const valhalla = createRoutingNetworkProvider({
      provider: 'valhalla',
      baseUrl: 'https://valhalla.capewise.test',
      fetchImpl: (async () =>
        new Response(JSON.stringify(makeValhallaResponse(CAPE_TOWN_CBD)), { status: 200 })) as typeof fetch,
    });

    const configuredEngine = createEngine({
      fetch: globalThis.fetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      newId: () => 'id-iso',
      routingProvider: valhalla,
      routingHost: valhalla.host,
    });

    const tool = findTool(
      createDefaultRegistry({
        fetch: globalThis.fetch,
        now: () => new Date('2026-12-28T00:00:00.000Z'),
        newId: () => 'id-iso',
        routingProvider: valhalla,
        routingHost: valhalla.host,
      }),
      'routed_isochrone'
    );
    assert.deepEqual(tool.egress, ['valhalla.capewise.test']);

    const run = await configuredEngine.run(
      { query: 'Compute 15 minute walk isochrone catchment', center: CAPE_TOWN_CBD },
      makeCtx()
    );
    assert.equal(run.converged, true);
    assert.ok(run.evidence.some((e) => e.toolName === 'routed_isochrone' && e.tier === 1));

    // Unconfigured routing provider returns explicit unavailable without fake contours
    const unconfiguredTool = findTool(
      createDefaultRegistry({
        fetch: globalThis.fetch,
        now: () => new Date('2026-12-28T00:00:00.000Z'),
        newId: () => 'id-iso-none',
      }),
      'routed_isochrone'
    );
    const unavailableRes = await unconfiguredTool.handler({ origin: CAPE_TOWN_CBD }, makeCtx());
    assert.equal(unavailableRes.evidence.length, 0);
    const jsonBlock = unavailableRes.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.equal((jsonBlock.data as { status: string; contours: unknown }).status, 'unavailable');
    assert.equal((jsonBlock.data as { status: string; contours: unknown }).contours, null);

    // Null-Island rejection
    await assert.rejects(() => unconfiguredTool.handler({ origin: [0, 0] }, makeCtx()), /Null-Island/i);
  });

  it('POST /api/accessibility/scorecard returns live 5/10/15-min contours when wired and unavailable when unconfigured', async () => {
    const valhalla = createRoutingNetworkProvider({
      provider: 'valhalla',
      baseUrl: 'https://valhalla.capewise.test',
      fetchImpl: (async () =>
        new Response(JSON.stringify(makeValhallaResponse(CAPE_TOWN_CBD)), { status: 200 })) as typeof fetch,
    });

    const app = express();
    app.use(express.json());
    app.use(
      createAccessibilityRouter(
        new AccessibilityScorecardService({ networkProvider: valhalla, timeoutMs: 2000 })
      )
    );

    const server = await new Promise<http.Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const { port } = server.address() as AddressInfo;
      const res = await fetch(`http://127.0.0.1:${port}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000001234500000',
          origin: CAPE_TOWN_CBD,
          amenities: [],
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as {
        status: string;
        isochroneContours: { minutes5: unknown; minutes10: unknown; minutes15: unknown; networkVersion: string } | null;
      };
      assert.equal(body.status, 'available');
      assert.ok(body.isochroneContours?.minutes5);
      assert.ok(body.isochroneContours?.minutes10);
      assert.ok(body.isochroneContours?.minutes15);
      assert.equal(body.isochroneContours?.networkVersion, 'valhalla:valhalla.capewise.test');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('Tier-1 stac_temporal_change tool', () => {
  const bbox: [number, number, number, number] = [18.419, -33.930, 18.429, -33.920];

  it('pairs Sentinel-2 L2A epochs and computes real NDVI delta when TITILER_URL is configured', async () => {
    let stacCalls = 0;
    let titilerCalls = 0;

    const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('earth-search.aws.element84.com/v1/search')) {
        stacCalls += 1;
        const body = JSON.parse(String(init?.body ?? '{}')) as { datetime: string };
        const isBaseline = body.datetime.startsWith('2024-');
        return new Response(
          JSON.stringify(
            makeStacSearchResponse(
              isBaseline ? 'S2A_BASELINE_2024' : 'S2B_TARGET_2025',
              isBaseline ? '2024-02-15T08:30:00Z' : '2025-02-15T08:30:00Z',
              5.2
            )
          ),
          { status: 200 }
        );
      }
      if (url.startsWith('https://titiler.capewise.test/cog/statistics')) {
        titilerCalls += 1;
        const isBaseline = url.includes('S2A_BASELINE_2024');
        return new Response(
          JSON.stringify({
            b1: { mean: isBaseline ? 0.42 : 0.31, min: -0.1, max: 0.85, std: 0.12 },
          }),
          { status: 200 }
        );
      }
      throw new Error(`Unexpected URL: ${url}`);
    }) as typeof fetch;

    const deps: AgentEngineDeps = {
      fetch: mockFetch,
      now: () => new Date('2026-12-28T00:00:00.000Z'),
      newId: () => 'id-stac',
      titilerUrl: 'https://titiler.capewise.test',
    };

    const tool = findTool(createDefaultRegistry(deps), 'stac_temporal_change');
    assert.deepEqual(tool.egress, ['earth-search.aws.element84.com', 'titiler.capewise.test']);

    const result = await tool.handler(
      {
        bbox,
        baselineDateRange: '2024-01-01/2024-03-31',
        targetDateRange: '2025-01-01/2025-03-31',
        index: 'ndvi',
      },
      makeCtx()
    );

    assert.equal(stacCalls, 2);
    assert.equal(titilerCalls, 2);
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].tier, 1);
    assert.equal(result.evidence[0].toolName, 'stac_temporal_change');

    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as {
      indexComputed: boolean;
      baseline: { sceneId: string };
      target: { sceneId: string };
      delta: { mean: number; direction: string } | null;
    };
    assert.equal(data.indexComputed, true);
    assert.equal(data.baseline.sceneId, 'S2A_BASELINE_2024');
    assert.equal(data.target.sceneId, 'S2B_TARGET_2025');
    assert.equal(data.delta?.mean, -0.11);
    assert.equal(data.delta?.direction, 'decrease');
  });

  it('returns paired scene metadata and indexComputed: false without fabricating deltas when TITILER_URL is absent', async () => {
    const mockFetch = (async (_input: string | URL | Request, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { datetime: string };
      const isBaseline = body.datetime.startsWith('2024-');
      return new Response(
        JSON.stringify(
          makeStacSearchResponse(
            isBaseline ? 'S2A_BASE_NO_TILER' : 'S2B_TGT_NO_TILER',
            isBaseline ? '2024-02-10T08:30:00Z' : '2025-02-10T08:30:00Z',
            8.0
          )
        ),
        { status: 200 }
      );
    }) as typeof fetch;

    const prevTitiler = process.env.TITILER_URL;
    delete process.env.TITILER_URL;
    try {
      const deps: AgentEngineDeps = {
        fetch: mockFetch,
        now: () => new Date('2026-12-28T00:00:00.000Z'),
        newId: () => 'id-stac-notiler',
      };
      const tool = findTool(createDefaultRegistry(deps), 'stac_temporal_change');
      assert.deepEqual(tool.egress, ['earth-search.aws.element84.com']);

      const result = await tool.handler(
        {
          bbox,
          baselineDateRange: '2024-01-01/2024-03-31',
          targetDateRange: '2025-01-01/2025-03-31',
          index: 'ndbi',
        },
        makeCtx()
      );

      assert.equal(result.evidence.length, 1);
      assert.equal(result.evidence[0].tier, 1);

      const jsonBlock = result.content.find((c) => c.type === 'json');
      assert.ok(jsonBlock && jsonBlock.type === 'json');
      const data = jsonBlock.data as {
        indexComputed: boolean;
        delta: unknown;
        baseline: { assetUrls: { nirBand?: string; swir16Band?: string } };
      };
      assert.equal(data.indexComputed, false);
      assert.equal(data.delta, null);
      assert.ok(data.baseline.assetUrls.nirBand?.includes('B08.tif'));
      assert.ok(data.baseline.assetUrls.swir16Band?.includes('B11.tif'));
    } finally {
      if (prevTitiler !== undefined) process.env.TITILER_URL = prevTitiler;
    }
  });

  it('blocks non-allowlisted COG asset URLs from being forwarded to TiTiler and falls back to indexComputed: false', async () => {
    let titilerCalled = false;
    const mockFetch = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes('titiler.capewise.test')) {
        titilerCalled = true;
        return new Response(JSON.stringify({ b1: { mean: 0.5 } }), { status: 200 });
      }
      return new Response(
        JSON.stringify(
          makeStacSearchResponse('S2A_UNTRUSTED', '2024-02-10T08:30:00Z', 4.0, 'evil.example.test')
        ),
        { status: 200 }
      );
    }) as typeof fetch;

    const tool = findTool(
      createDefaultRegistry({
        fetch: mockFetch,
        now: () => new Date('2026-12-28T00:00:00.000Z'),
        newId: () => 'id-stac-ssrf',
        titilerUrl: 'https://titiler.capewise.test',
      }),
      'stac_temporal_change'
    );

    const result = await tool.handler(
      {
        bbox,
        baselineDateRange: '2024-01-01/2024-03-31',
        targetDateRange: '2025-01-01/2025-03-31',
      },
      makeCtx()
    );
    assert.equal(titilerCalled, false);
    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.equal((jsonBlock.data as { indexComputed: boolean }).indexComputed, false);
  });

  it('rejects Null-Island and invalid bounding boxes', async () => {
    const tool = findTool(
      createDefaultRegistry({
        fetch: (async () => new Response('{}')) as unknown as typeof fetch,
        now: () => new Date(),
        newId: () => 'id-guard',
      }),
      'stac_temporal_change'
    );

    await assert.rejects(
      () =>
        tool.handler(
          {
            bbox: [0, 0, 0, 0],
            baselineDateRange: '2024-01-01',
            targetDateRange: '2025-01-01',
          },
          makeCtx()
        ),
      /Null-Island|strictly increasing/i
    );

    await assert.rejects(
      () =>
        tool.handler(
          {
            bbox: [-0.001, -0.001, 0.001, 0.001],
            baselineDateRange: '2024-01-01',
            targetDateRange: '2025-01-01',
          },
          makeCtx()
        ),
      /Null-Island/i
    );
  });
});
