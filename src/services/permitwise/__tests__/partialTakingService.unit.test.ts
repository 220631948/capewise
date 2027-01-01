/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/partialTakingService.unit.test.ts
 * PURPOSE:
 *   Unit test suite for `src/services/permitwise/PartialTakingService.ts`.
 *   Verifies EPSG:4326 coordinate validation and Null-Island rejection,
 *   modular Turf polygon excision (road-widening polygon, frontage strip,
 *   buffered servitude corridor), disjoint and total takings, before-and-after
 *   DMS 2015 bulk and setback deltas for SR1 and non-SR1 zones, and uneconomic
 *   remnant detection.
 *
 * ARCHITECTURE ROLE:
 *   Automated unit test suite discovered by `npm run test:discover` / `npm run test:all`.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { LineString, Polygon } from 'geojson';
import {
  PartialTakingValidationError,
  buildApproximateParcelPolygon,
  simulatePartialTaking,
} from '../PartialTakingService';

// ~30m x 25m = ~750 m² rectangular parcel in Claremont, Cape Town (EPSG:4326 [lng, lat])
const CAPE_TOWN_CENTER: readonly [number, number] = [18.465, -33.985];
const PARCEL_750_SQM: Polygon = buildApproximateParcelPolygon(CAPE_TOWN_CENTER, 750, 1.2);
const PARCEL_400_SQM: Polygon = buildApproximateParcelPolygon(CAPE_TOWN_CENTER, 400, 1.25);

describe('PartialTakingService', () => {
  test('excises a 6m road-widening frontage strip and computes SR1 bulk & setback deltas', () => {
    const result = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'frontage_strip',
        edge: 'south',
        widthMeters: 6,
      },
    });

    assert.strictEqual(result.mode, 'frontage_strip');
    assert.strictEqual(result.zoningCode, 'SR1');
    assert.strictEqual(result.isDisjoint, false);
    assert.strictEqual(result.isTotalTaking, false);
    assert.ok(result.originalAreaSqm > 700 && result.originalAreaSqm < 800);
    assert.ok(result.severedAreaSqm > 120 && result.severedAreaSqm < 240);
    assert.ok(
      Math.abs(result.originalAreaSqm - (result.severedAreaSqm + result.residualAreaSqm)) < 5,
      'Original area must approximately equal severed + residual area',
    );
    assert.ok(result.residualBulk !== null);
    assert.ok(result.residualFootprint !== null);
    assert.ok(result.gfaLossSqm > 0, 'SR1 permissible GFA must decrease after taking');
    assert.ok(result.coverageLossSqm >= 0);
    assert.ok(result.buildableAreaLossSqm > 0, 'Buildable footprint must shrink after taking');
    // Crossing SR1 650 m² band triggers a setback shift (common boundary 3.0m -> 0.0m / street 4.5m -> 3.5m)
    assert.strictEqual(result.setbackShift.didShift, true);
    assert.strictEqual(result.evidenceStatus, 'USER_SUPPLIED_UNVERIFIED');
    assert.strictEqual(result.authoritativeLayerCoverage, 'UNKNOWN_COVERAGE');
    assert.ok(result.advisoryDisclaimer.includes('Decision-support'));
  });

  test('computes before-and-after DMS bulk and coverage deltas for non-SR1 zones (GR2 and GB1)', () => {
    const gr2Result = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'GR2',
      taking: {
        mode: 'frontage_strip',
        edge: 'north',
        widthMeters: 5,
      },
    });

    assert.strictEqual(gr2Result.zoningCode, 'GR2');
    assert.ok(gr2Result.residualBulk !== null);
    assert.ok(gr2Result.gfaLossSqm > 0);
    assert.ok(gr2Result.coverageLossSqm > 0);
    assert.ok(gr2Result.originalBulk.floorFactor === gr2Result.residualBulk!.floorFactor);

    const gb1Result = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'GB1',
      taking: {
        mode: 'frontage_strip',
        edge: 'west',
        widthMeters: 4,
      },
    });

    assert.strictEqual(gb1Result.zoningCode, 'GB1');
    assert.ok(gb1Result.residualBulk !== null);
    assert.ok(gb1Result.gfaLossSqm > 0);
    assert.ok(gb1Result.coverageLossSqm > 0);
  });

  test('excises an explicit road-widening polygon and a buffered servitude corridor', () => {
    // Explicit polygon overlapping the eastern half of the parcel
    const eastTakingPoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [18.465, -33.986],
          [18.466, -33.986],
          [18.466, -33.984],
          [18.465, -33.984],
          [18.465, -33.986],
        ],
      ],
    };

    const polyResult = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'GR2',
      taking: {
        mode: 'polygon',
        geometry: eastTakingPoly,
      },
    });

    assert.strictEqual(polyResult.isDisjoint, false);
    assert.ok(polyResult.areaLossPct > 40 && polyResult.areaLossPct < 60);

    // Buffered servitude corridor via explicit LineString across parcel center
    const corridorLine: LineString = {
      type: 'LineString',
      coordinates: [
        [18.464, -33.985],
        [18.466, -33.985],
      ],
    };

    const servitudeResult = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'servitude_corridor',
        widthMeters: 4,
        centerline: corridorLine,
      },
    });

    assert.strictEqual(servitudeResult.mode, 'servitude_corridor');
    assert.strictEqual(servitudeResult.isDisjoint, false);
    assert.ok(servitudeResult.severedAreaSqm > 80 && servitudeResult.severedAreaSqm < 170);
    assert.ok(servitudeResult.residualGeometry !== null);
  });

  test('handles disjoint taking geometry cleanly without area loss or remnant warning', () => {
    const farAwayPoly: Polygon = buildApproximateParcelPolygon([18.55, -33.9], 500, 1);

    const result = simulatePartialTaking({
      parcelGeometry: PARCEL_750_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'polygon',
        geometry: farAwayPoly,
      },
    });

    assert.strictEqual(result.isDisjoint, true);
    assert.strictEqual(result.isTotalTaking, false);
    assert.strictEqual(result.severedAreaSqm, 0);
    assert.strictEqual(result.residualAreaSqm, result.originalAreaSqm);
    assert.strictEqual(result.gfaLossSqm, 0);
    assert.strictEqual(result.isUneconomicRemnant, false);
  });

  test('flags uneconomic remnant on severe partial taking and total taking', () => {
    const severeResult = simulatePartialTaking({
      parcelGeometry: PARCEL_400_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'frontage_strip',
        edge: 'south',
        widthMeters: 16,
      },
    });

    assert.strictEqual(severeResult.isUneconomicRemnant, true);
    assert.ok(severeResult.uneconomicRemnantReasons.length > 0);

    const totalResult = simulatePartialTaking({
      parcelGeometry: PARCEL_400_SQM,
      zoningCode: 'SR1',
      taking: {
        mode: 'frontage_strip',
        edge: 'south',
        widthMeters: 60,
      },
    });

    assert.strictEqual(totalResult.isTotalTaking, true);
    assert.strictEqual(totalResult.residualAreaSqm, 0);
    assert.strictEqual(totalResult.residualGeometry, null);
    assert.strictEqual(totalResult.isUneconomicRemnant, true);
  });

  test('rejects Null Island [0, 0], non-finite, and out-of-bounds EPSG:4326 coordinates', () => {
    const nullIslandPoly: Polygon = {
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
    };

    assert.throws(
      () =>
        simulatePartialTaking({
          parcelGeometry: nullIslandPoly,
          zoningCode: 'SR1',
          taking: { mode: 'frontage_strip', edge: 'south', widthMeters: 5 },
        }),
      (err: unknown) =>
        err instanceof PartialTakingValidationError && err.message.includes('Null-Island'),
    );

    const nonFinitePoly: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [NaN, -33.98],
          [18.46, -33.98],
          [18.46, -33.97],
          [NaN, -33.98],
        ],
      ],
    };

    assert.throws(
      () =>
        simulatePartialTaking({
          parcelGeometry: nonFinitePoly,
          zoningCode: 'SR1',
          taking: { mode: 'frontage_strip', edge: 'south', widthMeters: 5 },
        }),
      (err: unknown) => err instanceof PartialTakingValidationError,
    );

    const outOfBoundsTaking: Polygon = {
      type: 'Polygon',
      coordinates: [
        [
          [220, -33.98],
          [221, -33.98],
          [221, -33.97],
          [220, -33.98],
        ],
      ],
    };

    assert.throws(
      () =>
        simulatePartialTaking({
          parcelGeometry: PARCEL_750_SQM,
          zoningCode: 'SR1',
          taking: { mode: 'polygon', geometry: outOfBoundsTaking },
        }),
      (err: unknown) =>
        err instanceof PartialTakingValidationError && err.message.includes('EPSG:4326'),
    );
  });
});
