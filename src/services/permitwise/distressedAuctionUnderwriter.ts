/**
 * ============================================================
 * FILE: src/services/permitwise/distressedAuctionUnderwriter.ts
 * PURPOSE:
 *   Pure, zero-I/O, Turf-free domain service for underwriting Cape Town
 *   distressed Sheriff Sales-in-Execution (/auction-underwriter). Calculates
 *   deterministic maximum safe auction bid ceilings from target resale value,
 *   rehab budget, target margin, Uniform Rule 46A reserve price, Sheriff
 *   commission sliding-scale tiers, separated Section 118(1) vs Section 118(3)
 *   municipal debt exposure, PIE Act Section 4 eviction carry costs,
 *   body-corporate/SRA levies, and estimated transfer costs.
 *
 * RESPONSIBILITIES:
 *   - Delegate all FY2026/27 municipal property rates math strictly to
 *     computeCoctRates() in src/services/municipalRatesService.ts
 *   - Preserve the ANNEXURE6_FIXED_UTILITIES_VERIFIED fail-closed gate from
 *     src/config/complianceFlags.ts so unverified fixed utility charges remain
 *     excluded from verified numeric totals
 *   - Separate Section 118(1) two-year municipal clearance arrears plus
 *     configurable 2 to 5 month advance collection buffers from Section 118(3)
 *     historical municipal debt with explicit Jordaan precedent legal notices
 *   - Compute Uniform Rule 46A Sheriff commission sliding-scale tiers and
 *     mandatory 10 percent auction deposit cash requirements
 *   - Model PIE Act Section 4 eviction carry costs (eviction timeline, legal
 *     fees, monthly holding finance, and ongoing monthly municipal rates)
 *   - Validate optional parcel coordinates as EPSG:4326 [lng, lat] via
 *     assertValidLngLat, rejecting Null-Island [0, 0]
 *   - Fail closed with UNKNOWN_COVERAGE whenever parcel-level municipal
 *     arrears or spatial hazard layers are unverified
 *   - Resolve every statutory notice via getStatutoryCitation() with zero raw
 *     section symbols
 *
 * ARCHITECTURE ROLE:
 *   Framework-free, zero-I/O pure domain module consumed by
 *   AuctionUnderwriterPage.tsx and unit tests.
 *
 * KEY ELEMENTS:
 *   - RULE_46A_SHERIFF_COMMISSION_TIERS
 *   - RULE_46A_AUCTION_DEPOSIT_RATE
 *   - computeRule46aSheriffCommission
 *   - validateAuctionParcelCoordinates
 *   - evaluateDistressedAuctionUnderwriting
 *   - DistressedAuctionUnderwritingInput / DistressedAuctionUnderwritingResult
 *
 * DEPENDENCIES:
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - @/services/municipalRatesService (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - @/services/billing/planCatalog (SA_VAT_RATE)
 *   - @/utils/coordinateGuards (assertValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input: Distressed auction financial parameters, municipal valuation,
 *          arrears estimates, occupancy/eviction assumptions, optional coords
 *   Output: Deterministic maximum bid ceiling, reserve-price verdict,
 *           Uniform Rule 46A commission & deposit breakdown, separated
 *           Section 118(1)/118(3) exposures, PIE Act eviction carry,
 *           fail-closed UNKNOWN_COVERAGE records, and verified citations
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created pure distressed auction underwriting domain engine.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/* or MapLibre modules in this file.
 *   - Never hardcode CoCT rate factors; always delegate to computeCoctRates().
 *   - Never include unverified Annexure 6 fixed utilities in verified totals
 *     while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false.
 *   - Spell out statutory sections in plain English (no raw section symbols).
 * ============================================================
 */

import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';
import {
  COCT_POST_SAPOA_2026_27_FACTORS,
  computeCoctRates,
  type CoctRatesCategory,
  type ComputeCoctRatesResult,
} from '@/services/municipalRatesService';
import { SA_VAT_RATE } from '@/services/billing/planCatalog';
import {
  assertValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '@/utils/coordinateGuards';
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
} from './statutoryCitationRegistry';

export const AUCTION_MIN_ADVANCE_MONTHS = 2;
export const AUCTION_MAX_ADVANCE_MONTHS = 5;
export const AUCTION_DEFAULT_ADVANCE_MONTHS = 4;
export const AUCTION_ADVANCE_MONTH_OPTIONS = [2, 3, 4, 5] as const;
export type AuctionAdvanceMonths = (typeof AUCTION_ADVANCE_MONTH_OPTIONS)[number];

/**
 * Uniform Rule 46A / Rule 68 High Court Sheriff auction commission sliding-scale
 * tiers (excluding 15% VAT):
 *   - Tier 1: 6.0% on the first R100,000
 *   - Tier 2: 3.5% on the next R300,000 (R100,001 to R400,000)
 *   - Tier 3: 1.5% on the balance above R400,000
 * Subject to a statutory minimum of R3,000 and maximum cap of R40,000 (ex VAT).
 */
export const RULE_46A_SHERIFF_COMMISSION_TIERS = {
  tier1LimitZar: 100_000,
  tier1Rate: 0.06,
  tier2BandZar: 300_000,
  tier2UpperLimitZar: 400_000,
  tier2Rate: 0.035,
  tier3Rate: 0.015,
} as const;

export const RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR = 3_000;
export const RULE_46A_SHERIFF_COMMISSION_MAX_EX_VAT_ZAR = 40_000;

/** Mandatory 10% auction-day deposit payable on fall of the hammer. */
export const RULE_46A_AUCTION_DEPOSIT_RATE = 0.1;

export type AuctionCoverageStatus = 'VERIFIED' | 'UNKNOWN_COVERAGE';

export type ReservePriceVerdict =
  | 'VIABLE_ABOVE_RESERVE'
  | 'BELOW_RESERVE_UNVIABLE'
  | 'NO_RESERVE_SET';

export interface Rule46aSheriffCommissionBreakdown {
  bidPriceZar: number;
  tier1CommissionExVatZar: number;
  tier2CommissionExVatZar: number;
  tier3CommissionExVatZar: number;
  rawCommissionExVatZar: number;
  cappedCommissionExVatZar: number;
  minCapApplied: boolean;
  maxCapApplied: boolean;
  sheriffVatRegistered: boolean;
  vatRate: number;
  vatZar: number;
  totalCommissionInclVatZar: number;
  mandatoryDepositZar: number;
  auctionDayCashRequiredZar: number;
  citation: StatutoryCitationEntry;
}

export interface Section118OneClearanceBreakdown {
  advanceMonths: AuctionAdvanceMonths;
  rates: ComputeCoctRatesResult;
  monthlyRatesZar: number;
  annualRatesZar: number;
  advanceRatesBufferZar: number;
  twoYearArrearsEstimateZar: number;
  fixedUtilitiesProvisional: boolean;
  verifiedFixedUtilitiesBufferZar: number | null;
  verifiedAdvanceBufferZar: number;
  totalSection118OneLiabilityZar: number;
  residentialExemptionZar: number;
  residentialExemptionCapZar: number;
  utilityScheduleNotice: string;
  citation: StatutoryCitationEntry;
}

export interface Section118ThreeHistoricalBreakdown {
  historicalArrearsEstimateZar: number;
  includedInBidCeilingStressTest: boolean;
  stressTestAllocationZar: number;
  jordaanPrecedentNotice: string;
  conditionsOfSaleWarning: string;
  citation: StatutoryCitationEntry;
}

export interface PieEvictionCarryBreakdown {
  evictionMonths: number;
  evictionLegalFeeZar: number;
  monthlyHoldingFinanceZar: number;
  monthlyRatesZar: number;
  holdingFinanceCarryZar: number;
  municipalRatesCarryZar: number;
  totalEvictionCarryZar: number;
  citation: StatutoryCitationEntry;
}

export interface AuctionCoverageRecord {
  key: 'parcel_municipal_arrears' | 'spatial_hazard_layers';
  label: string;
  status: AuctionCoverageStatus;
  sourceLayerId: string | null;
  notice: string;
}

export interface DistressedAuctionUnderwritingInput {
  /** Expected post-rehab resale / after-repair market value in ZAR. */
  targetMarketValueZar: number;
  /** City of Cape Town GV2025 municipal valuation roll figure in ZAR. */
  municipalValuationZar: number;
  /** CoCT municipal rating category. */
  category: CoctRatesCategory;
  /** Estimated renovation / rehabilitation capital budget in ZAR. */
  rehabBudgetZar: number;
  /** Target investor profit margin as a percentage of targetMarketValueZar (0 <= pct < 100). */
  targetMarginPct: number;
  /** Court-set Uniform Rule 46A reserve price in ZAR (0 if no reserve set). */
  rule46aReservePriceZar: number;
  /** Total expected holding period from auction to exit in months. */
  holdingPeriodMonths: number;
  /** Section 118(1) municipal advance clearance collection window (2..5 months). */
  advanceClearanceMonths: number;
  /** User-entered estimate of Section 118(1) two-year municipal clearance arrears in ZAR. */
  section118OneArrearsZar: number;
  /** User-entered estimate of Section 118(3) historical municipal debt (>2 years) in ZAR. */
  section118ThreeHistoricalArrearsZar: number;
  /** User-entered sectional title body-corporate or SRA levies in ZAR. */
  bodyCorporateOrSraLeviesZar: number;
  /** Estimated transfer duty, Deeds Office, and conveyancing costs in ZAR. */
  estimatedTransferCostsZar: number;
  /** Expected PIE Act Section 4 eviction duration in months (0 if vacant). */
  evictionMonths: number;
  /** Estimated PIE Act legal & sheriff eviction fees in ZAR (0 if vacant). */
  evictionLegalFeeZar: number;
  /** Monthly bridging / bond holding finance cost in ZAR. */
  monthlyHoldingFinanceZar: number;
  /** Whether the High Court Sheriff is VAT-registered (defaults to true, 15% VAT). */
  sheriffVatRegistered?: boolean;
  /**
   * Optional conservative stress test: deduct Section 118(3) historical debt
   * from the bid ceiling in case Sheriff Conditions of Sale shift historical
   * arrears contractually. Defaults to false (reflecting Jordaan non-transferability).
   */
  includeSection118ThreeStressReserve?: boolean;
  /** Optional resolved parcel coordinates as EPSG:4326 [lng, lat]. */
  parcelCoordinates?: readonly [number, number] | null;
  /** Whether live parcel-level municipal arrears have been verified (defaults to false). */
  parcelArrearsVerified?: boolean;
  /** Whether parcel-level spatial hazard layers have been verified (defaults to false). */
  spatialHazardsVerified?: boolean;
  /** Optional test override; defaults to compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED. */
  annexure6FixedVerified?: boolean;
}

export interface DistressedAuctionUnderwritingResult {
  targetMarketValueZar: number;
  municipalValuationZar: number;
  category: CoctRatesCategory;
  rehabBudgetZar: number;
  targetMarginPct: number;
  targetMarginZar: number;
  rule46aReservePriceZar: number;
  holdingPeriodMonths: number;
  effectiveCarryMonths: number;
  postEvictionHoldingMonths: number;
  postEvictionHoldingCarryZar: number;
  bodyCorporateOrSraLeviesZar: number;
  estimatedTransferCostsZar: number;
  totalNonBidCostsZar: number;
  availableForBidAndCommissionZar: number;
  maxBidCeilingZar: number;
  reservePriceVerdict: ReservePriceVerdict;
  reserveSpreadZar: number | null;
  sheriffCommission: Rule46aSheriffCommissionBreakdown;
  section118One: Section118OneClearanceBreakdown;
  section118Three: Section118ThreeHistoricalBreakdown;
  pieEvictionCarry: PieEvictionCarryBreakdown;
  validatedCoordinates: [number, number] | null;
  coverage: {
    parcelMunicipalArrears: AuctionCoverageRecord;
    spatialHazardLayers: AuctionCoverageRecord;
    hasUnknownCoverage: boolean;
  };
  citations: {
    rule46a: StatutoryCitationEntry;
    section118One: StatutoryCitationEntry;
    section118Three: StatutoryCitationEntry;
    pieActSection4: StatutoryCitationEntry;
  };
  disclaimers: string[];
}

function assertNonNegativeFinite(value: number, fieldName: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new RangeError(`${fieldName} must be a non-negative finite number.`);
  }
}

export function clampAuctionAdvanceMonths(months: number): AuctionAdvanceMonths {
  if (!Number.isFinite(months)) {
    return AUCTION_DEFAULT_ADVANCE_MONTHS;
  }
  const rounded = Math.round(months);
  if (rounded <= AUCTION_MIN_ADVANCE_MONTHS) return 2;
  if (rounded === 3) return 3;
  if (rounded === 4) return 4;
  return 5;
}

/**
 * Validates optional parcel coordinates as EPSG:4326 [lng, lat] using
 * assertValidLngLat and rejects Null-Island [0, 0].
 */
export function validateAuctionParcelCoordinates(
  coords: readonly [number, number] | null | undefined
): [number, number] | null {
  if (coords === null || coords === undefined) {
    return null;
  }
  assertValidLngLat(coords, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    requireTuple: true,
  });
  return [coords[0], coords[1]];
}

/**
 * Computes Uniform Rule 46A / Rule 68 High Court Sheriff auction commission
 * sliding-scale tiers, VAT, and mandatory 10% auction-day deposit for a given
 * bid price in ZAR.
 */
export function computeRule46aSheriffCommission(
  bidPriceZar: number,
  sheriffVatRegistered: boolean = true
): Rule46aSheriffCommissionBreakdown {
  assertNonNegativeFinite(bidPriceZar, 'bidPriceZar');

  const citation = getStatutoryCitation('UNIFORM_RULE_46A_EXECUTION_SALE');

  if (bidPriceZar === 0) {
    return {
      bidPriceZar: 0,
      tier1CommissionExVatZar: 0,
      tier2CommissionExVatZar: 0,
      tier3CommissionExVatZar: 0,
      rawCommissionExVatZar: 0,
      cappedCommissionExVatZar: 0,
      minCapApplied: false,
      maxCapApplied: false,
      sheriffVatRegistered,
      vatRate: sheriffVatRegistered ? SA_VAT_RATE : 0,
      vatZar: 0,
      totalCommissionInclVatZar: 0,
      mandatoryDepositZar: 0,
      auctionDayCashRequiredZar: 0,
      citation,
    };
  }

  const tier1Base = Math.min(bidPriceZar, RULE_46A_SHERIFF_COMMISSION_TIERS.tier1LimitZar);
  const tier2Base = Math.min(
    Math.max(0, bidPriceZar - RULE_46A_SHERIFF_COMMISSION_TIERS.tier1LimitZar),
    RULE_46A_SHERIFF_COMMISSION_TIERS.tier2BandZar
  );
  const tier3Base = Math.max(0, bidPriceZar - RULE_46A_SHERIFF_COMMISSION_TIERS.tier2UpperLimitZar);

  const tier1CommissionExVatZar =
    Math.round(tier1Base * RULE_46A_SHERIFF_COMMISSION_TIERS.tier1Rate * 100) / 100;
  const tier2CommissionExVatZar =
    Math.round(tier2Base * RULE_46A_SHERIFF_COMMISSION_TIERS.tier2Rate * 100) / 100;
  const tier3CommissionExVatZar =
    Math.round(tier3Base * RULE_46A_SHERIFF_COMMISSION_TIERS.tier3Rate * 100) / 100;

  const rawCommissionExVatZar =
    Math.round(
      (tier1CommissionExVatZar + tier2CommissionExVatZar + tier3CommissionExVatZar) * 100
    ) / 100;

  let cappedCommissionExVatZar = rawCommissionExVatZar;
  let minCapApplied = false;
  let maxCapApplied = false;

  if (cappedCommissionExVatZar < RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR) {
    cappedCommissionExVatZar = RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR;
    minCapApplied = true;
  } else if (cappedCommissionExVatZar > RULE_46A_SHERIFF_COMMISSION_MAX_EX_VAT_ZAR) {
    cappedCommissionExVatZar = RULE_46A_SHERIFF_COMMISSION_MAX_EX_VAT_ZAR;
    maxCapApplied = true;
  }

  const vatRate = sheriffVatRegistered ? SA_VAT_RATE : 0;
  const vatZar = Math.round(cappedCommissionExVatZar * vatRate * 100) / 100;
  const totalCommissionInclVatZar = Math.round((cappedCommissionExVatZar + vatZar) * 100) / 100;
  const mandatoryDepositZar = Math.round(bidPriceZar * RULE_46A_AUCTION_DEPOSIT_RATE);
  const auctionDayCashRequiredZar =
    Math.round((mandatoryDepositZar + totalCommissionInclVatZar) * 100) / 100;

  return {
    bidPriceZar,
    tier1CommissionExVatZar,
    tier2CommissionExVatZar,
    tier3CommissionExVatZar,
    rawCommissionExVatZar,
    cappedCommissionExVatZar,
    minCapApplied,
    maxCapApplied,
    sheriffVatRegistered,
    vatRate,
    vatZar,
    totalCommissionInclVatZar,
    mandatoryDepositZar,
    auctionDayCashRequiredZar,
    citation,
  };
}

/**
 * Finds the exact largest whole-rand bid B >= 0 such that
 * B + computeRule46aSheriffCommission(B, sheriffVatRegistered).totalCommissionInclVatZar <= availableZar.
 */
function solveMaxBidCeilingZar(
  availableForBidAndCommissionZar: number,
  sheriffVatRegistered: boolean
): number {
  if (!Number.isFinite(availableForBidAndCommissionZar) || availableForBidAndCommissionZar <= 0) {
    return 0;
  }

  const minCommissionInclVat =
    RULE_46A_SHERIFF_COMMISSION_MIN_EX_VAT_ZAR * (1 + (sheriffVatRegistered ? SA_VAT_RATE : 0));
  if (availableForBidAndCommissionZar < 1 + minCommissionInclVat) {
    return 0;
  }

  let low = 0;
  let high = Math.floor(availableForBidAndCommissionZar);

  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const total = mid + computeRule46aSheriffCommission(mid, sheriffVatRegistered).totalCommissionInclVatZar;
    if (total <= availableForBidAndCommissionZar) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }

  return low;
}

/**
 * Evaluates a Cape Town distressed Sheriff Sale-in-Execution underwriting case
 * and returns a deterministic maximum safe auction bid ceiling with full
 * Rule 46A, Section 118(1), Section 118(3), and PIE Act Section 4 breakdowns.
 */
export function evaluateDistressedAuctionUnderwriting(
  input: DistressedAuctionUnderwritingInput
): DistressedAuctionUnderwritingResult {
  assertNonNegativeFinite(input.targetMarketValueZar, 'targetMarketValueZar');
  assertNonNegativeFinite(input.municipalValuationZar, 'municipalValuationZar');
  assertNonNegativeFinite(input.rehabBudgetZar, 'rehabBudgetZar');
  assertNonNegativeFinite(input.targetMarginPct, 'targetMarginPct');
  if (input.targetMarginPct >= 100) {
    throw new RangeError('targetMarginPct must be strictly less than 100.');
  }
  assertNonNegativeFinite(input.rule46aReservePriceZar, 'rule46aReservePriceZar');
  assertNonNegativeFinite(input.holdingPeriodMonths, 'holdingPeriodMonths');
  assertNonNegativeFinite(input.section118OneArrearsZar, 'section118OneArrearsZar');
  assertNonNegativeFinite(
    input.section118ThreeHistoricalArrearsZar,
    'section118ThreeHistoricalArrearsZar'
  );
  assertNonNegativeFinite(input.bodyCorporateOrSraLeviesZar, 'bodyCorporateOrSraLeviesZar');
  assertNonNegativeFinite(input.estimatedTransferCostsZar, 'estimatedTransferCostsZar');
  assertNonNegativeFinite(input.evictionMonths, 'evictionMonths');
  assertNonNegativeFinite(input.evictionLegalFeeZar, 'evictionLegalFeeZar');
  assertNonNegativeFinite(input.monthlyHoldingFinanceZar, 'monthlyHoldingFinanceZar');

  const validatedCoordinates = validateAuctionParcelCoordinates(input.parcelCoordinates);

  const advanceMonths = clampAuctionAdvanceMonths(input.advanceClearanceMonths);
  const sheriffVatRegistered = input.sheriffVatRegistered ?? true;
  const includeSection118ThreeStressReserve = input.includeSection118ThreeStressReserve ?? false;
  const annexure6FixedVerified =
    input.annexure6FixedVerified ?? ANNEXURE6_FIXED_UTILITIES_VERIFIED;
  const parcelArrearsVerified = input.parcelArrearsVerified ?? false;
  const spatialHazardsVerified = input.spatialHazardsVerified ?? false;

  // Delegate strictly to computeCoctRates() for FY2026/27 post-SAPOA property rates
  const rates = computeCoctRates({
    marketValueZar: input.municipalValuationZar,
    category: input.category,
    includeFixedUtilities: true,
    annexure6FixedVerified,
  });

  const advanceRatesBufferZar = Math.round(rates.monthlyRatesZar * advanceMonths);
  const fixedUtilitiesVerified =
    annexure6FixedVerified &&
    rates.utilitiesStatus === 'VERIFIED' &&
    rates.totalFixedUtilitiesInclVatZar !== null;

  const verifiedFixedUtilitiesBufferZar = fixedUtilitiesVerified
    ? Math.round(rates.totalFixedUtilitiesInclVatZar! * advanceMonths * 100) / 100
    : null;

  const verifiedAdvanceBufferZar =
    verifiedFixedUtilitiesBufferZar !== null
      ? Math.round((advanceRatesBufferZar + verifiedFixedUtilitiesBufferZar) * 100) / 100
      : advanceRatesBufferZar;

  const totalSection118OneLiabilityZar =
    Math.round((input.section118OneArrearsZar + verifiedAdvanceBufferZar) * 100) / 100;

  const utilityScheduleNotice = fixedUtilitiesVerified
    ? 'Verified City of Cape Town FY2026/27 fixed water, sanitation, and refuse availability charges are included in the advance clearance buffer.'
    : 'Provisional — excluded from verified totals: City of Cape Town FY2026/27 Annexure 6 fixed water, sanitation, and refuse availability charges remain unverified and are excluded from numeric totals. Budget separately for fixed availability charges and metered consumption.';

  const rule46aCitation = getStatutoryCitation('UNIFORM_RULE_46A_EXECUTION_SALE');
  const section118OneCitation = getStatutoryCitation('MSA_SECTION_118_RATES_CLEARANCE');
  const section118ThreeCitation = getStatutoryCitation('MSA_SECTION_118_3_HISTORICAL_DEBT');
  const pieActCitation = getStatutoryCitation('PIE_ACT_SECTION_4_EVICTION');

  const section118One: Section118OneClearanceBreakdown = {
    advanceMonths,
    rates,
    monthlyRatesZar: rates.monthlyRatesZar,
    annualRatesZar: rates.annualRatesZar,
    advanceRatesBufferZar,
    twoYearArrearsEstimateZar: input.section118OneArrearsZar,
    fixedUtilitiesProvisional: !fixedUtilitiesVerified,
    verifiedFixedUtilitiesBufferZar,
    verifiedAdvanceBufferZar,
    totalSection118OneLiabilityZar,
    residentialExemptionZar: COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar,
    residentialExemptionCapZar: COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionCapZar,
    utilityScheduleNotice,
    citation: section118OneCitation,
  };

  const stressTestAllocationZar = includeSection118ThreeStressReserve
    ? input.section118ThreeHistoricalArrearsZar
    : 0;

  const section118Three: Section118ThreeHistoricalBreakdown = {
    historicalArrearsEstimateZar: input.section118ThreeHistoricalArrearsZar,
    includedInBidCeilingStressTest: includeSection118ThreeStressReserve,
    stressTestAllocationZar,
    jordaanPrecedentNotice:
      'Under Jordaan and Others v City of Tshwane Metropolitan Municipality and Others [2017] ZACC 31, historical municipal debt older than two years under Municipal Systems Act Section 118(3) does not transfer to a new owner upon registration of transfer and is excluded from mandatory Section 118(1) clearance liability.',
    conditionsOfSaleWarning:
      'Always inspect the High Court Sheriff Conditions of Sale before bidding: some auction conditions contractually require the purchaser to pay all outstanding municipal arrears regardless of age.',
    citation: section118ThreeCitation,
  };

  // PIE Act Section 4 eviction carry costs
  const evictionHoldingFinanceCarryZar = Math.round(
    input.evictionMonths * input.monthlyHoldingFinanceZar
  );
  const evictionMunicipalRatesCarryZar = Math.round(input.evictionMonths * rates.monthlyRatesZar);
  const totalEvictionCarryZar = Math.round(
    input.evictionLegalFeeZar + evictionHoldingFinanceCarryZar + evictionMunicipalRatesCarryZar
  );

  const pieEvictionCarry: PieEvictionCarryBreakdown = {
    evictionMonths: input.evictionMonths,
    evictionLegalFeeZar: input.evictionLegalFeeZar,
    monthlyHoldingFinanceZar: input.monthlyHoldingFinanceZar,
    monthlyRatesZar: rates.monthlyRatesZar,
    holdingFinanceCarryZar: evictionHoldingFinanceCarryZar,
    municipalRatesCarryZar: evictionMunicipalRatesCarryZar,
    totalEvictionCarryZar,
    citation: pieActCitation,
  };

  // Non-overlapping post-eviction holding period carry
  const effectiveCarryMonths = Math.max(input.holdingPeriodMonths, input.evictionMonths);
  const postEvictionHoldingMonths = Math.max(0, input.holdingPeriodMonths - input.evictionMonths);
  const postEvictionHoldingCarryZar = Math.round(
    postEvictionHoldingMonths * (input.monthlyHoldingFinanceZar + rates.monthlyRatesZar)
  );

  const targetMarginZar = Math.round(input.targetMarketValueZar * (input.targetMarginPct / 100));

  const totalNonBidCostsZar =
    Math.round(
      (input.rehabBudgetZar +
        totalSection118OneLiabilityZar +
        stressTestAllocationZar +
        input.bodyCorporateOrSraLeviesZar +
        input.estimatedTransferCostsZar +
        totalEvictionCarryZar +
        postEvictionHoldingCarryZar) *
        100
    ) / 100;

  const availableForBidAndCommissionZar =
    Math.round((input.targetMarketValueZar - targetMarginZar - totalNonBidCostsZar) * 100) / 100;

  const maxBidCeilingZar = solveMaxBidCeilingZar(
    availableForBidAndCommissionZar,
    sheriffVatRegistered
  );

  const sheriffCommission = computeRule46aSheriffCommission(
    maxBidCeilingZar,
    sheriffVatRegistered
  );

  let reservePriceVerdict: ReservePriceVerdict = 'NO_RESERVE_SET';
  let reserveSpreadZar: number | null = null;
  if (input.rule46aReservePriceZar > 0) {
    reserveSpreadZar = Math.round(maxBidCeilingZar - input.rule46aReservePriceZar);
    reservePriceVerdict =
      maxBidCeilingZar >= input.rule46aReservePriceZar
        ? 'VIABLE_ABOVE_RESERVE'
        : 'BELOW_RESERVE_UNVIABLE';
  }

  const parcelMunicipalArrears: AuctionCoverageRecord = parcelArrearsVerified
    ? {
        key: 'parcel_municipal_arrears',
        label: 'Parcel-Level Municipal Arrears',
        status: 'VERIFIED',
        sourceLayerId: 'cct_municipal_arrears',
        notice: 'Verified municipal arrears statement supplied.',
      }
    : {
        key: 'parcel_municipal_arrears',
        label: 'Parcel-Level Municipal Arrears',
        status: 'UNKNOWN_COVERAGE',
        sourceLayerId: 'cct_municipal_arrears',
        notice:
          'UNKNOWN_COVERAGE: Live parcel-level municipal arrears are unavailable (the City of Cape Town suburb arrears register is unverified and suburb-level only). Never rely on fabricated arrears; request an official Section 118 clearance figure and Sheriff account statement before bidding.',
      };

  const spatialHazardLayers: AuctionCoverageRecord = spatialHazardsVerified
    ? {
        key: 'spatial_hazard_layers',
        label: 'Parcel Spatial Hazard & Overlay Screening',
        status: 'VERIFIED',
        sourceLayerId: null,
        notice: 'Parcel-level environmental and planning hazard layers verified.',
      }
    : {
        key: 'spatial_hazard_layers',
        label: 'Parcel Spatial Hazard & Overlay Screening',
        status: 'UNKNOWN_COVERAGE',
        sourceLayerId: null,
        notice:
          'UNKNOWN_COVERAGE: Floodline, coastal setback, heritage, and zoning hard-blocker overlays are not verified in the public auction screener. Order a Tier 2 Feasibility Dossier to verify spatial constraints before auction day.',
      };

  const disclaimers = [
    'Advisory underwriting estimate only: does not replace the High Court Sheriff Conditions of Sale, an official City of Cape Town Section 118 clearance figure, or legal advice from a transferring conveyancer.',
    'FY2026/27 post-SAPOA property rates are zero-rated (0% VAT) under South African VAT law and exclude metered water/electricity consumption unless entered explicitly above.',
    'PIE Act Section 4 eviction timelines vary materially depending on court rolls, occupier vulnerability, and local municipal alternative-accommodation reports.',
  ];

  return {
    targetMarketValueZar: input.targetMarketValueZar,
    municipalValuationZar: input.municipalValuationZar,
    category: input.category,
    rehabBudgetZar: input.rehabBudgetZar,
    targetMarginPct: input.targetMarginPct,
    targetMarginZar,
    rule46aReservePriceZar: input.rule46aReservePriceZar,
    holdingPeriodMonths: input.holdingPeriodMonths,
    effectiveCarryMonths,
    postEvictionHoldingMonths,
    postEvictionHoldingCarryZar,
    bodyCorporateOrSraLeviesZar: input.bodyCorporateOrSraLeviesZar,
    estimatedTransferCostsZar: input.estimatedTransferCostsZar,
    totalNonBidCostsZar,
    availableForBidAndCommissionZar,
    maxBidCeilingZar,
    reservePriceVerdict,
    reserveSpreadZar,
    sheriffCommission,
    section118One,
    section118Three,
    pieEvictionCarry,
    validatedCoordinates,
    coverage: {
      parcelMunicipalArrears,
      spatialHazardLayers,
      hasUnknownCoverage:
        parcelMunicipalArrears.status === 'UNKNOWN_COVERAGE' ||
        spatialHazardLayers.status === 'UNKNOWN_COVERAGE',
    },
    citations: {
      rule46a: rule46aCitation,
      section118One: section118OneCitation,
      section118Three: section118ThreeCitation,
      pieActSection4: pieActCitation,
    },
    disclaimers,
  };
}
