/**
 * ============================================================
 * FILE: src/services/__tests__/massingSimulation.unit.test.tsx
 * PURPOSE:
 *   Unit and component test suite verifying MassingSimulator parcel resets,
 *   dynamic height slider ceilings (SR1, GR, GB6, GB7), setback +
 *   typicalStoreyHeightMeters + maxFloorSpaceCapM2 GFA math, Cape Town SAST
 *   solar azimuth/altitude calculations via suncalc, EPSG:32734 shadow polygon
 *   projection, and live 3D envelope feature overrides.
 *
 * RESPONSIBILITIES:
 *   - Verify dynamic height slider ceilings never clip GB6 (45m) or GB7 (60m)
 *   - Verify setback-constrained footprint, typicalStoreyHeightMeters, and
 *     maxFloorSpaceCapM2 cap enforcement in simulated GFA calculations
 *   - Verify Cape Town winter (June) and summer (December) solar altitude and
 *     azimuth vectors via suncalc with SAST (UTC+2) offset and [0, 0] rejection
 *   - Verify EPSG:32734 projected shadow polygons and MapLibre directional light
 *   - Verify MassingSimulator resets all slider values and emits live callbacks
 *     when switching parcels (parcelId, parcelAreaM2, zoningCode)
 *
 * ARCHITECTURE ROLE:
 *   Automated verification suite for MassingSimulator.tsx and massingSimulation.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - @/services/massingSimulation
 *   - @/services/ZoningEnvelopeMassingService
 *   - @/components/3d/MassingSimulator
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import turfArea from '@turf/area';
import {
  buildSimulatedEnvelopeFeature,
  calculateCapeTownSolarPosition,
  calculateSimulatedMassingBulk,
  computeHeightSliderMax,
  getMapLibreSolarLight,
  projectBuildingShadowGeoJson,
  utm34SToWgs84,
  wgs84ToUtm34S,
  type MassingSimulationState,
} from '@/services/massingSimulation';
import {
  getDmsZoningParams,
  SpatialThresholdFailure,
} from '@/services/ZoningEnvelopeMassingService';
import { MassingSimulator } from '@/components/3d/MassingSimulator';

const CAPE_TOWN_CBD_COORDS: [number, number] = [18.4241, -33.9249];

// Rectangular ~1000m² parcel in Cape Town CBD (EPSG:4326 [lng, lat])
const SAMPLE_ERF_POLYGON: GeoJSON.Polygon = {
  type: 'Polygon',
  coordinates: [
    [
      [18.424, -33.925],
      [18.42435, -33.925],
      [18.42435, -33.9247],
      [18.424, -33.9247],
      [18.424, -33.925],
    ],
  ],
};

describe('MassingSimulation domain math & solar shadow projection', () => {
  test('1. computeHeightSliderMax provides departure headroom for SR1, GR, GB6 (45m), and GB7 (60m)', () => {
    const sr1Max = computeHeightSliderMax(getDmsZoningParams('SR1').maxPermissibleHeightMeters);
    const gr2Max = computeHeightSliderMax(getDmsZoningParams('GR2').maxPermissibleHeightMeters);
    const gr6Max = computeHeightSliderMax(getDmsZoningParams('GR6').maxPermissibleHeightMeters);
    const gb6Max = computeHeightSliderMax(getDmsZoningParams('GB6').maxPermissibleHeightMeters);
    const gb7Max = computeHeightSliderMax(getDmsZoningParams('GB7').maxPermissibleHeightMeters);

    assert.ok(sr1Max > 10, `SR1 max (${sr1Max}) must exceed 10m statutory limit`);
    assert.ok(gr2Max > 15, `GR2 max (${gr2Max}) must exceed 15m statutory limit`);
    assert.ok(gr6Max > 35, `GR6 max (${gr6Max}) must exceed 35m statutory limit`);
    assert.ok(gb6Max > 45, `GB6 max (${gb6Max}) must exceed 45m statutory limit (never clipped at 40m)`);
    assert.ok(gb7Max > 60, `GB7 max (${gb7Max}) must exceed 60m statutory limit (never clipped at 40m)`);
    assert.ok(gb7Max > gb6Max, 'GB7 ceiling should exceed GB6 ceiling');
  });

  test('2. calculateSimulatedMassingBulk applies setbacks, typicalStoreyHeightMeters, and maxFloorSpaceCapM2', () => {
    // SR1 has typicalStoreyHeightMeters = 3.3 and maxFloorSpaceCapM2 = 1500
    const sr1Unconstrained = calculateSimulatedMassingBulk({
      parcelAreaM2: 600,
      zoningCode: 'SR1',
      simHeight: 10, // floor(10 / 3.3) = 3 storeys (not floor(10 / 3.0) = 3; test with 9.5m too!)
      simCoverage: 50,
      streetSetback: 0,
      commonSetback: 0,
    });
    assert.equal(sr1Unconstrained.typicalStoreyHeightMeters, 3.3);
    assert.equal(sr1Unconstrained.effectiveFootprintM2, 300);
    assert.equal(sr1Unconstrained.simStoreys, 3);
    assert.equal(sr1Unconstrained.simGfaM2, 900);

    // At 9.5m: fixed 3.0m would yield 3 storeys, whereas typicalStoreyHeightMeters (3.3m) yields 2 storeys
    const sr1StoreyCheck = calculateSimulatedMassingBulk({
      parcelAreaM2: 600,
      zoningCode: 'SR1',
      simHeight: 9.5,
      simCoverage: 50,
      streetSetback: 0,
      commonSetback: 0,
    });
    assert.equal(sr1StoreyCheck.simStoreys, 2, 'must use typicalStoreyHeightMeters (3.3m), not 3.0m');
    assert.equal(sr1StoreyCheck.simGfaM2, 600);

    // Increasing street + common setbacks must reduce effective footprint and GFA
    const sr1WithSetbacks = calculateSimulatedMassingBulk({
      parcelAreaM2: 600,
      zoningCode: 'SR1',
      simHeight: 10,
      simCoverage: 80,
      streetSetback: 5,
      commonSetback: 3,
    });
    assert.ok(
      sr1WithSetbacks.effectiveFootprintM2 < sr1WithSetbacks.coverageFootprintM2,
      'setbacks must constrain effective footprint below raw coverage footprint'
    );
    assert.ok(
      sr1WithSetbacks.simGfaM2 < sr1WithSetbacks.coverageFootprintM2 * sr1WithSetbacks.simStoreys,
      'setbacks must reduce simulated GFA'
    );

    // Large SR1 erf (3000m²) must enforce statutory 1500m² maxFloorSpaceCapM2
    const sr1Capped = calculateSimulatedMassingBulk({
      parcelAreaM2: 3000,
      zoningCode: 'SR1',
      simHeight: 10,
      simCoverage: 50,
      streetSetback: 3.5,
      commonSetback: 1.5,
    });
    assert.equal(sr1Capped.isFloorSpaceCapped, true);
    assert.equal(sr1Capped.simGfaM2, 1500, 'SR1 simulated GFA must enforce 1500m² statutory cap');
    assert.ok(sr1Capped.uncappedSimGfaM2 > 1500);

    // GB7 uses 3.5m typicalStoreyHeightMeters and has no floor space cap
    const gb7Bulk = calculateSimulatedMassingBulk({
      parcelAreaM2: 1000,
      zoningCode: 'GB7',
      simHeight: 60,
      simCoverage: 100,
      streetSetback: 0,
      commonSetback: 0,
    });
    assert.equal(gb7Bulk.typicalStoreyHeightMeters, 3.5);
    assert.equal(gb7Bulk.simStoreys, Math.floor(60 / 3.5));
    assert.equal(gb7Bulk.isFloorSpaceCapped, false);
    assert.equal(gb7Bulk.simGfaM2, 1000 * Math.floor(60 / 3.5));
  });

  test('3. calculateCapeTownSolarPosition computes accurate Cape Town winter and summer azimuths via suncalc and rejects [0,0]', () => {
    // Reject Null Island [0, 0]
    assert.throws(
      () =>
        calculateCapeTownSolarPosition({
          coordinates: [0, 0],
          solarHour: 12,
          solarMonth: 6,
          buildingHeightMeters: 15,
        }),
      SpatialThresholdFailure
    );

    // Winter solstice (June 21) in Cape Town (SAST = UTC+2)
    const winterMorning = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 9,
      solarMonth: 6,
      buildingHeightMeters: 20,
    });
    const winterMidday = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 13,
      solarMonth: 6,
      buildingHeightMeters: 20,
    });
    const winterAfternoon = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 16,
      solarMonth: 6,
      buildingHeightMeters: 20,
    });

    // Winter morning (09:00 SAST): sun in NE (~40-65°), shadow falls toward SW (~220-245°)
    assert.ok(winterMorning.solarAzimuthDeg > 35 && winterMorning.solarAzimuthDeg < 70);
    assert.ok(winterMorning.shadowBearingDeg > 215 && winterMorning.shadowBearingDeg < 250);
    assert.equal(winterMorning.shadowDirectionLabel, 'South-West');

    // Winter midday (13:00 SAST, just after Cape Town solar noon ~12:46 SAST): sun nearly due North (~345-15°), shadow South
    assert.ok(
      winterMidday.solarAzimuthDeg > 340 || winterMidday.solarAzimuthDeg < 20,
      `Expected winter midday sun near North, got ${winterMidday.solarAzimuthDeg}°`
    );
    assert.equal(winterMidday.shadowDirectionLabel, 'South');
    assert.ok(winterMidday.solarAltitudeDeg > 28 && winterMidday.solarAltitudeDeg < 36);

    // Winter afternoon (16:00 SAST): sun in NW (~300-330°), shadow falls toward SE (~120-150°)
    assert.ok(winterAfternoon.solarAzimuthDeg > 300 && winterAfternoon.solarAzimuthDeg < 330);
    assert.equal(winterAfternoon.shadowDirectionLabel, 'South-East');

    // Summer solstice (December 21) in Cape Town
    const summerMidday = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 13,
      solarMonth: 12,
      buildingHeightMeters: 20,
    });
    const summerAfternoon = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 16,
      solarMonth: 12,
      buildingHeightMeters: 20,
    });

    // Summer midday sun is much higher (~75-82°) than winter midday (~32°), so winter shadow is much longer
    assert.ok(summerMidday.solarAltitudeDeg > 72 && summerMidday.solarAltitudeDeg < 83);
    assert.ok(
      winterMidday.shadowLengthMeters > summerMidday.shadowLengthMeters * 4,
      'Winter midday shadow in Cape Town must be substantially longer than summer midday shadow'
    );
    // Summer 16:00 SAST: sun nearly due West (~260-285°), shadow casts East (~80-105°)
    assert.ok(summerAfternoon.solarAzimuthDeg > 260 && summerAfternoon.solarAzimuthDeg < 285);
    assert.equal(summerAfternoon.shadowDirectionLabel, 'East');
  });

  test('4. EPSG:32734 round-trip projection, shadow polygon geometry, simulated envelope, and MapLibre solar light', () => {
    const utm = wgs84ToUtm34S(CAPE_TOWN_CBD_COORDS);
    const back = utm34SToWgs84(utm);
    assert.ok(Math.abs(back[0] - CAPE_TOWN_CBD_COORDS[0]) < 1e-6);
    assert.ok(Math.abs(back[1] - CAPE_TOWN_CBD_COORDS[1]) < 1e-6);

    const solar = calculateCapeTownSolarPosition({
      coordinates: CAPE_TOWN_CBD_COORDS,
      solarHour: 16,
      solarMonth: 6,
      buildingHeightMeters: 45,
    });

    const shadowFc = projectBuildingShadowGeoJson({
      footprintGeometry: SAMPLE_ERF_POLYGON,
      heightMeters: 45,
      solarPosition: solar,
      solarHour: 16,
      solarMonth: 6,
    });
    assert.ok(shadowFc, 'Shadow FeatureCollection must be generated');
    assert.equal(shadowFc!.features.length, 1);
    const shadowPoly = shadowFc!.features[0].geometry;
    assert.equal(shadowPoly.type, 'Polygon');
    const footprintArea = turfArea(SAMPLE_ERF_POLYGON);
    const shadowArea = turfArea(shadowPoly);
    assert.ok(
      shadowArea > footprintArea * 2,
      `45m winter afternoon shadow (${shadowArea.toFixed(0)}m²) must sweep well beyond footprint (${footprintArea.toFixed(0)}m²)`
    );

    // Simulated envelope feature reflects height, setbacks, and coverage scaling
    const simState: MassingSimulationState = {
      parcelId: 'erf-gb6',
      zoningCode: 'GB6',
      simHeight: 50,
      simCoverage: 40,
      streetSetback: 3,
      commonSetback: 2,
      solarHour: 16,
      solarMonth: 6,
      simGfaM2: 5600,
      simFar: 5.6,
      simStoreys: 14,
      isFloorSpaceCapped: false,
      effectiveFootprintM2: 400,
      solarAltitudeDeg: solar.solarAltitudeDeg,
      solarAzimuthDeg: solar.solarAzimuthDeg,
      shadowBearingDeg: solar.shadowBearingDeg,
      shadowLengthMultiplier: solar.shadowLengthMultiplier,
      shadowLengthMeters: solar.shadowLengthMeters,
      shadowDirectionLabel: solar.shadowDirectionLabel,
      isActive: true,
    };

    const envelope = buildSimulatedEnvelopeFeature(
      {
        id: 'erf-gb6',
        erfNumber: '9001',
        areaSqm: 1000,
        zoning: 'GB6',
        geometry: SAMPLE_ERF_POLYGON,
      },
      simState
    );
    assert.equal(envelope.properties.height, 50);
    assert.equal(envelope.properties.streetSetbackM, 3);
    assert.equal(envelope.properties.commonSetbackM, 2);
    assert.ok(
      turfArea(envelope.geometry) < footprintArea,
      'Setbacks + 40% coverage must shrink the extruded polygon geometry'
    );

    const light = getMapLibreSolarLight(solar);
    assert.equal(light.anchor, 'map');
    assert.equal(light.position[1], solar.solarAzimuthDeg);
    assert.ok(light.position[2] >= 5 && light.position[2] <= 88);
  });
});

describe('MassingSimulator React component lifecycle & parcel switches', () => {
  test('5. MassingSimulator resets sliders and raises height max when switching from SR1 to GB7, while keeping ESTIMATE badge visible', async () => {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>');
    const prevWindow = globalThis.window;
    const prevDocument = globalThis.document;
    const prevHTMLElement = globalThis.HTMLElement;
    const prevHTMLInputElement = globalThis.HTMLInputElement;
    const prevNode = globalThis.Node;
    const prevElement = globalThis.Element;
    const prevEvent = globalThis.Event;
    const prevActEnv = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;

    (globalThis as any).window = dom.window;
    (globalThis as any).document = dom.window.document;
    (globalThis as any).HTMLElement = dom.window.HTMLElement;
    (globalThis as any).HTMLInputElement = dom.window.HTMLInputElement;
    (globalThis as any).Node = dom.window.Node;
    (globalThis as any).Element = dom.window.Element;
    (globalThis as any).Event = dom.window.Event;
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

    const { createRoot } = await import('react-dom/client');
    const emissions: MassingSimulationState[] = [];
    const container = dom.window.document.getElementById('root')!;
    const root = createRoot(container);

    try {
      // Mount with SR1 parcel
      await act(async () => {
        root.render(
          React.createElement(MassingSimulator, {
            parcelId: 'parcel-sr1',
            parcelAreaM2: 540,
            zoningCode: 'SR1',
            erfNumber: '1029',
            parcelCoordinates: CAPE_TOWN_CBD_COORDS,
            onSimulationChange: (s) => emissions.push(s),
          })
        );
      });

      assert.ok(
        container.textContent?.includes('ESTIMATE · NON-STATUTORY'),
        'Mandatory ESTIMATE disclaimer badge must remain visible'
      );

      const heightInput = container.querySelector<HTMLInputElement>('#massing-sim-height')!;
      const streetInput = container.querySelector<HTMLInputElement>('#massing-sim-street-setback')!;
      const commonInput = container.querySelector<HTMLInputElement>('#massing-sim-common-setback')!;
      assert.ok(heightInput && streetInput && commonInput, 'Height and setback sliders must render');
      assert.equal(Number(heightInput.value), 10);
      assert.equal(Number(streetInput.value), 3.5);
      assert.equal(Number(commonInput.value), 1.5);

      // Simulate user dragging height slider to 18m on SR1
      const nativeValueSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )!.set!;
      await act(async () => {
        nativeValueSetter.call(heightInput, '18');
        heightInput.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
        heightInput.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
      });

      assert.equal(emissions[emissions.length - 1]?.simHeight, 18);

      // Switch to a GB7 parcel — all sliders must reset to GB7 defaults and ceiling must exceed 60m
      await act(async () => {
        root.render(
          React.createElement(MassingSimulator, {
            parcelId: 'parcel-gb7',
            parcelAreaM2: 1800,
            zoningCode: 'GB7',
            erfNumber: '4400',
            parcelCoordinates: CAPE_TOWN_CBD_COORDS,
            onSimulationChange: (s) => emissions.push(s),
          })
        );
      });

      const updatedHeightInput = container.querySelector<HTMLInputElement>('#massing-sim-height')!;
      const updatedStreetInput = container.querySelector<HTMLInputElement>('#massing-sim-street-setback')!;
      const updatedCommonInput = container.querySelector<HTMLInputElement>('#massing-sim-common-setback')!;

      assert.equal(Number(updatedHeightInput.value), 60, 'Height must reset to GB7 default (60m)');
      assert.ok(Number(updatedHeightInput.max) > 60, `GB7 height max (${updatedHeightInput.max}) must exceed 60m`);
      assert.equal(Number(updatedStreetInput.value), 0, 'Street setback must reset to GB7 default (0m)');
      assert.equal(Number(updatedCommonInput.value), 0, 'Common setback must reset to GB7 default (0m)');

      const latest = emissions[emissions.length - 1];
      assert.equal(latest.parcelId, 'parcel-gb7');
      assert.equal(latest.zoningCode, 'GB7');
      assert.equal(latest.simHeight, 60);
      assert.equal(latest.simCoverage, 100);
    } finally {
      await act(async () => {
        root.unmount();
      });
      dom.window.close();
      (globalThis as any).window = prevWindow;
      (globalThis as any).document = prevDocument;
      (globalThis as any).HTMLElement = prevHTMLElement;
      (globalThis as any).HTMLInputElement = prevHTMLInputElement;
      (globalThis as any).Node = prevNode;
      (globalThis as any).Element = prevElement;
      (globalThis as any).Event = prevEvent;
      (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
    }
  });
});
