/**
 * ============================================================
 * FILE: src/agent-core/tools/__tests__/osmGeocoder.test.ts
 * PURPOSE:
 *   Unit tests for createOsmGeocoderTool verifying the CoCT Property
 *   FeatureServer cadastral pre-pass, Null Island [0, 0] rejection,
 *   Nominatim fallback with ODbL attribution, and egress declarations.
 *
 * RESPONSIBILITIES:
 *   - Verify cadastral strings (Erf + Suburb, SG26, SG21) resolve via
 *     CoCT Property FeatureServer before calling Nominatim.
 *   - Verify [0, 0] centroids from CoCT are rejected and fall back cleanly.
 *   - Verify street addresses skip CoCT and preserve OSM ODbL attribution.
 *   - Verify egress includes both nominatim.openstreetmap.org and services6.arcgis.com.
 *
 * ARCHITECTURE ROLE:
 *   Offline unit suite for agent-core osm_geocoder tool.
 *
 * KEY ELEMENTS:
 *   - createOsmGeocoderTool
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../osmGeocoder, ../../types
 *
 * DATA FLOW:
 *   Input: mocked AgentEngineDeps.fetch responses
 *   Output: TAP test assertions on ToolResult and EvidenceItem
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial unit test suite covering cadastral pre-pass and egress.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createOsmGeocoderTool } from '../osmGeocoder.ts';
import type { AgentEngineDeps, AgentToolContext } from '../../types.ts';

const baseCtx: AgentToolContext = {
  userId: 'user-1',
  tenantId: 'tenant-1',
  sessionId: 'sess-1',
  traceId: 'trace-geo-1',
  budgetRemainingCent: 100,
};

function makeDeps(fetchImpl: typeof fetch): AgentEngineDeps {
  return {
    fetch: fetchImpl,
    now: () => new Date('2026-12-29T00:00:00.000Z'),
    newId: () => 'id-1',
  };
}

describe('osm_geocoder cadastral pre-pass and Nominatim fallback', () => {
  it('declares both nominatim.openstreetmap.org and services6.arcgis.com in egress', () => {
    const tool = createOsmGeocoderTool(makeDeps(async () => new Response('{}')));
    assert.deepEqual(tool.egress, [
      'nominatim.openstreetmap.org',
      'services6.arcgis.com',
    ]);
  });

  it('resolves Erf + Suburb via CoCT Property FeatureServer without calling Nominatim', async () => {
    const calledUrls: string[] = [];
    const tool = createOsmGeocoderTool(
      makeDeps(async (input) => {
        const url = String(input);
        calledUrls.push(url);
        assert.equal(
          new URL(url).hostname,
          'services6.arcgis.com',
          'Expected CoCT ArcGIS query',
        );
        const parsed = new URL(url);
        assert.equal(
          parsed.searchParams.get('where'),
          "PRTY_NMBR = '1234' AND OFC_SBRB_NAME LIKE 'SEA POINT%'",
        );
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
                      [18.384, -33.918],
                      [18.386, -33.918],
                      [18.386, -33.916],
                      [18.384, -33.916],
                      [18.384, -33.918],
                    ],
                  ],
                },
                properties: {
                  OBJECTID: 101,
                  PRTY_NMBR: '1234',
                  OFC_SBRB_NAME: 'SEA POINT',
                  SG26_CODE: 'C0160007000012340000000000',
                  ADR_NO: 12,
                  STR_NAME: 'MAIN',
                  LU_STR_NAME_TYPE: 'ROAD',
                },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } },
        );
      }),
    );

    const res = await tool.handler({ query: 'Erf 1234 Sea Point' }, baseCtx);
    assert.equal(calledUrls.length, 1);
    assert.notEqual(
      new URL(calledUrls[0]).hostname,
      'nominatim.openstreetmap.org',
    );
    assert.equal(res.evidence.length, 1);
    assert.equal(res.evidence[0].source, 'cct-open-data');
    assert.equal(res.evidence[0].tier, 1);

    const jsonBlock = res.content.find((c) => c.type === 'json');
    assert.ok(jsonBlock && jsonBlock.type === 'json');
    const data = jsonBlock.data as {
      source: string;
      count: number;
      results: Array<{ lat: number; lon: number; display_name: string }>;
    };
    assert.equal(data.source, 'cct-cadastre');
    assert.equal(data.count, 1);
    assert.ok(Math.abs(data.results[0].lon - 18.385) < 1e-6);
    assert.ok(Math.abs(data.results[0].lat - -33.917) < 1e-6);
  });

  it('rejects Null Island [0, 0] CoCT centroids and falls back to Nominatim with ODbL attribution', async () => {
    const calledUrls: string[] = [];
    const tool = createOsmGeocoderTool(
      makeDeps(async (input) => {
        const url = String(input);
        calledUrls.push(url);
        if (new URL(url).hostname === 'services6.arcgis.com') {
          return new Response(
            JSON.stringify({
              type: 'FeatureCollection',
              features: [
                {
                  type: 'Feature',
                  geometry: { type: 'Point', coordinates: [0, 0] },
                  properties: { PRTY_NMBR: '9999', OFC_SBRB_NAME: 'GARDENS' },
                },
              ],
            }),
            { status: 200, headers: { 'content-type': 'application/geo+json' } },
          );
        }
        return new Response(
          JSON.stringify([
            {
              place_id: 1,
              osm_type: 'way',
              osm_id: 42,
              lat: '-33.932',
              lon: '18.411',
              display_name: 'Gardens, Cape Town, South Africa',
              category: 'place',
              type: 'suburb',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const res = await tool.handler({ query: 'Erf 9999 Gardens' }, baseCtx);
    assert.equal(calledUrls.length, 2);
    assert.equal(new URL(calledUrls[0]).hostname, 'services6.arcgis.com');
    assert.equal(
      new URL(calledUrls[1]).hostname,
      'nominatim.openstreetmap.org',
    );
    assert.equal(res.evidence[0].source, 'osm');
    assert.ok(
      res.evidence[0].assertions.some((a) => a.includes('ODbL')),
      'Expected ODbL attribution on Nominatim fallback',
    );
  });

  it('routes regular street addresses directly to Nominatim with ODbL attribution', async () => {
    const calledUrls: string[] = [];
    const tool = createOsmGeocoderTool(
      makeDeps(async (input) => {
        const url = String(input);
        calledUrls.push(url);
        return new Response(
          JSON.stringify([
            {
              place_id: 2,
              osm_type: 'way',
              osm_id: 88,
              lat: '-33.9249',
              lon: '18.4241',
              display_name: 'Adderley Street, Cape Town',
              category: 'highway',
              type: 'primary',
            },
          ]),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }),
    );

    const res = await tool.handler({ query: 'Adderley Street, Cape Town' }, baseCtx);
    assert.equal(calledUrls.length, 1);
    assert.equal(
      new URL(calledUrls[0]).hostname,
      'nominatim.openstreetmap.org',
    );
    assert.equal(res.evidence[0].source, 'osm');
    assert.ok(res.evidence[0].assertions.some((a) => a.includes('ODbL')));
  });
});
