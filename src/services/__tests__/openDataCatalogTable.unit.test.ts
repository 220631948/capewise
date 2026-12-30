/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogTable.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying queryOpenDatasetTable, tablePayloadToFeaturePayload,
 *   OpenDataQueryError handling, and backwards-compatible queryOpenDatasetGeoJson
 *   Null-Island and non-spatial geometry rejection in
 *   src/services/openDataCatalogService.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify cct-property-disposals table rows query f=json via /api/proxy
 *   - Verify non-spatial rows are preserved intact without geometry
 *   - Verify 401/403 HTTP and ArcGIS error payloads throw OpenDataQueryError
 *   - Verify queryOpenDatasetGeoJson preserves valid Cape Town points and rejects [0,0] and null geometry
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by tsx --test and auto-discovered CI test runner.
 *
 * KEY ELEMENTS:
 *   - queryOpenDatasetTable, tablePayloadToFeaturePayload, queryOpenDatasetGeoJson
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../openDataCatalogService
 *
 * DATA FLOW:
 *   Input: Mocked fetch responses simulating ArcGIS REST JSON & GeoJSON payloads
 *   Output: Verified OpenDatasetTablePayload and OpenDatasetFeaturePayload assertions
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for municipal disposal screening verification.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  getOpenDatasetById,
  queryOpenDatasetTable,
  queryOpenDatasetGeoJson,
  tablePayloadToFeaturePayload,
  OpenDataQueryError,
} from '../openDataCatalogService.ts';

test('queryOpenDatasetTable queries f=json via /api/proxy and preserves non-spatial disposal rows', async () => {
  const dataset = getOpenDatasetById('cct-property-disposals');
  assert.ok(dataset, 'cct-property-disposals must exist in CURATED_OPEN_DATASETS');
  assert.equal(dataset.geometryType, 'table');

  let capturedUrl = '';
  const mockFetch = (async (input: RequestInfo | URL) => {
    capturedUrl = String(input);
    return new Response(
      JSON.stringify({
        features: [
          {
            attributes: {
              OBJECTID: 101,
              ERF_NO: '1029',
              SUBURB: 'Woodstock',
              DISPOSAL_METHOD: 'Public Auction',
              RESERVE_PRICE_ZAR: 4250000,
            },
          },
          {
            attributes: {
              OBJECTID: 102,
              ERF_NO: '88412',
              SUBURB: 'Bellville',
              DISPOSAL_METHOD: 'Leasehold Tender',
              RESERVE_PRICE_ZAR: null,
            },
          },
        ],
        exceededTransferLimit: false,
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  const payload = await queryOpenDatasetTable(dataset, {
    limit: 100,
    fetchFn: mockFetch,
  });

  assert.ok(capturedUrl.startsWith('/api/proxy?url='), 'must route through /api/proxy');
  const decodedTarget = decodeURIComponent(capturedUrl.replace('/api/proxy?url=', ''));
  assert.ok(decodedTarget.includes('f=json'), 'must request f=json');
  assert.ok(decodedTarget.includes('returnGeometry=false'), 'must disable geometry for table query');
  assert.equal(payload.datasetId, 'cct-property-disposals');
  assert.equal(payload.geometryType, 'table');
  assert.equal(payload.recordCount, 2);
  assert.equal(payload.rows[0].ERF_NO, '1029');
  assert.equal(payload.rows[1].SUBURB, 'Bellville');

  const wrapped = tablePayloadToFeaturePayload(payload);
  assert.equal(wrapped.recordCount, 2);
  assert.equal(wrapped.featureCollection.features.length, 2);
  assert.equal(wrapped.featureCollection.features[0].properties?.ERF_NO, '1029');
});

test('queryOpenDatasetTable throws OpenDataQueryError with status on 401/403 and ArcGIS error payloads', async () => {
  const dataset = getOpenDatasetById('cct-property-disposals')!;

  const unauthorizedFetch = (async () =>
    new Response('Unauthorized', { status: 401, statusText: 'Unauthorized' })) as typeof fetch;

  await assert.rejects(
    () => queryOpenDatasetTable(dataset, { fetchFn: unauthorizedFetch }),
    (err: unknown) => err instanceof OpenDataQueryError && err.status === 401
  );

  const arcgisErrFetch = (async () =>
    new Response(
      JSON.stringify({ error: { code: 400, message: 'Invalid where clause' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  await assert.rejects(
    () => queryOpenDatasetTable(dataset, { fetchFn: arcgisErrFetch }),
    (err: unknown) => err instanceof OpenDataQueryError && err.message.includes('Invalid where clause')
  );
});

test('queryOpenDatasetGeoJson preserves valid Cape Town points and rejects Null-Island [0,0] and null geometry', async () => {
  const myciti = getOpenDatasetById('cct-myciti-stations');
  assert.ok(myciti);

  const mockFetch = (async () =>
    new Response(
      JSON.stringify({
        type: 'FeatureCollection',
        features: [
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
            properties: { STOP_NAME: 'Civic Centre' },
          },
          {
            type: 'Feature',
            geometry: { type: 'Point', coordinates: [0, 0] },
            properties: { STOP_NAME: 'Null Island Bad Point' },
          },
          {
            type: 'Feature',
            geometry: null,
            properties: { STOP_NAME: 'No Geometry Stop' },
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )) as typeof fetch;

  const payload = await queryOpenDatasetGeoJson(myciti, {
    bbox: [18.4, -33.95, 18.45, -33.9],
    fetchFn: mockFetch,
  });

  assert.equal(payload.recordCount, 1);
  assert.equal(payload.featureCollection.features[0].properties?.STOP_NAME, 'Civic Centre');
});
