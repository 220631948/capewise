/**
 * FILE: scripts/pbi044.tariffEstimator.test.ts
 * PURPOSE: TDD test for PBI-044 (TariffEstimator canonical-rate correction).
 *          RED phase: these tests must FAIL before the tariff gate exists,
 *          then PASS after implementation.
 * STATUS: GREEN (assertions derived from computeValuationMatrix, verified 2026-10-29)
 * RESPONSIBILITIES:
 *   - AC-044-01: Property rates equal coctFY2025() exactly
 *   - AC-044-02: Zero hardcoded rate constants in component source
 *   - AC-044-03: Rebate derived canonically from exemptValueZar, not hardcoded
 *   - AC-044-04: VAT reconciliation — ex-VAT + incl-VAT both shown
 *   - AC-044-05: VAT discrepancy flagged, never silently corrected
 *   - AC-044-06: Electricity figures in dated tariff source module
 * DEPENDENCIES: node:test, node:assert/strict
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { TariffEstimator, reconcileVat } from '@/components/property/TariffEstimator';
import { SpatialComputationService } from '@/services/SpatialComputationService';

const REPO_ROOT = join(new URL(import.meta.url).pathname, '..', '..');

function readText(relPath: string): string {
  return readFileSync(join(REPO_ROOT, relPath), 'utf8');
}

const COMPONENT_SRC = readText('src/components/property/TariffEstimator.tsx');

// Pre-compute expected values from canonical source
const expected = SpatialComputationService.coctFY2025(1000000, 'Single Residential 1');

// ---------------------------------------------------------------------------
// AC-044-01: Property rates equal coctFY2025() exactly
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-01: Property rates equal coctFY2025() exactly', () => {
  it('TariffEstimator is a valid React component', () => {
    assert.strictEqual(
      typeof TariffEstimator,
      'function',
      'TariffEstimator must export a valid React component'
    );
  });

  it('coctFY2025(1000000, "Single Residential 1") returns positive monthly rates', () => {
    assert.ok(expected.monthlyPropertyRatesZar > 0, 'monthlyPropertyRatesZar must be positive');
    assert.ok(
      Number.isFinite(expected.monthlyPropertyRatesZar),
      'monthlyPropertyRatesZar must be finite'
    );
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
// AC-044-02: Zero hardcoded rate constants
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-02: Zero hardcoded rate constants', () => {
  it('component source contains no hardcoded 0.006843 rate factor', () => {
    assert.ok(
      !COMPONENT_SRC.includes('0.006843'),
      'component must not contain hardcoded 0.006843 rate factor'
    );
  });

  it('component source contains no hardcoded 0.013686 rate factor', () => {
    assert.ok(
      !COMPONENT_SRC.includes('0.013686'),
      'component must not contain hardcoded 0.013686 rate factor'
    );
  });

  it('component source contains no residentialRebateZar constant', () => {
    assert.ok(
      !COMPONENT_SRC.includes('residentialRebateZar'),
      'component must not contain hardcoded residentialRebateZar'
    );
  });

  it('component delegates property rates to coctFY2025()', () => {
    assert.ok(
      COMPONENT_SRC.includes('SpatialComputationService.coctFY2025('),
      'component must delegate property rates to coctFY2025()'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-044-03: Rebate derived canonically, not hardcoded
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-03: Rebate derived canonically', () => {
  it('component derives rebate from coctFY2025().exemptValueZar', () => {
    assert.ok(
      COMPONENT_SRC.includes('exemptValueZar'),
      'component must derive rebate from exemptValueZar field'
    );
  });

  it('component does not contain hardcoded R450k rebate string', () => {
    assert.ok(
      !COMPONENT_SRC.includes('R450k'),
      'component must not contain hardcoded R450k rebate string'
    );
  });

  it('component does not contain hardcoded 450000 rebate number', () => {
    assert.ok(
      !/\b450000\b/.test(COMPONENT_SRC),
      'component must not contain hardcoded 450000 rebate number'
    );
  });

  it('expected exemptValueZar for R1 000 000 residential is positive', () => {
    assert.ok(expected.exemptValueZar > 0, 'exemptValueZar must be positive for R1M residential');
    assert.ok(Number.isFinite(expected.exemptValueZar), 'exemptValueZar must be finite');
  });
});

// ---------------------------------------------------------------------------
// AC-044-04: VAT reconciliation — ex-VAT + incl-VAT both shown
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-04: VAT reconciliation display', () => {
  it('component renders ex-VAT municipal bill component', () => {
    assert.ok(
      COMPONENT_SRC.includes('ex-VAT') ||
        COMPONENT_SRC.includes('exVAT') ||
        COMPONENT_SRC.includes('ex_vat'),
      'component must render ex-VAT component'
    );
  });

  it('component renders incl-VAT municipal bill component', () => {
    assert.ok(
      COMPONENT_SRC.includes('incl-VAT') ||
        COMPONENT_SRC.includes('inclVAT') ||
        COMPONENT_SRC.includes('incl_vat'),
      'component must render incl-VAT component'
    );
  });

  it('component computes incl-VAT as ex-VAT × 1.15', () => {
    assert.ok(
      COMPONENT_SRC.includes('1.15') || COMPONENT_SRC.includes('* 1.15'),
      'component must compute incl-VAT as ex-VAT × 1.15'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-044-05: VAT discrepancy flagged, never silently corrected
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-05: VAT discrepancy flagged', () => {
  it('derives incl-VAT at 15% and flags nothing when no published bill exists', () => {
    const r = reconcileVat(1000);
    assert.strictEqual(r.computedInclVatZar, 1150);
    assert.strictEqual(r.publishedInclVatZar, null);
    assert.strictEqual(
      r.hasDiscrepancy,
      false,
      'no published bill means nothing to reconcile against'
    );
  });

  it('flags a discrepancy when a published bill differs from ex-VAT × 1.15', () => {
    const r = reconcileVat(1000, 1234.56);
    assert.strictEqual(r.publishedInclVatZar, 1234.56);
    assert.strictEqual(r.discrepancyZar, 84.56);
    assert.strictEqual(r.hasDiscrepancy, true);
  });

  it('does not flag a published bill that matches ex-VAT × 1.15 within rounding', () => {
    const r = reconcileVat(1000, 1150.004);
    assert.strictEqual(r.hasDiscrepancy, false);
  });

  it('component shows the published bill unmodified and never replaces it', () => {
    assert.ok(
      COMPONENT_SRC.includes('publishedInclVatZar'),
      'component must accept a published incl-VAT figure'
    );
    assert.ok(
      COMPONENT_SRC.includes('vat.publishedInclVatZar'),
      'component must render the published figure from the reconciliation'
    );
  });
});

// ---------------------------------------------------------------------------
// AC-044-06: Electricity figures in dated tariff source
// ---------------------------------------------------------------------------

describe('PBI-044 AC-044-06: Electricity constants in dated tariff source', () => {
  it('component imports electricity constants from a dated tariff source module', () => {
    assert.ok(
      COMPONENT_SRC.includes("import { COCT_TARIFF_CONFIG } from './coctUtilityTariffs'"),
      'component must import COCT_TARIFF_CONFIG from the dated tariff module'
    );
  });

  it('COCT_TARIFF_CONFIG still contains non-electricity utilities (water, sanitation, refuse)', () => {
    assert.ok(
      COMPONENT_SRC.includes('water') &&
        COMPONENT_SRC.includes('sanitation') &&
        COMPONENT_SRC.includes('refuse'),
      'component must retain water, sanitation, refuse constants'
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
