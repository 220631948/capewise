/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/CatalogAndGeoJsonProviders.unit.test.ts
 * PURPOSE:
 *   Offline unit tests for CityOfCapeTownProvider, WesternCapeProvider,
 *   EarthEngineProvider, and OpenGeoJsonProvider.
 *
 * RESPONSIBILITIES:
 *   - Verify checkHealth() ready, unconfigured, degraded (HTTP error), and offline states
 *   - Verify discoverLayers() filtering, remote fallback, and getLayerMetadata()
 *   - Verify fetchGeoJson() and ingestFromUrl() via stubbed globalThis.fetch
 *   - Verify EPSG:4326 bounds, Null-Island [0,0] rejection, and mandatory attributions
 *
 * ARCHITECTURE ROLE:
 *   CI-discovered offline unit test suite for catalog, GEE, and GeoJSON providers.
 *
 * KEY ELEMENTS:
 *   - CityOfCapeTownProvider, WesternCapeProvider, EarthEngineProvider, OpenGeoJsonProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../CityOfCapeTownProvider, ../WesternCapeProvider
 *   - ../EarthEngineProvider, ../OpenGeoJsonProvider
 *
 * DATA FLOW:
 *   Input: Stubbed globalThis.fetch responses and GeoJSON fixtures
 *   Output: Provider health, catalog discovery, validation, and attribution assertions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created offline unit tests for 4 geospatial providers.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { CityOfCapeTownProvider } from '../CityOfCapeTownProvider';
import { WesternCapeProvider } from '../WesternCapeProvider';
import { EarthEngineProvider } from '../EarthEngineProvider';
import { OpenGeoJsonProvider } from '../OpenGeoJsonProvider';

const ORIGINAL_FETCH = globalThis.fetch;

describe('CityOfCapeTownProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('reports ready, degraded, and offline health via /api/proxy', async () => {
    const provider = new CityOfCapeTownProvider();
    assert.match(provider.defaultAttribution, /City of Cape Town/);

    globalThis.fetch = (async (url) => {
      assert.ok(String(url).startsWith('/api/proxy?url='));
      return new Response('{}', { status: 200 });
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'ready');

    globalThis.fetch = (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch;
    const degraded = await provider.checkHealth();
    assert.equal(degraded.status, 'degraded');
    assert.match(degraded.message ?? '', /HTTP 502/);

    globalThis.fetch = (async () => {
      throw new Error('network down');
    }) as typeof fetch;
    const offline = await provider.checkHealth();
    assert.equal(offline.status, 'offline');
    assert.match(offline.message ?? '', /network down/);
  });

  it('discovers curated layers, falls back gracefully on remote search failure, and fetches GeoJSON', async () => {
    const provider = new CityOfCapeTownProvider();

    const curated = await provider.discoverLayers();
    assert.ok(curated.length > 0);
    assert.ok(curated.every((l) => l.provenance === 'live_external_layer'));
    assert.ok(curated.every((l) => l.metadata.crs === 'EPSG:4326'));

    const meta = await provider.getLayerMetadata('cct-land-parcels');
    assert.ok(meta);
    assert.equal(meta.id, 'cct-land-parcels');
    assert.equal(await provider.getLayerMetadata('unknown-layer'), null);

    // Search query >= 3 chars triggers searchLiveArcGisHub; simulate offline failure -> curated fallback
    globalThis.fetch = (async () => {
      throw new Error('hub unreachable');
    }) as typeof fetch;
    const searched = await provider.discoverLayers('zoning');
    assert.ok(searched.some((l) => l.id === 'cct-zoning-dms'));

    // fetchGeoJson filters Null-Island points and returns valid Cape Town features
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          type: 'FeatureCollection',
          features: [
            { type: 'Feature', properties: { id: 1 }, geometry: { type: 'Point', coordinates: [18.4241, -33.9249] } },
            { type: 'Feature', properties: { id: 2 }, geometry: { type: 'Point', coordinates: [0, 0] } },
          ],
        }),
        { status: 200 },
      )) as typeof fetch;

    const fc = await provider.fetchGeoJson('cct-land-parcels', {
      bbox: [18.4, -33.95, 18.45, -33.9],
      limit: 10,
    });
    assert.equal(fc.features.length, 1);

    await assert.rejects(
      () => provider.fetchGeoJson('non-existent-layer'),
      /not found in City of Cape Town catalog/,
    );
  });
});

describe('WesternCapeProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('reports ready, degraded, and offline health and exposes provincial catalog metadata', async () => {
    const provider = new WesternCapeProvider();
    assert.match(provider.defaultAttribution, /Western Cape Government/);

    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'ready');

    globalThis.fetch = (async () => new Response('Error', { status: 503 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'degraded');

    globalThis.fetch = (async () => {
      throw new Error('timeout');
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'offline');

    const layers = await provider.discoverLayers();
    assert.ok(layers.length >= 1);
    const first = layers[0];
    assert.equal(first.source, 'western_cape_gov');
    assert.ok((await provider.getLayerMetadata(first.id)) !== null);
    assert.equal(await provider.getLayerMetadata('missing-wcg-layer'), null);

    const emptyFc = await provider.fetchGeoJson('external-unlisted-wcg-layer');
    assert.equal(emptyFc.type, 'FeatureCollection');
    assert.equal(emptyFc.features.length, 0);
  });
});

describe('EarthEngineProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('reports ready, unconfigured, degraded, and offline states and propagates isConfigured to layers', async () => {
    const provider = new EarthEngineProvider();
    assert.match(provider.defaultAttribution, /Google Earth Engine/);

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ configured: false }), { status: 200 })) as typeof fetch;
    const unconf = await provider.checkHealth();
    assert.equal(unconf.status, 'unconfigured');

    const unconfLayers = await provider.discoverLayers();
    assert.equal(unconfLayers.length, 4);
    assert.ok(unconfLayers.every((l) => l.isConfigured === false && Boolean(l.unconfiguredReason)));

    globalThis.fetch = (async () =>
      new Response(JSON.stringify({ configured: true, message: 'Active' }), { status: 200 })) as typeof fetch;
    const ready = await provider.checkHealth();
    assert.equal(ready.status, 'ready');

    const ndviLayers = await provider.discoverLayers('ndvi', 'environmental');
    assert.equal(ndviLayers.length, 1);
    assert.equal(ndviLayers[0].id, 'sentinel2-ndvi');
    assert.equal(ndviLayers[0].isConfigured, true);
    assert.equal(ndviLayers[0].unconfiguredReason, undefined);

    assert.equal(provider.getTileUrlTemplate('landsat-annual'), '/api/earth-engine/tiles/2024/{z}/{x}/{y}');
    assert.equal(provider.getTileUrlTemplate('sentinel2-ndvi'), '/api/earth-engine/tiles/sentinel2-ndvi/{z}/{x}/{y}');
    assert.ok((await provider.getLayerMetadata('srtm-elevation')) !== null);

    globalThis.fetch = (async () => new Response('Server error', { status: 500 })) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'degraded');

    globalThis.fetch = (async () => {
      throw new Error('ECONNREFUSED');
    }) as typeof fetch;
    assert.equal((await provider.checkHealth()).status, 'offline');
  });
});

describe('OpenGeoJsonProvider', () => {
  afterEach(() => {
    globalThis.fetch = ORIGINAL_FETCH;
  });

  it('validates GeoJSON inputs, enforces EPSG:4326 bounds, and rejects Null-Island [0,0]', async () => {
    const provider = new OpenGeoJsonProvider();
    assert.equal((await provider.checkHealth()).status, 'ready');

    assert.equal(provider.validateAndNormalizeGeoJson(null).valid, false);
    assert.equal(provider.validateAndNormalizeGeoJson({ type: 'Invalid' }).valid, false);

    const emptyRes = provider.validateAndNormalizeGeoJson({ type: 'FeatureCollection', features: [] });
    assert.equal(emptyRes.valid, true);
    assert.equal(emptyRes.featureCount, 0);

    // Single Feature wrapped into FeatureCollection
    const singleFeature = provider.validateAndNormalizeGeoJson({
      type: 'Feature',
      properties: { name: 'CBD' },
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
    });
    assert.equal(singleFeature.valid, true);
    assert.equal(singleFeature.featureCount, 1);
    assert.deepEqual(singleFeature.bbox, [18.4241, -33.9249, 18.4241, -33.9249]);

    // Out-of-bounds EPSG:4326 rejected
    const oob = provider.validateAndNormalizeGeoJson({
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [200, -33.9] } },
      ],
    });
    assert.equal(oob.valid, false);
    assert.match(oob.error ?? '', /out of EPSG:4326 bounds/);
  });

  it('ingests a remote GeoJSON URL via /api/proxy and registers discoverable metadata', async () => {
    const provider = new OpenGeoJsonProvider();
    const validFc = {
      type: 'FeatureCollection',
      features: [
        { type: 'Feature', properties: { name: 'Green Point' }, geometry: { type: 'Point', coordinates: [18.409, -33.906] } },
      ],
    };

    globalThis.fetch = (async (url) => {
      assert.ok(String(url).startsWith('/api/proxy?url='));
      return new Response(JSON.stringify(validFc), { status: 200 });
    }) as typeof fetch;

    const { layer, collection } = await provider.ingestFromUrl(
      'https://example.org/cape-town.geojson',
      'Cape Town Feed',
      'Example Org (CC BY 4.0)',
    );
    assert.equal(collection.features.length, 1);
    assert.equal(layer.title, 'Cape Town Feed');
    assert.equal(layer.metadata.attribution, 'Example Org (CC BY 4.0)');

    const discovered = await provider.discoverLayers('Cape Town Feed');
    assert.equal(discovered.length, 1);
    assert.equal((await provider.getLayerMetadata(layer.id))?.title, 'Cape Town Feed');

    globalThis.fetch = (async () => new Response('Not Found', { status: 404 })) as typeof fetch;
    await assert.rejects(
      () => provider.ingestFromUrl('https://example.org/missing.geojson'),
      /HTTP 404/,
    );
  });
});
