/**
 * ============================================================
 * FILE: src/utils/__tests__/haversine.test.ts
 * PURPOSE:
 *   Unit test suite for src/utils/haversine.ts and its delegated wrappers
 *   in src/utils/parcelProximity.ts and src/hooks/useCadastreComparables.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify EARTH_RADIUS_METERS matches @turf/distance (6371008.8 m).
 *   - Verify zero distance for coincident points.
 *   - Verify meridian arc and Cape Town pair parity with @turf/distance.
 *   - Verify [lng, lat] tuple ordering in haversineKilometersLngLat.
 *   - Verify antipodal clamping returns finite pi * R without NaN.
 *   - Verify wrapper rounding behavior (unrounded in parcelProximity vs
 *     integer-rounded in useCadastreComparables).
 *
 * ARCHITECTURE ROLE:
 *   Standalone node:test unit suite runnable via `npx tsx --test` and
 *   included in `npm run test:unit` and `npm run test:discover`.
 *
 * KEY ELEMENTS:
 *   - EARTH_RADIUS_METERS, haversineMeters, haversineKilometers,
 *     haversineKilometersLngLat
 *   - parcelProximity.haversineDistanceMeters
 *   - useCadastreComparables.haversineDistanceMeters
 *
 * DEPENDENCIES:
 *   - node:test (describe, it)
 *   - node:assert/strict
 *   - @turf/distance
 *   - ../haversine
 *   - ../parcelProximity
 *   - ../../hooks/useCadastreComparables
 *
 * DATA FLOW:
 *   Input: Synthetic and Cape Town WGS84 coordinate pairs.
 *   Output: Pass/fail test assertions.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created alongside src/utils/haversine.ts consolidation.
 *
 * AI AGENT NOTES:
 *   - Keep tests deterministic and offline (no network, no filesystem).
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import turfDistance from '@turf/distance';
import {
  EARTH_RADIUS_METERS,
  haversineMeters,
  haversineKilometers,
  haversineKilometersLngLat,
} from '../haversine';
import { haversineDistanceMeters as parcelProximityHaversineMeters } from '../parcelProximity';
import { haversineDistanceMeters as comparablesHaversineMeters } from '../../hooks/useCadastreComparables';

describe('haversine shared utility', () => {
  it('exports EARTH_RADIUS_METERS matching @turf/distance mean Earth radius', () => {
    assert.equal(EARTH_RADIUS_METERS, 6371008.8);
  });

  it('returns zero for identical coordinates across all helpers', () => {
    const lat = -33.9249;
    const lng = 18.4241;

    assert.equal(haversineMeters(lat, lng, lat, lng), 0);
    assert.equal(haversineKilometers(lat, lng, lat, lng), 0);
    assert.equal(haversineKilometersLngLat([lng, lat], [lng, lat]), 0);
  });

  it('matches @turf/distance on a 0.001 degree meridian arc and Cape Town pair', () => {
    const lng = 18.424;
    const lat = -33.925;
    const latDelta = 0.001;

    const turfMeters = turfDistance([lng, lat], [lng, lat + latDelta], { units: 'meters' });
    const turfKm = turfDistance([lng, lat], [lng, lat + latDelta], { units: 'kilometers' });

    const meters = haversineMeters(lat, lng, lat + latDelta, lng);
    const km = haversineKilometers(lat, lng, lat + latDelta, lng);

    assert.ok(
      Math.abs(meters - turfMeters) < 1e-9,
      `expected meters ${meters} to match @turf/distance ${turfMeters}`,
    );
    assert.ok(
      Math.abs(km - turfKm) < 1e-12,
      `expected km ${km} to match @turf/distance ${turfKm}`,
    );

    // Cape Town CBD to Muizenberg
    const cbd: [number, number] = [18.4241, -33.9249];
    const muizenberg: [number, number] = [18.4702, -34.1086];
    const turfCapeMeters = turfDistance(cbd, muizenberg, { units: 'meters' });
    const haversineCapeMeters = haversineMeters(cbd[1], cbd[0], muizenberg[1], muizenberg[0]);

    assert.ok(
      Math.abs(haversineCapeMeters - turfCapeMeters) < 1e-6,
      `expected ${haversineCapeMeters} to match @turf/distance ${turfCapeMeters}`,
    );
  });

  it('enforces [lng, lat] tuple order in haversineKilometersLngLat', () => {
    // Same latitude (-33.9249), 1 degree apart in longitude -> ~92.26 km (cos(-33.9249) scaled)
    // If coordinates were accidentally swapped to [lat, lng], it would measure 1 degree along a
    // meridian (~111.19 km) at latitude 18.4241 instead.
    const from: [number, number] = [18.4241, -33.9249];
    const to: [number, number] = [19.4241, -33.9249];

    const tupleKm = haversineKilometersLngLat(from, to);
    const positionalKm = haversineKilometers(from[1], from[0], to[1], to[0]);
    const turfKm = turfDistance(from, to, { units: 'kilometers' });

    assert.equal(tupleKm, positionalKm);
    assert.ok(
      Math.abs(tupleKm - turfKm) < 1e-9,
      `expected tupleKm ${tupleKm} to match @turf/distance ${turfKm}`,
    );
    assert.ok(tupleKm > 91 && tupleKm < 94, `expected ~92.3 km at -33.92 lat, got ${tupleKm}`);
  });

  it('clamps antipodal points to avoid NaN and returns pi * EARTH_RADIUS_METERS', () => {
    const expectedAntipodalMeters = Math.PI * EARTH_RADIUS_METERS;
    const antipodalPairs: Array<[number, number, number, number]> = [
      [0, 0, 0, 180],
      [-90, 0, 90, 0],
      [-33.9249, 18.4241, 33.9249, -161.5759],
    ];

    for (const [lat1, lon1, lat2, lon2] of antipodalPairs) {
      const meters = haversineMeters(lat1, lon1, lat2, lon2);
      assert.ok(Number.isFinite(meters), `antipodal distance should be finite, got ${meters}`);
      assert.ok(
        Math.abs(meters - expectedAntipodalMeters) < 1e-6,
        `expected ${expectedAntipodalMeters}, got ${meters}`,
      );
    }
  });

  it('preserves unrounded meters in parcelProximity and integer rounding in useCadastreComparables', () => {
    const lat1 = -33.925;
    const lng1 = 18.424;
    const lat2 = -33.924;
    const lng2 = 18.424;

    const rawMeters = haversineMeters(lat1, lng1, lat2, lng2);
    const proximityMeters = parcelProximityHaversineMeters(
      { lat: lat1, lng: lng1 },
      { lat: lat2, lng: lng2 },
    );
    const comparableMeters = comparablesHaversineMeters(lat1, lng1, lat2, lng2);

    assert.equal(proximityMeters, rawMeters);
    assert.notEqual(proximityMeters, Math.round(proximityMeters));
    assert.equal(comparableMeters, Math.round(rawMeters));
    assert.equal(Number.isInteger(comparableMeters), true);
  });
});
