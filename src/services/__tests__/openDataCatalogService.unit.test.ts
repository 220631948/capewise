/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogService.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for openDataCatalogService & WesternCapeProvider:
 *   migrated CoCT/WCG catalog URLs, tabular null-geometry row retention,
 *   spatial Null-Island and bounds filtering, typed OpenDataQueryError
 *   propagation on upstream failures, WCG health probe, and SpatialStorySection
 *   chapter deep-link spatial invariants.
 *
 * RESPONSIBILITIES:
 *   - Guard against retired /arcgis/rest/services/Hosted/ and /server/rest/services URLs
 *   - Verify table datasets retain features with geometry: null and skip bbox
 *   - Verify spatial datasets drop null geometries, Null Island [0,0], and
 *     out-of-Western-Cape points while keeping valid Cape Town geometries
 *   - Verify OpenDataQueryError is thrown on HTTP errors, ArcGIS { error }
 *     bodies, non-FeatureCollection responses, and network errors
 *   - Verify WesternCapeProvider.checkHealth() probes /server2/rest/services and returns ready
 *   - Verify every STORY_CHAPTERS datasetId resolves to a spatial curated dataset
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:fs, node:path
 *   - @/services/openDataCatalogService
 *   - @/services/geospatialProviders/WesternCapeProvider
 *   - @/components/landing/SpatialStorySection
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Unified test coverage from PR #1752 and PR #1754.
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
  OpenDataQueryError,
} from '@/services/openDataCatalogService';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { STORY_CHAPTERS } from '@/components/landing/SpatialStorySection';

function withMockFetch(
  handler: (url: string) => Promise<Response>,
  fn: () => Promise<void>,
): Promise<void> {
  const prev = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request) => handler(String(input))) as typeof fetch;
  return fn().finally(() => {
    globalThis.fetch = prev;
  });
}

describe('openDataCatalogService & WesternCapeProvider catalog contracts', () => {
  it('contains no retired /arcgis/rest/services/Hosted/ or gis.westerncape.gov.za/server/rest/services URLs', () => {
    for (const dataset of CURATED_OPEN_DATASETS) {
      assert.equal(
        dataset.serviceUrl.includes('/arcgis/rest/services/Hosted/'),
        false,
        `Dataset ${dataset.id} still references retired /arcgis/rest/services/Hosted/ path`,
      );
      assert.equal(
        dataset.serviceUrl.includes('gis.westerncape.gov.za/server/rest/services'),
        false,
        `Dataset ${dataset.id} still references retired WCG /server/rest/services path`,
      );
    }

    const wcgProviderPath = path.resolve(
      process.cwd(),
      'src/services/geospatialProviders/WesternCapeProvider.ts',
    );
    const wcgSource = fs.readFileSync(wcgProviderPath, 'utf8');
    assert.equal(
      wcgSource.includes('gis.westerncape.gov.za/server/rest/services'),
      false,
      'WesternCapeProvider.ts must not reference retired gis.westerncape.gov.za/server/rest/services',
    );
    assert.equal(
      wcgSource.includes('/arcgis/rest/services/Hosted/'),
      false,
      'WesternCapeProvider.ts must not reference retired /arcgis/rest/services/Hosted/',
    );
  });

  it('reclassifies unjoinable services6 datasets to geometryType table, keeps suburb-joined datasets polygon, and migrates CoCT/WCG paths', () => {
    const expectedTables = [
      'cct-building-plans',
      'cct-service-requests',
      'cct-air-quality-pm10',
      'cct-property-disposals',
    ];
    for (const id of expectedTables) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Expected curated dataset ${id} to exist`);
      assert.equal(ds.geometryType, 'table', `Dataset ${id} should be classified as table`);
    }

    for (const id of ['cct-valuations-2022-2025', 'cct-suburb-water-billing']) {
      const ds = getOpenDatasetById(id);
      assert.ok(ds, `Expected curated dataset ${id} to exist`);
      assert.equal(ds.geometryType, 'polygon', `Suburb-joined dataset ${id} should be polygon`);
    }

    const parking = getOpenDatasetById('cct-parking-zones');
    assert.ok(parking);
    assert.equal(
      parking.serviceUrl,
      'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer',
    );
    assert.equal(parking.layerId, 6);

    const wcg = getOpenDatasetById('wcg-provincial-cadastre');
    assert.ok(wcg);
    assert.equal(
      wcg.serviceUrl,
      'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/SG_PlanningCadastre/MapServer',
    );
    assert.equal(wcg.layerId, 2);
  });

  it('retains null-geometry rows for tabular datasets and omits spatial bbox parameters', async () => {
    const buildingPlans = getOpenDatasetById('cct-building-plans');
    assert.ok(buildingPlans);
    assert.equal(buildingPlans.geometryType, 'table');

    let capturedUrl = '';
    await withMockFetch(
      async (url) => {
        capturedUrl = url;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: null,
                properties: { PLAN_TYPE: 'Residential', SUB_COUNCIL: 'Subcouncil 16' },
              },
              {
                type: 'Feature',
                id: 2,
                geometry: null,
                properties: { PLAN_TYPE: 'Commercial', SUB_COUNCIL: 'Subcouncil 15' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(buildingPlans, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8],
        });
        assert.equal(payload.recordCount, 2);
        assert.equal(payload.featureCollection.features.length, 2);
        assert.equal(payload.featureCollection.features[0].geometry, null);
        assert.equal(
          payload.featureCollection.features[0].properties?.PLAN_TYPE,
          'Residential',
        );
        assert.ok(capturedUrl.startsWith('/api/open-data/datasets/cct-building-plans/query?'));
        assert.equal(capturedUrl.includes('bbox='), false);
      },
    );
  });

  it('drops null geometries, Null Island [0,0], and out-of-extent points for spatial datasets', async () => {
    const myciti = getOpenDatasetById('cct-myciti-stations');
    assert.ok(myciti);
    assert.equal(myciti.geometryType, 'point');

    let capturedUrl = '';
    await withMockFetch(
      async (url) => {
        capturedUrl = url;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                geometry: null,
                properties: { STOP_NAME: 'Missing Geom' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [0, 0] },
                properties: { STOP_NAME: 'Null Island' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [28.0473, -26.2041] },
                properties: { STOP_NAME: 'Johannesburg (out of WC bounds)' },
              },
              {
                type: 'Feature',
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { STOP_NAME: 'Civic Centre' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(myciti, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8],
        });
        assert.equal(payload.recordCount, 1);
        assert.equal(
          payload.featureCollection.features[0].properties?.STOP_NAME,
          'Civic Centre',
        );
        assert.ok(capturedUrl.startsWith('/api/open-data/datasets/cct-myciti-stations/query?'));
        assert.equal(capturedUrl.includes('bbox='), true);
      },
    );
  });

  it('throws OpenDataQueryError with HTTP_ERROR on non-OK HTTP status', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () => new Response('Service Unavailable', { status: 503, statusText: 'Service Unavailable' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'HTTP_ERROR');
            assert.equal(err.status, 503);
            assert.equal(err.datasetId, 'cct-public-parks');
            return true;
          },
        );
      },
    );

    await withMockFetch(
      async () => new Response('Not Found', { status: 404, statusText: 'Not Found' }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'HTTP_ERROR');
            assert.equal(err.status, 404);
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with UPSTREAM_ERROR on ArcGIS JSON error payload', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () =>
        new Response(
          JSON.stringify({ error: { code: 400, message: 'Invalid layer ID', details: ['Bad where clause'] } }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'UPSTREAM_ERROR');
            assert.equal(err.status, 400);
            assert.equal(err.arcgisCode, 400);
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with INVALID_RESPONSE on malformed payloads', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () =>
        new Response(JSON.stringify({ unexpected: true }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'INVALID_RESPONSE');
            return true;
          },
        );
      },
    );
  });

  it('throws OpenDataQueryError with NETWORK_ERROR when fetch rejects', async () => {
    const parks = getOpenDatasetById('cct-public-parks');
    assert.ok(parks);

    await withMockFetch(
      async () => {
        throw new TypeError('Failed to fetch');
      },
      async () => {
        await assert.rejects(
          () => queryOpenDatasetGeoJson(parks),
          (err: unknown) => {
            assert.ok(err instanceof OpenDataQueryError);
            assert.equal(err.code, 'NETWORK_ERROR');
            return true;
          },
        );
      },
    );
  });

  it('WesternCapeProvider.checkHealth probes /server2/rest/services?f=json and returns ready on HTTP 200', async () => {
    const provider = new WesternCapeProvider();
    let requestedUrl = '';

    await withMockFetch(
      async (url) => {
        requestedUrl = url;
        return new Response(JSON.stringify({ currentVersion: 11.1, services: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
      async () => {
        const health = await provider.checkHealth();
        assert.equal(health.status, 'ready');
        const decoded = decodeURIComponent(requestedUrl.split('?url=')[1] ?? '');
        assert.equal(decoded, 'https://gis.westerncape.gov.za/server2/rest/services?f=json');
      },
    );
  });

  it('every datasetId in STORY_CHAPTERS resolves to a curated dataset with a spatial geometryType', () => {
    assert.equal(STORY_CHAPTERS.length, 6);
    for (const chapter of STORY_CHAPTERS) {
      const dataset = getOpenDatasetById(chapter.datasetId);
      assert.ok(
        dataset,
        `Chapter "${chapter.id}" datasetId "${chapter.datasetId}" not found in CURATED_OPEN_DATASETS`,
      );
      assert.notEqual(
        dataset.geometryType,
        'table',
        `Chapter "${chapter.id}" links to tabular dataset "${chapter.datasetId}" instead of a spatial layer`,
      );
      assert.ok(
        ['point', 'line', 'polygon'].includes(dataset.geometryType),
        `Chapter "${chapter.id}" dataset "${chapter.datasetId}" has unexpected geometryType "${dataset.geometryType}"`,
      );
    }
  });
});
