/**
 * FILE: scripts/pbi044.tariffEstimator.test.ts
 * PURPOSE: Regression tests for PBI-044 canonical CoCT FY2025 property rates
 *          and statutory residential exclusion via SpatialComputationService.coctFY2025().
 * STATUS: GREEN (assertions derived from computeValuationMatrix, verified 2026-10-29)
 * RESPONSIBILITIES:
 *   - Verify coctFY2025() returns positive, finite monthly property rates
 *   - Verify monthlyPropertyRatesZar matches R300k-excluded, band-rebated formula
 *   - Verify exemptValueZar equals the statutory R300 000 residential exclusion
 * DEPENDENCIES: node:test, node:assert/strict, SpatialComputationService
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { SpatialComputationService } from '@/services/SpatialComputationService';

// Pre-compute expected values from canonical source
const expected = SpatialComputationService.coctFY2025(1000000, 'Single Residential 1');

// ---------------------------------------------------------------------------
// AC-044-01: Property rates equal coctFY2025() exactly
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-01: Property rates equal coctFY2025() exactly', () => {
  it('coctFY2025(1000000, "Single Residential 1") returns positive monthly rates', () => {
    assert.ok(expected.monthlyPropertyRatesZar > 0, 'monthlyPropertyRatesZar must be positive');
    assert.ok(Number.isFinite(expected.monthlyPropertyRatesZar), 'monthlyPropertyRatesZar must be finite');
  });

  it('monthlyPropertyRatesZar follows computeValuationMatrix: R300k exclusion, then band rebate', () => {
    const band = expected.band;
    const annualRates = expected.taxableValueZar * band.residentialRateFactor;
    const expectedMonthly = Math.round((annualRates / 12) * (1 - band.rebatePercent / 100));
    assert.strictEqual(
      expected.monthlyPropertyRatesZar,
      expectedMonthly,
      `monthlyPropertyRatesZar (${expected.monthlyPropertyRatesZar}) must equal R300k-excluded, rebate-applied computation (${expectedMonthly})`
    );
  });
});

// ---------------------------------------------------------------------------
// AC-044-03 / AC-044-06: Statutory residential exclusion
// ---------------------------------------------------------------------------

describe('PBI-044 statutory residential exclusion', () => {
  it('expected exemptValueZar for R1 000 000 residential is positive', () => {
    assert.ok(expected.exemptValueZar > 0, 'exemptValueZar must be positive for R1M residential');
    assert.ok(
      Number.isFinite(expected.exemptValueZar),
      'exemptValueZar must be finite'
    );
  });

  it('expected exemptValueZar is the statutory R300 000 residential exclusion', () => {
    assert.strictEqual(
      expected.exemptValueZar,
      300000,
      `exemptValueZar (${expected.exemptValueZar}) must be the R300 000 statutory residential exclusion`
    );
    assert.strictEqual(
      expected.taxableValueZar,
      expected.valuationZar - 300000,
      'taxableValueZar must be valuation minus the R300 000 exclusion'
    );
  });
});
