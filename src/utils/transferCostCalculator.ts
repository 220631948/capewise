/**
 * ============================================================
 * FILE: src/utils/transferCostCalculator.ts
 * PURPOSE:
 *   Pure, deterministic South African property transfer duty,
 *   conveyancing fee, bond registration fee, Deeds Office levy,
 *   monthly bond amortization, and City of Cape Town FY2026/27
 *   holding-cost calculation module.
 *
 * RESPONSIBILITIES:
 *   - Compute statutory SARS Transfer Duty under the Transfer Duty Act
 *     No. 40 of 1949 (2025/26 & 2026/27 brackets effective 1 April 2025)
 *   - Support VAT-inclusive developer sales (R0 transfer duty with statutory note)
 *   - Estimate indicative transfer conveyancing and bond registration fees
 *     (ex VAT + 15% VAT + indicative disbursements) and prescribed Deeds Office levies
 *   - Compute monthly home-loan amortization (with cash-buyer / 100% deposit R0 handling)
 *   - Delegate City of Cape Town FY2026/27 monthly municipal rates to computeCoctRates()
 *     while respecting ANNEXURE6_FIXED_UTILITIES_VERIFIED
 *
 * ARCHITECTURE ROLE:
 *   Pure domain calculation engine consumed by TransferCostsCalculatorPanel
 *   on the public /transfer-costs route. Zero DOM, network, or browser APIs.
 *
 * KEY ELEMENTS:
 *   - SARS_TRANSFER_DUTY_EFFECTIVE_LABEL
 *   - SARS_TRANSFER_DUTY_BRACKETS_2025_27
 *   - computeSarsTransferDuty()
 *   - estimateTransferConveyancingFees()
 *   - estimateBondRegistrationFees()
 *   - estimateTransferDeedsOfficeLevy()
 *   - estimateBondDeedsOfficeLevy()
 *   - computeMonthlyBondRepayment()
 *   - computeTransferAndHoldingCosts()
 *
 * DEPENDENCIES:
 *   - @/services/SpatialComputationService (computeCoctRates, CoctRatesCategory, ComputeCoctRatesResult)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *
 * DATA FLOW:
 *   Input: Purchase price, deposit, interest rate, bond term, VAT flag, CoCT rates category
 *   Output: Structured upfront cash breakdown, monthly bond & CoCT holding costs, disclaimers
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for public /transfer-costs buyer closing & holding cost page.
 *
 * AI AGENT NOTES:
 *   - Keep pure and SSR-safe; never hardcode CoCT rate factors (always delegate to computeCoctRates()).
 *   - Never include internal governance markers in user-facing notes or disclaimers.
 * ============================================================
 */

import {
  computeCoctRates,
  type CoctRatesCategory,
  type ComputeCoctRatesResult,
} from '@/services/SpatialComputationService';
import { ANNEXURE6_FIXED_UTILITIES_VERIFIED } from '@/config/complianceFlags';

export const SARS_TRANSFER_DUTY_TAX_YEAR = '2025/26 & 2026/27' as const;
export const SARS_TRANSFER_DUTY_EFFECTIVE_DATE = '1 April 2025' as const;
export const SARS_TRANSFER_DUTY_EFFECTIVE_LABEL =
  'SARS 2025/26 & 2026/27 (effective 1 April 2025)' as const;

export const SA_VAT_RATE = 0.15 as const;
export const NCR_MAX_BOND_INITIATION_FEE_INCL_VAT_ZAR = 6037.5 as const;
export const INDICATIVE_TRANSFER_DISBURSEMENTS_INCL_VAT_ZAR = 1850 as const;
export const INDICATIVE_BOND_DISBURSEMENTS_INCL_VAT_ZAR = 1650 as const;

export interface SarsTransferDutyBracket {
  readonly minZar: number;
  readonly maxZar: number;
  readonly thresholdZar: number;
  readonly baseDutyZar: number;
  readonly marginalRate: number;
  readonly label: string;
}

/**
 * Statutory SARS Transfer Duty brackets (Transfer Duty Act No. 40 of 1949),
 * effective 1 April 2025 (2025/26 & 2026/27 tax years).
 */
export const SARS_TRANSFER_DUTY_BRACKETS_2025_27: readonly SarsTransferDutyBracket[] = [
  {
    minZar: 0,
    maxZar: 1_210_000,
    thresholdZar: 0,
    baseDutyZar: 0,
    marginalRate: 0,
    label: 'R0 – R1,210,000 (0% exempt)',
  },
  {
    minZar: 1_210_001,
    maxZar: 1_663_800,
    thresholdZar: 1_210_000,
    baseDutyZar: 0,
    marginalRate: 0.03,
    label: 'R1,210,001 – R1,663,800 (3% above R1,210,000)',
  },
  {
    minZar: 1_663_801,
    maxZar: 2_329_300,
    thresholdZar: 1_663_800,
    baseDutyZar: 13_614,
    marginalRate: 0.06,
    label: 'R1,663,801 – R2,329,300 (R13,614 + 6% above R1,663,800)',
  },
  {
    minZar: 2_329_301,
    maxZar: 2_994_800,
    thresholdZar: 2_329_300,
    baseDutyZar: 53_544,
    marginalRate: 0.08,
    label: 'R2,329,301 – R2,994,800 (R53,544 + 8% above R2,329,300)',
  },
  {
    minZar: 2_994_801,
    maxZar: 13_310_000,
    thresholdZar: 2_994_800,
    baseDutyZar: 106_784,
    marginalRate: 0.11,
    label: 'R2,994,801 – R13,310,000 (R106,784 + 11% above R2,994,800)',
  },
  {
    minZar: 13_310_001,
    maxZar: Infinity,
    thresholdZar: 13_310_000,
    baseDutyZar: 1_241_456,
    marginalRate: 0.13,
    label: 'Above R13,310,000 (R1,241,456 + 13% above R13,310,000)',
  },
] as const;

export interface TransferDutyResult {
  dutyZar: number;
  vatExempt: boolean;
  taxYearLabel: string;
  bracketLabel: string;
  marginalRate: number;
  effectiveRatePct: number;
  statutoryNote: string | null;
}

export interface ConveyancingFeeEstimate {
  professionalFeeExVatZar: number;
  vatZar: number;
  disbursementsInclVatZar: number;
  totalInclVatZar: number;
}

export interface BondRegistrationFeeEstimate {
  professionalFeeExVatZar: number;
  vatZar: number;
  disbursementsInclVatZar: number;
  bankInitiationFeeInclVatZar: number;
  deedsOfficeLevyZar: number;
  totalInclVatZar: number;
}

export interface BondAmortizationResult {
  loanAmountZar: number;
  annualInterestRatePct: number;
  termYears: number;
  totalMonths: number;
  monthlyRepaymentZar: number;
  totalRepaymentZar: number;
  totalInterestZar: number;
}

export interface TransferAndHoldingCostInput {
  purchasePriceZar: number;
  depositZar: number;
  annualInterestRatePct: number;
  bondTermYears: number;
  isVatInclusive: boolean;
  ratesCategory: CoctRatesCategory;
  annexure6FixedVerified?: boolean;
}

export interface TransferAndHoldingCostResult {
  purchasePriceZar: number;
  depositZar: number;
  depositPercent: number;
  loanAmountZar: number;
  isCashPurchase: boolean;
  transferDuty: TransferDutyResult;
  transferConveyancing: ConveyancingFeeEstimate;
  transferDeedsOfficeLevyZar: number;
  totalTransferCostsZar: number;
  bondRegistration: BondRegistrationFeeEstimate;
  totalClosingCostsExDepositZar: number;
  totalUpfrontCashNeededZar: number;
  bondAmortization: BondAmortizationResult;
  coctRates: ComputeCoctRatesResult;
  totalMonthlyHoldingCostZar: number;
  disclaimers: string[];
}

function roundRand(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.round(value);
}

/**
 * Computes statutory SARS Transfer Duty for a South African property purchase.
 * VAT-inclusive transactions from a VAT-registered vendor are exempt (R0 duty).
 */
export function computeSarsTransferDuty(
  purchasePriceZar: number,
  isVatInclusive = false
): TransferDutyResult {
  const safePrice = Number.isFinite(purchasePriceZar) && purchasePriceZar > 0 ? purchasePriceZar : 0;

  if (isVatInclusive) {
    return {
      dutyZar: 0,
      vatExempt: true,
      taxYearLabel: SARS_TRANSFER_DUTY_EFFECTIVE_LABEL,
      bracketLabel: 'VAT-inclusive transaction (0% Transfer Duty)',
      marginalRate: 0,
      effectiveRatePct: 0,
      statutoryNote:
        'VAT-inclusive developer or vendor sales are exempt from SARS Transfer Duty under Section 9(15) of the Transfer Duty Act No. 40 of 1949 because VAT replaces transfer duty.',
    };
  }

  if (safePrice <= 1_210_000) {
    return {
      dutyZar: 0,
      vatExempt: false,
      taxYearLabel: SARS_TRANSFER_DUTY_EFFECTIVE_LABEL,
      bracketLabel: SARS_TRANSFER_DUTY_BRACKETS_2025_27[0].label,
      marginalRate: 0,
      effectiveRatePct: 0,
      statutoryNote: null,
    };
  }

  const bracket =
    SARS_TRANSFER_DUTY_BRACKETS_2025_27.find((b) => safePrice <= b.maxZar) ??
    SARS_TRANSFER_DUTY_BRACKETS_2025_27[SARS_TRANSFER_DUTY_BRACKETS_2025_27.length - 1];

  const rawDuty = bracket.baseDutyZar + (safePrice - bracket.thresholdZar) * bracket.marginalRate;
  const dutyZar = roundRand(rawDuty);
  const effectiveRatePct = safePrice > 0 ? Number(((dutyZar / safePrice) * 100).toFixed(2)) : 0;

  return {
    dutyZar,
    vatExempt: false,
    taxYearLabel: SARS_TRANSFER_DUTY_EFFECTIVE_LABEL,
    bracketLabel: bracket.label,
    marginalRate: bracket.marginalRate,
    effectiveRatePct,
    statutoryNote: null,
  };
}

/**
 * Indicative tiered conveyancing attorney professional fee (ex VAT),
 * aligned with South African Legal Practice Council guideline tiers.
 */
function computeGuidelineAttorneyFeeExVat(amountZar: number): number {
  if (!Number.isFinite(amountZar) || amountZar <= 0) return 0;

  if (amountZar <= 100_000) {
    return 6_200;
  }
  if (amountZar <= 500_000) {
    const steps = Math.ceil((amountZar - 100_000) / 50_000);
    return 6_200 + steps * 950;
  }
  if (amountZar <= 1_000_000) {
    const steps = Math.ceil((amountZar - 500_000) / 100_000);
    return 13_800 + steps * 1_950;
  }
  if (amountZar <= 5_000_000) {
    const steps = Math.ceil((amountZar - 1_000_000) / 200_000);
    return 23_550 + steps * 1_950;
  }
  const steps = Math.ceil((amountZar - 5_000_000) / 500_000);
  return 62_550 + steps * 2_600;
}

/**
 * Indicative transfer conveyancing fee estimate (professional fee + 15% VAT + disbursements).
 */
export function estimateTransferConveyancingFees(purchasePriceZar: number): ConveyancingFeeEstimate {
  if (!Number.isFinite(purchasePriceZar) || purchasePriceZar <= 0) {
    return {
      professionalFeeExVatZar: 0,
      vatZar: 0,
      disbursementsInclVatZar: 0,
      totalInclVatZar: 0,
    };
  }

  const professionalFeeExVatZar = computeGuidelineAttorneyFeeExVat(purchasePriceZar);
  const vatZar = roundRand(professionalFeeExVatZar * SA_VAT_RATE);
  const disbursementsInclVatZar = INDICATIVE_TRANSFER_DISBURSEMENTS_INCL_VAT_ZAR;

  return {
    professionalFeeExVatZar,
    vatZar,
    disbursementsInclVatZar,
    totalInclVatZar: professionalFeeExVatZar + vatZar + disbursementsInclVatZar,
  };
}

/**
 * Prescribed Deeds Office registration levy estimate for property transfers (zero-rated).
 */
export function estimateTransferDeedsOfficeLevy(purchasePriceZar: number): number {
  if (!Number.isFinite(purchasePriceZar) || purchasePriceZar <= 0) return 0;
  if (purchasePriceZar <= 100_000) return 48;
  if (purchasePriceZar <= 200_000) return 105;
  if (purchasePriceZar <= 300_000) return 652;
  if (purchasePriceZar <= 600_000) return 812;
  if (purchasePriceZar <= 800_000) return 1_142;
  if (purchasePriceZar <= 1_000_000) return 1_310;
  if (purchasePriceZar <= 2_000_000) return 1_475;
  if (purchasePriceZar <= 4_000_000) return 2_043;
  if (purchasePriceZar <= 6_000_000) return 2_477;
  if (purchasePriceZar <= 8_000_000) return 2_952;
  if (purchasePriceZar <= 10_000_000) return 3_453;
  if (purchasePriceZar <= 15_000_000) return 4_113;
  if (purchasePriceZar <= 20_000_000) return 4_940;
  return 6_581;
}

/**
 * Prescribed Deeds Office registration levy estimate for mortgage bonds (zero-rated).
 * Returns R0 when loanAmountZar <= 0 (cash buyer).
 */
export function estimateBondDeedsOfficeLevy(loanAmountZar: number): number {
  if (!Number.isFinite(loanAmountZar) || loanAmountZar <= 0) return 0;
  if (loanAmountZar <= 150_000) return 505;
  if (loanAmountZar <= 300_000) return 652;
  if (loanAmountZar <= 600_000) return 812;
  if (loanAmountZar <= 800_000) return 1_142;
  if (loanAmountZar <= 1_000_000) return 1_310;
  if (loanAmountZar <= 2_000_000) return 1_475;
  if (loanAmountZar <= 4_000_000) return 2_043;
  if (loanAmountZar <= 6_000_000) return 2_477;
  if (loanAmountZar <= 8_000_000) return 2_952;
  if (loanAmountZar <= 10_000_000) return 3_453;
  if (loanAmountZar <= 15_000_000) return 4_113;
  if (loanAmountZar <= 20_000_000) return 4_940;
  if (loanAmountZar <= 30_000_000) return 5_759;
  return 8_225;
}

/**
 * Indicative bond registration fee estimate (attorney fee + 15% VAT + disbursements
 * + NCR maximum bank initiation fee + Deeds Office bond levy).
 * Returns R0 across all fields when loanAmountZar <= 0 (100% deposit / cash buyer).
 */
export function estimateBondRegistrationFees(loanAmountZar: number): BondRegistrationFeeEstimate {
  if (!Number.isFinite(loanAmountZar) || loanAmountZar <= 0) {
    return {
      professionalFeeExVatZar: 0,
      vatZar: 0,
      disbursementsInclVatZar: 0,
      bankInitiationFeeInclVatZar: 0,
      deedsOfficeLevyZar: 0,
      totalInclVatZar: 0,
    };
  }

  const professionalFeeExVatZar = computeGuidelineAttorneyFeeExVat(loanAmountZar);
  const vatZar = roundRand(professionalFeeExVatZar * SA_VAT_RATE);
  const disbursementsInclVatZar = INDICATIVE_BOND_DISBURSEMENTS_INCL_VAT_ZAR;
  const bankInitiationFeeInclVatZar = roundRand(NCR_MAX_BOND_INITIATION_FEE_INCL_VAT_ZAR);
  const deedsOfficeLevyZar = estimateBondDeedsOfficeLevy(loanAmountZar);

  return {
    professionalFeeExVatZar,
    vatZar,
    disbursementsInclVatZar,
    bankInitiationFeeInclVatZar,
    deedsOfficeLevyZar,
    totalInclVatZar:
      professionalFeeExVatZar +
      vatZar +
      disbursementsInclVatZar +
      bankInitiationFeeInclVatZar +
      deedsOfficeLevyZar,
  };
}

/**
 * Standard fixed-rate monthly bond amortization schedule summary.
 */
export function computeMonthlyBondRepayment(
  loanAmountZar: number,
  annualInterestRatePct: number,
  termYears: number
): BondAmortizationResult {
  const safeLoan = Number.isFinite(loanAmountZar) && loanAmountZar > 0 ? loanAmountZar : 0;
  const safeRate =
    Number.isFinite(annualInterestRatePct) && annualInterestRatePct >= 0
      ? annualInterestRatePct
      : 0;
  const safeTerm = Number.isFinite(termYears) && termYears > 0 ? Math.round(termYears) : 0;
  const totalMonths = safeTerm * 12;

  if (safeLoan <= 0 || totalMonths <= 0) {
    return {
      loanAmountZar: safeLoan,
      annualInterestRatePct: safeRate,
      termYears: safeTerm,
      totalMonths,
      monthlyRepaymentZar: 0,
      totalRepaymentZar: 0,
      totalInterestZar: 0,
    };
  }

  const monthlyRate = safeRate / 100 / 12;
  const exactMonthly =
    monthlyRate === 0
      ? safeLoan / totalMonths
      : (safeLoan * (monthlyRate * Math.pow(1 + monthlyRate, totalMonths))) /
        (Math.pow(1 + monthlyRate, totalMonths) - 1);

  const monthlyRepaymentZar = roundRand(exactMonthly);
  const totalRepaymentZar = roundRand(exactMonthly * totalMonths);
  const totalInterestZar = Math.max(0, roundRand(totalRepaymentZar - safeLoan));

  return {
    loanAmountZar: roundRand(safeLoan),
    annualInterestRatePct: safeRate,
    termYears: safeTerm,
    totalMonths,
    monthlyRepaymentZar,
    totalRepaymentZar,
    totalInterestZar,
  };
}

/**
 * Computes combined upfront closing cash, SARS transfer duty, bond registration,
 * monthly bond repayment, and live City of Cape Town FY2026/27 municipal rates.
 */
export function computeTransferAndHoldingCosts(
  input: TransferAndHoldingCostInput
): TransferAndHoldingCostResult {
  const purchasePriceZar =
    Number.isFinite(input.purchasePriceZar) && input.purchasePriceZar > 0
      ? roundRand(input.purchasePriceZar)
      : 0;
  const rawDeposit =
    Number.isFinite(input.depositZar) && input.depositZar > 0 ? roundRand(input.depositZar) : 0;
  const depositZar = Math.min(rawDeposit, purchasePriceZar);
  const loanAmountZar = Math.max(0, purchasePriceZar - depositZar);
  const isCashPurchase = loanAmountZar === 0;
  const depositPercent =
    purchasePriceZar > 0 ? Number(((depositZar / purchasePriceZar) * 100).toFixed(1)) : 0;

  const transferDuty = computeSarsTransferDuty(purchasePriceZar, input.isVatInclusive);
  const transferConveyancing = estimateTransferConveyancingFees(purchasePriceZar);
  const transferDeedsOfficeLevyZar = estimateTransferDeedsOfficeLevy(purchasePriceZar);
  const totalTransferCostsZar =
    transferDuty.dutyZar + transferConveyancing.totalInclVatZar + transferDeedsOfficeLevyZar;

  const bondRegistration = estimateBondRegistrationFees(loanAmountZar);
  const totalClosingCostsExDepositZar = totalTransferCostsZar + bondRegistration.totalInclVatZar;
  const totalUpfrontCashNeededZar = depositZar + totalClosingCostsExDepositZar;

  const bondAmortization = computeMonthlyBondRepayment(
    loanAmountZar,
    input.annualInterestRatePct,
    input.bondTermYears
  );

  const annexure6FixedVerified =
    input.annexure6FixedVerified ?? ANNEXURE6_FIXED_UTILITIES_VERIFIED;

  const coctRates = computeCoctRates({
    marketValueZar: purchasePriceZar,
    category: input.ratesCategory,
    includeFixedUtilities: false,
    annexure6FixedVerified,
  });

  const totalMonthlyHoldingCostZar =
    bondAmortization.monthlyRepaymentZar + coctRates.monthlyRatesZar;

  const disclaimers: string[] = [
    `Transfer duty is calculated using the ${SARS_TRANSFER_DUTY_EFFECTIVE_LABEL} brackets under the Transfer Duty Act No. 40 of 1949.`,
    'Conveyancing attorney fees, bond registration tariffs, Deeds Office levies, and bank initiation fees are indicative estimates only and do not replace formal attorney quotations, bank bond offers, or SARS transfer duty assessments.',
    'Monthly City of Cape Town property rates are indicative FY2026/27 post-SAPOA estimates assuming the purchase price approximates the municipal valuation roll; fixed water, sanitation, and refuse availability charges are excluded.',
  ];

  return {
    purchasePriceZar,
    depositZar,
    depositPercent,
    loanAmountZar,
    isCashPurchase,
    transferDuty,
    transferConveyancing,
    transferDeedsOfficeLevyZar,
    totalTransferCostsZar,
    bondRegistration,
    totalClosingCostsExDepositZar,
    totalUpfrontCashNeededZar,
    bondAmortization,
    coctRates,
    totalMonthlyHoldingCostZar,
    disclaimers,
  };
}
