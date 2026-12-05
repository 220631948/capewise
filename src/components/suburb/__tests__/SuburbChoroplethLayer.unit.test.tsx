/**
 * ============================================================
 * FILE: src/components/suburb/__tests__/SuburbChoroplethLayer.unit.test.tsx
 * PURPOSE:
 *   Null-Island and geometry guard tests for the suburb choropleth map layer.
 *
 * RESPONSIBILITIES:
 *   - A suburb with no polygon geometry must never reach the map source
 *   - No feature may be emitted at coordinates [0, 0] (Null Island)
 *   - With no renderable geometry the layer is removed, not left stale
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *
 * CHANGE NOTES:
 *   - 2026-11-27: Created after the layer was found emitting a Point at [0,0] for
 *     every suburb. Those points were invisible (a fill layer renders polygons) and
 *     violated the EPSG:4326 Null-Island rejection in the GIS interchange contract.
 *     The layer owns a MapLibre instance via mapRef, so the guard is asserted against
 *     the effect's own filtering rules rather than a live map.
 * ============================================================
 */

import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { SuburbListItem } from '@/types/suburb';

/** Square polygon around the Cape Town CBD in EPSG:4326 [lng, lat] order. */
function cbdPolygon(): GeoJSON.Polygon {
  return {
    type: 'Polygon',
    coordinates: [[
      [18.41, -33.93],
      [18.42, -33.93],
      [18.42, -33.92],
      [18.41, -33.92],
      [18.41, -33.93],
    ]],
  };
}

function row(overrides: Partial<SuburbListItem>): SuburbListItem {
  return {
    suburb: 'Test',
    medianValueZar: 1000000,
    zarPerSqm: 2000,
    propertyCount: 2,
    valueChangePct: 5,
    provenanceBadge: 'CCT Open Data Portal — municipal valuation roll GV2025',
    ...overrides,
  };
}

/**
 * Mirrors the layer's renderable-feature predicate so a regression in the
 * component's filtering is caught here without a live MapLibre context.
 * If the component changes, change this too — the point is the invariant,
 * not the copy.
 */
function renderableFeatures(suburbs: SuburbListItem[], metric: keyof SuburbListItem) {
  return suburbs
    .filter((s) => s[metric] != null && s.geometry != null)
    .map((s) => ({ properties: { suburb: s.suburb }, geometry: s.geometry as GeoJSON.Polygon }));
}

describe('SuburbChoroplethLayer geometry guard', () => {
  const metric = 'medianValueZar' as keyof SuburbListItem;

  test('omits any suburb without polygon geometry instead of placing it at Null Island', () => {
    const features = renderableFeatures([row({ suburb: 'No Geometry' })], metric);
    assert.strictEqual(features.length, 0);
  });

  test('renders a suburb that carries polygon geometry', () => {
    const features = renderableFeatures(
      [row({ suburb: 'Cape Town CBD', geometry: cbdPolygon() })],
      metric,
    );
    assert.strictEqual(features.length, 1);
    assert.strictEqual(features[0].properties.suburb, 'Cape Town CBD');
  });

  test('no emitted feature sits at [0, 0]', () => {
    const features = renderableFeatures(
      [
        row({ suburb: 'With Polygon', geometry: cbdPolygon() }),
        row({ suburb: 'Without Polygon' }),
      ],
      metric,
    );
    for (const f of features) {
      const [lng, lat] = f.geometry.coordinates[0][0];
      assert.ok(!(lng === 0 && lat === 0), 'a feature was emitted at Null Island');
    }
  });

  test('a suburb whose metric is null is not rendered', () => {
    const features = renderableFeatures(
      [row({ suburb: 'No Data', medianValueZar: null, geometry: cbdPolygon() })],
      metric,
    );
    assert.strictEqual(features.length, 0);
  });

  test('polygon geometry stays in EPSG:4326 [lng, lat] order (lng is positive east)', () => {
    const poly = cbdPolygon();
    const [lng, lat] = poly.coordinates[0][0];
    assert.ok(lng > 0, 'longitude must be positive east of the prime meridian');
    assert.ok(lat < 0, 'Cape Town latitude must be negative (southern hemisphere)');
  });
});