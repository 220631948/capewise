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
 *   - 2026-12-30: Added unit tests for tabular f=json delegation in queryOpenDatasetGeoJson, bounded live-layer cache, and on-demand resolveLiveOpenDatasetById.
 *   - 2026-12-29: Unified test coverage from PR #1752 and PR #1754.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CURATED_OPEN_DATASETS,
  MAX_LIVE_DATASET_CACHE_SIZE,
  clearLiveOpenDatasetsCache,
  getLiveOpenDatasets,
  getOpenDatasetById,
  queryOpenDatasetGeoJson,
  registerLiveOpenDatasets,
  resolveLiveOpenDatasetById,
  searchLiveArcGisHub,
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

  it('reclassifies non-spatial services6 datasets to geometryType table and migrates CoCT/WCG paths', () => {
    const expectedTables = [
      'cct-valuations-2022-2025',
      'cct-building-plans',
      'cct-service-requests',
      'cct-suburb-water-billing',
      'cct-air-quality-pm10',
      'cct-property-disposals',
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
    const valuations = getOpenDatasetById('cct-valuations-2022-2025');
    assert.ok(valuations);
    assert.equal(valuations.geometryType, 'table');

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
                properties: { OFFICIAL_SUBURB: 'KALK BAY', GV2025_VAL: 8250000 },
              },
              {
                type: 'Feature',
                id: 2,
                geometry: null,
                properties: { OFFICIAL_SUBURB: 'SEA POINT', GV2025_VAL: 6400000 },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
      async () => {
        const payload = await queryOpenDatasetGeoJson(valuations, {
          limit: 10,
          bbox: [18.3, -34.1, 18.6, -33.8],
        });
        assert.equal(payload.recordCount, 2);
        assert.equal(payload.featureCollection.features.length, 2);
        assert.equal(payload.featureCollection.features[0].geometry, null);
        assert.equal(
          payload.featureCollection.features[0].properties?.OFFICIAL_SUBURB,
          'KALK BAY',
        );
        const decodedUpstream = decodeURIComponent(capturedUrl.replace('/api/proxy?url=', ''));
        assert.equal(decodedUpstream.includes('f=geojson'), false);
        assert.equal(decodedUpstream.includes('f=json'), true);
        assert.equal(decodedUpstream.includes('returnGeometry=false'), true);
        assert.equal(decodedUpstream.includes('esriGeometryEnvelope'), false);
        assert.equal(decodedUpstream.includes('spatialRel='), false);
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
        const decodedUpstream = decodeURIComponent(capturedUrl.replace('/api/proxy?url=', ''));
        assert.equal(decodedUpstream.includes('outSR=4326'), true);
        assert.equal(decodedUpstream.includes('esriGeometryEnvelope'), true);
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

  it('caches live-discovered ArcGIS Hub datasets in a bounded registry accessible via getOpenDatasetById', async () => {
    clearLiveOpenDatasetsCache();
    try {
      await withMockFetch(
        async () =>
          new Response(
            JSON.stringify({
              services: [
                {
                  name: 'Urban_Forest_Canopy',
                  type: 'FeatureServer',
                  url: 'https://services1.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Urban_Forest_Canopy/FeatureServer',
                },
                {
                  name: 'Ignored_Map_Service',
                  type: 'MapServer',
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        async () => {
          const hits = await searchLiveArcGisHub('forest');
          assert.equal(hits.length, 1);
          assert.equal(hits[0].id, 'cct-live-urban-forest-canopy');

          const resolved = getOpenDatasetById('cct-live-urban-forest-canopy');
          assert.ok(resolved, 'Expected live-discovered dataset to be indexed by getOpenDatasetById');
          assert.equal(resolved.title, 'Urban Forest Canopy');
          assert.equal(resolved.sourcePortal, 'City of Cape Town ODP');
        },
      );

      // Verify bounded LRU eviction
      const overflowCount = MAX_LIVE_DATASET_CACHE_SIZE + 15;
      const syntheticItems = Array.from({ length: overflowCount }, (_, idx) => ({
        ...CURATED_OPEN_DATASETS[0],
        id: `cct-live-synthetic-${idx}`,
        title: `Synthetic Live ${idx}`,
      }));
      registerLiveOpenDatasets(syntheticItems);

      assert.equal(getLiveOpenDatasets().length, MAX_LIVE_DATASET_CACHE_SIZE);
      assert.equal(getOpenDatasetById('cct-live-synthetic-0'), undefined);
      assert.ok(getOpenDatasetById(`cct-live-synthetic-${overflowCount - 1}`));
    } finally {
      clearLiveOpenDatasetsCache();
    }
  });

  it('resolves uncached cct-live-* layer IDs on demand via /api/proxy without fetching for non-live IDs', async () => {
    clearLiveOpenDatasetsCache();
    try {
      let fetchCalls = 0;
      const mockFetch = (async (input: RequestInfo | URL) => {
        fetchCalls += 1;
        const url = String(input);
        assert.ok(url.startsWith('/api/proxy?url='), 'On-demand lookup must route through /api/proxy');
        return new Response(
          JSON.stringify({
            services: [
              {
                name: 'Coastal_Setback_Lines_2025',
                type: 'FeatureServer',
                url: 'https://services1.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Coastal_Setback_Lines_2025/FeatureServer',
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }) as typeof fetch;

      const missingNonLive = await resolveLiveOpenDatasetById('not-a-live-layer', {
        fetchFn: mockFetch,
      });
      assert.equal(missingNonLive, undefined);
      assert.equal(fetchCalls, 0, 'Non-live IDs must not trigger remote catalog fetches');

      const resolved = await resolveLiveOpenDatasetById('cct-live-coastal-setback-lines-2025', {
        fetchFn: mockFetch,
      });
      assert.ok(resolved);
      assert.equal(resolved.id, 'cct-live-coastal-setback-lines-2025');
      assert.equal(fetchCalls, 1);

      // Subsequent lookup hits the in-memory live cache without another fetch
      const cached = await resolveLiveOpenDatasetById('cct-live-coastal-setback-lines-2025', {
        fetchFn: mockFetch,
      });
      assert.equal(cached?.id, resolved.id);
      assert.equal(fetchCalls, 1);
    } finally {
      clearLiveOpenDatasetsCache();
    }
  });
});
