/**
 * ============================================================
 * FILE: src/services/geospatialProviders/__tests__/OpenDataGeospatialProvider.unit.test.ts
 * PURPOSE:
 *   Unit tests for the shared OpenDataGeospatialProvider base class and
 *   behavioral parity tests for CityOfCapeTownProvider and WesternCapeProvider.
 *
 * RESPONSIBILITIES:
 *   - Verify mapOpenDatasetToDiscoveredLayer defaults, overrides, and field definitions
 *   - Verify curated catalog loading by sourcePortal, discoverLayers filtering, and getLayerMetadata
 *   - Verify checkHealth() ready, degraded, and offline (Error and non-Error) responses and latencyMs
 *   - Verify CityOfCapeTownProvider and WesternCapeProvider preserve exact metadata, health messages,
 *     and missing-layer fetchGeoJson behaviors
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite executed by `npm run test:discover` and CI.
 *
 * KEY ELEMENTS:
 *   - TestOpenDataProvider concrete test subclass
 *   - Layer mapping default/override tests
 *   - Curated catalog filtering and metadata lookup tests
 *   - Health check status and latency tests
 *   - Subclass regression checks for CityOfCapeTownProvider and WesternCapeProvider
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geospatialProviders/OpenDataGeospatialProvider
 *   - @/services/geospatialProviders/CityOfCapeTownProvider
 *   - @/services/geospatialProviders/WesternCapeProvider
 *   - @/services/openDataCatalogService
 *   - @/types/openData
 *
 * DATA FLOW:
 *   Input: Synthetic OpenDatasetItem fixtures and mocked globalThis.fetch responses
 *   Output: Strict assertions on mapped layers, catalog queries, health payloads, and subclass contracts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added unit tests for live-discovered cct-live-* layer metadata, GeospatialProviderRegistry.resolveLayer, fetchGeoJson, and on-demand fallback.
 *   - Initial unit test suite for extracted OpenDataGeospatialProvider base class
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch and Date.now after each test
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection } from 'geojson';
import {
  OpenDataGeospatialProvider,
  type OpenDataGeospatialProviderConfig
} from '@/services/geospatialProviders/OpenDataGeospatialProvider';
import {
  CityOfCapeTownProvider,
  cityOfCapeTownProvider
} from '@/services/geospatialProviders/CityOfCapeTownProvider';
import { WesternCapeProvider } from '@/services/geospatialProviders/WesternCapeProvider';
import { geospatialProviderRegistry } from '@/services/geospatialProviders/GeospatialProviderRegistry';
import {
  CURATED_OPEN_DATASETS,
  clearLiveOpenDatasetsCache
} from '@/services/openDataCatalogService';
import type { OpenDatasetItem } from '@/types/openData';
import type { DiscoveredGeospatialLayer } from '@/types/geospatialProvider';

const ORIGINAL_FETCH = globalThis.fetch;
const ORIGINAL_DATE_NOW = Date.now;

afterEach(() => {
  globalThis.fetch = ORIGINAL_FETCH;
  Date.now = ORIGINAL_DATE_NOW;
  clearLiveOpenDatasetsCache();
});

class TestOpenDataProvider extends OpenDataGeospatialProvider<'cct_arcgis_hub'> {
  constructor(overrides: Partial<OpenDataGeospatialProviderConfig<'cct_arcgis_hub'>> = {}) {
    super({
      id: 'test-open-data-provider',
      name: 'Test Open Data Provider',
      sourceType: 'cct_arcgis_hub',
      description: 'Test provider description',
      defaultAttribution: 'Default Test Attribution',
      sourcePortal: 'City of Cape Town ODP',
      defaultLicense: 'Default Test License',
      spatialCoverage: 'Test Coverage Area',
      defaultOpacity: 0.75,
      health: {
        testUrl: 'https://example.test/arcgis/rest/services?f=json',
        degradedMessagePrefix: 'Test proxy returned HTTP',
        readyMessage: 'Test ArcGIS service online',
        offlineFallbackMessage: 'Test ArcGIS fallback offline message'
      },
      ...overrides
    });
  }

  public mapItem(item: OpenDatasetItem): DiscoveredGeospatialLayer {
    return this.mapOpenDatasetToDiscoveredLayer(item);
  }

  public loadFrom(datasets: readonly OpenDatasetItem[]): DiscoveredGeospatialLayer[] {
    return this.loadCuratedLayers(datasets);
  }

  public setCatalog(layers: DiscoveredGeospatialLayer[]): void {
    this.catalogLayers = layers;
  }

  async fetchGeoJson(): Promise<FeatureCollection> {
    return { type: 'FeatureCollection', features: [] };
  }
}

function createSampleDataset(overrides: Partial<OpenDatasetItem> = {}): OpenDatasetItem {
  return {
    id: 'sample-dataset-1',
    title: 'Sample Zoning Polygons',
    category: 'zoning',
    description: 'Statutory sample zoning boundaries',
    serviceUrl: 'https://example.test/arcgis/rest/services/Zoning/FeatureServer',
    layerId: 2,
    geometryType: 'polygon',
    attribution: 'Custom Dataset Attribution',
    updateCycle: 'Monthly',
    license: 'Custom Dataset License',
    color: '#0e98d9',
    recordCountEstimate: '12,000 features',
    featured: true,
    tags: ['zoning', 'municipal'],
    keyFields: ['ZONING_CODE', 'ERF_NO'],
    sourcePortal: 'City of Cape Town ODP',
    ...overrides
  };
}

describe('OpenDataGeospatialProvider — layer mapping', () => {
  it('maps OpenDatasetItem fields and preserves explicit attribution and license', () => {
    const provider = new TestOpenDataProvider();
    const item = createSampleDataset();

    const layer = provider.mapItem(item);

    assert.equal(layer.id, 'sample-dataset-1');
    assert.equal(layer.title, 'Sample Zoning Polygons');
    assert.equal(layer.description, 'Statutory sample zoning boundaries');
    assert.equal(layer.providerId, 'test-open-data-provider');
    assert.equal(layer.source, 'cct_arcgis_hub');
    assert.equal(layer.provenance, 'live_external_layer');
    assert.equal(layer.category, 'zoning');
    assert.equal(layer.geometryKind, 'polygon');
    assert.equal(layer.renderType, 'vector_geojson');
    assert.equal(
      layer.serviceUrl,
      'https://example.test/arcgis/rest/services/Zoning/FeatureServer/2'
    );
    assert.equal(layer.isConfigured, true);
    assert.equal(layer.featureCountEstimate, '12,000 features');
    assert.equal(layer.featured, true);

    assert.deepEqual(layer.metadata, {
      id: 'sample-dataset-1',
      title: 'Sample Zoning Polygons',
      description: 'Statutory sample zoning boundaries',
      source: 'cct_arcgis_hub',
      provenance: 'live_external_layer',
      attribution: 'Custom Dataset Attribution',
      license: 'Custom Dataset License',
      crs: 'EPSG:4326',
      geometryKind: 'polygon',
      renderType: 'vector_geojson',
      spatialCoverage: 'Test Coverage Area',
      updateFrequency: 'Monthly',
      defaultColor: '#0e98d9',
      defaultOpacity: 0.75,
      tags: ['zoning', 'municipal'],
      fieldDefinitions: [
        { name: 'ZONING_CODE', type: 'string', alias: 'ZONING_CODE' },
        { name: 'ERF_NO', type: 'string', alias: 'ERF_NO' }
      ]
    });
  });

  it('falls back to provider defaultAttribution and defaultLicense when dataset fields are empty', () => {
    const provider = new TestOpenDataProvider();
    const item = createSampleDataset({
      attribution: '',
      license: ''
    });

    const layer = provider.mapItem(item);

    assert.equal(layer.metadata.attribution, 'Default Test Attribution');
    assert.equal(layer.metadata.license, 'Default Test License');
  });
});

describe('OpenDataGeospatialProvider — curated catalog loading, discovery, and metadata', () => {
  it('filters datasets strictly by configured sourcePortal', () => {
    const provider = new TestOpenDataProvider({ sourcePortal: 'Western Cape Government' });
    const mixedDatasets: OpenDatasetItem[] = [
      createSampleDataset({ id: 'cct-1', sourcePortal: 'City of Cape Town ODP' }),
      createSampleDataset({ id: 'wcg-1', sourcePortal: 'Western Cape Government' }),
      createSampleDataset({ id: 'internal-1', sourcePortal: 'CapeWise Internal' })
    ];

    const loaded = provider.loadFrom(mixedDatasets);

    assert.deepEqual(
      loaded.map(l => l.id),
      ['wcg-1']
    );
  });

  it('filters catalog layers via discoverLayers and resolves metadata via getLayerMetadata', async () => {
    const provider = new TestOpenDataProvider();
    provider.setCatalog([
      provider.mapItem(
        createSampleDataset({
          id: 'layer-zoning',
          title: 'Zoning Base',
          category: 'zoning',
          tags: ['dms', 'land-use']
        })
      ),
      provider.mapItem(
        createSampleDataset({
          id: 'layer-cadastre',
          title: 'Erf Parcels',
          category: 'cadastre',
          tags: ['erf', 'boundary']
        })
      )
    ]);

    const byCategory = await provider.discoverLayers(undefined, 'cadastre');
    assert.deepEqual(
      byCategory.map(l => l.id),
      ['layer-cadastre']
    );

    const byTag = await provider.discoverLayers('DMS');
    assert.deepEqual(
      byTag.map(l => l.id),
      ['layer-zoning']
    );

    const metadata = await provider.getLayerMetadata('layer-cadastre');
    assert.ok(metadata !== null);
    assert.equal(metadata.id, 'layer-cadastre');
    assert.equal(metadata.title, 'Erf Parcels');

    const missing = await provider.getLayerMetadata('does-not-exist');
    assert.equal(missing, null);
  });
});

describe('OpenDataGeospatialProvider — checkHealth', () => {
  it('returns ready status, encoded proxy URL, and measured latencyMs on HTTP 200', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [1000, 1042];
    Date.now = () => timestamps.shift() ?? 1042;

    let requestedUrl = '';
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrl = String(input);
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(
      requestedUrl,
      `/api/proxy?url=${encodeURIComponent('https://example.test/arcgis/rest/services?f=json')}`
    );
    assert.equal(health.status, 'ready');
    assert.equal(health.message, 'Test ArcGIS service online');
    assert.equal(health.latencyMs, 42);
    assert.ok(!Number.isNaN(Date.parse(health.lastChecked)));
  });

  it('returns degraded status with HTTP status code on non-OK response', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [2000, 2085];
    Date.now = () => timestamps.shift() ?? 2085;

    globalThis.fetch = (async () => new Response('Unavailable', { status: 503 })) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.equal(health.message, 'Test proxy returned HTTP 503');
    assert.equal(health.latencyMs, 85);
    assert.ok(!Number.isNaN(Date.parse(health.lastChecked)));
  });

  it('returns offline status with Error message when fetch rejects with an Error', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [3000, 3120];
    Date.now = () => timestamps.shift() ?? 3120;

    globalThis.fetch = (async () => {
      throw new Error('ECONNRESET upstream');
    }) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(health.status, 'offline');
    assert.equal(health.message, 'ECONNRESET upstream');
    assert.equal(health.latencyMs, 120);
  });

  it('returns offline status with offlineFallbackMessage when fetch rejects with a non-Error value', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [4000, 4030];
    Date.now = () => timestamps.shift() ?? 4030;

    globalThis.fetch = (async () => {
      throw 'network down';
    }) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(health.status, 'offline');
    assert.equal(health.message, 'Test ArcGIS fallback offline message');
    assert.equal(health.latencyMs, 30);
  });

  it('returns degraded status when an ArcGIS endpoint responds with an HTTP 200 JSON error envelope', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [5000, 5055];
    Date.now = () => timestamps.shift() ?? 5055;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 500, message: 'Service not started' } }),
        { status: 200, headers: { 'content-type': 'application/json' } }
      )) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.match(health.message, /500/);
    assert.match(health.message, /Service not started/);
    assert.equal(health.latencyMs, 55);
  });

  it('returns degraded status when /api/proxy normalizes an ArcGIS HTTP 200 error to HTTP 502', async () => {
    const provider = new TestOpenDataProvider();
    const timestamps = [6000, 6040];
    Date.now = () => timestamps.shift() ?? 6040;

    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({ error: { code: 499, message: 'Token Required' } }),
        {
          status: 502,
          headers: {
            'content-type': 'application/json',
            'x-capewise-cache': 'BYPASS',
            'x-capewise-upstream-error-code': '499',
          },
        }
      )) as typeof fetch;

    const health = await provider.checkHealth();

    assert.equal(health.status, 'degraded');
    assert.equal(health.message, 'Test proxy returned HTTP 502');
    assert.equal(health.latencyMs, 40);
  });
});

describe('CityOfCapeTownProvider and WesternCapeProvider — subclass parity', () => {
  it('preserves inheritance, exports, curated layer defaults, and fetchGeoJson error behavior', async () => {
    const cct = new CityOfCapeTownProvider();
    const wcg = new WesternCapeProvider();

    assert.ok(cct instanceof OpenDataGeospatialProvider);
    assert.ok(cityOfCapeTownProvider instanceof CityOfCapeTownProvider);
    assert.ok(wcg instanceof OpenDataGeospatialProvider);

    const cctLayers = await cct.discoverLayers();
    const expectedCctCount = CURATED_OPEN_DATASETS.filter(
      d => d.sourcePortal === 'City of Cape Town ODP'
    ).length;
    assert.equal(cctLayers.length, expectedCctCount);
    assert.ok(cctLayers.length > 0);
    assert.equal(cctLayers[0].source, 'cct_arcgis_hub');
    assert.equal(cctLayers[0].metadata.defaultOpacity, 0.85);
    assert.equal(cctLayers[0].metadata.spatialCoverage, 'City of Cape Town Metropolitan Municipality');

    const wcgLayers = await wcg.discoverLayers();
    assert.ok(wcgLayers.length > 0);
    assert.equal(wcgLayers[0].source, 'western_cape_gov');
    assert.equal(wcgLayers[0].metadata.defaultOpacity, 0.8);
    assert.equal(wcgLayers[0].metadata.spatialCoverage, 'Western Cape Province, South Africa');

    await assert.rejects(
      () => cct.fetchGeoJson('nonexistent-cct-layer'),
      /Layer nonexistent-cct-layer not found in City of Cape Town catalog/
    );

    const wcgEmpty = await wcg.fetchGeoJson('nonexistent-wcg-layer');
    assert.deepEqual(wcgEmpty, { type: 'FeatureCollection', features: [] });
  });

  it('emits identical health messages for CityOfCapeTownProvider and WesternCapeProvider', async () => {
    const cct = new CityOfCapeTownProvider();
    const wcg = new WesternCapeProvider();

    globalThis.fetch = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    assert.equal(
      (await cct.checkHealth()).message,
      'City of Cape Town ArcGIS FeatureServer online and responsive'
    );
    assert.equal(
      (await wcg.checkHealth()).message,
      'Western Cape Spatial Data Warehouse responsive'
    );

    globalThis.fetch = (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch;
    assert.equal((await cct.checkHealth()).message, 'CoCT ArcGIS proxy returned HTTP 502');
    assert.equal((await wcg.checkHealth()).message, 'Western Cape GIS proxy returned HTTP 502');

    globalThis.fetch = (async () => {
      throw 'socket closed';
    }) as typeof fetch;
    assert.equal((await cct.checkHealth()).message, 'Failed to reach CoCT ArcGIS services');
    assert.equal((await wcg.checkHealth()).message, 'Unable to reach Western Cape GIS servers');
  });

  it('resolves live-discovered cct-live-* layers across getLayerMetadata, GeospatialProviderRegistry.resolveLayer, and fetchGeoJson', async () => {
    const cct = new CityOfCapeTownProvider();
    const liveServiceUrl =
      'https://services1.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Heritage_Overlay_Stations/FeatureServer';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      assert.ok(url.startsWith('/api/proxy?url='), 'All ArcGIS requests must route through /api/proxy');
      const decoded = decodeURIComponent(url.replace('/api/proxy?url=', ''));

      if (decoded.includes('/arcgis/rest/services?f=json')) {
        return new Response(
          JSON.stringify({
            services: [
              {
                name: 'Heritage_Overlay_Stations',
                type: 'FeatureServer',
                url: liveServiceUrl
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      if (decoded.startsWith(`${liveServiceUrl}/0/query`)) {
        assert.equal(decoded.includes('outSR=4326'), true);
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
                properties: { NAME: 'Castle of Good Hope' }
              },
              {
                type: 'Feature',
                id: 2,
                geometry: { type: 'Point', coordinates: [0, 0] },
                properties: { NAME: 'Null Island Noise' }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }

      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const discovered = await cct.discoverLayers('heritage');
    const liveLayer = discovered.find(l => l.id === 'cct-live-heritage-overlay-stations');
    assert.ok(liveLayer, 'Expected live-discovered layer from discoverLayers');

    const metadata = await cct.getLayerMetadata('cct-live-heritage-overlay-stations');
    assert.ok(metadata, 'getLayerMetadata must succeed for live-discovered layer');
    assert.equal(metadata.id, 'cct-live-heritage-overlay-stations');
    assert.equal(metadata.crs, 'EPSG:4326');
    assert.equal(metadata.provenance, 'live_external_layer');

    const resolved = await geospatialProviderRegistry.resolveLayer(
      'cct-live-heritage-overlay-stations'
    );
    assert.ok(resolved, 'GeospatialProviderRegistry.resolveLayer must find live-discovered layer');
    assert.equal(resolved.layer.id, 'cct-live-heritage-overlay-stations');
    assert.equal(resolved.provider.id, 'cct-arcgis-provider');

    const geoJson = await cct.fetchGeoJson('cct-live-heritage-overlay-stations', { limit: 50 });
    assert.equal(geoJson.features.length, 1, 'Null-Island [0,0] point must be filtered out');
    assert.equal(geoJson.features[0].properties?.NAME, 'Castle of Good Hope');
  });

  it('supports on-demand live catalog lookup when a cct-live-* layer is requested before discoverLayers', async () => {
    clearLiveOpenDatasetsCache();
    const cct = new CityOfCapeTownProvider();
    const liveServiceUrl =
      'https://services1.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Stormwater_Catchments/FeatureServer';

    globalThis.fetch = (async (input: string | URL | Request) => {
      const decoded = decodeURIComponent(String(input).replace('/api/proxy?url=', ''));
      if (decoded.includes('/arcgis/rest/services?f=json')) {
        return new Response(
          JSON.stringify({
            services: [
              {
                name: 'Stormwater_Catchments',
                type: 'FeatureServer',
                url: liveServiceUrl
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (decoded.startsWith(`${liveServiceUrl}/0/query`)) {
        return new Response(
          JSON.stringify({
            type: 'FeatureCollection',
            features: [
              {
                type: 'Feature',
                id: 1,
                geometry: {
                  type: 'Polygon',
                  coordinates: [
                    [
                      [18.41, -33.92],
                      [18.43, -33.92],
                      [18.43, -33.94],
                      [18.41, -33.94],
                      [18.41, -33.92]
                    ]
                  ]
                },
                properties: { NAME: 'Salt River Catchment' }
              }
            ]
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('Not Found', { status: 404 });
    }) as typeof fetch;

    const resolved = await geospatialProviderRegistry.resolveLayer(
      'cct-live-stormwater-catchments'
    );
    assert.ok(resolved, 'On-demand resolveLayer must find uncached cct-live-* layer');
    assert.equal(resolved.provider.id, 'cct-arcgis-provider');

    const metadata = await cct.getLayerMetadata('cct-live-stormwater-catchments');
    assert.ok(metadata);
    assert.equal(metadata.title, 'Stormwater Catchments');

    const geoJson = await cct.fetchGeoJson('cct-live-stormwater-catchments');
    assert.equal(geoJson.features.length, 1);
    assert.equal(geoJson.features[0].properties?.NAME, 'Salt River Catchment');
  });
});
