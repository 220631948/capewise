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
import {
  COCT_ANNEXURE6_2026_27_METER_CHARGES,
  COCT_TARIFF_CONFIG,
  UtilityTariffExpiredError,
  getActiveCoctTariffConfig,
} from '@/components/property/coctUtilityTariffs';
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

  it('TC-R2: retains mandatory R15,000 MPRA Section 17(1)(h) floor when residential valuation exceeds R8,000,000 cap', () => {
    const res = computeCoctRates({
      marketValueZar: 8_500_000,
      category: 'residential',
    });

    assert.strictEqual(res.exemptValueZar, 15_000);
    assert.strictEqual(res.rebateCapExceeded, true);
    assert.strictEqual(res.rateableValueZar, 8_485_000);
    assert.strictEqual(res.annualRatesZar, Math.round(8_485_000 * 0.00701));
    assert.strictEqual(res.monthlyRatesZar, Math.round((8_485_000 * 0.00701) / 12));
    assert.strictEqual(res.sourceAttribution.effectiveFrom, '2026-07-01');
    assert.strictEqual(res.sourceAttribution.effectiveTo, '2027-06-30');
    assert.ok(res.sourceAttribution.sourceUrl.startsWith('https://www.capetown.gov.za/'));

    const highValue = computeCoctRates({
      marketValueZar: 9_000_000,
      category: 'residential',
    });
    assert.strictEqual(highValue.exemptValueZar, 15_000);
    assert.strictEqual(highValue.rateableValueZar, 8_985_000);
    assert.strictEqual(highValue.annualRatesZar, 62_985);
    assert.strictEqual(highValue.rebateCapExceeded, true);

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

  it('TC-R6: preserves legacy coctFY2025() backwards compatibility', () => {
    const legacy = SpatialComputationService.coctFY2025(1_450_000, 'Single Residential 1');
    assert.strictEqual(legacy.monthlyPropertyRatesZar, 513);
  });

  it('TC-R7: verifies all 38 Annexure 6 meter cells are non-null and enables fixed utility totals when verified', () => {
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, true);
    assert.strictEqual(COCT_COMMERCIAL_CLEARANCE_APPROVED, false);

    const expectedSizes: CoctWaterMeterSizeMm[] = [15, 20, 25, 32, 40, 50, 80, 100, 150];
    let verifiedCellCount = 0;
    for (const size of expectedSizes) {
      for (const entry of [
        COCT_ANNEXURE6_2026_27_METER_CHARGES.water.domestic[size],
        COCT_ANNEXURE6_2026_27_METER_CHARGES.water.nonDomestic[size],
        COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.domestic[size],
        COCT_ANNEXURE6_2026_27_METER_CHARGES.sanitation.nonDomestic[size],
      ]) {
        assert.ok(entry != null);
        assert.strictEqual(typeof entry.exVat, 'number');
        assert.strictEqual(typeof entry.inclVat, 'number');
        assert.strictEqual(entry.status, 'VERIFIED');
        verifiedCellCount += 1;
      }
    }
    for (const refuseEntry of [
      COCT_ANNEXURE6_2026_27_METER_CHARGES.refuse.domestic240L,
      COCT_ANNEXURE6_2026_27_METER_CHARGES.refuse.nonDomestic,
    ]) {
      assert.strictEqual(typeof refuseEntry.exVat, 'number');
      assert.strictEqual(typeof refuseEntry.inclVat, 'number');
      assert.strictEqual(refuseEntry.status, 'VERIFIED');
      verifiedCellCount += 1;
    }
    assert.strictEqual(verifiedCellCount, 38);

    const verifiedResidential32 = computeCoctRates({
      marketValueZar: 9_000_000,
      category: 'residential',
      meterSizeMm: 32,
      includeFixedUtilities: true,
    });
    assert.strictEqual(verifiedResidential32.utilitiesStatus, 'VERIFIED');
    assert.strictEqual(verifiedResidential32.utilities.waterFixedInclVatZar, 288.75);
    assert.strictEqual(verifiedResidential32.utilities.sanitationFixedInclVatZar, 157.84);
    assert.strictEqual(verifiedResidential32.utilities.refuseInclVatZar, 213.0);
    assert.strictEqual(verifiedResidential32.totalFixedUtilitiesInclVatZar, 659.59);

    // Explicit unverified override still gates fixed utilities cleanly
    const gatedOverride = computeCoctRates({
      marketValueZar: 2_500_000,
      category: 'residential',
      meterSizeMm: 15,
      includeFixedUtilities: true,
      annexure6FixedVerified: false,
    });
    assert.strictEqual(gatedOverride.utilitiesStatus, 'PENDING_PRIMARY_ANNEXURE6_PDF');
    assert.strictEqual(gatedOverride.totalFixedUtilitiesExVatZar, null);
    assert.strictEqual(gatedOverride.totalFixedUtilitiesInclVatZar, null);
  });

  it('TC-R9: COCT_TARIFF_CONFIG carries FY2026/27 metadata and fails closed past effectiveTo', () => {
    assert.strictEqual(COCT_TARIFF_CONFIG.fiscalYear, '2026/2027');
    assert.strictEqual(COCT_TARIFF_CONFIG.effectiveFrom, '2026-07-01');
    assert.strictEqual(COCT_TARIFF_CONFIG.effectiveTo, '2027-06-30');
    assert.ok(COCT_TARIFF_CONFIG.sourceUrl.startsWith('https://www.capetown.gov.za/'));

    const active = getActiveCoctTariffConfig(new Date('2026-12-28T00:00:00Z').getTime());
    assert.strictEqual(active.fiscalYear, '2026/2027');

    assert.throws(
      () => getActiveCoctTariffConfig(new Date('2027-07-01T00:00:00Z').getTime()),
      (err: unknown) =>
        err instanceof UtilityTariffExpiredError &&
        err.code === 'UTILITY_TARIFF_EXPIRED' &&
        err.effectiveTo === '2027-06-30'
    );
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

  it('expected exemptValueZar is the statutory R300 000 residential exclusion', () => {
    assert.ok(expected.exemptValueZar > 0, 'exemptValueZar must be positive for R1M residential');
    assert.ok(Number.isFinite(expected.exemptValueZar), 'exemptValueZar must be finite');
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
