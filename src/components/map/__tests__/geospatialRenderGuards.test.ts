/**
 * ============================================================
 * FILE: src/components/map/__tests__/geospatialRenderGuards.test.ts
 * PURPOSE:
 *   Unit tests verifying GeospatialRenderType and GeospatialLayerSource
 *   cloud-native contract extensions (pmtiles, geoparquet, cog, stac_catalog)
 *   and MapLibre layer rendering guards.
 *
 * RESPONSIBILITIES:
 *   - Assert full TypeScript compatibility for pmtiles, geoparquet, cog, and stac_catalog
 *     on both GeospatialRenderType and GeospatialLayerSource.
 *   - Verify evaluateMapLibreRenderGuard handles every renderType safely without
 *     crashing MapLibre when source URLs or slices are absent.
 *   - Verify direct COG without a pre-tiled tileUrlTemplate is cleanly guarded.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite for src/components/map/geospatialRenderGuards.ts
 *   and src/types/geospatialProvider.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../geospatialRenderGuards.ts
 *   - ../../../types/geospatialProvider.ts
 *
 * DATA FLOW:
 *   Input: Synthetic layer descriptors across all GeospatialRenderType variants
 *   Output: Assertions on MapLibreRenderDecision discriminated union outputs
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial unit tests for cloud-native provider contracts and MapLibre guards.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { FeatureCollection } from 'geojson';
import type {
  GeospatialLayerSource,
  GeospatialRenderType,
  DiscoveredGeospatialLayer,
} from '../../../types/geospatialProvider.ts';
import {
  evaluateMapLibreRenderGuard,
  isCloudNativeRenderType,
} from '../geospatialRenderGuards.ts';

const SAMPLE_FC: FeatureCollection = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      id: 'pt-1',
      geometry: { type: 'Point', coordinates: [18.4241, -33.9249] },
      properties: { name: 'Cape Town CBD' },
    },
  ],
};

describe('GeospatialRenderType, GeospatialLayerSource, and MapLibre render guards', () => {
  test('accepts pmtiles, geoparquet, cog, and stac_catalog on both contract unions', () => {
    const cloudNativeSources: GeospatialLayerSource[] = [
      'pmtiles',
      'geoparquet',
      'cog',
      'stac_catalog',
    ];
    const cloudNativeRenderTypes: GeospatialRenderType[] = [
      'pmtiles',
      'geoparquet',
      'cog',
      'stac_catalog',
    ];

    assert.equal(cloudNativeSources.length, 4);
    assert.equal(cloudNativeRenderTypes.length, 4);
    for (const rt of cloudNativeRenderTypes) {
      assert.equal(isCloudNativeRenderType(rt), true);
    }
    assert.equal(isCloudNativeRenderType('vector_geojson'), false);

    // Compile-time check for DiscoveredGeospatialLayer cloud-native fields
    const sampleLayer: DiscoveredGeospatialLayer = {
      id: 'stac-ct-sentinel',
      title: 'STAC Catalog Layer',
      description: 'Generic STAC catalog descriptor',
      providerId: 'stac-catalog-provider',
      source: 'stac_catalog',
      provenance: 'live_external_layer',
      category: 'imagery',
      geometryKind: 'raster',
      renderType: 'stac_catalog',
      stacCatalogUrl: 'https://earth-search.aws.element84.com/v1',
      stacCollectionId: 'sentinel-2-l2a',
      isConfigured: true,
      metadata: {
        id: 'stac-ct-sentinel',
        title: 'STAC Catalog Layer',
        description: 'Generic STAC catalog descriptor',
        source: 'stac_catalog',
        provenance: 'live_external_layer',
        attribution: 'Element84 Earth Search',
        license: 'CC-BY-4.0',
        crs: 'EPSG:4326',
        geometryKind: 'raster',
        renderType: 'stac_catalog',
        spatialCoverage: 'Western Cape',
        tags: ['stac', 'cog'],
      },
    };
    assert.equal(sampleLayer.renderType, 'stac_catalog');
  });

  test('guards pmtiles layers and normalizes pmtiles:// protocol', () => {
    const valid = evaluateMapLibreRenderGuard({
      id: 'cadastre-pmtiles',
      renderType: 'pmtiles',
      pmtilesUrl: 'https://tiles.example.org/capetown.pmtiles',
      sourceLayer: 'parcels',
    });
    assert.equal(valid.kind, 'vector');
    if (valid.kind === 'vector') {
      assert.equal(valid.url, 'pmtiles://https://tiles.example.org/capetown.pmtiles');
      assert.equal(valid.sourceLayer, 'parcels');
    }

    const missingLayer = evaluateMapLibreRenderGuard({
      id: 'cadastre-pmtiles-bad',
      renderType: 'pmtiles',
      pmtilesUrl: 'https://tiles.example.org/capetown.pmtiles',
    });
    assert.equal(missingLayer.kind, 'guarded');
    if (missingLayer.kind === 'guarded') {
      assert.equal(missingLayer.code, 'INVALID_PMTILES_SOURCE');
    }
  });

  test('guards geoparquet layers until a spatial GeoJSON slice is available', () => {
    const deferred = evaluateMapLibreRenderGuard({
      id: 'regional-parcels-gpq',
      renderType: 'geoparquet',
      geoparquetUrl: 'https://storage.example.org/parcels.parquet',
    });
    assert.equal(deferred.kind, 'guarded');
    if (deferred.kind === 'guarded') {
      assert.equal(deferred.code, 'DEFERRED_GEOPARQUET_SLICE');
    }

    const sliced = evaluateMapLibreRenderGuard({
      id: 'regional-parcels-gpq',
      renderType: 'geoparquet',
      data: SAMPLE_FC,
    });
    assert.equal(sliced.kind, 'geojson');
  });

  test('guards direct COG rendering when no pre-tiled tileUrlTemplate is supplied', () => {
    const directCog = evaluateMapLibreRenderGuard({
      id: 'raw-cog',
      renderType: 'cog',
      cogAssetUrl: 'https://example.org/scene.tif',
    });
    assert.equal(directCog.kind, 'guarded');
    if (directCog.kind === 'guarded') {
      assert.equal(directCog.code, 'COG_REPROJECTION_UNSUPPORTED');
    }

    const preTiledCog = evaluateMapLibreRenderGuard({
      id: 'tiled-cog',
      renderType: 'cog',
      tileUrlTemplate: 'https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/{z}/{x}/{y}@1x',
    });
    assert.equal(preTiledCog.kind, 'raster');
  });

  test('handles stac_catalog as raster tiles, footprint geojson, or catalog_only guard', () => {
    const catalogOnly = evaluateMapLibreRenderGuard({
      id: 'stac-root',
      renderType: 'stac_catalog',
      stacCatalogUrl: 'https://earth-search.aws.element84.com/v1',
    });
    assert.equal(catalogOnly.kind, 'guarded');
    if (catalogOnly.kind === 'guarded') {
      assert.equal(catalogOnly.code, 'STAC_CATALOG_ONLY');
    }

    const withFootprints = evaluateMapLibreRenderGuard({
      id: 'stac-footprints',
      renderType: 'stac_catalog',
      data: SAMPLE_FC,
    });
    assert.equal(withFootprints.kind, 'geojson');

    const withTiles = evaluateMapLibreRenderGuard({
      id: 'stac-tiles',
      renderType: 'stac_catalog',
      tileUrlTemplate: 'https://earth-search.aws.element84.com/tiles/{z}/{x}/{y}.png',
    });
    assert.equal(withTiles.kind, 'raster');
  });
});
