/**
 * ============================================================
 * FILE: src/services/planning/__tests__/HousingSuitabilityService.live.unit.test.ts
 * PURPOSE:
 *   Unit tests verifying HousingSuitabilityService.evaluateParcelSuitability
 *   accepts structured spatialContext from live joins and returns explicit
 *   'unavailable' status (zero hardcoded Retreat constants) for unmeasured
 *   criteria.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_HOUSING_WEIGHTS,
  HousingSuitabilityService,
} from '../HousingSuitabilityService.ts';
import type { HousingSuitabilitySpatialContext } from '../../../types/planning.ts';
import type { ErfRecord } from '../../../types/spatial.ts';

const SAMPLE_PARCEL: ErfRecord = {
  id: 'erf-woodstock-14820',
  erfNumber: '14820',
  allotmentArea: 'WOODSTOCK',
  zoning: 'MU2',
  areaSqm: 1200,
};

describe('HousingSuitabilityService live spatialContext refactor', () => {
  it('returns status unavailable and zero hardcoded Retreat scores when spatialContext is omitted', () => {
    const result = HousingSuitabilityService.evaluateParcelSuitability(
      SAMPLE_PARCEL,
      DEFAULT_HOUSING_WEIGHTS,
      'tenant-alpha',
    );

    assert.equal(result.breakdown.length, 8);

    const byKey = new Map(result.breakdown.map((b) => [b.criterion, b]));
    // Zoning compatibility and parcel extent are measured directly from the ErfRecord
    assert.equal(byKey.get('zoningCompatibility')?.status, 'favourable');
    assert.ok((byKey.get('zoningCompatibility')?.rawScore ?? 0) >= 85);

    // Unmeasured spatial criteria must fail closed with status 'unavailable' and rawScore 0
    for (const key of [
      'transportProximity',
      'socialInfrastructure',
      'environmentalSlopeSafety',
      'climateRiskBuffer',
      'spatialTransformationIndex',
    ] as const) {
      const entry = byKey.get(key);
      assert.ok(entry, `Missing criterion ${key}`);
      assert.equal(
        entry.status,
        'unavailable',
        `${key} must be unavailable without live spatialContext`,
      );
      assert.equal(entry.rawScore, 0, `${key} must not fall back to hardcoded Retreat scores`);
      assert.equal(entry.weightedScore, 0);
    }
  });

  it('scores transit, municipal disposal feasibility, flood safety, and UDZ deterministically from live spatialContext', () => {
    const spatialContext: HousingSuitabilitySpatialContext = {
      isMunicipalDisposal: true,
      disposalMethod: 'Public Tender',
      nearestTransitDistanceM: 320,
      nearestTransitStopName: 'Woodstock Station',
      parkingZone: 'PT2',
      socialAmenitiesWithin1km: 4,
      slopePercent: 3.5,
      inFloodZone: false,
      inUdz: true,
      udzDistanceM: 0,
    };

    const result = HousingSuitabilityService.evaluateParcelSuitability(
      SAMPLE_PARCEL,
      DEFAULT_HOUSING_WEIGHTS,
      'tenant-alpha',
      spatialContext,
    );

    assert.equal(result.breakdown.length, 8);
    const byKey = new Map(result.breakdown.map((b) => [b.criterion, b]));

    assert.equal(byKey.get('transportProximity')?.status, 'favourable');
    assert.ok((byKey.get('transportProximity')?.rawScore ?? 0) >= 95);

    assert.equal(byKey.get('publicLandFeasibility')?.status, 'favourable');
    assert.ok((byKey.get('publicLandFeasibility')?.rawScore ?? 0) >= 85);

    assert.equal(byKey.get('spatialTransformationIndex')?.status, 'favourable');
    assert.ok((byKey.get('spatialTransformationIndex')?.rawScore ?? 0) >= 85);

    assert.equal(byKey.get('climateRiskBuffer')?.status, 'favourable');
    assert.ok((byKey.get('climateRiskBuffer')?.rawScore ?? 0) >= 80);

    // Invariant: weightedScore === rawScore * weight
    for (const b of result.breakdown) {
      assert.equal(b.weightedScore, b.rawScore * b.weight);
    }
  });
});
