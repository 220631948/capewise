/**
 * ============================================================
 * FILE: src/services/permitwise/__tests__/distressedAuctionUnderwriter.unit.test.ts
 * PURPOSE:
 *   Unit tests for the pure Cape Town distressed auction underwriting domain
 *   service (`src/services/permitwise/distressedAuctionUnderwriter.ts`) and
 *   URL query helper (`src/utils/auctionUnderwriterUrl.ts`).
 *
 * RESPONSIBILITIES:
 *   - Verify deterministic Uniform Rule 46A Sheriff commission sliding-scale
 *     tiers, min/max caps, VAT, and 10% auction deposit cash requirements
 *   - Verify Section 118(1) two-year clearance + 2-5 month advance buffer
 *     separation from Section 118(3) historical municipal debt and Jordaan
 *     precedent notices
 *   - Verify PIE Act Section 4 eviction carry totals and non-overlapping
 *     holding period carry math
 *   - Verify ANNEXURE6_FIXED_UTILITIES_VERIFIED === false exclusion from
 *     verified numeric totals
 *   - Verify negative, non-finite, and out-of-range input guards
 *   - Verify EPSG:4326 [lng, lat] coordinate validation and Null-Island [0, 0]
 *     rejection
 *   - Verify fail-closed UNKNOWN_COVERAGE status for unverified parcel arrears
 *     and spatial hazard layers
 *   - Verify /auction-underwriter URL parameter parsing and canonical path builder
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite executed by `npm run test:discover` and `npm run test:all`.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import { computeCoctRates } from '@/services/municipalRatesService';
import { STATUTORY_CITATION_REGISTRY } from '@/services/permitwise/statutoryCitationRegistry';
import {
  clampAuctionAdvanceMonths,
  computeRule46aSheriffCommission,
  evaluateDistressedAuctionUnderwriting,
  RULE_46A_SHERIFF_COMMISSION_MAX_EX_VAT_ZAR,
  RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR,
  validateAuctionParcelCoordinates,
  type DistressedAuctionUnderwritingInput,
} from '@/services/permitwise/distressedAuctionUnderwriter';
import {
  buildAuctionUnderwriterPath,
  buildAuctionUnderwriterSearchParams,
  parseAuctionAdvanceMonths,
  parseAuctionBoolean,
  parseAuctionCategory,
  parseAuctionMarginPct,
  parseAuctionNonNegativeNumber,
} from '@/utils/auctionUnderwriterUrl';

function makeBaselineInput(
  overrides: Partial<DistressedAuctionUnderwritingInput> = {}
): DistressedAuctionUnderwritingInput {
  return {
    targetMarketValueZar: 3_200_000,
    municipalValuationZar: 2_800_000,
    category: 'residential',
    rehabBudgetZar: 350_000,
    targetMarginPct: 15,
    rule46aReservePriceZar: 1_800_000,
    holdingPeriodMonths: 9,
    advanceClearanceMonths: 4,
    section118OneArrearsZar: 85_000,
    section118ThreeHistoricalArrearsZar: 140_000,
    bodyCorporateOrSraLeviesZar: 25_000,
    estimatedTransferCostsZar: 110_000,
    evictionMonths: 6,
    evictionLegalFeeZar: 45_000,
    monthlyHoldingFinanceZar: 18_000,
    sheriffVatRegistered: true,
    includeSection118ThreeStressReserve: false,
    ...overrides,
  };
}

describe('distressedAuctionUnderwriter domain service', () => {
  it('computes deterministic Uniform Rule 46A Sheriff commission sliding-scale tiers, caps, VAT, and 10% deposit', () => {
    // Zero bid => zero commission & deposit
    const zero = computeRule46aSheriffCommission(0, true);
    assert.strictEqual(zero.totalCommissionInclVatZar, 0);
    assert.strictEqual(zero.mandatoryDepositZar, 0);
    assert.strictEqual(zero.auctionDayCashRequiredZar, 0);

    // Small bid triggers R3,000 minimum ex-VAT cap
    const small = computeRule46aSheriffCommission(20_000, false);
    assert.strictEqual(small.tier1CommissionExVatZar, 1_200);
    assert.strictEqual(small.minCapApplied, true);
    assert.strictEqual(small.cappedCommissionExVatZar, RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR);
    assert.strictEqual(small.totalCommissionInclVatZar, 3_000);
    assert.strictEqual(small.mandatoryDepositZar, 2_000);
    assert.strictEqual(small.auctionDayCashRequiredZar, 5_000);

    // Mid bid across all 3 tiers: R1,000,000
    // Tier 1: 6% of R100,000 = R6,000
    // Tier 2: 3.5% of R300,000 = R10,500
    // Tier 3: 1.5% of R600,000 = R9,000
    // Total ex VAT = R25,500; VAT (15%) = R3,825; incl VAT = R29,325
    const oneMillion = computeRule46aSheriffCommission(1_000_000, true);
    assert.strictEqual(oneMillion.tier1CommissionExVatZar, 6_000);
    assert.strictEqual(oneMillion.tier2CommissionExVatZar, 10_500);
    assert.strictEqual(oneMillion.tier3CommissionExVatZar, 9_000);
    assert.strictEqual(oneMillion.rawCommissionExVatZar, 25_500);
    assert.strictEqual(oneMillion.cappedCommissionExVatZar, 25_500);
    assert.strictEqual(oneMillion.minCapApplied, false);
    assert.strictEqual(oneMillion.maxCapApplied, false);
    assert.strictEqual(oneMillion.vatZar, 3_825);
    assert.strictEqual(oneMillion.totalCommissionInclVatZar, 29_325);
    assert.strictEqual(oneMillion.mandatoryDepositZar, 100_000);
    assert.strictEqual(oneMillion.auctionDayCashRequiredZar, 129_325);
    assert.strictEqual(oneMillion.citation.key, 'UNIFORM_RULE_46A_EXECUTION_SALE');

    // High bid triggers R40,000 maximum ex-VAT cap (+15% VAT = R46,000)
    const high = computeRule46aSheriffCommission(5_000_000, true);
    assert.strictEqual(high.maxCapApplied, true);
    assert.strictEqual(high.cappedCommissionExVatZar, RULE_46A_SHERIFF_COMMISSION_MAX_EX_VAT_ZAR);
    assert.strictEqual(high.vatZar, 6_000);
    assert.strictEqual(high.totalCommissionInclVatZar, 46_000);
  });

  it('separates Section 118(1) clearance liability from Section 118(3) historical municipal debt with Jordaan notices', () => {
    const baseRates = computeCoctRates({
      marketValueZar: 2_800_000,
      category: 'residential',
      includeFixedUtilities: true,
    });

    const baseline = evaluateDistressedAuctionUnderwriting(makeBaselineInput());
    assert.strictEqual(ANNEXURE6_FIXED_UTILITIES_VERIFIED, false);
    assert.strictEqual(baseline.section118One.monthlyRatesZar, baseRates.monthlyRatesZar);
    assert.strictEqual(baseline.section118One.advanceRatesBufferZar, baseRates.monthlyRatesZar * 4);
    assert.strictEqual(baseline.section118One.fixedUtilitiesProvisional, true);
    assert.strictEqual(baseline.section118One.verifiedFixedUtilitiesBufferZar, null);
    assert.strictEqual(
      baseline.section118One.totalSection118OneLiabilityZar,
      85_000 + baseRates.monthlyRatesZar * 4
    );

    // Section 118(3) is excluded from bid-ceiling deductions by default per Jordaan
    assert.strictEqual(baseline.section118Three.historicalArrearsEstimateZar, 140_000);
    assert.strictEqual(baseline.section118Three.includedInBidCeilingStressTest, false);
    assert.strictEqual(baseline.section118Three.stressTestAllocationZar, 0);
    assert.ok(baseline.section118Three.jordaanPrecedentNotice.includes('Jordaan'));
    assert.ok(baseline.section118Three.conditionsOfSaleWarning.includes('Conditions of Sale'));

    // Enabling the conservative stress test reduces available bid ceiling by the Section 118(3) amount
    const stressed = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ includeSection118ThreeStressReserve: true })
    );
    assert.strictEqual(stressed.section118Three.includedInBidCeilingStressTest, true);
    assert.strictEqual(stressed.section118Three.stressTestAllocationZar, 140_000);
    assert.ok(stressed.maxBidCeilingZar < baseline.maxBidCeilingZar);
    assert.strictEqual(
      Math.round(
        baseline.availableForBidAndCommissionZar - stressed.availableForBidAndCommissionZar
      ),
      140_000
    );
  });

  it('computes PIE Act Section 4 eviction carry totals without double-counting holding months', () => {
    const result = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({
        holdingPeriodMonths: 10,
        evictionMonths: 6,
        evictionLegalFeeZar: 50_000,
        monthlyHoldingFinanceZar: 20_000,
      })
    );

    const monthlyRates = result.section118One.monthlyRatesZar;
    assert.strictEqual(result.pieEvictionCarry.holdingFinanceCarryZar, 120_000);
    assert.strictEqual(result.pieEvictionCarry.municipalRatesCarryZar, 6 * monthlyRates);
    assert.strictEqual(
      result.pieEvictionCarry.totalEvictionCarryZar,
      50_000 + 120_000 + 6 * monthlyRates
    );
    assert.strictEqual(result.postEvictionHoldingMonths, 4);
    assert.strictEqual(
      result.postEvictionHoldingCarryZar,
      4 * (20_000 + monthlyRates)
    );
    assert.strictEqual(result.pieEvictionCarry.citation.key, 'PIE_ACT_SECTION_4_EVICTION');

    // Verify exact maxBidCeiling + sheriffCommission <= availableForBidAndCommission
    assert.ok(
      result.maxBidCeilingZar + result.sheriffCommission.totalCommissionInclVatZar <=
        result.availableForBidAndCommissionZar
    );
    // And +1 rand would exceed availableForBidAndCommission
    const nextBid = result.maxBidCeilingZar + 1;
    const nextTotal =
      nextBid + computeRule46aSheriffCommission(nextBid, true).totalCommissionInclVatZar;
    assert.ok(nextTotal > result.availableForBidAndCommissionZar);
  });

  it('excludes unverified Annexure 6 fixed utilities by default and includes them only when explicitly verified', () => {
    const unverified = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ annexure6FixedVerified: false })
    );
    assert.strictEqual(unverified.section118One.fixedUtilitiesProvisional, true);
    assert.strictEqual(unverified.section118One.verifiedFixedUtilitiesBufferZar, null);

    const verified = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ annexure6FixedVerified: true })
    );
    assert.strictEqual(verified.section118One.fixedUtilitiesProvisional, false);
    assert.ok(
      typeof verified.section118One.verifiedFixedUtilitiesBufferZar === 'number' &&
        verified.section118One.verifiedFixedUtilitiesBufferZar > 0
    );
    assert.ok(
      verified.section118One.totalSection118OneLiabilityZar >
        unverified.section118One.totalSection118OneLiabilityZar
    );
  });

  it('returns UNKNOWN_COVERAGE for unverified parcel arrears and spatial hazard layers and resolves all citations', () => {
    const result = evaluateDistressedAuctionUnderwriting(makeBaselineInput());
    assert.strictEqual(result.coverage.parcelMunicipalArrears.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(result.coverage.parcelMunicipalArrears.sourceLayerId, 'cct_municipal_arrears');
    assert.strictEqual(result.coverage.spatialHazardLayers.status, 'UNKNOWN_COVERAGE');
    assert.strictEqual(result.coverage.hasUnknownCoverage, true);

    for (const citation of Object.values(result.citations)) {
      assert.strictEqual(STATUTORY_CITATION_REGISTRY[citation.key], citation);
      assert.ok(!citation.fullCitation.includes('§'));
    }
  });

  it('evaluates reserve price verdicts accurately', () => {
    const viable = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ rule46aReservePriceZar: 1_500_000 })
    );
    assert.strictEqual(viable.reservePriceVerdict, 'VIABLE_ABOVE_RESERVE');
    assert.ok(viable.reserveSpreadZar !== null && viable.reserveSpreadZar >= 0);

    const unviable = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ rule46aReservePriceZar: 2_900_000 })
    );
    assert.strictEqual(unviable.reservePriceVerdict, 'BELOW_RESERVE_UNVIABLE');
    assert.ok(unviable.reserveSpreadZar !== null && unviable.reserveSpreadZar < 0);

    const noReserve = evaluateDistressedAuctionUnderwriting(
      makeBaselineInput({ rule46aReservePriceZar: 0 })
    );
    assert.strictEqual(noReserve.reservePriceVerdict, 'NO_RESERVE_SET');
    assert.strictEqual(noReserve.reserveSpreadZar, null);
  });

  it('rejects negative, non-finite, and invalid margin inputs and validates EPSG:4326 coordinates', () => {
    assert.throws(
      () => evaluateDistressedAuctionUnderwriting(makeBaselineInput({ targetMarketValueZar: -1 })),
      RangeError
    );
    assert.throws(
      () => evaluateDistressedAuctionUnderwriting(makeBaselineInput({ rehabBudgetZar: Number.NaN })),
      RangeError
    );
    assert.throws(
      () =>
        evaluateDistressedAuctionUnderwriting(
          makeBaselineInput({ section118OneArrearsZar: Number.POSITIVE_INFINITY })
        ),
      RangeError
    );
    assert.throws(
      () => evaluateDistressedAuctionUnderwriting(makeBaselineInput({ targetMarginPct: 100 })),
      RangeError
    );
    assert.throws(() => computeRule46aSheriffCommission(-500), RangeError);

    assert.strictEqual(clampAuctionAdvanceMonths(1), 2);
    assert.strictEqual(clampAuctionAdvanceMonths(8), 5);
    assert.strictEqual(clampAuctionAdvanceMonths(Number.NaN), 4);

    // Coordinate discipline: valid Cape Town [lng, lat] passes, Null-Island [0, 0] throws
    assert.deepStrictEqual(validateAuctionParcelCoordinates([18.4241, -33.9249]), [18.4241, -33.9249]);
    assert.strictEqual(validateAuctionParcelCoordinates(null), null);
    assert.throws(() => validateAuctionParcelCoordinates([0, 0]));
    assert.throws(() => validateAuctionParcelCoordinates([200, -33.9]));
  });
});

describe('auctionUnderwriterUrl query parameter helpers', () => {
  it('parses valid query parameters and rejects malformed values', () => {
    assert.strictEqual(parseAuctionNonNegativeNumber('3200000'), 3_200_000);
    assert.strictEqual(parseAuctionNonNegativeNumber('-10'), undefined);
    assert.strictEqual(parseAuctionMarginPct('18.5'), 18.5);
    assert.strictEqual(parseAuctionMarginPct('100'), undefined);
    assert.strictEqual(parseAuctionCategory('commercial'), 'commercial');
    assert.strictEqual(parseAuctionCategory('agricultural'), undefined);
    assert.strictEqual(parseAuctionAdvanceMonths('5'), 5);
    assert.strictEqual(parseAuctionAdvanceMonths('1'), undefined);
    assert.strictEqual(parseAuctionBoolean('1'), true);
    assert.strictEqual(parseAuctionBoolean('false'), false);
    assert.strictEqual(parseAuctionBoolean('invalid'), undefined);
  });

  it('builds canonical shareable /auction-underwriter paths cleanly', () => {
    const params = buildAuctionUnderwriterSearchParams({
      arv: 3_200_000,
      val: 2_800_000,
      cat: 'residential',
      rehab: 350_000,
      margin: 15,
      reserve: 1_800_000,
      hold: 9,
      adv: 4,
      s118_1: 85_000,
      s118_3: 140_000,
      levies: 25_000,
      transfer: 110_000,
      evict_mo: 6,
      evict_fee: 45_000,
      finance: 18_000,
      vat: true,
      stress118_3: false,
      erf: ' 4512 ',
      suburb: ' Woodstock ',
    });

    assert.strictEqual(params.get('arv'), '3200000');
    assert.strictEqual(params.get('cat'), 'residential');
    assert.strictEqual(params.get('adv'), '4');
    assert.strictEqual(params.get('vat'), '1');
    assert.strictEqual(params.get('stress118_3'), '0');
    assert.strictEqual(params.get('erf'), '4512');
    assert.strictEqual(params.get('suburb'), 'Woodstock');

    assert.strictEqual(
      buildAuctionUnderwriterPath({ arv: 2_500_000, adv: 3 }),
      '/auction-underwriter?arv=2500000&adv=3'
    );
    assert.strictEqual(buildAuctionUnderwriterPath({}), '/auction-underwriter');
  });
});
