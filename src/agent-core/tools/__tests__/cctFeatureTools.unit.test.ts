/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/cctFeatureTools.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for cct_parcels, cct_zoning, and cct_valuations
 *   in src/agent-core/tools/cctFeatureTools.ts (and arcGisQuery helpers).
 *
 * RESPONSIBILITIES:
 *   - Verify EPSG:4326 outSR/inSR query parameters and bounds validation
 *   - Verify Null-Island [0, 0] rejection before any network call
 *   - Verify polygon geometry conversion and HTTP error propagation
 *   - Verify Tier-1 cct-open-data evidence tags and traceId propagation
 *   - Verify non-fabricated valuation output in cct_valuations
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for CoCT FeatureServer agent tools.
 *
 * KEY ELEMENTS:
 *   - createCctFeatureTools, CCT_PARCEL_OUT_FIELDS, COCT_FEATURE_ENDPOINTS
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cctFeatureTools, ../arcGisQuery, ../../types
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses and Cape Town EPSG:4326 geometries
 *   Output: ToolResult and EvidenceItem assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for cct_parcels, cct_zoning, cct_valuations.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection } from 'geojson';
import type { AgentToolContext } from '../../types';
import { CCT_PARCEL_OUT_FIELDS, createCctFeatureTools } from '../cctFeatureTools';
import { COCT_FEATURE_ENDPOINTS } from '../arcGisQuery';

const CTX: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-cct-001',
  budgetRemainingCent: 100,
};

const SAMPLE_PARCEL_FC: FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: '101',
      properties: {
        SL_LAND_PRCL_KEY: 'PRCL-101',
        PRTY_NMBR: '1420',
        ZONING: 'GB7',
        OFC_SBRB_NAME: 'CAPE TOWN CITY CENTRE',
        WARD_NAME: 'Ward 115',
      },
      geometry: {
        type: 'Polygon',
        coordinates: [
          [
            [18.423, -33.925],
            [18.425, -33.925],
            [18.425, -33.924],
            [18.423, -33.924],
            [18.423, -33.925],
          ],
        ],
      },
    },
  ],
};

describe('cctFeatureTools (cct_parcels, cct_zoning, cct_valuations)', () => {
  it('registers all 3 tools with services6.arcgis.com egress and zero-cent cost', () => {
    const mockFetch: typeof fetch = async () => new Response(JSON.stringify(SAMPLE_PARCEL_FC), { status: 200 });
    const tools = createCctFeatureTools(mockFetch);

    assert.deepEqual(
      tools.map((t) => t.name),
      ['cct_parcels', 'cct_zoning', 'cct_valuations'],
    );
    for (const tool of tools) {
      assert.deepEqual(tool.egress, ['services6.arcgis.com']);
      assert.equal(tool.costEstimateCent, 0);
      assert.equal(tool.requiresAuth, true);
    }
    assert.ok(!CCT_PARCEL_OUT_FIELDS.includes('VALUATION' as never));
    assert.ok(!CCT_PARCEL_OUT_FIELDS.includes('MARKET_VALUATION' as never));
  });

  it('cct_parcels enforces EPSG:4326 query params, supports polygonJson, and emits Tier-1 evidence', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      requestedUrls.push(String(input));
      return new Response(JSON.stringify(SAMPLE_PARCEL_FC), { status: 200 });
    };

    const [parcelsTool] = createCctFeatureTools(mockFetch);

    const pointRes = await parcelsTool.handler({ lngLat: [18.4241, -33.9249], maxFeatures: 25 }, CTX);
    assert.equal(requestedUrls.length, 1);
    const pointUrl = new URL(requestedUrls[0]);
    assert.equal(pointUrl.searchParams.get('outSR'), '4326');
    assert.equal(pointUrl.searchParams.get('inSR'), '4326');
    assert.equal(pointUrl.searchParams.get('f'), 'geojson');
    assert.equal(pointUrl.searchParams.get('geometryType'), 'esriGeometryPoint');
    assert.equal(pointUrl.searchParams.get('resultRecordCount'), '25');
    assert.equal(pointRes.evidence.length, 1);
    assert.equal(pointRes.evidence[0].tier, 1);
    assert.equal(pointRes.evidence[0].source, 'cct-open-data');
    assert.equal(pointRes.evidence[0].id, 'trace-cct-001:cct_parcels');
    assert.equal(pointRes.evidence[0].sourceUrl, COCT_FEATURE_ENDPOINTS.parcels);

    const polyRes = await parcelsTool.handler(
      {
        polygonJson: {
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
      },
      CTX,
    );
    const polyUrl = new URL(requestedUrls[1]);
    assert.equal(polyUrl.searchParams.get('geometryType'), 'esriGeometryPolygon');
    assert.equal(polyUrl.searchParams.get('spatialRel'), 'esriSpatialRelIntersects');
    const esriGeom = JSON.parse(polyUrl.searchParams.get('geometry') ?? '{}') as {
      rings?: unknown[];
      spatialReference?: { wkid: number };
    };
    assert.equal(esriGeom.spatialReference?.wkid, 4326);
    assert.equal(esriGeom.rings?.length, 1);
    assert.equal((polyRes.content[1] as { type: 'text'; text: string }).text, 'Found 1 parcels');
  });

  it('rejects Null-Island [0, 0], out-of-range coordinates, invalid polygons, and HTTP failures', async () => {
    let fetchCalls = 0;
    const failingFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response('Upstream error', { status: 503, statusText: 'Service Unavailable' });
    };

    const [parcelsTool, zoningTool] = createCctFeatureTools(failingFetch);

    await assert.rejects(
      () => Promise.resolve(parcelsTool.handler({ lngLat: [0, 0] }, CTX)),
      /Null-Island/,
    );
    await assert.rejects(
      () => Promise.resolve(zoningTool.handler({ lngLat: [181, -33.9] }, CTX)),
      /out of range/,
    );
    await assert.rejects(
      () => Promise.resolve(parcelsTool.handler({ polygonJson: { rings: [] } }, CTX)),
      /non-empty rings/,
    );
    assert.equal(fetchCalls, 0, 'invalid coordinates and polygons must fail before calling fetch');

    await assert.rejects(
      () => Promise.resolve(parcelsTool.handler({ lngLat: [18.4241, -33.9249] }, CTX)),
      /FeatureServer query failed \(503\)/,
    );
    assert.equal(fetchCalls, 1);
  });

  it('cct_zoning resolves CODE/ZONING_CODE/INT_ZONE_CODE and falls back to unknown', async () => {
    const responses: FeatureCollection[] = [
      {
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            properties: { INT_ZONE_CODE: 'GR4' },
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          },
        ],
      },
      { type: 'FeatureCollection', features: [] },
    ];
    let idx = 0;
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify(responses[idx++]), { status: 200 });

    const [, zoningTool] = createCctFeatureTools(mockFetch);

    const hitRes = await zoningTool.handler({ lngLat: [18.4241, -33.9249] }, CTX);
    assert.equal((hitRes.content[1] as { type: 'text'; text: string }).text, 'Zoning code at point: GR4');
    assert.equal(hitRes.evidence[0].tier, 1);
    assert.equal(hitRes.evidence[0].sourceUrl, COCT_FEATURE_ENDPOINTS.zoning);

    const missRes = await zoningTool.handler({ lngLat: [18.4241, -33.9249] }, CTX);
    assert.equal((missRes.content[1] as { type: 'text'; text: string }).text, 'Zoning code at point: unknown');
  });

  it('cct_valuations returns parcel registry metadata and explicitly refuses to fabricate valuations', async () => {
    const mockFetch: typeof fetch = async () =>
      new Response(JSON.stringify(SAMPLE_PARCEL_FC), { status: 200 });

    const [, , valuationsTool] = createCctFeatureTools(mockFetch);
    const res = await valuationsTool.handler({ lngLat: [18.4241, -33.9249] }, CTX);

    const rows = (res.content[0] as { type: 'json'; data: Array<Record<string, unknown>> }).data;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].PRTY_NMBR, '1420');
    assert.equal(rows[0].VALUATION, undefined);
    assert.equal(rows[0].MARKET_VALUATION, undefined);

    const text = (res.content[1] as { type: 'text'; text: string }).text;
    assert.match(text, /valuation figures are not exposed/i);
    assert.equal(res.evidence[0].tier, 1);
    assert.equal(res.evidence[0].source, 'cct-open-data');
    assert.match(res.evidence[0].assertions[0], /not published on Property FeatureServer/i);
  });
});
