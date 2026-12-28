/**
 * ============================================================
 * FILE: scripts/slice1a.coctRatesCalculator.test.ts
 * PURPOSE:
 *   Fail-first (Red -> Green) unit test suite for Slice 1A CoCT FY2026/27
 *   post-SAPOA municipal rates math, valuation sanity warnings, Annexure 6
 *   meter-size tariff gating, and calculateValuation() zoning classification.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  SpatialComputationService,
  computeCoctRates,
  checkValuationSanityZar,
  type CoctRatesCategory,
  type CoctWaterMeterSizeMm,
} from '@/services/SpatialComputationService';
import { COCT_ANNEXURE6_2026_27_METER_CHARGES } from '@/components/property/coctUtilityTariffs';
import {
  ANNEXURE6_FIXED_UTILITIES_VERIFIED,
  COCT_COMMERCIAL_CLEARANCE_APPROVED,
} from '@/config/complianceFlags';

describe('Slice 1A CoCT Post-SAPOA Rates Calculator', () => {
  it('TC-R1: computes FY2026/27 residential post-SAPOA rates with R620k exemption and zero band rebate', () => {
    const res = computeCoctRates({
      marketValueZar: 2_500_000,
      category: 'residential',
    });

    assert.strictEqual(res.taxYear, '2026_27_POST_SAPOA');
    assert.strictEqual(res.exemptValueZar, 620_000);
    assert.strictEqual(res.rateableValueZar, 1_880_000);
    assert.strictEqual(res.rateFactor, 0.00701);
    assert.strictEqual(res.annualRatesZar, Math.round(1_880_000 * 0.00701));
    assert.strictEqual(res.monthlyRatesZar, Math.round((1_880_000 * 0.00701) / 12));
    assert.strictEqual(res.rebateCapExceeded, false);
    assert.strictEqual(res.bandRebateApplied, false);
    assert.strictEqual(res.utilitiesStatus, 'EXCLUDED');
    assert.strictEqual(res.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(res.totalFixedUtilitiesInclVatZar, null);
    assert.strictEqual(res.totalMonthlyExVatZar, res.monthlyRatesZar);
    assert.strictEqual(res.totalMonthlyInclVatZar, res.monthlyRatesZar);
  });

  it('TC-R2: removes R620k exemption when residential valuation exceeds R8,000,000 cap', () => {
    const res = computeCoctRates({
      marketValueZar: 8_500_000,
      category: 'residential',
    });

    assert.strictEqual(res.exemptValueZar, 0);
    assert.strictEqual(res.rebateCapExceeded, true);
    assert.strictEqual(res.rateableValueZar, 8_500_000);
    assert.strictEqual(res.monthlyRatesZar, Math.round((8_500_000 * 0.00701) / 12));

    const boundary = computeCoctRates({
      marketValueZar: 8_000_000,
      category: 'residential',
    });
    assert.strictEqual(boundary.rebateCapExceeded, false);
    assert.strictEqual(boundary.exemptValueZar, 620_000);
    assert.strictEqual(boundary.rateableValueZar, 7_380_000);
  });

  it('TC-R3: clamps residential exemption at marketValueZar when below R620,000', () => {
    const res = computeCoctRates({
      marketValueZar: 400_000,
      category: 'residential',
    });

    assert.strictEqual(res.exemptValueZar, 400_000);
    assert.strictEqual(res.rateableValueZar, 0);
    assert.strictEqual(res.annualRatesZar, 0);
    assert.strictEqual(res.monthlyRatesZar, 0);
    assert.strictEqual(res.rebateCapExceeded, false);
  });

  it('TC-R4: applies commercial and industrial rate factor 0.016910 with zero exemption', () => {
    for (const category of ['commercial', 'industrial'] as const) {
      const res = computeCoctRates({
        marketValueZar: 5_000_000,
        category,
      });
      assert.strictEqual(res.exemptValueZar, 0);
      assert.strictEqual(res.rateFactor, 0.01691);
      assert.strictEqual(res.rateableValueZar, 5_000_000);
      assert.strictEqual(res.annualRatesZar, Math.round(5_000_000 * 0.01691));
      assert.strictEqual(res.monthlyRatesZar, Math.round((5_000_000 * 0.01691) / 12));
    }
  });

  it('TC-R5: calculateValuation classifies SINGLE RESIDENTIAL 1 and CO1 Community 1 as residential', () => {
    const sr1 = SpatialComputationService.calculateValuation({
      valuation: 2_000_000,
      zoning: 'SINGLE RESIDENTIAL 1',
    });
    assert.strictEqual(sr1.isCommercial, false);

    const co1 = SpatialComputationService.calculateValuation({
      valuation: 2_000_000,
      zoning: 'CO1 Community 1',
    });
    assert.strictEqual(co1.isCommercial, false);

    const gb1 = SpatialComputationService.calculateValuation({
      valuation: 2_000_000,
      zoning: 'GB1 General Business',
    });
    assert.strictEqual(gb1.isCommercial, true);
  });

  it('TC-R6: delegates coctFY2025(), computeValuationMatrix(), and calculateValuation() default calls to FY2026/27 post-SAPOA rates with zero unverified utilities', () => {
    const residential = SpatialComputationService.coctFY2025(1_450_000, 'Single Residential 1');
    assert.strictEqual(residential.isCommercial, false);
    assert.strictEqual(residential.exemptValueZar, 620_000);
    assert.strictEqual(residential.taxableValueZar, 830_000);
    assert.strictEqual(residential.monthlyPropertyRatesZar, Math.round((830_000 * 0.00701) / 12));
    assert.strictEqual(residential.monthlyWaterBaseZar, 0);
    assert.strictEqual(residential.monthlyElectricityBaseZar, 0);
    assert.strictEqual(residential.monthlyRefuseBaseZar, 0);
    assert.strictEqual(residential.totalMonthlyUtilityEstimateZar, residential.monthlyPropertyRatesZar);

    // Commercial GB1 acceptance benchmarks: R700k -> R986/mo, R2M -> R2,818/mo, R2.5M -> R3,523/mo
    const commercialBenchmarks = [
      { valuationZar: 700_000, expectedMonthly: 986 },
      { valuationZar: 2_000_000, expectedMonthly: 2_818 },
      { valuationZar: 2_500_000, expectedMonthly: 3_523 },
    ];
    for (const { valuationZar, expectedMonthly } of commercialBenchmarks) {
      const viaLegacy = SpatialComputationService.coctFY2025(valuationZar, 'GB1');
      const viaMatrix = SpatialComputationService.computeValuationMatrix(valuationZar, 'GB1');
      const viaCalc = SpatialComputationService.calculateValuation({ valuation: valuationZar, zoning: 'GB1' });

      for (const result of [viaLegacy, viaMatrix, viaCalc]) {
        assert.strictEqual(result.isCommercial, true);
        assert.strictEqual(result.exemptValueZar, 0);
        assert.strictEqual(result.monthlyPropertyRatesZar, expectedMonthly);
        assert.strictEqual(result.monthlyWaterBaseZar, 0);
        assert.strictEqual(result.monthlyElectricityBaseZar, 0);
        assert.strictEqual(result.monthlyRefuseBaseZar, 0);
        assert.strictEqual(result.totalMonthlyUtilityEstimateZar, expectedMonthly);
      }
    }

    // Explicit historical FY2024 and FY2025 lookups must never apply residential rebates to commercial parcels
    for (const year of ['2024', '2025'] as const) {
      const histComm = SpatialComputationService.computeValuationMatrix(700_000, 'GB1', year);
      const histRes = SpatialComputationService.computeValuationMatrix(700_000, 'SR1', year);
      assert.strictEqual(histComm.isCommercial, true);
      assert.strictEqual(histComm.monthlyPropertyRatesZar, Math.round((700_000 * histComm.band.commercialRateFactor) / 12));
      assert.strictEqual(histComm.monthlyWaterBaseZar, 0);
      assert.strictEqual(histComm.monthlyElectricityBaseZar, 0);
      assert.strictEqual(histComm.monthlyRefuseBaseZar, 0);
      assert.strictEqual(histRes.monthlyPropertyRatesZar, 0); // 100% indigent band rebate applies to residential only

      const histDate = year === '2024' ? new Date('2024-03-01') : new Date('2025-03-01');
      const histCalcComm = SpatialComputationService.calculateValuation({ valuation: 700_000, zoning: 'GB1' }, histDate);
      assert.strictEqual(histCalcComm.isCommercial, true);
      assert.strictEqual(histCalcComm.exemptValueZar, 0);
      assert.strictEqual(histCalcComm.monthlyPropertyRatesZar, Math.round((700_000 * histCalcComm.band.commercialRateFactor) / 12));
      assert.strictEqual(histCalcComm.monthlyWaterBaseZar, 0);
      assert.strictEqual(histCalcComm.monthlyElectricityBaseZar, 0);
      assert.strictEqual(histCalcComm.monthlyRefuseBaseZar, 0);
    }
  });

  it('TC-R7: enumerates all 9 CoctWaterMeterSizeMm keys and blocks unverified Annexure 6 utility totals', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const expectedSizes: CoctWaterMeterSizeMm[] = [15, 20, 25, 32, 40, 50, 80, 100, 150];
    for (const size of expectedSizes) {
      assert.ok(size in COCT_ANNEXURE6_2026_27_METER_CHARGES.water.domestic);
      assert.ok(size in COCT_ANNEXURE6_2026_27_METER_CHARGES.water.nonDomestic);
      assert.ok(size in COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.domestic);
      assert.ok(size in COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.nonDomestic);
    }

    const gatedDefault = computeCoctRates({
      marketValueZar: 2_500_000,
      category: 'residential',
      meterSizeMm: 15,
      includeFixedUtilities: true,
    });
    assert.strictEqual(gatedDefault.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(gatedDefault.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(gatedDefault.totalFixedUtilitiesInclVatZar, null);

    // Even if verified flag is overridden true in tests, missing sanitation row for commercial 25mm refuses partial sum
    const partialMissing = computeCoctRates({
      marketValueZar: 5_000_000,
      category: 'commercial',
      meterSizeMm: 25,
      includeFixedUtilities: true,
      annexure6FixedVerified: true,
    });
    assert.strictEqual(partialMissing.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(partialMissing.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(partialMissing.totalFixedUtilitiesInclVatZar, null);
  });

  it('TC-R8: rejects invalid/negative/agricultural inputs and catches shorthand or low ZAR typos', () => {
    assert.throws(
      () => computeCoctRates({ marketValueZar: Number.NaN, category: 'residential' }),
      RangeError
    );
    assert.throws(
      () => computeCoctRates({ marketValueZar: Number.POSITIVE_INFINITY, category: 'residential' }),
      RangeError
    );
    assert.throws(
      () => computeCoctRates({ marketValueZar: -1, category: 'residential' }),
      RangeError
    );
    assert.throws(
      () =>
        computeCoctRates({
          marketValueZar: 2_000_000,
          category: 'agricultural' as unknown as CoctRatesCategory,
        }),
      /Agricultural rating category is gated/i
    );

    assert.deepStrictEqual(checkValuationSanityZar(2.5), {
      suspicious: true,
      suggestedZar: 2_500_000,
      reason: 'MILLIONS_SHORTHAND',
    });
    assert.deepStrictEqual(checkValuationSanityZar(2500), {
      suspicious: true,
      suggestedZar: null,
      reason: 'UNUSUALLY_LOW_ZAR',
    });
    assert.deepStrictEqual(checkValuationSanityZar(2_500_000), {
      suspicious: false,
      suggestedZar: null,
      reason: null,
    });
    assert.deepStrictEqual(checkValuationSanityZar(0), {
      suspicious: false,
      suggestedZar: null,
      reason: null,
    });
    assert.throws(() => checkValuationSanityZar(-100), RangeError);
  });
});

describe('SpatialComputationService.coctFY2025 canonical rates', () => {
  const expected = SpatialComputationService.coctFY2025(1000000, 'Single Residential 1');

  it('coctFY2025(1000000, "Single Residential 1") returns positive finite monthly rates', () => {
    assert.ok(expected.monthlyPropertyRatesZar > 0, 'monthlyPropertyRatesZar must be positive');
    assert.ok(Number.isFinite(expected.monthlyPropertyRatesZar), 'monthlyPropertyRatesZar must be finite');
  });

  it('monthlyPropertyRatesZar follows FY2026/27 post-SAPOA uniform delegation (R620k exclusion, 0% band rebate)', () => {
    const band = expected.band;
    const annualRates = expected.taxableValueZar * band.residentialRateFactor;
    const expectedMonthly = Math.round((annualRates / 12) * (1 - band.rebatePercent / 100));
    assert.strictEqual(band.rebatePercent, 0);
    assert.strictEqual(
      expected.monthlyPropertyRatesZar,
      expectedMonthly,
      `monthlyPropertyRatesZar (${expected.monthlyPropertyRatesZar}) must equal R620k-excluded post-SAPOA computation (${expectedMonthly})`
    );
  });

  it('expected exemptValueZar is the statutory R620 000 FY2026/27 residential exclusion', () => {
    assert.ok(expected.exemptValueZar > 0, 'exemptValueZar must be positive for R1M residential');
    assert.ok(Number.isFinite(expected.exemptValueZar), 'exemptValueZar must be finite');
    assert.strictEqual(
      expected.exemptValueZar,
      620_000,
      `exemptValueZar (${expected.exemptValueZar}) must be the R620 000 statutory residential exclusion`
    );
    assert.strictEqual(
      expected.taxableValueZar,
      expected.valuationZar - 620_000,
      'taxableValueZar must be valuation minus the R620 000 exclusion'
    );
  });
});
