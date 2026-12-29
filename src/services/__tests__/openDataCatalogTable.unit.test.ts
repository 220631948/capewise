/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogTable.unit.test.ts
 * PURPOSE:
 *   Unit tests for queryOpenDatasetTable (non-spatial ArcGIS f=json
 *   table queries via /api/proxy) and regression verification that
 *   queryOpenDatasetGeoJson remains strict on EPSG:4326 + Null Island.
 *
 * RESPONSIBILITIES:
 *   - Verify queryOpenDatasetTable preserves 100% of valid non-spatial
 *     rows for cct-property-disposals (ERF_NO, SUBURB, DISPOSAL_METHOD,
 *     RESERVE_PRICE_ZAR)
 *   - Verify proxy URL uses f=json and returnGeometry=false
 *   - Verify queryOpenDatasetGeoJson rejects [0, 0] Null Island and
 *     non-spatial features without geometry
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  CURATED_OPEN_DATASETS,
  queryOpenDatasetGeoJson,
  queryOpenDatasetTable,
} from '../openDataCatalogService.ts';

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('openDataCatalogService non-spatial table query path', () => {
  it('queryOpenDatasetTable parses 100% of valid cct-property-disposals rows via /api/proxy with f=json', async () => {
    const dataset = CURATED_OPEN_DATASETS.find((d) => d.id === 'cct-property-disposals');
    assert.ok(dataset, 'cct-property-disposals must exist in CURATED_OPEN_DATASETS');
    assert.equal(dataset.geometryType, 'table');

    const capturedUrls: string[] = [];
    const mockFetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      capturedUrls.push(url);
      return new Response(
        JSON.stringify({
          fields: [
            { name: 'OBJECTID', type: 'esriFieldTypeOID' },
            { name: 'ERF_NO', type: 'esriFieldTypeString' },
            { name: 'SUBURB', type: 'esriFieldTypeString' },
            { name: 'DISPOSAL_METHOD', type: 'esriFieldTypeString' },
            { name: 'RESERVE_PRICE_ZAR', type: 'esriFieldTypeDouble' },
          ],
          features: [
            {
              attributes: {
                OBJECTID: 101,
                ERF_NO: '14820',
                SUBURB: 'WOODSTOCK',
                DISPOSAL_METHOD: 'Public Tender',
                RESERVE_PRICE_ZAR: 4250000,
              },
            },
            {
              attributes: {
                OBJECTID: 102,
                ERF_NO: '9821',
                SUBURB: 'BELLVILLE',
                DISPOSAL_METHOD: 'Public Auction',
                RESERVE_PRICE_ZAR: 2900000,
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }) as typeof fetch;

    const result = await queryOpenDatasetTable(dataset, {
      where: '1=1',
      limit: 50,
      fetchImpl: mockFetch,
    });

    assert.equal(capturedUrls.length, 1);
    assert.ok(capturedUrls[0].startsWith('/api/proxy?url='), 'Must route through /api/proxy');
    const decodedUpstream = decodeURIComponent(capturedUrls[0].split('url=')[1]);
    assert.ok(decodedUpstream.includes('f=json'), 'Upstream query must use f=json');
    assert.ok(
      decodedUpstream.includes('returnGeometry=false'),
      'Upstream query must set returnGeometry=false',
    );

    assert.equal(result.datasetId, 'cct-property-disposals');
    assert.equal(result.geometryType, 'table');
    assert.equal(result.recordCount, 2);
    assert.equal(result.records.length, 2);
    assert.equal(result.records[0].ERF_NO, '14820');
    assert.equal(result.records[0].SUBURB, 'WOODSTOCK');
    assert.equal(result.records[0].DISPOSAL_METHOD, 'Public Tender');
    assert.equal(result.records[0].RESERVE_PRICE_ZAR, 4250000);
    assert.equal(result.records[1].ERF_NO, '9821');
  });

  it('queryOpenDatasetGeoJson remains strict on EPSG:4326 and rejects Null Island and non-spatial rows', async () => {
    const dataset = CURATED_OPEN_DATASETS.find((d) => d.id === 'cct-myciti-stations');
    assert.ok(dataset, 'cct-myciti-stations must exist in CURATED_OPEN_DATASETS');

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            // Null Island — must be rejected
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [0, 0] },
              properties: { NAME: 'Null Island Stop' },
            },
            // Non-spatial row — must be rejected
            {
              type: 'Feature',
              geometry: null,
              properties: { NAME: 'No Geometry Stop' },
            },
            // Valid Cape Town coordinate [lng, lat]
            {
              type: 'Feature',
              geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
              properties: { NAME: 'Civic Centre Station' },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      )) as typeof fetch;

    const payload = await queryOpenDatasetGeoJson(dataset, { limit: 10 });
    assert.equal(payload.featureCollection.features.length, 1);
    assert.equal(payload.featureCollection.features[0].properties?.NAME, 'Civic Centre Station');
  });
});
