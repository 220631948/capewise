/**
 * ============================================================================
 * FILE: src/components/acquisition/__tests__/AcquisitionIntelligencePanel.unit.test.ts
 * PURPOSE:
 *   Unit tests for Acquisition Intelligence scoring, 100-point weight validation,
 *   filtering, and explainability invariants.
 * ============================================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_WEIGHTS } from '../AcquisitionIntelligencePanel';
import { SpatialComputationService } from '@/services/SpatialComputationService';

describe('Acquisition Intelligence Engine Tests', () => {
  it('DEFAULT_WEIGHTS sum exactly to 100 points', () => {
    const total =
      DEFAULT_WEIGHTS.zoning +
      DEFAULT_WEIGHTS.area +
      DEFAULT_WEIGHTS.valuation +
      DEFAULT_WEIGHTS.proximity;
    assert.equal(total, 100, `Weights must sum to 100, got ${total}`);
  });

  it('weights adhere to documented analytical priorities', () => {
    assert.equal(DEFAULT_WEIGHTS.zoning, 30);
    assert.equal(DEFAULT_WEIGHTS.area, 25);
    assert.equal(DEFAULT_WEIGHTS.valuation, 25);
    assert.equal(DEFAULT_WEIGHTS.proximity, 20);
  });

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
