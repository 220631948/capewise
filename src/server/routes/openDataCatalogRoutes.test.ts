/**
 * ============================================================
 * FILE: src/server/routes/openDataCatalogRoutes.test.ts
 * PURPOSE:
 *   HTTP and unit tests for GET /api/open-data/datasets/:datasetId/query
 *   and the suburb choropleth join helper.
 *
 * RESPONSIBILITIES:
 *   - Verify migrated /agsext/ and /server2/ upstream URLs for CoCT and WCG datasets
 *   - Verify suburb name normalization and polygon join coverage for
 *     cct-valuations-2022-2025 (OFFICIAL_SUBURB) and cct-suburb-water-billing (SUBURB)
 *   - Verify table datasets preserve attribute rows with geometry: null
 *   - Verify redacted 502/503 JSON error responses without leaking HTML or raw errors
 *   - Verify short-TTL in-memory caching and expiry
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for src/server/routes/openDataCatalogRoutes.ts.
 * ============================================================
 */

import { describe, test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import express from 'express';
import type { OpenDatasetFeaturePayload } from '../../types/openData.ts';
import {
  clearOpenDataCatalogCache,
  createOpenDataCatalogQueryHandler,
  joinRowsToSuburbPolygons,
  type OpenDataCatalogRouteDeps,
  type SuburbBoundaryFeature,
} from './openDataCatalogRoutes.ts';

const SAMPLE_SUBURB_BOUNDARIES: SuburbBoundaryFeature[] = [
  {
    properties: { suburb: 'CAMPS BAY / BAKOVEN' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.37, -33.96],
          [18.39, -33.96],
          [18.39, -33.94],
          [18.37, -33.94],
          [18.37, -33.96],
        ],
      ],
    },
  },
  {
    properties: { suburb: 'MONTANA' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.56, -33.96],
          [18.58, -33.96],
          [18.58, -33.94],
          [18.56, -33.94],
          [18.56, -33.96],
        ],
      ],
    },
  },
  {
    properties: { suburb: 'SEA POINT' },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.38, -33.93],
          [18.40, -33.93],
          [18.40, -33.91],
          [18.38, -33.91],
          [18.38, -33.93],
        ],
      ],
    },
  },
];

async function withTestServer(
  deps: OpenDataCatalogRouteDeps,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.get('/api/open-data/datasets/:datasetId/query', createOpenDataCatalogQueryHandler(deps));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

beforeEach(() => {
  clearOpenDataCatalogCache();
});

describe('joinRowsToSuburbPolygons', () => {
  test('normalizes suburb names and reports matched and unmatched counts without crashing', () => {
    const rows = [
      { id: 1, properties: { OFFICIAL_SUBURB: 'Camps Bay/Bakoven', GV2025_VAL: 12500000 } },
      { id: 2, properties: { OFFICIAL_SUBURB: 'Montana Extension', GV2025_VAL: 1850000 } },
      { id: 3, properties: { OFFICIAL_SUBURB: 'Unknown Hamlet', GV2025_VAL: 900000 } },
      { id: 4, properties: { OFFICIAL_SUBURB: null, GV2025_VAL: 500000 } },
    ];

    const { features, joinCoverage } = joinRowsToSuburbPolygons(
      rows,
      SAMPLE_SUBURB_BOUNDARIES,
      'OFFICIAL_SUBURB'
    );

    assert.equal(features.length, 2);
    assert.equal(features[0].geometry.type, 'Polygon');
    assert.equal(features[0].properties?._matchedSuburb, 'CAMPS BAY / BAKOVEN');
    assert.equal(features[1].properties?._matchedSuburb, 'MONTANA');
    assert.deepEqual(joinCoverage, {
      joinKeyField: 'OFFICIAL_SUBURB',
      totalRows: 4,
      matchedRows: 2,
      unmatchedRows: 2,
      matchedSuburbs: 2,
      unmatchedSuburbs: 2,
      coverageRatio: 0.5,
    });
  });

  test('supports SUBURB key for water billing and optional bbox filtering', () => {
    const rows = [
      { id: 10, properties: { SUBURB: 'Sea Point', CONSUMPTION_KL: 42000 } },
      { id: 11, properties: { SUBURB: 'MONTANA', CONSUMPTION_KL: 18000 } },
    ];

    const { features, joinCoverage } = joinRowsToSuburbPolygons(
      rows,
      SAMPLE_SUBURB_BOUNDARIES,
      'SUBURB',
      [18.36, -33.94, 18.42, -33.90]
    );

    assert.equal(features.length, 1);
    assert.equal(features[0].properties?._matchedSuburb, 'SEA POINT');
    assert.equal(joinCoverage.matchedRows, 2);
    assert.equal(joinCoverage.unmatchedRows, 0);
  });
});

describe('GET /api/open-data/datasets/:datasetId/query', () => {
  test('resolves migrated CoCT /agsext/ and WCG /server2/ endpoints and filters Null Island points', async () => {
    const requestedUrls: string[] = [];
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      requestedUrls.push(url);

      if (url.includes('ODP_SPLIT_6/FeatureServer/10/query')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { STOP_NAME: 'Civic Centre' },
              },
              {
                type: 'Feature',
                id: 2,
                geometry: { type: 'Point', coordinates: [0, 0] },
                properties: { STOP_NAME: 'Null Island' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } }
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 99,
              geometry: {
                type: 'Polygon',
                coordinates: [
                  [
                    [18.41, -33.93],
                    [18.43, -33.93],
                    [18.43, -33.91],
                    [18.41, -33.91],
                    [18.41, -33.93],
                  ],
                ],
              },
              properties: { ZONE_NAME: 'CBD Zone A' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      );
    };

    await withTestServer({ fetchImpl: mockFetch }, async (baseUrl) => {
      const mycitiRes = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query?limit=25`);
      assert.equal(mycitiRes.status, 200);
      const mycitiBody = (await mycitiRes.json()) as OpenDatasetFeaturePayload;
      assert.equal(mycitiBody.recordCount, 1);
      assert.equal(mycitiBody.featureCollection.features[0]?.properties?.STOP_NAME, 'Civic Centre');

      const parkingRes = await fetch(`${baseUrl}/api/open-data/datasets/cct-parking-zones/query?limit=10`);
      assert.equal(parkingRes.status, 200);
      const parkingBody = (await parkingRes.json()) as OpenDatasetFeaturePayload;
      assert.equal(parkingBody.recordCount, 1);

      const wcgRes = await fetch(`${baseUrl}/api/open-data/datasets/wcg-provincial-cadastre/query?limit=10`);
      assert.equal(wcgRes.status, 200);
      const wcgBody = (await wcgRes.json()) as OpenDatasetFeaturePayload;
      assert.equal(wcgBody.recordCount, 1);
    });

    assert.ok(
      requestedUrls[0].startsWith(
        'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10/query?'
      )
    );
    assert.ok(
      requestedUrls[1].startsWith(
        'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/6/query?'
      )
    );
    assert.ok(
      requestedUrls[2].startsWith(
        'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer/2/query?'
      )
    );
  });

  test('joins cct-valuations-2022-2025 and cct-suburb-water-billing to suburb polygons with joinCoverage', async () => {
    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes('Valuations_Suburbs_for_2022_and_2025')) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: null,
                properties: { OFFICIAL_SUBURB: 'Camps Bay / Bakoven', GV2025_VAL: 14000000 },
              },
              {
                type: 'Feature',
                id: 2,
                geometry: null,
                properties: { OFFICIAL_SUBURB: 'Nonexistent Suburb', GV2025_VAL: 1000000 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/geo+json' } }
        );
      }

      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 5,
              geometry: null,
              properties: { SUBURB: 'SEA POINT', CONSUMPTION_KL: 32500 },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );
    };

    await withTestServer(
      {
        fetchImpl: mockFetch,
        loadSuburbBoundaries: async () => SAMPLE_SUBURB_BOUNDARIES,
      },
      async (baseUrl) => {
        const valRes = await fetch(`${baseUrl}/api/open-data/datasets/cct-valuations-2022-2025/query?limit=50`);
        assert.equal(valRes.status, 200);
        const valBody = (await valRes.json()) as OpenDatasetFeaturePayload;
        assert.equal(valBody.geometryType, 'polygon');
        assert.equal(valBody.recordCount, 1);
        assert.equal(valBody.featureCollection.features[0]?.geometry?.type, 'Polygon');
        assert.equal(valBody.joinCoverage?.joinKeyField, 'OFFICIAL_SUBURB');
        assert.equal(valBody.joinCoverage?.matchedRows, 1);
        assert.equal(valBody.joinCoverage?.unmatchedRows, 1);

        const waterRes = await fetch(`${baseUrl}/api/open-data/datasets/cct-suburb-water-billing/query?limit=50`);
        assert.equal(waterRes.status, 200);
        const waterBody = (await waterRes.json()) as OpenDatasetFeaturePayload;
        assert.equal(waterBody.geometryType, 'polygon');
        assert.equal(waterBody.recordCount, 1);
        assert.equal(waterBody.featureCollection.features[0]?.geometry?.type, 'Polygon');
        assert.equal(waterBody.joinCoverage?.joinKeyField, 'SUBURB');
        assert.equal(waterBody.joinCoverage?.matchedRows, 1);
      }
    );
  });

  test('preserves geometry: null attribute rows for all table datasets without fabricating coordinates', async () => {
    const tableIds = [
      'cct-building-plans',
      'cct-property-disposals',
      'cct-service-requests',
      'cct-air-quality-pm10',
    ];

    const mockFetch: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 77,
              geometry: null,
              properties: { RECORD_NAME: 'Sample Row', SUBURB: 'ATHLONE' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );

    await withTestServer({ fetchImpl: mockFetch }, async (baseUrl) => {
      for (const datasetId of tableIds) {
        const res = await fetch(`${baseUrl}/api/open-data/datasets/${datasetId}/query?limit=10`);
        assert.equal(res.status, 200, `Expected 200 for ${datasetId}`);
        const body = (await res.json()) as OpenDatasetFeaturePayload;
        assert.equal(body.geometryType, 'table');
        assert.equal(body.recordCount, 1);
        assert.equal(body.featureCollection.features[0]?.geometry, null);
        assert.equal(body.featureCollection.features[0]?.properties?.RECORD_NAME, 'Sample Row');
      }
    });
  });

  test('returns redacted 502/503 JSON errors on upstream failures without echoing HTML or raw exceptions', async () => {
    let mode: '503' | 'html' | 'arcgisError' | 'redirect' | 'timeout' | 'throw' = '503';

    const mockFetch: typeof fetch = async () => {
      if (mode === '503') {
        return new Response('<html><body>Secret upstream 503 stack trace</body></html>', {
          status: 503,
          headers: { 'content-type': 'text/html' },
        });
      }
      if (mode === 'html') {
        return new Response('<html><body>Unexpected HTML portal login</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
      if (mode === 'arcgisError') {
        return new Response(
          JSON.stringify({ error: { code: 400, message: 'Internal SQL table leaked_schema_name' } }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      if (mode === 'redirect') {
        return new Response('', { status: 302, headers: { location: 'https://evil.example/' } });
      }
      if (mode === 'timeout') {
        const err = new Error('Sensitive socket timeout internal-host:8443');
        err.name = 'TimeoutError';
        throw err;
      }
      throw new Error('ECONNREFUSED 10.20.30.40:443 internal-secret');
    };

    await withTestServer({ fetchImpl: mockFetch, cacheTtlMs: 0 }, async (baseUrl) => {
      mode = '503';
      let res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 503);
      let text = await res.text();
      assert.ok(!text.includes('Secret upstream'), 'must not echo upstream HTML');
      assert.equal(JSON.parse(text).error, 'UPSTREAM_UNAVAILABLE');

      mode = 'html';
      res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 502);
      text = await res.text();
      assert.ok(!text.includes('Unexpected HTML'));
      assert.equal(JSON.parse(text).error, 'UPSTREAM_INVALID_CONTENT_TYPE');

      mode = 'arcgisError';
      res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 502);
      text = await res.text();
      assert.ok(!text.includes('leaked_schema_name'));
      assert.equal(JSON.parse(text).error, 'UPSTREAM_GIS_ERROR');

      mode = 'redirect';
      res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 502);
      assert.equal(((await res.json()) as { error?: string }).error, 'UPSTREAM_REDIRECT');

      mode = 'timeout';
      res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 503);
      text = await res.text();
      assert.ok(!text.includes('internal-host:8443'));
      assert.equal(JSON.parse(text).error, 'UPSTREAM_TIMEOUT');

      mode = 'throw';
      res = await fetch(`${baseUrl}/api/open-data/datasets/cct-myciti-stations/query`);
      assert.equal(res.status, 502);
      text = await res.text();
      assert.ok(!text.includes('10.20.30.40'));
      assert.equal(JSON.parse(text).error, 'UPSTREAM_FETCH_FAILED');
    });
  });

  test('validates unknown datasetId (404), invalid params (400), and caches with short TTL', async () => {
    let fetchCalls = 0;
    let fakeNow = 1_700_000_000_000;

    const mockFetch: typeof fetch = async () => {
      fetchCalls += 1;
      return new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            {
              type: 'Feature',
              id: 1,
              geometry: { type: 'Point', coordinates: [18.42, -33.92] },
              properties: { LIBRARY_NAME: 'Central Library' },
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/geo+json' } }
      );
    };

    await withTestServer(
      { fetchImpl: mockFetch, cacheTtlMs: 30_000, now: () => fakeNow },
      async (baseUrl) => {
        const notFound = await fetch(`${baseUrl}/api/open-data/datasets/does-not-exist/query`);
        assert.equal(notFound.status, 404);

        const badLimit = await fetch(`${baseUrl}/api/open-data/datasets/cct-public-libraries/query?limit=-5`);
        assert.equal(badLimit.status, 400);

        const badBbox = await fetch(`${baseUrl}/api/open-data/datasets/cct-public-libraries/query?bbox=1,2,3`);
        assert.equal(badBbox.status, 400);

        const first = await fetch(`${baseUrl}/api/open-data/datasets/cct-public-libraries/query?limit=10`);
        assert.equal(first.status, 200);
        assert.equal(first.headers.get('x-cache'), 'MISS');
        assert.equal(fetchCalls, 1);

        const second = await fetch(`${baseUrl}/api/open-data/datasets/cct-public-libraries/query?limit=10`);
        assert.equal(second.status, 200);
        assert.equal(second.headers.get('x-cache'), 'HIT');
        assert.equal(fetchCalls, 1);

        fakeNow += 31_000;
        const third = await fetch(`${baseUrl}/api/open-data/datasets/cct-public-libraries/query?limit=10`);
        assert.equal(third.status, 200);
        assert.equal(third.headers.get('x-cache'), 'MISS');
        assert.equal(fetchCalls, 2);
      }
    );
  });
});
