/**
 * ============================================================
 * FILE: scripts/agentOsintTools.test.ts
 * PURPOSE:
 *   Unit tests verifying OSINT attribution, upstream timeouts, and the
 *   focused Western Cape GIS (wcg_spatial_query) and Street View metadata
 *   (streetview_metadata) agent-core tools.
 *
 * RESPONSIBILITIES:
 *   - Verify osm_query emits both ODbL attribution and Overpass remark when both
 *     payload.elements and payload.remark are present.
 *   - Verify stac_sentinel_ndvi declares both Element84 and Planetary Computer
 *     STAC failover hosts in egress and emits Copernicus + ESA CC-BY attribution.
 *   - Verify queryFeatureServer aborts cleanly on simulated upstream timeout.
 *   - Verify wcg_spatial_query and streetview_metadata are in REGISTERED_TOOL_NAMES,
 *     pass validateDagPlan, reject Null-Island [0,0], and return structured evidence.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/agent-core/tools/*, @/agent-core/planner/dagValidator
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for OSINT attribution, timeout, and tool coverage hardening.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOsmQueryTool } from '@/agent-core/tools/osmQuery';
import { createStacSentinelNdviTool, stacSentinelNdviTool } from '@/agent-core/tools/stacSentinelNdvi';
import { queryFeatureServer } from '@/agent-core/tools/arcGisQuery';
import {
  WCG_ATTRIBUTION,
  WCG_FEATURE_ENDPOINTS,
  createWcgSpatialQueryTool,
} from '@/agent-core/tools/wcgSpatialQuery';
import { createStreetviewMetadataTool } from '@/agent-core/tools/streetviewMetadata';
import { REGISTERED_TOOL_NAMES, createDefaultRegistry } from '@/agent-core/tools/registry';
import { validateDagPlan } from '@/agent-core/planner/dagValidator';
import type { AgentEngineDeps, AgentToolContext } from '@/agent-core/types';

const testCtx: AgentToolContext = {
  userId: 'user-osint-test',
  tenantId: 'tenant-osint-test',
  sessionId: 'sess-osint-test',
  traceId: 'trace-osint-test',
  budgetRemainingCent: 500,
};

function makeDeps(fetcher: typeof fetch): AgentEngineDeps {
  return {
    fetch: fetcher,
    now: () => new Date('2026-12-28T00:00:00Z'),
    newId: () => 'id-osint-test',
  };
}

describe('osm_query attribution hardening', () => {
  it('emits both ODbL attribution and Overpass remark when remark and elements are both present', async () => {
    const mockFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          remark: 'runtime warning: query took 12s',
          elements: [
            {
              type: 'node',
              id: 101,
              lat: -33.9249,
              lon: 18.4241,
              tags: { amenity: 'cafe', name: 'Truth Coffee' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    const tool = createOsmQueryTool(makeDeps(mockFetch));
    const result = await tool.handler({ query: '[out:json];node(101);out;' }, testCtx);

    assert.equal(result.evidence.length, 1);
    const assertions = result.evidence[0].assertions;
    assert.ok(
      assertions.includes('OSM data is © OpenStreetMap contributors (ODbL)'),
      `Expected ODbL attribution in assertions, got: ${JSON.stringify(assertions)}`
    );
    assert.ok(
      assertions.includes('Overpass remark: runtime warning: query took 12s'),
      `Expected Overpass remark in assertions, got: ${JSON.stringify(assertions)}`
    );
  });
});

describe('stac_sentinel_ndvi egress and Copernicus attribution', () => {
  it('declares both Element84 and Planetary Computer STAC failover hosts in egress', () => {
    assert.deepEqual(stacSentinelNdviTool.egress, [
      'earth-search.aws.element84.com',
      'planetarycomputer.microsoft.com',
    ]);
  });

  it('emits Copernicus and ESA CC-BY attribution when a scene is returned', async () => {
    const mockFetch: typeof fetch = (async () =>
      new Response(
        JSON.stringify({
          features: [
            {
              id: 'S2A_34HBH_20261220_0_L2A',
              properties: {
                datetime: '2026-12-20T08:30:00Z',
                'eo:cloud_cover': 4.2,
              },
              assets: {
                thumbnail: { href: 'https://example.test/thumb.png' },
                red: { href: 'https://example.test/B04.tif' },
                nir: { href: 'https://example.test/B08.tif' },
              },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as unknown as typeof fetch;

    const tool = createStacSentinelNdviTool({ fetch: mockFetch });
    const result = await tool.handler(
      { bbox: [18.4, -33.95, 18.45, -33.9] },
      testCtx
    );
    assert.equal(result.evidence.length, 1);
    const assertions = result.evidence[0].assertions;
    assert.ok(
      assertions.some((a) => a.includes('Copernicus') && a.includes('ESA') && a.includes('CC-BY')),
      `Expected Copernicus + ESA CC-BY attribution in assertions, got: ${JSON.stringify(assertions)}`
    );
  });
});

describe('arcGisQuery timeout hardening', () => {
  it('aborts cleanly when upstream FeatureServer exceeds timeoutMs', async () => {
    let sawSignal = false;
    const hangingFetch: typeof fetch = ((_url: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        if (init?.signal) {
          sawSignal = true;
          init.signal.addEventListener('abort', () => {
            reject(init.signal?.reason ?? new Error('Aborted'));
          });
        }
      })) as unknown as typeof fetch;

    await assert.rejects(
      () =>
        queryFeatureServer(
          'https://services6.arcgis.com/mock/FeatureServer/0',
          { center: [18.4241, -33.9249], timeoutMs: 25 },
          hangingFetch
        ),
      /timed out|abort/i
    );
    assert.equal(sawSignal, true, 'queryFeatureServer must pass an AbortSignal to fetcher');
  });
});

describe('wcg_spatial_query and streetview_metadata tools', () => {
  it('are present in REGISTERED_TOOL_NAMES and createDefaultRegistry', () => {
    assert.equal(REGISTERED_TOOL_NAMES.has('wcg_spatial_query'), true);
    assert.equal(REGISTERED_TOOL_NAMES.has('streetview_metadata'), true);

    const registry = createDefaultRegistry(makeDeps((async () => new Response('{}')) as unknown as typeof fetch));
    assert.ok(registry.some((t) => t.name === 'wcg_spatial_query'));
    assert.ok(registry.some((t) => t.name === 'streetview_metadata'));
  });

  it('pass validateDagPlan with valid Cape Town coordinates and reject Null-Island [0,0]', () => {
    const validPlan = validateDagPlan({
      query: 'check provincial overlays and street view availability',
      steps: [
        {
          stepId: 's1',
          toolName: 'wcg_spatial_query',
          input: { layer: 'cadastre', lngLat: [18.4241, -33.9249] },
          rationale: 'query Western Cape provincial cadastre',
        },
        {
          stepId: 's2',
          toolName: 'streetview_metadata',
          input: { lngLat: [18.4241, -33.9249] },
          rationale: 'check Street View panorama metadata',
        },
      ],
    });
    assert.equal(validPlan.valid, true, `Expected valid plan, got: ${validPlan.error}`);

    const nullIslandWcg = validateDagPlan({
      steps: [
        {
          stepId: 's1',
          toolName: 'wcg_spatial_query',
          input: { layer: 'cadastre', lngLat: [0, 0] },
          rationale: 'null island check',
        },
      ],
    });
    assert.equal(nullIslandWcg.valid, false);

    const nullIslandSv = validateDagPlan({
      steps: [
        {
          stepId: 's1',
          toolName: 'streetview_metadata',
          input: { lngLat: [0, 0] },
          rationale: 'null island check',
        },
      ],
    });
    assert.equal(nullIslandSv.valid, false);
  });

  it('wcg_spatial_query rejects Null-Island [0,0] and returns structured evidence with WCG attribution', async () => {
    let requestedUrl = '';
    const mockFetch: typeof fetch = (async (url: RequestInfo | URL) => {
      requestedUrl = String(url);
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
                    [18.42, -33.93],
                    [18.43, -33.93],
                    [18.43, -33.92],
                    [18.42, -33.92],
                    [18.42, -33.93],
                  ],
                ],
              },
              properties: { FARM_NAME: 'CAPE FARMS', PORTION_NO: '12' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const tool = createWcgSpatialQueryTool(mockFetch);
    assert.deepEqual(tool.egress, ['gis.westerncape.gov.za']);

    await assert.rejects(
      () => tool.handler({ lngLat: [0, 0] }, testCtx),
      /Null-Island/i
    );

    const result = await tool.handler({ layer: 'cadastre', lngLat: [18.4241, -33.9249] }, testCtx);
    assert.ok(requestedUrl.startsWith(WCG_FEATURE_ENDPOINTS.cadastre));
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].source, 'western-cape-gov');
    assert.equal(result.evidence[0].toolName, 'wcg_spatial_query');
    assert.ok(
      result.evidence[0].assertions.some((a) => a.includes(WCG_ATTRIBUTION)),
      `Expected WCG attribution in assertions, got: ${JSON.stringify(result.evidence[0].assertions)}`
    );
  });

  it('streetview_metadata rejects Null-Island [0,0], queries availability route via deps.fetch, and returns structured evidence', async () => {
    let requestedUrl = '';
    const mockFetch: typeof fetch = (async (url: RequestInfo | URL) => {
      requestedUrl = String(url);
      return new Response(
        JSON.stringify({
          available: true,
          metadata: {
            status: 'OK',
            pano_id: 'pano-ct-12345',
            date: '2025-11',
            copyright: '© Google',
            location: { lat: -33.9249, lng: 18.4241 },
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    }) as unknown as typeof fetch;

    const tool = createStreetviewMetadataTool(makeDeps(mockFetch));
    assert.deepEqual(tool.egress, ['maps.googleapis.com']);

    await assert.rejects(
      () => tool.handler({ lngLat: [0, 0] }, testCtx),
      /Null-Island/i
    );

    const result = await tool.handler({ lngLat: [18.4241, -33.9249] }, testCtx);
    assert.equal(requestedUrl, '/api/property/streetview-availability?lat=-33.9249&lng=18.4241');
    assert.equal(result.evidence.length, 1);
    assert.equal(result.evidence[0].source, 'google-streetview');
    assert.equal(result.evidence[0].toolName, 'streetview_metadata');
    assert.ok(result.evidence[0].assertions.some((a) => a.includes('pano-ct-12345')));
    const jsonBlock = result.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    assert.equal((jsonBlock.data as { available: boolean; panoId: string }).available, true);
    assert.equal((jsonBlock.data as { available: boolean; panoId: string }).panoId, 'pano-ct-12345');
  });
});
