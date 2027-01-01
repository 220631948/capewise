/**
 * ============================================================
 * FILE: src/services/__tests__/openDataCatalogRepository.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying unified OpenDataCatalogRepository (curated + TTL-cached
 *   sessionStorage live ArcGIS Hub index) and end-to-end cct-live-* layer resolution
 *   across CityOfCapeTownProvider, OpenDataGeospatialProvider, and
 *   GeospatialProviderRegistry.resolveLayer.
 *
 * RESPONSIBILITIES:
 *   - Verify sessionStorage persistence and TTL expiry of live ArcGIS Hub index
 *   - Verify CityOfCapeTownProvider.fetchGeoJson resolves cct-live-* layers both
 *     immediately after discoverLayers search and on cold lookup
 *   - Verify OpenDataGeospatialProvider.getLayerMetadata resolves cct-live-* metadata
 *   - Verify GeospatialProviderRegistry.resolveLayer resolves cct-live-* layers
 *
 * ARCHITECTURE ROLE:
 *   Offline CI-safe unit test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/openDataCatalogRepository
 *   - @/services/openDataCatalogService
 *   - @/services/geospatialProviders/CityOfCapeTownProvider
 *   - @/services/geospatialProviders/GeospatialProviderRegistry
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for unified TTL-cached live catalog resolution.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  OpenDataCatalogRepository,
  type StorageLike,
} from '@/services/openDataCatalogRepository';
import {
  CURATED_OPEN_DATASETS,
  openDataCatalogRepository,
} from '@/services/openDataCatalogService';
import { CityOfCapeTownProvider } from '@/services/geospatialProviders/CityOfCapeTownProvider';
import { GeospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';

class MemoryStorage implements StorageLike {
  private readonly store = new Map<string, string>();
  getItem(key: string): string | null {
    return this.store.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.store.set(key, value);
  }
  removeItem(key: string): void {
    this.store.delete(key);
  }
}

const ORIGINAL_FETCH = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  openDataCatalogRepository.clearLiveCache();
});

const MOCK_ARCGIS_DIRECTORY = {
  services: [
    {
      name: 'Stormwater_Catchments',
      type: 'FeatureServer',
      url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Stormwater_Catchments/FeatureServer',
    },
    {
      name: 'Fire_Stations_CCT',
      type: 'FeatureServer',
      url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Fire_Stations_CCT/FeatureServer',
    },
    {
      name: 'Basemap_Tiles',
      type: 'MapServer',
    },
  ],
};

describe('OpenDataCatalogRepository — TTL-cached sessionStorage live index', () => {
  it('merges curated datasets with sessionStorage-persisted live index and expires entries after TTL', async () => {
    const storage = new MemoryStorage();
    let currentTime = 1_000_000;
    let directoryFetchCount = 0;

    const mockFetch = (async () => {
      directoryFetchCount += 1;
      return new Response(JSON.stringify(MOCK_ARCGIS_DIRECTORY), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }) as typeof fetch;

    const repo1 = new OpenDataCatalogRepository(CURATED_OPEN_DATASETS, {
      ttlMs: 60_000,
      storage,
      now: () => currentTime,
    });

    // Curated lookup works synchronously without network
    assert.ok(repo1.getDatasetById('cct-land-parcels'));
    assert.equal(directoryFetchCount, 0);

    // Search hydrates cache and persists to sessionStorage
    const hits = await repo1.searchLiveDatasets('stormwater', { fetchFn: mockFetch });
    assert.equal(hits.length, 1);
    assert.equal(hits[0].id, 'cct-live-stormwater-catchments');
    assert.equal(directoryFetchCount, 1);

    // Simulate page reload: fresh repository instance reads from sessionStorage within TTL
    const repo2 = new OpenDataCatalogRepository(CURATED_OPEN_DATASETS, {
      ttlMs: 60_000,
      storage,
      now: () => currentTime + 30_000,
    });
    const hydrated = repo2.getDatasetById('cct-live-fire-stations-cct');
    assert.ok(hydrated, 'Expected live dataset to hydrate from sessionStorage across reload');
    assert.equal(hydrated.geometryType, 'point');
    assert.equal(directoryFetchCount, 1, 'Must not re-fetch while TTL is still valid');

    // Advance past TTL: cache expires and cold resolve refreshes from ArcGIS Hub
    currentTime += 120_000;
    assert.equal(
      repo2.getDatasetById('cct-live-fire-stations-cct'),
      undefined,
      'Expired live cache must not return stale entries synchronously',
    );

    const refreshed = await repo2.resolveDatasetById('cct-live-fire-stations-cct', {
      fetchFn: mockFetch,
    });
    assert.ok(refreshed, 'Cold resolveDatasetById must refresh expired live catalog');
    assert.equal(directoryFetchCount, 2);
  });
});

describe('Live cct-live-* resolution across providers and GeospatialProviderRegistry', () => {
  it('resolves cct-live-* layers across discoverLayers, getLayerMetadata, resolveLayer, and fetchGeoJson both after search and on cold lookup', async () => {
    let directoryCalls = 0;
    let queryCalls = 0;

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = decodeURIComponent(String(input).replace('/api/proxy?url=', ''));
      if (url.includes('/arcgis/rest/services?f=json')) {
        directoryCalls += 1;
        return new Response(JSON.stringify(MOCK_ARCGIS_DIRECTORY), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/Fire_Stations_CCT/FeatureServer/0/query')) {
        queryCalls += 1;
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { NAME: 'Roeland Street Fire Station' },
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const cct = new CityOfCapeTownProvider();
    const registry = GeospatialProviderRegistry.getInstance();

    // 1. Warm path: discoverLayers populates unified live cache
    const discovered = await cct.discoverLayers('fire');
    const liveLayer = discovered.find(l => l.id === 'cct-live-fire-stations-cct');
    assert.ok(liveLayer, 'Expected discoverLayers to return cct-live-fire-stations-cct');
    assert.equal(directoryCalls, 1);

    const warmMeta = await cct.getLayerMetadata('cct-live-fire-stations-cct');
    assert.ok(warmMeta, 'getLayerMetadata must resolve live layer immediately after search');
    assert.equal(warmMeta.id, 'cct-live-fire-stations-cct');

    const warmResolved = await registry.resolveLayer('cct-live-fire-stations-cct');
    assert.ok(warmResolved, 'registry.resolveLayer must resolve live layer immediately after search');
    assert.equal(warmResolved.provider.id, 'cct-arcgis-provider');

    const warmFc = await cct.fetchGeoJson('cct-live-fire-stations-cct');
    assert.equal(warmFc.features.length, 1);
    assert.equal(warmFc.features[0].properties?.NAME, 'Roeland Street Fire Station');
    assert.equal(directoryCalls, 1, 'Warm lookups must hit TTL cache without extra directory calls');

    // 2. Cold path: clear live cache to simulate cold start / reload
    openDataCatalogRepository.clearLiveCache();

    const coldMeta = await cct.getLayerMetadata('cct-live-stormwater-catchments');
    assert.ok(coldMeta, 'getLayerMetadata must resolve cct-live-* on cold lookup');
    assert.equal(coldMeta.title, 'Stormwater Catchments');
    assert.equal(directoryCalls, 2);

    openDataCatalogRepository.clearLiveCache();

    const coldResolved = await registry.resolveLayer('cct-live-fire-stations-cct');
    assert.ok(coldResolved, 'registry.resolveLayer must resolve cct-live-* on cold lookup');
    assert.equal(coldResolved.layer.id, 'cct-live-fire-stations-cct');
    assert.equal(coldResolved.provider.id, 'cct-arcgis-provider');
    assert.equal(directoryCalls, 3);

    openDataCatalogRepository.clearLiveCache();

    const coldFc = await cct.fetchGeoJson('cct-live-fire-stations-cct');
    assert.equal(coldFc.features.length, 1);
    assert.equal(queryCalls, 2);
    assert.equal(directoryCalls, 4);
  });
});
