/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/rasterLayerRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests for the unified raster layer registry in
 *   src/pages/app/map/rasterLayerRegistry.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify mounting EarthEngine catalog layers via createRasterLayerFromCatalog
 *     and upsertRasterLayer
 *   - Verify syncing historicalYear Landsat composites alongside catalog layers
 *   - Verify visibility toggling, opacity clamping, and layer removal
 *   - Verify real MapLibre tile error surfacing via markRasterLayerError and
 *     LayerAttributionBar adaptation via toActiveInjectedLayer
 *
 * ARCHITECTURE ROLE:
 *   Offline node:test suite for MapPage unified raster registry state transitions.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../rasterLayerRegistry.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for unified raster layer registry.
 * ============================================================
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  HISTORICAL_RASTER_LAYER_ID,
  createRasterLayerFromCatalog,
  getRasterSourceId,
  markRasterLayerError,
  markRasterLayerLoaded,
  removeRasterLayer,
  syncHistoricalYearRasterLayer,
  toActiveInjectedLayer,
  toggleRasterLayerVisibility,
  updateRasterLayerOpacity,
  upsertRasterLayer,
  type ActiveRasterLayer,
} from '../rasterLayerRegistry.ts';
import type { DiscoveredGeospatialLayer } from '../../../../types/geospatialProvider.ts';

function makeCatalogLayer(id: string, title: string): DiscoveredGeospatialLayer {
  return {
    id,
    title,
    description: `${title} description`,
    providerId: 'earth-engine-provider',
    source: 'google_earth_engine',
    provenance: 'live_external_layer',
    category: 'environmental',
    geometryKind: 'raster',
    renderType: 'raster_tiles',
    isConfigured: true,
    tileUrlTemplate: `/api/earth-engine/tiles/${id}/{z}/{x}/{y}`,
    metadata: {
      id,
      title,
      description: `${title} description`,
      source: 'google_earth_engine',
      provenance: 'live_external_layer',
      attribution: 'ESA Copernicus via Open STAC',
      license: 'Copernicus Open Access',
      crs: 'EPSG:4326',
      geometryKind: 'raster',
      renderType: 'raster_tiles',
      spatialCoverage: 'Cape Town',
      defaultColor: '#22c55e',
      defaultOpacity: 0.75,
      tags: ['stac'],
    },
  };
}

test('unified raster registry mounts multiple EarthEngine overlays alongside historicalYear', () => {
  let layers: ActiveRasterLayer[] = [];

  const ndvi = createRasterLayerFromCatalog(makeCatalogLayer('sentinel2-ndvi', 'Sentinel-2 NDVI'));
  const dem = createRasterLayerFromCatalog(makeCatalogLayer('srtm-elevation', 'Copernicus DEM'));
  assert.ok(ndvi && dem);

  layers = upsertRasterLayer(layers, ndvi);
  layers = upsertRasterLayer(layers, dem);
  layers = syncHistoricalYearRasterLayer(layers, 2021);

  assert.equal(layers.length, 3);
  assert.deepEqual(
    layers.map((l) => l.id),
    ['sentinel2-ndvi', 'srtm-elevation', HISTORICAL_RASTER_LAYER_ID],
  );
  assert.equal(layers[2].tileUrlTemplate, '/api/earth-engine/tiles/2021/{z}/{x}/{y}');

  // Updating historicalYear updates the historical entry without disturbing catalog overlays
  layers = syncHistoricalYearRasterLayer(layers, 2024);
  assert.equal(layers.length, 3);
  assert.equal(layers[2].tileUrlTemplate, '/api/earth-engine/tiles/2024/{z}/{x}/{y}');

  // Clearing historicalYear removes only the historical entry
  layers = syncHistoricalYearRasterLayer(layers, null);
  assert.deepEqual(
    layers.map((l) => l.id),
    ['sentinel2-ndvi', 'srtm-elevation'],
  );
});

test('unified raster registry supports visibility toggle, clamped opacity, and removal', () => {
  const ndvi = createRasterLayerFromCatalog(makeCatalogLayer('sentinel2-ndvi', 'Sentinel-2 NDVI'))!;
  let layers = upsertRasterLayer([], ndvi);

  layers = toggleRasterLayerVisibility(layers, 'sentinel2-ndvi');
  assert.equal(layers[0].visible, false);

  layers = updateRasterLayerOpacity(layers, 'sentinel2-ndvi', 0.45);
  assert.equal(layers[0].opacity, 0.45);

  layers = updateRasterLayerOpacity(layers, 'sentinel2-ndvi', 5);
  assert.equal(layers[0].opacity, 1);

  layers = updateRasterLayerOpacity(layers, 'sentinel2-ndvi', -1);
  assert.equal(layers[0].opacity, 0.1);

  layers = removeRasterLayer(layers, 'sentinel2-ndvi');
  assert.equal(layers.length, 0);
});

test('markRasterLayerError surfaces real tile failures and adapts to LayerAttributionBar', () => {
  const ndvi = createRasterLayerFromCatalog(makeCatalogLayer('sentinel2-ndvi', 'Sentinel-2 NDVI'))!;
  let layers = upsertRasterLayer([], ndvi);

  layers = markRasterLayerLoaded(layers, getRasterSourceId('sentinel2-ndvi'));
  assert.equal(layers[0].loadStatus, 'active');

  layers = markRasterLayerError(
    layers,
    getRasterSourceId('sentinel2-ndvi'),
    'HTTP 502 from /api/earth-engine/tiles/sentinel2-ndvi/11/1128/1230',
  );
  assert.equal(layers[0].loadStatus, 'error');
  assert.match(layers[0].errorMessage ?? '', /502/);

  const adapted = toActiveInjectedLayer(layers[0]);
  assert.equal(adapted.layerKind, 'raster');
  assert.equal(adapted.loadStatus, 'error');
  assert.match(adapted.errorMessage ?? '', /502/);
});
