/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying migrated CoCT & WCG catalog URLs, tabular vs spatial
 *   query contracts, Null-Island filtering, typed error propagation on upstream
 *   failures, WesternCapeProvider health probe, and SpatialStorySection chapter
 *   deep-link spatial invariants.
 *
 * RESPONSIBILITIES:
 *   - Guard against retired /arcgis/rest/services/Hosted/ and /server/rest/services URLs
 *   - Verify queryOpenDatasetGeoJson retains null-geometry rows for table datasets
 *   - Verify queryOpenDatasetGeoJson filters Null-Island points for spatial layers
 *   - Verify queryOpenDatasetGeoJson throws OpenDatasetQueryError on HTTP 503/404,
 *     network failures, and ArcGIS error payloads
 *   - Verify WesternCapeProvider.checkHealth() probes /server2/rest/services and returns ready
 *   - Verify every STORY_CHAPTERS datasetId resolves to a spatial curated dataset
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite discovered by scripts/qa/run-discovered-tests.mjs.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CURATED_OPEN_DATASETS,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  OpenDatasetQueryError
} from '../openDataCatalogService';
import { WesternCapeProvider } from '../geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '../../components/landing/SpatialStorySection';

function withMockFetch(
  handler: (input: string | URL | Request, init?: RequestInit) => Promise<Response>,
  fn: () => Promise<void>
): Promise<void> {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = handler as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = originalFetch;
  });
}

describe('openDataCatalogService & WesternCapeProvider catalog contracts', () => {
  it('contains no retired /arcgis/rest/services/Hosted/ or gis.westerncape.gov.za/server/rest/services URLs', () => {
    for (const dataset of CURATED_OPEN_DATASETS) {
      assert.equal(
        dataset.serviceUrl.includes('/arcgis/rest/services/Hosted/'),
        false,
        `Dataset ${dataset.id} still references retired /arcgis/rest/services/Hosted/ path`
      );
      assert.equal(
        dataset.serviceUrl.includes('gis.westerncape.gov.za/server/rest/services'),
        false,
        `Dataset ${dataset.id} still references retired WCG /server/rest/services path`
      );
    }

    const wcgProviderPath = path.resolve(
      process.cwd(),
      'src/services/geospatialProviders/WesternCapeProvider.ts'
    );
    const wcgSource = fs.readFileSync(wcgProviderPath, 'utf8');
    assert.equal(
      wcgSource.includes('gis.westerncape.gov.za/server/rest/services'),
      false,
      'WesternCapeProvider.ts must not reference retired gis.westerncape.gov.za/server/rest/services'
    );
    assert.equal(
      wcgSource.includes('/arcgis/rest/services/Hosted/'),
      false,
      'WesternCapeProvider.ts must not reference retired /arcgis/rest/services/Hosted/'
    );
  });

  it('reclassifies the four non-spatial services6 datasets to geometryType table and migrates CoCT/WCG paths', () => {
    const expectedTables = [
      'cct-valuations-2022-2025',
      'cct-building-plans',
      'cct-service-requests',
      'cct-suburb-water-billing',
      'cct-air-quality-pm10',
      'cct-property-disposals'
    ];
    for (const id of expectedTables) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Expected curated dataset ${id} to exist`);
      assert.equal(ds.geometryType, 'table', `Dataset ${id} should be classified as table`);
    }

    const parking = getOpenDatasetById('cct-parking-zones');
    assert.ok(parking);
    assert.equal(
      parking.serviceUrl,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer'
    );
    assert.equal(parking.layerId, 6);

    const wcg = getOpenDatasetById('wcg-provincial-cadastre');
    assert.ok(wcg);
    assert.equal(
      wcg.serviceUrl,
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer'
    );
    assert.equal(wcg.layerId, 2);
  });

  it('omits spatial bbox params and retains null-geometry rows when geometryType is table', async () => {
    const tableDataset = getOpenDatasetById('cct-suburb-water-billing');
    assert.ok(tableDataset);
    let capturedUrl = '';

    await withMockFetch(
      async (input) => {
        capturedUrl = String(input);
        return new globalThis.Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', id: 1, geometry: null, properties: { SUBURB: 'SEA POINT', CONSUMPTION_KL: 4200 } },
              { type: 'Feature', id: 2, geometry: null, properties: { SUBURB: 'CLAREMONT', CONSUMPTION_KL: 5100 } }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(tableDataset, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8]
        });
        assert.equal(payload.recordCount, 2);
        assert.equal(payload.featureCollection.features.length, 2);
        assert.equal(payload.featureCollection.features[0].geometry, null);
        assert.equal(payload.featureCollection.features[0].properties?.SUBURB, 'SEA POINT');

        const decodedEndpoint = decodeURIComponent(capturedUrl.split('?url=')[1] ?? '');
        assert.equal(decodedEndpoint.includes('esriGeometryEnvelope'), false);
        assert.equal(decodedEndpoint.includes('spatialRel='), false);
      }
    );
  });

  it('filters Null-Island [0,0], out-of-bounds, and null-geometry features for spatial layers', async () => {
    const spatialDataset = getOpenDatasetById('cct-myciti-stations');
    assert.ok(spatialDataset);
    let capturedUrl = '';

    await withMockFetch(
      async (input) => {
        capturedUrl = String(input);
        return new globalThis.Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              { type: 'Feature', id: 1, geometry: { type: 'Point', coordinates: [0, 0] }, properties: { STOP_NAME: 'Null Island' } },
              { type: 'Feature', id: 2, geometry: { type: 'Point', coordinates: [-73.98, 40.75] }, properties: { STOP_NAME: 'Outside SA' } },
              { type: 'Feature', id: 3, geometry: null, properties: { STOP_NAME: 'Missing Geom' } },
              { type: 'Feature', id: 4, geometry: { type: 'Point', coordinates: [18.4241, -33.9249] }, properties: { STOP_NAME: 'Civic Centre' } }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(spatialDataset, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8]
        });
        assert.equal(payload.recordCount, 1);
        assert.equal(payload.featureCollection.features[0].properties?.STOP_NAME, 'Civic Centre');

        const decodedEndpoint = decodeURIComponent(capturedUrl.split('?url=')[1] ?? '');
        assert.equal(decodedEndpoint.includes('outSR=4326'), true);
        assert.equal(decodedEndpoint.includes('esriGeometryEnvelope'), true);
      }
    );
  });

  it('throws OpenDatasetQueryError on HTTP 503, HTTP 404, network error, and ArcGIS error payloads', async () => {
    const dataset = getOpenDatasetById('cct-health-facilities');
    assert.ok(dataset);

    await withMockFetch(
      async () => new globalThis.Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(dataset),
          (err: unknown) =>
            err instanceof OpenDatasetQueryError &&
            err.code === 'HTTP_ERROR' &&
            err.status === 503 &&
            err.datasetId === dataset.id
        );
      }
    );

    await withMockFetch(
      async () => new globalThis.Response('Not Found', { status: 404, statusText: 'Not Found' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(dataset),
          (err: unknown) =>
            err instanceof OpenDatasetQueryError &&
            err.code === 'HTTP_ERROR' &&
            err.status === 404
        );
      }
    );

    await withMockFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(dataset),
          (err: unknown) => err instanceof OpenDatasetQueryError && err.code === 'NETWORK_ERROR'
        );
      }
    );

    await withMockFetch(
      async () =>
        new globalThis.Response(
          JSON.stringify({ error: { code: 400, message: 'Invalid query', details: ['Bad where clause'] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(dataset),
          (err: unknown) =>
            err instanceof OpenDatasetQueryError &&
            err.code === 'ARCGIS_ERROR' &&
            err.arcgisCode === 400
        );
      }
    );
  });

  it('WesternCapeProvider.checkHealth probes /server2/rest/services?f=json and returns ready on HTTP 200', async () => {
    const provider = new WesternCapeProvider();
    let requestedUrl = '';

    await withMockFetch(
      async (input) => {
        requestedUrl = String(input);
        return new globalThis.Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        });
      },
      async () => {
        const health = await provider.checkHealth();
        assert.equal(health.status, 'ready');
        const decoded = decodeURIComponent(requestedUrl.split('?url=')[1] ?? '');
        assert.equal(decoded, 'https://gis.westerncape.gov.za/server2/rest/services?f=json');
      }
    );
  });

  it('every datasetId in STORY_CHAPTERS resolves to a curated dataset with a spatial geometryType', () => {
    assert.equal(STORY_CHAPTERS.length, 6);
    for (const chapter of STORY_CHAPTERS) {
      const dataset = getOpenDatasetById(chapter.datasetId);
      assert.ok(dataset, `Chapter "${chapter.id}" datasetId "${chapter.datasetId}" not found in CURATED_OPEN_DATASETS`);
      assert.notEqual(
        dataset.geometryType,
        'table',
        `Chapter "${chapter.id}" links to tabular dataset "${chapter.datasetId}" instead of a spatial layer`
      );
      assert.ok(
        ['point', 'line', 'polygon'].includes(dataset.geometryType),
        `Chapter "${chapter.id}" dataset "${chapter.datasetId}" has unexpected geometryType "${dataset.geometryType}"`
      );
    }
  });
});
