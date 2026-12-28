/**
 * ============================================================
 * FILE: src/services/__tests__/massingStepbacksAndShadows.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for directional per-edge setbacks, multi-tier
 *   DMS podium/upper-storey stepbacks, deterministic Cape Town Southern
 *   Hemisphere solstice shadow polygons, and live MassingSimulator Zustand
 *   store synchronization.
 *
 * RESPONSIBILITIES:
 *   - Verify directional per-edge setback offsets alter only the classified
 *     street edge when streetSetback changes independently of commonSetback
 *   - Verify all GB2–GB7 and MU1–MU3 zones emit stacked podium + upper-storey
 *     stepback features with distinct baseHeight/height and smaller upper plate
 *   - Verify Cape Town (-33.92, 18.42) solar azimuth and altitude within 1°
 *     for June 21, Dec 21, March 20, and September 22, and shadow geometry
 *     bearing (S at 12:00, SW at 09:00, SE at 15:00) and length = H/tan(alt)
 *   - Verify Null-Island [0,0] and NaN coordinates throw SpatialThresholdFailure
 *     and SpatialBoundaryFailure
 *   - Verify MassingSimulator sliders, solstice presets, and Reset synchronize
 *     live with useMassingSimulationStore and update setback-constrained simGfa
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by npm run test:discover.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @turf/area, @turf/bbox, @turf/distance, @turf/helpers (modular only)
 *   - @/services/ZoningEnvelopeMassingService
 *   - @/services/SolarShadowService
 *   - @/store/massingSimulationStore
 *   - @/components/3d/MassingSimulator
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created test suite for 3D massing stepbacks and solstice shadows.
 * ============================================================
 */

import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import area from '@turf/area';
import bbox from '@turf/bbox';
import distance from '@turf/distance';
import { point } from '@turf/helpers';
import type { Polygon } from 'geojson';
import {
  calculateBuildableFootprint,
  createZoningEnvelopeFeatureCollection,
  SpatialBoundaryFailure,
  SpatialThresholdFailure,
} from '@/services/ZoningEnvelopeMassingService';
import {
  calculateSolarPosition,
  projectMassingShadows,
} from '@/services/SolarShadowService';
import { useMassingSimulationStore } from '@/store/massingSimulationStore';
import { MassingSimulator } from '@/components/3d/MassingSimulator';

// Helper: creates a rectangular Cape Town parcel polygon (widthM E-W x depthM N-S)
function makeCapeTownRectParcel(widthM: number, depthM: number, baseLng = 18.42, baseLat = -33.92): Polygon {
  const latRad = (baseLat * Math.PI) / 180;
  const dLng = widthM / (111320 * Math.cos(latRad));
  const dLat = depthM / 110540;
  return {
    type: 'Polygon',
    coordinates: [
      [
        [baseLng, baseLat], // SW corner (edge 0: S edge, length widthM)
        [baseLng + dLng, baseLat], // SE corner (edge 1: E edge, length depthM)
        [baseLng + dLng, baseLat + dLat], // NE corner (edge 2: N edge, length widthM)
        [baseLng, baseLat + dLat], // NW corner (edge 3: W edge, length depthM)
        [baseLng, baseLat],
      ],
    ],
  };
}

// Helper: JSDOM mount harness matching repo unit-test convention
async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    mount: (element: React.ReactElement) => Promise<void>;
  }) => Promise<void> | void
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map?view=3d',
  });

  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevHTMLElement = globalThis.HTMLElement;
  const prevAct = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as Record<string, unknown>).window = dom.window;
  (globalThis as Record<string, unknown>).document = dom.window.document;
  (globalThis as Record<string, unknown>).HTMLElement = dom.window.HTMLElement;
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
  };

  try {
    await fn({ dom, container, mount });
  } finally {
    await act(async () => {
      root.unmount();
    });
    (globalThis as Record<string, unknown>).window = prevWindow;
    (globalThis as Record<string, unknown>).document = prevDocument;
    (globalThis as Record<string, unknown>).HTMLElement = prevHTMLElement;
    (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevAct;
    dom.window.close();
  }
}

describe('Directional per-edge setback calculation', () => {
  it('alters only the classified street edge when streetSetback changes independently of commonSetback', () => {
    // 30m E-W (south/north edges) x 40m N-S (east/west edges); south edge (index 0) is street
    const parcel = makeCapeTownRectParcel(30, 40);
    const origBox = bbox(parcel); // [minLng, minLat, maxLng, maxLat]

    const resA = calculateBuildableFootprint(parcel, 'SR1', 1200, {
      streetSetbackM: 2.0,
      commonSetbackM: 1.5,
      rearSetbackM: 3.0,
      streetEdgeIndex: 0,
    });
    const resB = calculateBuildableFootprint(parcel, 'SR1', 1200, {
      streetSetbackM: 8.0,
      commonSetbackM: 1.5,
      rearSetbackM: 3.0,
      streetEdgeIndex: 0,
    });

    assert.ok(resA.buildablePolygon, 'resA must yield a buildable polygon');
    assert.ok(resB.buildablePolygon, 'resB must yield a buildable polygon');

    const boxA = bbox(resA.buildablePolygon);
    const boxB = bbox(resB.buildablePolygon);

    // Street edge is minLat (south edge, index 0): minLat must move north by ~6m in resB
    assert.ok(boxB[1] > boxA[1], 'increasing streetSetback must move street edge inward');
    const streetShiftMeters = distance(point([origBox[0], boxA[1]]), point([origBox[0], boxB[1]]), {
      units: 'kilometers',
    }) * 1000;
    assert.ok(
      Math.abs(streetShiftMeters - 6.0) < 0.35,
      `street edge shift should be ~6.0m, got ${streetShiftMeters.toFixed(2)}m`
    );

    // Common west (minLng), common east (maxLng), and rear north (maxLat) must stay unchanged
    assert.ok(Math.abs(boxA[0] - boxB[0]) < 1e-7, 'west common boundary must not move when only streetSetback changes');
    assert.ok(Math.abs(boxA[2] - boxB[2]) < 1e-7, 'east common boundary must not move when only streetSetback changes');
    assert.ok(Math.abs(boxA[3] - boxB[3]) < 1e-7, 'north rear boundary must not move when only streetSetback changes');
  });

  it('supports user-selectable streetEdgeIndex to rotate which edge receives the street setback', () => {
    const parcel = makeCapeTownRectParcel(30, 30);
    const resSouthStreet = calculateBuildableFootprint(parcel, 'SR1', 900, {
      streetSetbackM: 6.0,
      commonSetbackM: 1.0,
      rearSetbackM: 1.0,
      streetEdgeIndex: 0, // South edge
    });
    const resEastStreet = calculateBuildableFootprint(parcel, 'SR1', 900, {
      streetSetbackM: 6.0,
      commonSetbackM: 1.0,
      rearSetbackM: 1.0,
      streetEdgeIndex: 1, // East edge
    });

    assert.ok(resSouthStreet.buildablePolygon);
    assert.ok(resEastStreet.buildablePolygon);

    const boxSouth = bbox(resSouthStreet.buildablePolygon);
    const boxEast = bbox(resEastStreet.buildablePolygon);

    // East street setback pulls maxLng inward more than south street setback
    assert.ok(boxEast[2] < boxSouth[2], 'rotating streetEdgeIndex to east edge must inset maxLng');
    // South street setback pulls minLat inward more than east street setback
    assert.ok(boxSouth[1] > boxEast[1], 'south streetEdgeIndex must inset minLat more than east');
  });

  it('handles concave L-shaped parcels cleanly without throwing', () => {
    const lParcel: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.42, -33.92],
          [18.4205, -33.92],
          [18.4205, -33.91975],
          [18.42025, -33.91975],
          [18.42025, -33.9195],
          [18.42, -33.9195],
          [18.42, -33.92],
        ],
      ],
    };
    const res = calculateBuildableFootprint(lParcel, 'SR1', 1500, {
      streetSetbackM: 4.0,
      commonSetbackM: 2.0,
      rearSetbackM: 3.0,
    });
    assert.ok(res.buildablePolygon, 'concave parcel must produce a valid buildable polygon');
    assert.ok(res.buildableAreaSqm > 0 && res.buildableAreaSqm < area(lParcel));
  });
});

describe('Multi-tier DMS podium and upper-storey stepbacks', () => {
  const STEPBACK_ZONES = ['GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7', 'MU1', 'MU2', 'MU3'] as const;

  for (const zone of STEPBACK_ZONES) {
    it(`emits distinct podium and smaller upper-storey tiers for ${zone}`, () => {
      const parcel = makeCapeTownRectParcel(30, 40);
      const fc = createZoningEnvelopeFeatureCollection({
        id: `erf-${zone}`,
        erfNumber: '2025',
        areaSqm: 1200,
        zoning: zone,
        geometry: parcel,
      });

      assert.strictEqual(fc.type, 'FeatureCollection');
      assert.strictEqual(fc.features.length, 2, `${zone} must emit 2 stacked tiers`);

      const [podium, upper] = fc.features;
      assert.strictEqual(podium.properties.tier, 'podium');
      assert.strictEqual(upper.properties.tier, 'upper');
      assert.strictEqual(podium.properties.baseHeight, 0);
      assert.ok(podium.properties.height > 0);
      assert.strictEqual(upper.properties.baseHeight, podium.properties.height);
      assert.ok(
        upper.properties.height > upper.properties.baseHeight,
        `${zone} upper tier height (${upper.properties.height}m) must exceed podium (${podium.properties.height}m)`
      );

      const podiumArea = area(podium.geometry);
      const upperArea = area(upper.geometry);
      assert.ok(
        upperArea < podiumArea,
        `${zone} upper-storey footprint (${upperArea.toFixed(1)}m²) must be strictly smaller than podium (${podiumArea.toFixed(1)}m²)`
      );
    });
  }

  it('emits a single tier for SR1 parcels without stepback thresholds', () => {
    const parcel = makeCapeTownRectParcel(20, 25);
    const fc = createZoningEnvelopeFeatureCollection({
      id: 'erf-sr1',
      areaSqm: 500,
      zoning: 'SR1',
      geometry: parcel,
    });
    assert.strictEqual(fc.features.length, 1);
    assert.strictEqual(fc.features[0].properties.baseHeight, 0);
    assert.strictEqual(fc.features[0].properties.height, 10);
  });

  it('rejects Null-Island [0,0] with SpatialThresholdFailure and NaN with SpatialBoundaryFailure', () => {
    assert.throws(
      () =>
        createZoningEnvelopeFeatureCollection({
          id: 'bad-null-island',
          zoning: 'GB5',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [0, 0],
                [0.001, 0],
                [0.001, 0.001],
                [0, 0.001],
                [0, 0],
              ],
            ],
          },
        }),
      SpatialThresholdFailure
    );

    assert.throws(
      () =>
        createZoningEnvelopeFeatureCollection({
          id: 'bad-nan',
          zoning: 'GB5',
          geometry: {
            type: 'Polygon',
            coordinates: [
              [
                [NaN, -33.92],
                [18.421, -33.92],
                [18.421, -33.919],
                [18.42, -33.919],
                [NaN, -33.92],
              ],
            ],
          },
        }),
      SpatialBoundaryFailure
    );
  });
});

describe('Cape Town Southern Hemisphere solar geometry & shadow polygons', () => {
  it('matches Cape Town solar altitude and azimuth within 1 degree on solstices and equinoxes', () => {
    const winterNoon = calculateSolarPosition({ month: 6, day: 21, hour: 12 });
    const summerNoon = calculateSolarPosition({ month: 12, day: 21, hour: 12 });
    const marchEqNoon = calculateSolarPosition({ month: 3, day: 20, hour: 12 });
    const septEqNoon = calculateSolarPosition({ month: 9, day: 22, hour: 12 });

    // Cape Town lat -33.92°:
    // Jun 21 noon: 90 - (33.92 + 23.44) = 32.64°
    // Dec 21 noon: 90 - (33.92 - 23.44) = 79.52°
    // Equinox noon: 90 - 33.92 = 56.08°
    assert.ok(Math.abs(winterNoon.altitudeDeg - 32.64) <= 1.0, `June 21 noon alt=${winterNoon.altitudeDeg}`);
    assert.ok(Math.abs(summerNoon.altitudeDeg - 79.52) <= 1.0, `Dec 21 noon alt=${summerNoon.altitudeDeg}`);
    assert.ok(Math.abs(marchEqNoon.altitudeDeg - 56.08) <= 1.0, `Mar 20 noon alt=${marchEqNoon.altitudeDeg}`);
    assert.ok(Math.abs(septEqNoon.altitudeDeg - 56.08) <= 1.0, `Sep 22 noon alt=${septEqNoon.altitudeDeg}`);

    // At solar noon in Cape Town, sun is due North (0°) and shadow is due South (180°)
    assert.strictEqual(winterNoon.azimuthDeg, 0);
    assert.strictEqual(winterNoon.shadowBearingDeg, 180);
    assert.strictEqual(winterNoon.shadowDirectionLabel, 'South');
  });

  it('casts June 21 shadow due south at 12:00, SW at 09:00, and SE at 15:00 with length H/tan(alt)', () => {
    const parcel = makeCapeTownRectParcel(20, 20);
    const parcelBox = bbox(parcel); // [minLng, minLat, maxLng, maxLat]
    const massing = createZoningEnvelopeFeatureCollection({
      id: 'shadow-test',
      areaSqm: 400,
      zoning: 'GB5',
      geometry: parcel,
      heightOverrideMeters: 30,
    });

    // 12:00 SAST -> due South
    const noon = projectMassingShadows(massing, { month: 6, day: 21, hour: 12 });
    assert.strictEqual(noon.shadowCollection.features.length, 1, 'overlapping tiers must union into 1 shadow feature');
    const noonBox = bbox(noon.shadowCollection.features[0]);
    assert.ok(noonBox[1] < parcelBox[1], '12:00 shadow must extend south of parcel');
    assert.ok(Math.abs(noonBox[0] - parcelBox[0]) < 1e-5, '12:00 due-south shadow should not shift west');
    assert.ok(Math.abs(noonBox[2] - parcelBox[2]) < 1e-5, '12:00 due-south shadow should not shift east');

    // Verify shadow length matches height / tan(altitude) within 2%
    const expectedLengthM = 30 / Math.tan((noon.solarPosition.altitudeDeg * Math.PI) / 180);
    const measuredSouthExtensionM =
      distance(point([parcelBox[0], parcelBox[1]]), point([parcelBox[0], noonBox[1]]), {
        units: 'kilometers',
      }) * 1000;
    assert.ok(
      Math.abs(measuredSouthExtensionM - expectedLengthM) / expectedLengthM < 0.02,
      `shadow length ${measuredSouthExtensionM.toFixed(1)}m must match H/tan(alt)=${expectedLengthM.toFixed(1)}m`
    );

    // 09:00 SAST -> South-West (shadow extends south AND west)
    const morning = projectMassingShadows(massing, { month: 6, day: 21, hour: 9 });
    assert.strictEqual(morning.solarPosition.shadowDirectionLabel, 'South-West');
    const morningBox = bbox(morning.shadowCollection.features[0]);
    assert.ok(morningBox[0] < parcelBox[0], '09:00 shadow must extend west');
    assert.ok(morningBox[1] < parcelBox[1], '09:00 shadow must extend south');

    // 15:00 SAST -> South-East (shadow extends south AND east)
    const afternoon = projectMassingShadows(massing, { month: 6, day: 21, hour: 15 });
    assert.strictEqual(afternoon.solarPosition.shadowDirectionLabel, 'South-East');
    const afternoonBox = bbox(afternoon.shadowCollection.features[0]);
    assert.ok(afternoonBox[2] > parcelBox[2], '15:00 shadow must extend east');
    assert.ok(afternoonBox[1] < parcelBox[1], '15:00 shadow must extend south');
  });

  it('rejects Null-Island [0,0] and NaN coordinates in calculateSolarPosition', () => {
    assert.throws(
      () => calculateSolarPosition({ month: 6, day: 21, hour: 12, latitude: 0, longitude: 0 }),
      SpatialThresholdFailure
    );
    assert.throws(
      () => calculateSolarPosition({ month: 6, day: 21, hour: 12, latitude: NaN, longitude: 18.42 }),
      SpatialBoundaryFailure
    );
  });
});

describe('MassingSimulator & useMassingSimulationStore synchronization', () => {
  beforeEach(() => {
    useMassingSimulationStore.setState({
      parcelKey: null,
      simHeight: null,
      simCoverage: null,
      streetSetback: null,
      commonSetback: null,
      streetEdgeIndex: 0,
      hasCustomOverrides: false,
      solarPreset: 'winter-solstice',
      solarMonth: 6,
      solarDay: 21,
      solarHour: 12,
      showShadows: true,
    });
  });

  it('syncs setback sliders, solstice presets, and Reset to useMassingSimulationStore and updates simGfa', async () => {
    const parcel = makeCapeTownRectParcel(30, 40);

    await withDom(async ({ dom, container, mount }) => {
      await mount(
        React.createElement(MassingSimulator, {
          parcelAreaM2: 1200,
          zoningCode: 'GB5',
          erfNumber: '4055',
          geometry: parcel,
        })
      );

      // Mandatory ESTIMATE badge must remain visible
      assert.ok(
        container.textContent?.includes('ESTIMATE · NON-STATUTORY'),
        'ESTIMATE advisory badge must remain visible'
      );

      const initialGfaText = container.querySelector('[data-testid="simulated-gfa-value"]')?.textContent || '';
      const initialGfaMatch = initialGfaText.match(/([\d,]+)\s*m²/);
      assert.ok(initialGfaMatch, `must render simulated GFA, got: ${initialGfaText}`);
      const initialGfa = Number(initialGfaMatch[1].replace(/,/g, ''));
      assert.ok(initialGfa > 0);

      // Change streetSetback slider to 8m and verify store + GFA update
      const streetSlider = container.querySelector('#massing-street-setback-slider') as HTMLInputElement;
      assert.ok(streetSlider, 'street setback slider must exist');
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      await act(async () => {
        nativeValueSetter?.call(streetSlider, '8');
        streetSlider.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        streetSlider.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      assert.strictEqual(useMassingSimulationStore.getState().streetSetback, 8);
      assert.strictEqual(useMassingSimulationStore.getState().hasCustomOverrides, true);

      const updatedGfaText = container.querySelector('[data-testid="simulated-gfa-value"]')?.textContent || '';
      const updatedGfaMatch = updatedGfaText.match(/([\d,]+)\s*m²/);
      const updatedGfa = Number((updatedGfaMatch?.[1] || '0').replace(/,/g, ''));
      assert.ok(
        updatedGfa < initialGfa,
        `increasing street setback must reduce simulated GFA (${updatedGfa} < ${initialGfa})`
      );

      // Click Dec 21 preset button
      const buttons = Array.from(container.querySelectorAll('button'));
      const decBtn = buttons.find((b) => b.textContent?.includes('Dec 21'));
      assert.ok(decBtn, 'Dec 21 preset button must exist');
      await act(async () => {
        decBtn.click();
      });
      assert.strictEqual(useMassingSimulationStore.getState().solarMonth, 12);
      assert.strictEqual(useMassingSimulationStore.getState().solarDay, 21);

      // Click Reset button and verify baseline DMS 2015 parameters are restored
      const resetBtn = buttons.find((b) => b.textContent?.includes('Reset to DMS 2015 Rights'));
      assert.ok(resetBtn, 'Reset button must exist');
      await act(async () => {
        resetBtn.click();
      });
      assert.strictEqual(useMassingSimulationStore.getState().streetSetback, 0);
      assert.strictEqual(useMassingSimulationStore.getState().solarMonth, 6);
      assert.strictEqual(useMassingSimulationStore.getState().hasCustomOverrides, false);
    });
  });
});
