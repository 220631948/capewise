/**
 * ============================================================
 * FILE: src/services/geospatialProviders/CityOfCapeTownProvider.test.ts
 * PURPOSE:
 *   Unit tests for CityOfCapeTownProvider dynamic ArcGIS Hub discovery,
 *   bounded TTL descriptor cache, and proxy allowlist URL enforcement.
 *
 * RESPONSIBILITIES:
 *   - Verify live-discovered ArcGIS Hub layers resolve in getLayerMetadata
 *     and fetchGeoJson alongside curated OPEN_DATASETS_BY_ID entries.
 *   - Verify non-allowlisted URLs (arbitrary hosts, HTTP, embedded creds,
 *     non-443 ports) are rejected in discoverLayers and fetchGeoJson.
 *   - Verify bounded cache eviction (maxEntries) and TTL expiration.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite for src/services/geospatialProviders/CityOfCapeTownProvider.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ./CityOfCapeTownProvider.ts
 *   - ../../types/openData.ts
 *
 * DATA FLOW:
 *   Input: Stubbed searchLiveArcGisHub and queryOpenDatasetGeoJson callbacks
 *   Output: Assertions on discovered layers, metadata resolution, GeoJSON fetches, and allowlist rejections
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for bounded TTL Hub descriptor cache and allowlist validation.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CityOfCapeTownProvider,
  isAllowedCoctHubUrl,
} from './CityOfCapeTownProvider.ts';
import type { OpenDatasetItem, OpenDatasetFeaturePayload } from '../../types/openData.ts';

function makeHubHit(overrides: Partial<OpenDatasetItem> = {}): OpenDatasetItem {
  return {
    id: 'cct-live-stormwater-culverts',
    title: 'Stormwater Culverts',
    category: 'infrastructure',
    description: 'Live ArcGIS Hub stormwater culvert network.',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services/Stormwater_Culverts/FeatureServer',
    layerId: 0,
    geometryType: 'line',
    attribution: 'City of Cape Town — Live ArcGIS REST Directory',
    updateCycle: 'Dynamic',
    license: 'City of Cape Town Open Data Policy',
    color: '#0e98d9',
    recordCountEstimate: 'Dynamic remote feed',
    featured: false,
    tags: ['stormwater', 'live', 'cct', 'arcgis'],
    keyFields: ['OBJECTID', 'NAME'],
    sourcePortal: 'City of Cape Town ODP',
    ...overrides,
  };
}

function makePayload(dataset: OpenDatasetItem): OpenDatasetFeaturePayload {
  return {
    datasetId: dataset.id,
    datasetTitle: dataset.title,
    featureCollection: {
      type: 'FeatureCollection',
      features: [
        {
          type: 'Feature',
          id: '1',
          geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
          properties: { NAME: dataset.title },
        },
      ],
    },
    fetchedAt: '2026-12-28T00:00:00.000Z',
    recordCount: 1,
    geometryType: dataset.geometryType,
    color: dataset.color,
  };
}

describe('CityOfCapeTownProvider allowlist and bounded TTL Hub cache', () => {
  test('isAllowedCoctHubUrl accepts allowlisted HTTPS hosts and rejects untrusted URLs', () => {
    assert.equal(
      isAllowedCoctHubUrl('https://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services/Test/FeatureServer'),
      true,
    );
    assert.equal(
      isAllowedCoctHubUrl('https://esapqa.capetown.gov.za/arcgis/rest/services/Hosted/ODP_SPLIT_1/FeatureServer'),
      true,
    );
    assert.equal(
      isAllowedCoctHubUrl('https://opendata.arcgis.com/datasets/test'),
      true,
    );

    // Rejections: HTTP, untrusted domain, suffix spoof, credentials, non-standard port, IP
    assert.equal(isAllowedCoctHubUrl('http://services6.arcgis.com/test'), false);
    assert.equal(isAllowedCoctHubUrl('https://evil.example.com/FeatureServer'), false);
    assert.equal(isAllowedCoctHubUrl('https://services6.arcgis.com.evil.com/FeatureServer'), false);
    assert.equal(isAllowedCoctHubUrl('https://user:pass@services6.arcgis.com/FeatureServer'), false);
    assert.equal(isAllowedCoctHubUrl('https://services6.arcgis.com:8443/FeatureServer'), false);
    assert.equal(isAllowedCoctHubUrl('https://169.254.169.254/latest/meta-data/'), false);
    assert.equal(isAllowedCoctHubUrl(''), false);
  });

  test('live-discovered ArcGIS Hub layers resolve in both getLayerMetadata and fetchGeoJson', async () => {
    const liveHit = makeHubHit();
    let queriedDatasetId: string | null = null;

    const provider = new CityOfCapeTownProvider({
      searchHub: async () => [liveHit],
      queryGeoJson: async (dataset) => {
        queriedDatasetId = dataset.id;
        return makePayload(dataset);
      },
    });

    const discovered = await provider.discoverLayers('stormwater');
    assert.ok(discovered.some(l => l.id === liveHit.id), 'Live Hub hit must be returned by discoverLayers');
    assert.equal(provider.getDynamicCacheSize(), 1);

    const metadata = await provider.getLayerMetadata(liveHit.id);
    assert.ok(metadata, 'getLayerMetadata must resolve cached live Hub layer');
    assert.equal(metadata.id, liveHit.id);
    assert.equal(metadata.crs, 'EPSG:4326');
    assert.equal(metadata.provenance, 'live_external_layer');

    const fc = await provider.fetchGeoJson(liveHit.id, {
      bbox: [18.35, -34.02, 18.55, -33.85],
      limit: 25,
    });
    assert.equal(queriedDatasetId, liveHit.id);
    assert.equal(fc.type, 'FeatureCollection');
    assert.equal(fc.features.length, 1);
  });

  test('rejects non-allowlisted live Hub URLs during discoverLayers and never caches or fetches them', async () => {
    const validHit = makeHubHit({ id: 'cct-live-valid-parks' });
    const maliciousHit = makeHubHit({
      id: 'cct-live-untrusted-host',
      serviceUrl: 'https://untrusted.attacker.invalid/arcgis/rest/services/Evil/FeatureServer',
    });
    const httpHit = makeHubHit({
      id: 'cct-live-insecure-http',
      serviceUrl: 'http://services6.arcgis.com/nyYfO9SxHU2ChQd9/ArcGIS/rest/services/Plaintext/FeatureServer',
    });

    let fetchCount = 0;
    const provider = new CityOfCapeTownProvider({
      searchHub: async () => [validHit, maliciousHit, httpHit],
      queryGeoJson: async (dataset) => {
        fetchCount += 1;
        return makePayload(dataset);
      },
    });

    const discovered = await provider.discoverLayers('parks');
    assert.ok(discovered.some(l => l.id === validHit.id));
    assert.ok(!discovered.some(l => l.id === maliciousHit.id));
    assert.ok(!discovered.some(l => l.id === httpHit.id));
    assert.equal(provider.getDynamicCacheSize(), 1);

    assert.equal(await provider.getLayerMetadata(maliciousHit.id), null);
    await assert.rejects(
      () => provider.fetchGeoJson(maliciousHit.id),
      /not found in City of Cape Town catalog/i,
    );
    assert.equal(fetchCount, 0);
  });

  test('enforces bounded cache maxEntries and TTL expiration', async () => {
    let fakeNow = 1_000_000;
    const hit1 = makeHubHit({ id: 'cct-live-layer-1', title: 'Layer 1' });
    const hit2 = makeHubHit({ id: 'cct-live-layer-2', title: 'Layer 2' });
    const hit3 = makeHubHit({ id: 'cct-live-layer-3', title: 'Layer 3' });

    const provider = new CityOfCapeTownProvider({
      cacheMaxEntries: 2,
      cacheTtlMs: 5_000,
      now: () => fakeNow,
      searchHub: async () => [hit1, hit2, hit3],
      queryGeoJson: async (dataset) => makePayload(dataset),
    });

    await provider.discoverLayers('layer');
    assert.equal(provider.getDynamicCacheSize(), 2);
    // Oldest entry (hit1) was evicted due to maxEntries = 2
    assert.equal(await provider.getLayerMetadata(hit1.id), null);
    assert.ok(await provider.getLayerMetadata(hit2.id));
    assert.ok(await provider.getLayerMetadata(hit3.id));

    // Advance time past TTL
    fakeNow += 6_000;
    assert.equal(provider.getDynamicCacheSize(), 0);
    assert.equal(await provider.getLayerMetadata(hit2.id), null);
    await assert.rejects(
      () => provider.fetchGeoJson(hit3.id),
      /not found in City of Cape Town catalog/i,
    );
  });
});
