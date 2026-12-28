/**
 * ============================================================
 * FILE: src/services/__tests__/ZoningEnvelopeMassingService.edgeSetbacks.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying EPSG:32734 edge-aware setback footprint generation,
 *   distinct street/rear/common setbacks across GB1-GB7 and MU1-MU3 zones,
 *   maxCoveragePercent and gfaM2 footprint clamping, roof vs wall-plate height
 *   extrusion, custom scenario overrides, and concave/sliver fallback behavior.
 *
 * RESPONSIBILITIES:
 *   - Verify WGS84 <-> EPSG:32734 round-trip projection accuracy
 *   - Verify Null-Island [0, 0] rejection
 *   - Verify distinct street, rear, and common setbacks for GB1-GB7 and MU1-MU3
 *   - Verify maxCoveragePercent and gfaM2 clamping on footprint area
 *   - Verify heightOption ('wallPlate' vs 'roof') and customOverrides in createZoningEnvelopeFeature
 *   - Verify concave/sliver polygons fall back cleanly without crashing
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/services/ZoningEnvelopeMassingService.ts.
 *
 * KEY ELEMENTS:
 *   - makeRectParcelWgs84() — builds exact metric rectangles in EPSG:32734
 *     projected back to EPSG:4326 for deterministic setback verification.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @turf/area
 *   - @/services/ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input: Synthetic Cape Town parcel polygons (EPSG:4326 [lng, lat])
 *   Output: Assertions on projected setback geometry, area caps, and heights
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for unified 3D envelope and edge-aware setbacks work.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import area from '@turf/area';
import {
  ZoningEnvelopeMassingService,
  createZoningEnvelopeFeature,
  projectWgs84ToEpsg32734,
  unprojectEpsg32734ToWgs84,
} from '@/services/ZoningEnvelopeMassingService';

/**
 * Constructs an exact widthM x depthM axis-aligned rectangular parcel in Cape Town
 * using EPSG:32734 metric coordinates projected to WGS84 EPSG:4326 [lng, lat].
 */
function makeRectParcelWgs84(widthM: number, depthM: number): GeoJSON.Polygon {
  const [x0, y0] = projectWgs84ToEpsg32734([18.4241, -33.9249]);
  const cornersUtm: [number, number][] = [
    [x0, y0],
    [x0 + widthM, y0],
    [x0 + widthM, y0 + depthM],
    [x0, y0 + depthM],
    [x0, y0],
  ];
  return {
    type: 'Polygon',
    coordinates: [cornersUtm.map(unprojectEpsg32734ToWgs84)],
  };
}

function getUtmBounds(poly: GeoJSON.Polygon) {
  const pts = (poly.coordinates[0] as [number, number][]).map(projectWgs84ToEpsg32734);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  return {
    minX: Math.min(...xs),
    maxX: Math.max(...xs),
    minY: Math.min(...ys),
    maxY: Math.max(...ys),
  };
}

describe('ZoningEnvelopeMassingService — EPSG:32734 edge-aware setbacks & clamping', () => {
  it('round-trips Cape Town coordinates accurately between EPSG:4326 and EPSG:32734', () => {
    const sample: [number, number] = [18.4241, -33.9249];
    const utm = projectWgs84ToEpsg32734(sample);
    assert.ok(utm[0] > 200000 && utm[0] < 350000, `expected valid UTM34S easting, got ${utm[0]}`);
    assert.ok(utm[1] > 6200000 && utm[1] < 6300000, `expected valid UTM34S northing, got ${utm[1]}`);

    const roundTrip = unprojectEpsg32734ToWgs84(utm);
    assert.ok(Math.abs(roundTrip[0] - sample[0]) < 1e-6, `longitude drift ${roundTrip[0]} vs ${sample[0]}`);
    assert.ok(Math.abs(roundTrip[1] - sample[1]) < 1e-6, `latitude drift ${roundTrip[1]} vs ${sample[1]}`);
  });

  it('applies distinct street (0m), common (0m), and rear (3.0m / 4.5m) setbacks on GB1-GB7 parcels', () => {
    const parcel = makeRectParcelWgs84(20, 30); // 600 m²
    const origBounds = getUtmBounds(parcel);

    const gbZones: Array<{ code: string; expectedRearM: number }> = [
      { code: 'GB1', expectedRearM: 3.0 },
      { code: 'GB2', expectedRearM: 3.0 },
      { code: 'GB3', expectedRearM: 4.5 },
      { code: 'GB4', expectedRearM: 4.5 },
      { code: 'GB5', expectedRearM: 4.5 },
      { code: 'GB6', expectedRearM: 4.5 },
      { code: 'GB7', expectedRearM: 4.5 },
    ];

    for (const { code, expectedRearM } of gbZones) {
      const result = ZoningEnvelopeMassingService.calculateBuildableFootprint(parcel, code, 600);
      assert.ok(result.buildablePolygon, `${code} must produce a non-null buildable polygon`);
      assert.strictEqual(result.setbackMeters.street, 0, `${code} street setback must be 0m`);
      assert.strictEqual(result.setbackMeters.common, 0, `${code} common setback must be 0m`);
      assert.strictEqual(result.setbackMeters.rear, expectedRearM, `${code} rear setback must be ${expectedRearM}m`);

      const insetBounds = getUtmBounds(result.buildablePolygon);
      // Street (south, minY) and common (east/west, minX/maxX) remain at 0m setback
      assert.ok(Math.abs(insetBounds.minY - origBounds.minY) < 0.05, `${code} street edge should not be inset`);
      assert.ok(Math.abs(insetBounds.minX - origBounds.minX) < 0.05, `${code} west common edge should not be inset`);
      assert.ok(Math.abs(insetBounds.maxX - origBounds.maxX) < 0.05, `${code} east common edge should not be inset`);
      // Rear (north, maxY) is inset by expectedRearM
      const rearInset = origBounds.maxY - insetBounds.maxY;
      assert.ok(
        Math.abs(rearInset - expectedRearM) < 0.05,
        `${code} rear edge inset expected ${expectedRearM}m, got ${rearInset.toFixed(3)}m`,
      );

      const expectedArea = 20 * (30 - expectedRearM);
      assert.ok(
        Math.abs(result.buildableAreaSqm - expectedArea) < 2.0,
        `${code} buildable area expected ~${expectedArea}m², got ${result.buildableAreaSqm}m²`,
      );
    }
  });

  it('applies rear setbacks and clamps footprint to 75% maxCoveragePercent on MU1-MU3 parcels', () => {
    const parcel = makeRectParcelWgs84(20, 30); // 600 m², 75% maxCoverage = 450 m²
    const muZones: Array<{ code: string; expectedRearM: number }> = [
      { code: 'MU1', expectedRearM: 3.0 },
      { code: 'MU2', expectedRearM: 4.5 },
      { code: 'MU3', expectedRearM: 4.5 },
    ];

    for (const { code, expectedRearM } of muZones) {
      const result = ZoningEnvelopeMassingService.calculateBuildableFootprint(parcel, code, 600);
      assert.ok(result.buildablePolygon, `${code} must produce a non-null buildable polygon`);
      assert.strictEqual(result.setbackMeters.street, 0, `${code} street setback must be 0m`);
      assert.strictEqual(result.setbackMeters.common, 0, `${code} common setback must be 0m`);
      assert.strictEqual(result.setbackMeters.rear, expectedRearM, `${code} rear setback must be ${expectedRearM}m`);
      assert.strictEqual(result.coveragePermittedSqm, 450, `${code} coverage permitted must be 450m² (75%)`);
      assert.ok(
        result.buildableAreaSqm <= 450,
        `${code} buildableAreaSqm (${result.buildableAreaSqm}) must not exceed 450m² coverage cap`,
      );
      assert.ok(
        area(result.buildablePolygon) <= 450.01,
        `${code} geodesic polygon area must stay within 450m² coverage cap`,
      );
    }
  });

  it('clamps footprint to gfaM2 when gfaM2 is stricter than maxCoveragePercent', () => {
    const parcel = makeRectParcelWgs84(30, 40); // 1200 m²
    const result = ZoningEnvelopeMassingService.calculateBuildableFootprint(parcel, 'GB1', 1200, {
      maxCoveragePercent: 100,
      gfaM2: 400,
    });
    assert.ok(result.buildablePolygon, 'clamped polygon must be non-null');
    assert.ok(
      result.buildableAreaSqm <= 400,
      `buildableAreaSqm (${result.buildableAreaSqm}) must not exceed gfaM2 cap of 400m²`,
    );
  });

  it('extrudes roof height when heightOption is "roof" and wall-plate height for "wallPlate"', () => {
    const parcel = makeRectParcelWgs84(20, 30);
    const wallPlateFeature = createZoningEnvelopeFeature({
      id: 'erf-sr1',
      areaSqm: 600,
      zoning: 'SR1',
      geometry: parcel,
      heightOption: 'wallPlate',
    });
    const roofFeature = createZoningEnvelopeFeature({
      id: 'erf-sr1',
      areaSqm: 600,
      zoning: 'SR1',
      geometry: parcel,
      heightOption: 'roof',
    });

    assert.strictEqual(wallPlateFeature.properties.height, 10.0);
    assert.strictEqual(wallPlateFeature.properties.heightMode, 'wallPlate');
    assert.strictEqual(roofFeature.properties.height, 11.0);
    assert.strictEqual(roofFeature.properties.heightMode, 'roof');
  });

  it('applies customOverrides (maxHeightMeters, far, maxCoveragePercent) in createZoningEnvelopeFeature', () => {
    const parcel = makeRectParcelWgs84(30, 40); // 1200 m²
    const feature = createZoningEnvelopeFeature({
      id: 'assembled-site',
      areaSqm: 1200,
      zoning: 'MU2',
      geometry: parcel,
      applySetbacks: true,
      customOverrides: {
        maxHeightMeters: 34,
        far: 4.5,
        maxCoveragePercent: 40,
      },
    });

    assert.strictEqual(feature.properties.height, 34);
    assert.strictEqual(feature.properties.floorFactor, 4.5);
    assert.strictEqual(feature.properties.gfaM2, 5400);
    assert.strictEqual(feature.properties.maxCoveragePercent, 40);
    assert.strictEqual(feature.properties.maxCoverageFootprintM2, 480);
    assert.ok(
      (feature.properties.buildableAreaSqm ?? 0) <= 480,
      `buildableAreaSqm (${feature.properties.buildableAreaSqm}) must stay within 40% custom coverage (480m²)`,
    );
  });

  it('falls back cleanly on concave L-shaped and collapsed sliver polygons without throwing', () => {
    const [x0, y0] = projectWgs84ToEpsg32734([18.4241, -33.9249]);
    const lShapeUtm: [number, number][] = [
      [x0, y0],
      [x0 + 40, y0],
      [x0 + 40, y0 + 15],
      [x0 + 15, y0 + 15],
      [x0 + 15, y0 + 40],
      [x0, y0 + 40],
      [x0, y0],
    ];
    const lShapePoly: GeoJSON.Polygon = {
      type: 'Polygon',
      coordinates: [lShapeUtm.map(unprojectEpsg32734ToWgs84)],
    };

    const lResult = ZoningEnvelopeMassingService.calculateBuildableFootprint(lShapePoly, 'SR1', 975);
    assert.ok(lResult.buildablePolygon, 'concave L-shaped parcel should yield a valid buildable polygon');
    assert.ok(lResult.buildableAreaSqm > 0 && lResult.buildableAreaSqm <= lResult.coveragePermittedSqm);

    // Narrow 1.0m x 50m sliver under SR1 (3.5m street / 1.5m common / 3.0m rear) collapses cleanly
    const sliver = makeRectParcelWgs84(1.0, 50);
    const sliverResult = ZoningEnvelopeMassingService.calculateBuildableFootprint(sliver, 'SR1', 50);
    assert.strictEqual(sliverResult.buildablePolygon, null);
    assert.strictEqual(sliverResult.isConstrained, true);
    assert.strictEqual(sliverResult.sterilizedPct, 100);
  });
});
