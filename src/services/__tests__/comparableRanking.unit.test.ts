/**
 * ============================================================
 * FILE: src/services/__tests__/comparableRanking.unit.test.ts
 * PURPOSE:
 *   Unit tests for SpatialComputationService.computeComparableRanking
 *   transparent comparable scoring and explainability sub-scores.
 *
 * RESPONSIBILITIES:
 *   - Verify closer comparable candidates outscore distant outliers
 *   - Verify explainable scoreBreakdown sub-scores are returned as numbers
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite in src/services/__tests__/ guarding live comparable
 *   ranking calculations in SpatialComputationService.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - @/services/SpatialComputationService
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SpatialComputationService } from '@/services/SpatialComputationService';

describe('SpatialComputationService.computeComparableRanking', () => {
  it('computes transparent comparable ranking with sub-scores', () => {
    const target = {
      lng: 18.4241,
      lat: -33.9249,
      zoning: 'Single Residential 1',
      areaSqm: 500,
      valuationZar: 3500000,
    };

    const candidates = [
      {
        id: 'c1',
        erfNumber: '1001',
        address: '10 Main Rd',
        zoning: 'Single Residential 1',
        areaSqm: 510,
        valuationZar: 3600000,
        lng: 18.4250,
        lat: -33.9255,
      },
      {
        id: 'c2',
        erfNumber: '1002',
        address: '50 Outlier Ave',
        zoning: 'General Business 5',
        areaSqm: 5000,
        valuationZar: 45000000,
        lng: 18.5500,
        lat: -33.8000,
      },
    ];

    const ranked = SpatialComputationService.computeComparableRanking(target, candidates);
    assert.equal(ranked.length, 2);

    const match = ranked[0];
    const outlier = ranked[1];

    assert.ok(match.score > outlier.score, 'Closer candidate must score higher');
    assert.ok(match.score >= 80, `Expected high score for close candidate, got ${match.score}`);
    assert.ok(outlier.score < 50, `Expected low score for outlier candidate, got ${outlier.score}`);

    // Verify explainable sub-score presence
    assert.ok(typeof match.scoreBreakdown.zoningSimilarity === 'number');
    assert.ok(typeof match.scoreBreakdown.areaProximity === 'number');
    assert.ok(typeof match.scoreBreakdown.valuationProximity === 'number');
    assert.ok(typeof match.scoreBreakdown.geographicProximity === 'number');
  });
});
