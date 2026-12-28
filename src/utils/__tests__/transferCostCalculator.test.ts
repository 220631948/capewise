/**
 * ============================================================
 * FILE: src/utils/__tests__/transferCostCalculator.test.ts
 * PURPOSE:
 *   Unit tests verifying deterministic SARS Transfer Duty brackets
 *   (2025/26 & 2026/27 effective 1 April 2025), VAT-inclusive R0 duty,
 *   conveyancing/bond registration fee tiers, Deeds Office levies,
 *   monthly bond amortization math, CoCT FY2026/27 holding-cost
 *   integration, and /transfer-costs URL query parameter round-trips.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeMonthlyBondRepayment,
  computeSarsTransferDuty,
  computeTransferAndHoldingCosts,
  estimateBondDeedsOfficeLevy,
  estimateBondRegistrationFees,
  estimateTransferConveyancingFees,
  estimateTransferDeedsOfficeLevy,
  NCR_MAX_BOND_INITIATION_FEE_INCL_VAT_ZAR,
  SARS_TRANSFER_DUTY_EFFECTIVE_LABEL,
} from '@/utils/transferCostCalculator';
import {
  buildTransferCostPath,
  buildTransferCostSearchParams,
  parseTransferCostSearchParams,
} from '@/utils/transferCostUrl';
import { computeCoctRates } from '@/services/SpatialComputationService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';

describe('SARS Transfer Duty (2025/26 & 2026/27 effective 1 April 2025)', () => {
  it('computes exact duty at every statutory bracket boundary', () => {
    assert.strictEqual(computeSarsTransferDuty(0).dutyZar, 0);
    assert.strictEqual(computeSarsTransferDuty(1_210_000).dutyZar, 0);
    assert.strictEqual(computeSarsTransferDuty(1_210_000).marginalRate, 0);

    // Bracket 2: R1,210,001 – R1,663,800 (3% above R1,210,000)
    assert.strictEqual(computeSarsTransferDuty(1_210_100).dutyZar, 3);
    assert.strictEqual(computeSarsTransferDuty(1_663_800).dutyZar, 13_614);

    // Bracket 3: R1,663,801 – R2,329,300 (R13,614 + 6% above R1,663,800)
    assert.strictEqual(computeSarsTransferDuty(2_329_300).dutyZar, 53_544);

    // Bracket 4: R2,329,301 – R2,994,800 (R53,544 + 8% above R2,329,300)
    assert.strictEqual(computeSarsTransferDuty(2_500_000).dutyZar, 53_544 + Math.round((2_500_000 - 2_329_300) * 0.08));
    assert.strictEqual(computeSarsTransferDuty(2_994_800).dutyZar, 106_784);

    // Bracket 5: R2,994,801 – R13,310,000 (R106,784 + 11% above R2,994,800)
    assert.strictEqual(computeSarsTransferDuty(13_310_000).dutyZar, 1_241_456);

    // Bracket 6: Above R13,310,000 (R1,241,456 + 13% above R13,310,000)
    assert.strictEqual(
      computeSarsTransferDuty(15_000_000).dutyZar,
      1_241_456 + Math.round((15_000_000 - 13_310_000) * 0.13)
    );
  });

  it('returns R0 transfer duty and explicit statutory note for VAT-inclusive sales', () => {
    const res = computeSarsTransferDuty(4_500_000, true);
    assert.strictEqual(res.dutyZar, 0);
    assert.strictEqual(res.vatExempt, true);
    assert.strictEqual(res.taxYearLabel, SARS_TRANSFER_DUTY_EFFECTIVE_LABEL);
    assert.ok(res.statutoryNote?.includes('Section 9(15)'));
    assert.ok(res.statutoryNote?.includes('Transfer Duty Act'));
  });
});

describe('Conveyancing, Bond Registration & Deeds Office Fee Estimates', () => {
  it('returns zero fees for R0 purchase or R0 loan', () => {
    const zeroTransfer = estimateTransferConveyancingFees(0);
    assert.strictEqual(zeroTransfer.totalInclVatZar, 0);
    assert.strictEqual(estimateTransferDeedsOfficeLevy(0), 0);

    const zeroBond = estimateBondRegistrationFees(0);
    assert.strictEqual(zeroBond.totalInclVatZar, 0);
    assert.strictEqual(zeroBond.bankInitiationFeeInclVatZar, 0);
    assert.strictEqual(estimateBondDeedsOfficeLevy(0), 0);
  });

  it('scales conveyancing and Deeds Office levies monotonically across price tiers', () => {
    const t1 = estimateTransferConveyancingFees(500_000);
    const t2 = estimateTransferConveyancingFees(2_500_000);
    const t3 = estimateTransferConveyancingFees(8_000_000);

    assert.ok(t1.professionalFeeExVatZar > 0);
    assert.strictEqual(t1.vatZar, Math.round(t1.professionalFeeExVatZar * 0.15));
    assert.ok(t2.totalInclVatZar > t1.totalInclVatZar);
    assert.ok(t3.totalInclVatZar > t2.totalInclVatZar);

    assert.strictEqual(estimateTransferDeedsOfficeLevy(1_500_000), 1_475);
    assert.strictEqual(estimateTransferDeedsOfficeLevy(2_500_000), 2_043);
    assert.strictEqual(estimateBondDeedsOfficeLevy(2_250_000), 2_043);

    const bond = estimateBondRegistrationFees(2_250_000);
    assert.strictEqual(bond.bankInitiationFeeInclVatZar, Math.round(NCR_MAX_BOND_INITIATION_FEE_INCL_VAT_ZAR));
    assert.strictEqual(bond.deedsOfficeLevyZar, 2_043);
    assert.ok(bond.totalInclVatZar > bond.professionalFeeExVatZar);
  });
});

describe('Monthly Bond Amortization & Combined Holding Cost', () => {
  it('computes accurate monthly repayment for standard, 0%-rate, and cash scenarios', () => {
    // Standard: R2,000,000 at 11.25% over 20 years
    const standard = computeMonthlyBondRepayment(2_000_000, 11.25, 20);
    assert.strictEqual(standard.totalMonths, 240);
    // Exact annuity: 2_000_000 * (r*(1+r)^240)/((1+r)^240 - 1) ≈ R20,985
    assert.ok(
      Math.abs(standard.monthlyRepaymentZar - 20_985) <= 2,
      `Expected ~R20,985/mo, got R${standard.monthlyRepaymentZar}`
    );
    assert.ok(standard.totalInterestZar > 0);

    // 0% interest rate
    const zeroRate = computeMonthlyBondRepayment(1_200_000, 0, 10);
    assert.strictEqual(zeroRate.monthlyRepaymentZar, 10_000);
    assert.strictEqual(zeroRate.totalInterestZar, 0);

    // Cash buyer (loan = 0)
    const cash = computeMonthlyBondRepayment(0, 11.25, 20);
    assert.strictEqual(cash.monthlyRepaymentZar, 0);
    assert.strictEqual(cash.totalRepaymentZar, 0);
  });

  it('integrates live CoCT FY2026/27 rates via computeCoctRates() and zeroes bond costs for 100% deposit', () => {
    const res = computeTransferAndHoldingCosts({
      purchasePriceZar: 2_500_000,
      depositZar: 2_500_000,
      annualInterestRatePct: 11.25,
      bondTermYears: 20,
      isVatInclusive: false,
      ratesCategory: 'residential',
    });

    const expectedCoct = computeCoctRates({
      marketValueZar: 2_500_000,
      category: 'residential',
      includeFixedUtilities: false,
      annexure6FixedVerified: ANNEXURE6_FIXED_UTILITIES_VERIFIED,
    });

    assert.strictEqual(res.isCashPurchase, true);
    assert.strictEqual(res.loanAmountZar, 0);
    assert.strictEqual(res.bondRegistration.totalInclVatZar, 0);
    assert.strictEqual(res.bondAmortization.monthlyRepaymentZar, 0);
    assert.strictEqual(res.coctRates.monthlyRatesZar, expectedCoct.monthlyRatesZar);
    assert.strictEqual(res.totalMonthlyHoldingCostZar, expectedCoct.monthlyRatesZar);
    assert.strictEqual(res.coctRates.utilitiesStatus, 'EXCLUDED');
  });
});

describe('/transfer-costs URL Query Parameter Round-Trips', () => {
  it('serializes and parses price, deposit, rate, term, vat, erf, suburb, and cat cleanly', () => {
    const params = buildTransferCostSearchParams({
      price: 3_400_000,
      deposit: 500_000,
      rate: 10.75,
      term: 25,
      vat: true,
      erf: '1234',
      suburb: 'SEA POINT',
      cat: 'commercial',
    });

    const parsed = parseTransferCostSearchParams(params);
    assert.deepStrictEqual(parsed, {
      price: 3_400_000,
      deposit: 500_000,
      rate: 10.75,
      term: 25,
      vat: true,
      erf: '1234',
      suburb: 'SEA POINT',
      cat: 'commercial',
    });

    const path = buildTransferCostPath({
      price: 3_400_000,
      deposit: 500_000,
      rate: 10.75,
      term: 25,
      vat: true,
      erf: '1234',
      suburb: 'SEA POINT',
      cat: 'commercial',
    });
    assert.strictEqual(
      path,
      '/transfer-costs?price=3400000&deposit=500000&rate=10.75&term=25&vat=1&erf=1234&suburb=SEA+POINT&cat=commercial'
    );
  });

  it('ignores malformed or out-of-range query parameters safely', () => {
    const params = new URLSearchParams(
      'price=-500&deposit=abc&rate=99&term=0&vat=maybe&cat=invalid'
    );
    const parsed = parseTransferCostSearchParams(params);
    assert.deepStrictEqual(parsed, {});
  });
});
