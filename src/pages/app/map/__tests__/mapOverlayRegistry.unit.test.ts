/**
 * ============================================================
 * FILE: src/pages/app/map/__tests__/mapOverlayRegistry.unit.test.ts
 * PURPOSE:
 *   Unit tests for synthetic mock planning and zoning GeoJSON overlays.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  zonationOverlayGeoJson,
  landUseOverlayGeoJson,
  heritageOverlayGeoJson,
  d3ZoningIntensityGeoJson,
  getD3ZoningIntensityGeoJson,
} from '../mapOverlayRegistry';

test('zonationOverlayGeoJson has valid Cape Town features and properties', () => {
  assert.equal(zonationOverlayGeoJson.type, 'FeatureCollection');
  assert.equal(zonationOverlayGeoJson.features.length, 3);

  for (const feature of zonationOverlayGeoJson.features) {
    assert.equal(feature.type, 'Feature');
    assert.equal(feature.geometry.type, 'Polygon');
    assert.ok(feature.properties.zone);
    assert.ok(feature.properties.color);
    assert.ok(feature.properties.label);

    // Validate EPSG:4326 Cape Town coordinates [lng, lat]
    for (const ring of feature.geometry.coordinates) {
      for (const [lng, lat] of ring) {
        assert.ok(lng >= 18.0 && lng <= 19.0, `Longitude ${lng} out of Cape Town bounds`);
        assert.ok(lat <= -33.0 && lat >= -35.0, `Latitude ${lat} out of Cape Town bounds`);
      }
    }
  }
});

test('landUseOverlayGeoJson and heritageOverlayGeoJson have valid geometry and coordinates', () => {
  assert.equal(landUseOverlayGeoJson.features.length, 2);
  assert.equal(heritageOverlayGeoJson.features.length, 1);

  const heritage = heritageOverlayGeoJson.features[0];
  assert.equal(heritage.id, 'heritage-1');
  assert.ok(heritage.properties.status.includes('Table Mountain'));

  for (const [lng, lat] of heritage.geometry.coordinates[0]) {
    assert.ok(lng >= 18.0 && lng <= 19.0);
    assert.ok(lat <= -33.0 && lat >= -35.0);
  }
});

test('getD3ZoningIntensityGeoJson generates 8 buffered density hub polygons', () => {
  const intensityData = getD3ZoningIntensityGeoJson();
  assert.equal(intensityData.type, 'FeatureCollection');
  assert.equal(intensityData.features.length, 8);

  for (const feature of intensityData.features) {
    assert.ok(feature.properties.name);
    assert.ok(typeof feature.properties.intensity === 'number');
    assert.ok(feature.properties.color.startsWith('rgb('));
    assert.equal(feature.properties.opacity, 0.55);
    assert.ok(feature.geometry.type === 'Polygon' || feature.geometry.type === 'MultiPolygon');
  }

  // Precomputed instance matches
  assert.equal(d3ZoningIntensityGeoJson.features.length, 8);
});
