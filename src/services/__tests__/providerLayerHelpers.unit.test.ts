/**
 * ============================================================
 * FILE: src/services/__tests__/providerLayerHelpers.unit.test.ts
 * PURPOSE:
 *   Unit tests for shared geospatial provider layer filtering and
 *   metadata lookup helpers in providerLayerHelpers.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify category filtering for undefined, 'all', and specific categories
 *   - Verify query matching across title, description, and tags with matchTags and trimQuery options
 *   - Verify findLayerMetadata hits and misses
 *   - Verify findDiscoveredLayerMetadata delegation to provider.discoverLayers()
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite in src/services/__tests__/ guarding shared helper behavior
 *   consumed by all geospatial providers.
 *
 * KEY ELEMENTS:
 *   - filterDiscoveredLayers unit tests
 *   - findLayerMetadata unit tests
 *   - findDiscoveredLayerMetadata unit tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/geospatialProviders/providerLayerHelpers
 *   - @/types/geospatialProvider
 *
 * DATA FLOW:
 *   Input:
 *     Synthetic DiscoveredGeospatialLayer fixtures and stubbed providers
 *   Output:
 *     Assertions verifying exact filtering and metadata lookup semantics
 *
 * CHANGE NOTES:
 *   - Initial unit test suite for extracted provider layer helpers
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata,
  findLayerMetadata
} from '@/services/geospatialProviders/providerLayerHelpers';
import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata
} from '@/types/geospatialProvider';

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
    license: 'City-owned (CoCT Data Policy)',
    licenceDatasetId: 'DATA-019',
    commercialUse: 'permitted-with-attribution',
    redistributionAllowed: false,
    retrievedAt: '2026-01-01T00:00:00.000Z',
    effectiveFrom: null,
    effectiveTo: null,
    sourceRevision: 'test-fixture',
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
