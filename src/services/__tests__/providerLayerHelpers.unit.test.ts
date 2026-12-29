/**
 * ============================================================
 * FILE: src/services/__tests__/providerLayerHelpers.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared geospatial provider layer filtering, metadata
 *   lookup, Open Data catalog mapping, and proxy health-check helpers in
 *   providerLayerHelpers.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify category filtering for undefined, 'all', and specific categories
 *   - Verify query matching across title, description, and tags with matchTags and trimQuery options
 *   - Verify findLayerMetadata hits and misses
 *   - Verify findDiscoveredLayerMetadata delegation to provider.discoverLayers()
 *   - Verify mapOpenDatasetToDiscoveredLayer field mapping, explicit overrides, and default fallbacks
 *   - Verify checkOpenDataProviderHealth proxy URL encoding, ready, degraded, and offline transitions
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite in src/services/__tests__/ guarding shared helper behavior
 *   consumed by all geospatial providers.
 *
 * KEY ELEMENTS:
 *   - filterDiscoveredLayers unit tests
 *   - findLayerMetadata unit tests
 *   - findDiscoveredLayerMetadata unit tests
 *   - mapOpenDatasetToDiscoveredLayer unit tests
 *   - checkOpenDataProviderHealth unit tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geospatialProviders/providerLayerHelpers
 *   - @/types/geospatialProvider
 *   - @/types/openData
 *
 * DATA FLOW:
 *   Input:
 *     Synthetic DiscoveredGeospatialLayer fixtures, OpenDatasetItem fixtures, stubbed providers, and mocked fetch responses
 *   Output:
 *     Assertions verifying exact filtering, metadata lookup, catalog mapping, and health-check semantics
 *
 * CHANGE NOTES:
 *   - Initial unit test suite for extracted provider layer helpers
 *   - Added unit tests for mapOpenDatasetToDiscoveredLayer and checkOpenDataProviderHealth
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  checkOpenDataProviderHealth,
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata,
  findLayerMetadata,
  mapOpenDatasetToDiscoveredLayer,
  type OpenDatasetLayerMappingConfig,
  type OpenDataProviderHealthConfig
} from '@/services/geospatialProviders/providerLayerHelpers';
import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata
} from '@/types/geospatialProvider';
import type { OpenDatasetItem } from '@/types/openData';

function createLayer(overrides: {
  id: string;
  title: string;
  description: string;
  category: string;
  tags: string[];
}): DiscoveredGeospatialLayer {
  const metadata: GeospatialLayerMetadata = {
    id: overrides.id,
    title: overrides.title,
    description: overrides.description,
    source: 'cct_arcgis_hub',
    provenance: 'live_external_layer',
    attribution: 'Test Attribution',
    license: 'CC BY 4.0',
    crs: 'EPSG:4326',
    geometryKind: 'polygon',
    renderType: 'vector_geojson',
    spatialCoverage: 'City of Cape Town',
    tags: overrides.tags
  };

  return {
    id: overrides.id,
    title: overrides.title,
    description: overrides.description,
    providerId: 'test-provider',
    source: 'cct_arcgis_hub',
    provenance: 'live_external_layer',
    category: overrides.category,
    geometryKind: 'polygon',
    renderType: 'vector_geojson',
    metadata,
    isConfigured: true
  };
}

const sampleLayers: DiscoveredGeospatialLayer[] = [
  createLayer({
    id: 'zoning-layer',
    title: 'Cape Town Zoning Scheme',
    description: 'Statutory municipal land use parcels',
    category: 'zoning',
    tags: ['dms', 'land-use', 'municipal']
  }),
  createLayer({
    id: 'sentinel-ndvi',
    title: 'Sentinel-2 NDVI Canopy',
    description: 'Satellite vegetation vigor index for fynbos',
    category: 'satellite',
    tags: ['ndvi', 'vegetation', 'copernicus']
  }),
  createLayer({
    id: 'transit-stops',
    title: 'MyCiTi Transit Stops',
    description: 'Bus rapid transit stations across the metro',
    category: 'transport',
    tags: ['myciti', 'mobility', 'bus']
  })
];

describe('filterDiscoveredLayers', () => {
  it('returns all layers when category is undefined or "all" and query is omitted', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers).map(l => l.id),
      ['zoning-layer', 'sentinel-ndvi', 'transit-stops']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, '', 'all').map(l => l.id),
      ['zoning-layer', 'sentinel-ndvi', 'transit-stops']
    );
  });

  it('filters by specific category', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, '', 'satellite').map(l => l.id),
      ['sentinel-ndvi']
    );
    assert.deepEqual(filterDiscoveredLayers(sampleLayers, '', 'nonexistent'), []);
  });

  it('matches query case-insensitively across title, description, and tags by default', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'ZONING').map(l => l.id),
      ['zoning-layer']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'fynbos').map(l => l.id),
      ['sentinel-ndvi']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'MOBILITY').map(l => l.id),
      ['transit-stops']
    );
  });

  it('trims query whitespace by default', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, '  copernicus  ').map(l => l.id),
      ['sentinel-ndvi']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, '   ').map(l => l.id),
      ['zoning-layer', 'sentinel-ndvi', 'transit-stops']
    );
  });

  it('skips tag matching when matchTags is false', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'copernicus', 'all', { matchTags: false }),
      []
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'Sentinel-2', 'all', { matchTags: false }).map(
        l => l.id
      ),
      ['sentinel-ndvi']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'fynbos', 'all', { matchTags: false }).map(l => l.id),
      ['sentinel-ndvi']
    );
  });

  it('preserves untrimmed query matching when trimQuery is false while treating whitespace-only as empty', () => {
    // Whitespace-only query does not filter out layers
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, '   ', 'all', { trimQuery: false }).map(l => l.id),
      ['zoning-layer', 'sentinel-ndvi', 'transit-stops']
    );

    // Padded query requires surrounding spaces in title/description/tags
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, ' copernicus ', 'all', { trimQuery: false }),
      []
    );

    // Substring with surrounding spaces present in title still matches
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, ' ndvi ', 'all', { trimQuery: false }).map(l => l.id),
      ['sentinel-ndvi']
    );
  });

  it('combines category and query filters', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'fynbos', 'satellite').map(l => l.id),
      ['sentinel-ndvi']
    );
    assert.deepEqual(filterDiscoveredLayers(sampleLayers, 'fynbos', 'zoning'), []);
  });

  it('respects both matchTags: false and trimQuery: false together', () => {
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, ' ndvi ', 'all', {
        matchTags: false,
        trimQuery: false
      }).map(l => l.id),
      ['sentinel-ndvi']
    );
    assert.deepEqual(
      filterDiscoveredLayers(sampleLayers, 'copernicus', 'all', {
        matchTags: false,
        trimQuery: false
      }),
      []
    );
  });
});

describe('findLayerMetadata', () => {
  it('returns metadata when layerId matches', () => {
    const metadata = findLayerMetadata(sampleLayers, 'sentinel-ndvi');
    assert.ok(metadata !== null);
    assert.equal(metadata.id, 'sentinel-ndvi');
    assert.equal(metadata.title, 'Sentinel-2 NDVI Canopy');
  });

  it('returns null when layerId is not found', () => {
    assert.equal(findLayerMetadata(sampleLayers, 'unknown-layer'), null);
    assert.equal(findLayerMetadata([], 'sentinel-ndvi'), null);
  });
});

describe('findDiscoveredLayerMetadata', () => {
  it('awaits provider.discoverLayers() with no arguments and returns matching metadata', async () => {
    let callCount = 0;
    let receivedArgs: unknown[] = [];

    const stubProvider: Pick<GeospatialDataProvider, 'discoverLayers'> = {
      async discoverLayers(...args: unknown[]) {
        callCount += 1;
        receivedArgs = args;
        return sampleLayers;
      }
    };

    const metadata = await findDiscoveredLayerMetadata(stubProvider, 'transit-stops');
    assert.equal(callCount, 1);
    assert.equal(receivedArgs.length, 0);
    assert.ok(metadata !== null);
    assert.equal(metadata.id, 'transit-stops');
    assert.equal(metadata.title, 'MyCiTi Transit Stops');
  });

  it('returns null when provider.discoverLayers() does not contain layerId', async () => {
    const stubProvider: Pick<GeospatialDataProvider, 'discoverLayers'> = {
      async discoverLayers() {
        return sampleLayers;
      }
    };

    const metadata = await findDiscoveredLayerMetadata(stubProvider, 'missing-layer');
    assert.equal(metadata, null);
  });
});

function createOpenDatasetItem(overrides: Partial<OpenDatasetItem> = {}): OpenDatasetItem {
  return {
    id: 'coct-zoning',
    title: 'City of Cape Town Zoning',
    category: 'zoning',
    description: 'Statutory DMS zoning polygons',
    serviceUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer',
    layerId: 0,
    geometryType: 'polygon',
    attribution: 'Dataset-Specific Attribution',
    updateCycle: 'Monthly',
    license: 'CC BY 4.0',
    color: '#0e98d9',
    recordCountEstimate: '500,000',
    featured: true,
    tags: ['zoning', 'dms', 'coct'],
    keyFields: ['ZONING_CODE', 'OVERLAY'],
    sourcePortal: 'City of Cape Town ODP',
    ...overrides
  };
}

const cctMappingConfig: OpenDatasetLayerMappingConfig = {
  providerId: 'cct-arcgis-provider',
  source: 'cct_arcgis_hub',
  defaultAttribution: 'City of Cape Town — Open Data Portal (Spatial Planning & Environment)',
  defaultLicense: 'City of Cape Town Open Data Policy',
  spatialCoverage: 'City of Cape Town Metropolitan Municipality',
  defaultOpacity: 0.85
};

describe('mapOpenDatasetToDiscoveredLayer', () => {
  it('maps OpenDatasetItem with explicit attribution and license overrides', () => {
    const item = createOpenDatasetItem();
    const discovered = mapOpenDatasetToDiscoveredLayer(item, cctMappingConfig);

    assert.equal(discovered.id, 'coct-zoning');
    assert.equal(discovered.title, 'City of Cape Town Zoning');
    assert.equal(discovered.description, 'Statutory DMS zoning polygons');
    assert.equal(discovered.providerId, 'cct-arcgis-provider');
    assert.equal(discovered.source, 'cct_arcgis_hub');
    assert.equal(discovered.provenance, 'live_external_layer');
    assert.equal(discovered.category, 'zoning');
    assert.equal(discovered.geometryKind, 'polygon');
    assert.equal(discovered.renderType, 'vector_geojson');
    assert.equal(
      discovered.serviceUrl,
      'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0'
    );
    assert.equal(discovered.isConfigured, true);
    assert.equal(discovered.featureCountEstimate, '500,000');
    assert.equal(discovered.featured, true);

    assert.deepEqual(discovered.metadata, {
      id: 'coct-zoning',
      title: 'City of Cape Town Zoning',
      description: 'Statutory DMS zoning polygons',
      source: 'cct_arcgis_hub',
      provenance: 'live_external_layer',
      attribution: 'Dataset-Specific Attribution',
      license: 'CC BY 4.0',
      crs: 'EPSG:4326',
      geometryKind: 'polygon',
      renderType: 'vector_geojson',
      spatialCoverage: 'City of Cape Town Metropolitan Municipality',
      updateFrequency: 'Monthly',
      defaultColor: '#0e98d9',
      defaultOpacity: 0.85,
      tags: ['zoning', 'dms', 'coct'],
      fieldDefinitions: [
        { name: 'ZONING_CODE', type: 'string', alias: 'ZONING_CODE' },
        { name: 'OVERLAY', type: 'string', alias: 'OVERLAY' }
      ]
    });
  });

  it('falls back to config defaultAttribution and defaultLicense when dataset values are empty', () => {
    const wcgConfig: OpenDatasetLayerMappingConfig = {
      providerId: 'western-cape-spatial-provider',
      source: 'western_cape_gov',
      defaultAttribution:
        'Western Cape Government — Department of Agriculture & Environmental Affairs',
      defaultLicense: 'Western Cape Open Data Policy',
      spatialCoverage: 'Western Cape Province, South Africa',
      defaultOpacity: 0.8
    };

    const item = createOpenDatasetItem({
      id: 'wcg-farms',
      serviceUrl: 'https://gis.westerncape.gov.za/server/rest/services/Farms/MapServer',
      layerId: 3,
      attribution: '',
      license: '',
      keyFields: [],
      featured: false,
      sourcePortal: 'Western Cape Government'
    });

    const discovered = mapOpenDatasetToDiscoveredLayer(item, wcgConfig);

    assert.equal(discovered.providerId, 'western-cape-spatial-provider');
    assert.equal(discovered.source, 'western_cape_gov');
    assert.equal(
      discovered.serviceUrl,
      'https://gis.westerncape.gov.za/server/rest/services/Farms/MapServer/3'
    );
    assert.equal(discovered.featured, false);
    assert.equal(discovered.metadata.attribution, wcgConfig.defaultAttribution);
    assert.equal(discovered.metadata.license, 'Western Cape Open Data Policy');
    assert.equal(discovered.metadata.spatialCoverage, 'Western Cape Province, South Africa');
    assert.equal(discovered.metadata.defaultOpacity, 0.8);
    assert.deepEqual(discovered.metadata.fieldDefinitions, []);
  });
});

describe('checkOpenDataProviderHealth', () => {
  const healthConfig: OpenDataProviderHealthConfig = {
    testUrl: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services?f=json',
    degradedMessagePrefix: 'CoCT ArcGIS proxy returned HTTP',
    readyMessage: 'City of Cape Town ArcGIS FeatureServer online and responsive',
    offlineFallbackMessage: 'Failed to reach CoCT ArcGIS services'
  };

  it('encodes testUrl through /api/proxy and returns ready status on OK response', async () => {
    const originalFetch = globalThis.fetch;
    let requestedUrl = '';
    globalThis.fetch = (async (input: string | URL | Request) => {
      requestedUrl = String(input);
      return new Response('{}', { status: 200 });
    }) as typeof fetch;

    try {
      const result = await checkOpenDataProviderHealth(healthConfig);
      assert.equal(
        requestedUrl,
        `/api/proxy?url=${encodeURIComponent(healthConfig.testUrl)}`
      );
      assert.equal(result.status, 'ready');
      assert.equal(result.message, healthConfig.readyMessage);
      assert.equal(typeof result.latencyMs, 'number');
      assert.ok((result.latencyMs ?? -1) >= 0);
      assert.ok(!Number.isNaN(Date.parse(result.lastChecked)));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns degraded status with HTTP status code on non-OK response', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => new Response('Bad Gateway', { status: 502 })) as typeof fetch;

    try {
      const result = await checkOpenDataProviderHealth(healthConfig);
      assert.equal(result.status, 'degraded');
      assert.equal(result.message, 'CoCT ArcGIS proxy returned HTTP 502');
      assert.equal(typeof result.latencyMs, 'number');
      assert.ok((result.latencyMs ?? -1) >= 0);
      assert.ok(!Number.isNaN(Date.parse(result.lastChecked)));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns offline status with Error message when fetch throws an Error', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw new Error('Upstream connection timed out');
    }) as typeof fetch;

    try {
      const result = await checkOpenDataProviderHealth(healthConfig);
      assert.equal(result.status, 'offline');
      assert.equal(result.message, 'Upstream connection timed out');
      assert.equal(typeof result.latencyMs, 'number');
      assert.ok((result.latencyMs ?? -1) >= 0);
      assert.ok(!Number.isNaN(Date.parse(result.lastChecked)));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('returns offline status with offlineFallbackMessage when fetch throws a non-Error value', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (async () => {
      throw 'socket hang up';
    }) as typeof fetch;

    try {
      const result = await checkOpenDataProviderHealth(healthConfig);
      assert.equal(result.status, 'offline');
      assert.equal(result.message, healthConfig.offlineFallbackMessage);
      assert.equal(typeof result.latencyMs, 'number');
      assert.ok((result.latencyMs ?? -1) >= 0);
      assert.ok(!Number.isNaN(Date.parse(result.lastChecked)));
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
