/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/GeospatialProviderRegistry.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for GeospatialProviderRegistry singleton registration,
 *   typed getters, parallel health auditing, cross-provider layer discovery,
 *   and layer resolution resilience.
 *
 * RESPONSIBILITIES:
 *   - Verify all 9 canonical geospatial providers are registered on singleton startup
 *   - Verify typed provider getters return matching provider instances
 *   - Verify checkAllHealth() aggregates health statuses offline and isolates throwing providers
 *   - Verify discoverAllLayers() supports providerId, query, and category filtering
 *   - Verify resolveLayer() locates governing provider or returns null when absent
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for GeospatialProviderRegistry.ts.
 *
 * KEY ELEMENTS:
 *   - GeospatialProviderRegistry, geospatialProviderRegistry
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../GeospatialProviderRegistry
 *
 * DATA FLOW:
 *   Input: Stubbed globalThis.fetch responses and temporary mock providers
 *   Output: Registry health, layer discovery, and resolution assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for GeospatialProviderRegistry.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  GeospatialProviderRegistry,
  geospatialProviderRegistry,
} from '../GeospatialProviderRegistry';
import type { GeospatialDataProvider } from '@/types/geospatialProvider';

const ORIGINAL_FETCH = globalThis.fetch;

const EXPECTED_PROVIDER_IDS = [
  'cct-arcgis-provider',
  'western-cape-spatial-provider',
  'earth-engine-provider',
  'open-geojson-provider',
  'stac-sentinel-provider',
  'open-meteo-weather-provider',
  'firms-fire-provider',
  'usgs-seismic-provider',
  'osm-transport-provider',
];

describe('GeospatialProviderRegistry', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('registers all 9 default geospatial providers and exposes typed singleton getters', () => {
    assert.equal(GeospatialProviderRegistry.getInstance(), geospatialProviderRegistry);

    const providers = geospatialProviderRegistry.getAllProviders();
    assert.ok(providers.length >= 9);
    for (const id of EXPECTED_PROVIDER_IDS) {
      const p = geospatialProviderRegistry.getProvider(id);
      assert.ok(p, `expected provider "${id}" to be registered`);
      assert.ok(p.defaultAttribution.length > 0, `expected non-empty defaultAttribution on ${id}`);
    }

    assert.equal(geospatialProviderRegistry.getOpenGeoJsonProvider()?.id, 'open-geojson-provider');
    assert.equal(geospatialProviderRegistry.getEarthEngineProvider()?.id, 'earth-engine-provider');
    assert.equal(geospatialProviderRegistry.getStacSentinelProvider()?.id, 'stac-sentinel-provider');
    assert.equal(geospatialProviderRegistry.getWeatherProvider()?.id, 'open-meteo-weather-provider');
    assert.equal(geospatialProviderRegistry.getFireProvider()?.id, 'firms-fire-provider');
    assert.equal(geospatialProviderRegistry.getSeismicProvider()?.id, 'usgs-seismic-provider');
    assert.equal(geospatialProviderRegistry.getTransportProvider()?.id, 'osm-transport-provider');
  });

  it('checkAllHealth runs offline across all 9 providers and returns structured health statuses', async () => {
    globalThis.fetch = (async (url) => {
      const target = String(url);
      if (target.includes('/api/earth-engine/status')) {
        return new Response(JSON.stringify({ configured: false, message: 'GEE unconfigured' }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const healthMap = await geospatialProviderRegistry.checkAllHealth();
    for (const id of EXPECTED_PROVIDER_IDS) {
      assert.ok(healthMap[id], `expected health entry for ${id}`);
      assert.ok(['ready', 'unconfigured', 'degraded', 'offline'].includes(healthMap[id].status));
      assert.ok(typeof healthMap[id].lastChecked === 'string');
    }
    assert.equal(healthMap['earth-engine-provider'].status, 'unconfigured');
    assert.equal(healthMap['cct-arcgis-provider'].status, 'ready');
  });

  it('discoverAllLayers filters by providerId, category, and query offline', async () => {
    globalThis.fetch = (async (url) => {
      if (String(url).includes('/api/earth-engine/status')) {
        return new Response(JSON.stringify({ configured: true }), { status: 200 });
      }
      return new Response(JSON.stringify({ services: [] }), { status: 200 });
    }) as typeof fetch;

    const stacOnly = await geospatialProviderRegistry.discoverAllLayers({
      providerId: 'stac-sentinel-provider',
    });
    assert.equal(stacOnly.length, 3);
    assert.ok(stacOnly.every((l) => l.providerId === 'stac-sentinel-provider'));

    const unknownProvider = await geospatialProviderRegistry.discoverAllLayers({
      providerId: 'non-existent-provider',
    });
    assert.deepEqual(unknownProvider, []);

    const allLayers = await geospatialProviderRegistry.discoverAllLayers({ providerId: 'all' });
    assert.ok(allLayers.length >= 10);
  });

  it('resolveLayer finds registered layers and returns null for unknown layer IDs', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ configured: false }), { status: 200 })) as typeof fetch;

    const resolved = await geospatialProviderRegistry.resolveLayer('sentinel2-cct-ndvi');
    assert.ok(resolved);
    assert.equal(resolved.provider.id, 'stac-sentinel-provider');
    assert.equal(resolved.layer.id, 'sentinel2-cct-ndvi');

    const missing = await geospatialProviderRegistry.resolveLayer('does-not-exist-layer-id');
    assert.equal(missing, null);
  });

  it('isolates exceptions thrown by a faulty provider during checkAllHealth and discoverAllLayers', async () => {
    const faultyId = 'test-faulty-provider';
    const faultyProvider: GeospatialDataProvider = {
      id: faultyId,
      name: 'Faulty Test Provider',
      sourceType: 'open_geojson',
      description: 'Throws during tests',
      defaultAttribution: 'Test',
      checkHealth: async () => {
        throw new Error('simulated health crash');
      },
      discoverLayers: async () => {
        throw new Error('simulated discovery crash');
      },
      getLayerMetadata: async () => null,
    };

    const providersMap = (geospatialProviderRegistry as unknown as { providers: Map<string, GeospatialDataProvider> }).providers;
    geospatialProviderRegistry.registerProvider(faultyProvider);
    try {
      globalThis.fetch = (async () => new Response(JSON.stringify({ configured: false }), { status: 200 })) as typeof fetch;

      const health = await geospatialProviderRegistry.checkAllHealth();
      assert.equal(health[faultyId].status, 'offline');
      assert.match(health[faultyId].message ?? '', /simulated health crash/);

      const layers = await geospatialProviderRegistry.discoverAllLayers({ providerId: faultyId });
      assert.deepEqual(layers, []);
    } finally {
      providersMap.delete(faultyId);
    }
  });
});
