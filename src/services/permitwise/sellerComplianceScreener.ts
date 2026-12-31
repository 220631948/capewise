/**
 * ============================================================
 * FILE: src/services/permitwise/sellerComplianceScreener.ts
 * PURPOSE:
 *   Pure domain service for the public Cape Town Seller Pre-Listing
 *   Compliance Screener (/sell-ready). Computes indicative FY2026/27
 *   Section 118 advance rates clearance buffers and evaluates the
 *   deterministic five-certificate Cape Town transfer Compliance
 *   Certificate (CoC) readiness checklist.
 *
 * RESPONSIBILITIES:
 *   - Reuse computeCoctRates and COCT_POST_SAPOA_2026_27_FACTORS from
 *     src/services/municipalRatesService.ts for FY2026/27 property rates
 *   - Compute configurable 2-month to 5-month Section 118 advance
 *     collection buffers without including unverified Annexure 6 fixed
 *     utility charges in verified numeric totals when
 *     ANNEXURE6_FIXED_UTILITIES_VERIFIED is false
 *   - Evaluate deterministic 5-CoC readiness rules (Electrical, Water,
 *     Beetle, Gas, Electric Fence) with every item linked to a verified
 *     entry in STATUTORY_CITATION_REGISTRY
 *
 * ARCHITECTURE ROLE:
 *   Framework-free, zero-I/O pure domain module consumed by
 *   SellReadyPage.tsx and unit tests.
 *
 * KEY ELEMENTS:
 *   - computeSection118ClearanceBuffer
 *   - evaluateTransferCocChecklist
 *   - SELL_READY_ADVANCE_MONTH_OPTIONS
 *   - Section118ClearanceInput / Section118ClearanceResult
 *   - TransferCocInput / TransferCocChecklistResult
 *
 * DEPENDENCIES:
 *   - @/services/municipalRatesService (computeCoctRates, COCT_POST_SAPOA_2026_27_FACTORS)
 *   - @/config/complianceFlags (ANNEXURE6_FIXED_UTILITIES_VERIFIED)
 *   - ./statutoryCitationRegistry (getStatutoryCitation)
 *
 * DATA FLOW:
 *   Input: Market valuation (ZAR), rating category, advance collection
 *          months (2..5), and property feature flags
 *   Output: Indicative Section 118 advance buffer and 5-CoC checklist
 *           with verified statutory citations and advisory notices
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for dedicated /sell-ready seller compliance
 *     screener and citation pack.
 *
 * AI AGENT NOTES:
 *   - Never hardcode CoCT rate factors; always delegate to computeCoctRates.
 *   - Never add unverified COCT_ANNEXURE6_2026_27_METER_CHARGES into
 *     verified numeric totals while ANNEXURE6_FIXED_UTILITIES_VERIFIED is false.
 *   - Do not fabricate live 2025-2026 CoCT Section 118 turnaround benchmarks.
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
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
  type StatutoryCitationKey,
} from './statutoryCitationRegistry';

export const SELL_READY_MIN_ADVANCE_MONTHS = 2;
export const SELL_READY_MAX_ADVANCE_MONTHS = 5;
export const SELL_READY_DEFAULT_ADVANCE_MONTHS = 4;

export const SELL_READY_ADVANCE_MONTH_OPTIONS = [2, 3, 4, 5] as const;
export type SellReadyAdvanceMonths = (typeof SELL_READY_ADVANCE_MONTH_OPTIONS)[number];

export type SellerWaterSupplyType = 'municipal' | 'borehole' | 'both';

export type CocRequirementStatus =
  | 'REQUIRED'
  | 'CONTRACTUAL'
  | 'VERIFY_CONNECTION'
  | 'NOT_APPLICABLE';

export interface Section118ClearanceInput {
  marketValueZar: number;
  category: CoctRatesCategory;
  advanceMonths: number;
  /** Optional test override; defaults to compile-time ANNEXURE6_FIXED_UTILITIES_VERIFIED. */
  annexure6FixedVerified?: boolean;
}

export interface Section118ClearanceResult {
  marketValueZar: number;
  category: CoctRatesCategory;
  advanceMonths: SellReadyAdvanceMonths;
  rates: ComputeCoctRatesResult;
  monthlyRatesZar: number;
  annualRatesZar: number;
  advanceRatesBufferZar: number;
  residentialExemptionZar: number;
  residentialExemptionCapZar: number;
  fixedUtilitiesProvisional: boolean;
  verifiedFixedUtilitiesBufferZar: number | null;
  verifiedTotalBufferZar: number;
  utilityScheduleNotice: string;
  citation: StatutoryCitationEntry;
  disclaimers: string[];
}

export interface TransferCocInput {
  hasGas: boolean;
  hasElectricFence: boolean;
  waterSource: SellerWaterSupplyType;
  includeBeetleClause: boolean;
}

export interface TransferCocChecklistItem {
  id: 'electrical' | 'water' | 'beetle' | 'gas' | 'electric_fence';
  title: string;
  status: CocRequirementStatus;
  statusLabel: string;
  statutoryBasisType: 'STATUTORY' | 'CONTRACTUAL';
  summary: string;
  actionNote: string;
  citationKey: StatutoryCitationKey;
  citation: StatutoryCitationEntry;
}

export interface TransferCocChecklistResult {
  items: TransferCocChecklistItem[];
  requiredCount: number;
  contractualCount: number;
  verifyCount: number;
  notApplicableCount: number;
  summaryLine: string;
}

export function clampAdvanceMonths(months: number): SellReadyAdvanceMonths {
  if (!Number.isFinite(months)) {
    return SELL_READY_DEFAULT_ADVANCE_MONTHS;
  }
  const rounded = Math.round(months);
  if (rounded <= SELL_READY_MIN_ADVANCE_MONTHS) return 2;
  if (rounded === 3) return 3;
  if (rounded === 4) return 4;
  return 5;
}

/**
 * Compute an indicative Section 118 advance rates clearance cash-flow buffer
 * for a Cape Town property transfer over a configurable 2-month to 5-month
 * municipal advance collection window.
 */
export function computeSection118ClearanceBuffer(
  input: Section118ClearanceInput
): Section118ClearanceResult {
  const { marketValueZar, category } = input;
  if (!Number.isFinite(marketValueZar) || marketValueZar < 0) {
    throw new RangeError('Market valuation must be a non-negative finite ZAR amount.');
  }

  const advanceMonths = clampAdvanceMonths(input.advanceMonths);
  const annexure6FixedVerified =
    input.annexure6FixedVerified ?? ANNEXURE6_FIXED_UTILITIES_VERIFIED;

  const rates = computeCoctRates({
    marketValueZar,
    category,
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

  const verifiedTotalBufferZar =
    verifiedFixedUtilitiesBufferZar !== null
      ? Math.round((advanceRatesBufferZar + verifiedFixedUtilitiesBufferZar) * 100) / 100
      : advanceRatesBufferZar;

  const utilityScheduleNotice = fixedUtilitiesVerified
    ? 'Verified City of Cape Town FY2026/27 fixed water, sanitation, and refuse availability charges are included above.'
    : 'Provisional — excluded from verified totals: City of Cape Town FY2026/27 fixed water, sanitation, and refuse availability charges are pending primary Annexure 6 tariff PDF verification. Budget separately for fixed availability charges, metered water/electricity usage, and any existing arrears.';

  const citation = getStatutoryCitation('MSA_SECTION_118_RATES_CLEARANCE');

  const disclaimers = [
    'Advisory estimate only: this calculation estimates advance FY2026/27 post-SAPOA property rates and does not replace an official City of Cape Town Section 118 clearance figure or conveyancer statement.',
    'Excludes historical arrears, interest, metered water and electricity consumption, special rating area (SRA) levies, and sectional title body corporate levies.',
    'City of Cape Town municipal clearance processing times vary by account status and meter-reading verification; confirm current timelines directly with your transferring conveyancer.',
  ];

  return {
    marketValueZar,
    category,
    advanceMonths,
    rates,
    monthlyRatesZar: rates.monthlyRatesZar,
    annualRatesZar: rates.annualRatesZar,
    advanceRatesBufferZar,
    residentialExemptionZar: COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionZar,
    residentialExemptionCapZar: COCT_POST_SAPOA_2026_27_FACTORS.residentialExemptionCapZar,
    fixedUtilitiesProvisional: !fixedUtilitiesVerified,
    verifiedFixedUtilitiesBufferZar,
    verifiedTotalBufferZar,
    utilityScheduleNotice,
    citation,
    disclaimers,
  };
}

/**
 * Evaluate the deterministic 5-CoC readiness checklist for a Cape Town property
 * transfer, linking every item directly to STATUTORY_CITATION_REGISTRY.
 */
export function evaluateTransferCocChecklist(
  input: TransferCocInput
): TransferCocChecklistResult {
  const electricalCitation = getStatutoryCitation('OHS_ELECTRICAL_COC');
  const waterCitation = getStatutoryCitation('COCT_WATER_BYLAW_SECTION_14_COC');
  const beetleCitation = getStatutoryCitation('WESTERN_CAPE_BEETLE_COC');
  const gasCitation = getStatutoryCitation('OHS_GAS_COC');
  const electricFenceCitation = getStatutoryCitation('OHS_ELECTRIC_FENCE_COC');

  const waterItem: TransferCocChecklistItem =
    input.waterSource === 'borehole'
      ? {
          id: 'water',
          title: 'Water / Plumbing Certificate of Compliance',
          status: 'VERIFY_CONNECTION',
          statusLabel: 'Verify Municipal Connection',
          statutoryBasisType: 'STATUTORY',
          summary:
            'Even where a borehole supplies household water, confirm with an accredited plumber whether a City of Cape Town municipal water connection or meter remains on the erf.',
          actionNote:
            'If any municipal water connection exists on the erf, a City of Cape Town Water By-law Section 14 certificate is required before transfer.',
          citationKey: 'COCT_WATER_BYLAW_SECTION_14_COC',
          citation: waterCitation,
        }
      : {
          id: 'water',
          title: 'Water / Plumbing Certificate of Compliance',
          status: 'REQUIRED',
          statusLabel: 'Required for Transfer',
          statutoryBasisType: 'STATUTORY',
          summary:
            input.waterSource === 'both'
              ? 'Properties with municipal water and a borehole require an accredited plumber to certify the municipal installation and confirm no cross-connection exists.'
              : 'Required by the City of Cape Town before transfer of any property connected to the municipal water supply.',
          actionNote:
            'Book a City-accredited plumber to inspect meter registration, leaks, hot-water cylinder compliance, and stormwater separation.',
          citationKey: 'COCT_WATER_BYLAW_SECTION_14_COC',
          citation: waterCitation,
        };

  const beetleItem: TransferCocChecklistItem = input.includeBeetleClause
    ? {
        id: 'beetle',
        title: 'Beetle (Wood-Destroying Organism) Certificate',
        status: 'CONTRACTUAL',
        statusLabel: 'Standard Western Cape Clause',
        statutoryBasisType: 'CONTRACTUAL',
        summary:
          'Not mandated by national statute, but standard in Western Cape Offers to Purchase and frequently required by mortgage lenders.',
        actionNote:
          'Arrange a SAPCA-registered inspector to check accessible structural timber unless the sale agreement expressly excludes the beetle clause.',
        citationKey: 'WESTERN_CAPE_BEETLE_COC',
        citation: beetleCitation,
      }
    : {
        id: 'beetle',
        title: 'Beetle (Wood-Destroying Organism) Certificate',
        status: 'NOT_APPLICABLE',
        statusLabel: 'Excluded by Seller Toggle',
        statutoryBasisType: 'CONTRACTUAL',
        summary:
          'Marked excluded for this screening. Note that buyers or mortgage banks in the Western Cape may still request a beetle clause during Offer to Purchase negotiation.',
        actionNote:
          'Confirm with your estate agent and conveyancer whether the signed Offer to Purchase waives the beetle inspection clause.',
        citationKey: 'WESTERN_CAPE_BEETLE_COC',
        citation: beetleCitation,
      };

  const gasItem: TransferCocChecklistItem = input.hasGas
    ? {
        id: 'gas',
        title: 'Gas Certificate of Conformity',
        status: 'REQUIRED',
        statusLabel: 'Required for Transfer',
        statutoryBasisType: 'STATUTORY',
        summary:
          'Required on change of ownership whenever permanent gas hobs, fireplaces, water heaters, or piped LPG installations are fitted.',
        actionNote:
          'Obtain a Certificate of Conformity from a SAQCC Gas registered practitioner before lodgement.',
        citationKey: 'OHS_GAS_COC',
        citation: gasCitation,
      }
    : {
        id: 'gas',
        title: 'Gas Certificate of Conformity',
        status: 'NOT_APPLICABLE',
        statusLabel: 'Not Applicable',
        statutoryBasisType: 'STATUTORY',
        summary:
          'Not required when no permanent LPG or piped gas installation is installed on the property.',
        actionNote:
          'If a freestanding gas hob or built-in braai is connected to fixed piping, toggle Gas Appliances on above.',
        citationKey: 'OHS_GAS_COC',
        citation: gasCitation,
      };

  const electricFenceItem: TransferCocChecklistItem = input.hasElectricFence
    ? {
        id: 'electric_fence',
        title: 'Electric Fence System Certificate',
        status: 'REQUIRED',
        statusLabel: 'Required for Transfer',
        statutoryBasisType: 'STATUTORY',
        summary:
          'Required on transfer whenever an electrified security fence is installed on the property (or confirmed via body corporate compliance in sectional title schemes).',
        actionNote:
          'Ensure a registered Electric Fence System Installer certificate is handed to the transferring conveyancer.',
        citationKey: 'OHS_ELECTRIC_FENCE_COC',
        citation: electricFenceCitation,
      }
    : {
        id: 'electric_fence',
        title: 'Electric Fence System Certificate',
        status: 'NOT_APPLICABLE',
        statusLabel: 'Not Applicable',
        statutoryBasisType: 'STATUTORY',
        summary:
          'Not required when no electrified security fence is installed on the property.',
        actionNote:
          'Toggle Electric Fence on above if perimeter energisers or electrified strands are fitted.',
        citationKey: 'OHS_ELECTRIC_FENCE_COC',
        citation: electricFenceCitation,
      };

  const items: TransferCocChecklistItem[] = [
    {
      id: 'electrical',
      title: 'Electrical Certificate of Compliance',
      status: 'REQUIRED',
      statusLabel: 'Required for Transfer',
      statutoryBasisType: 'STATUTORY',
      summary:
        'Mandatory on transfer of ownership for every electrified property in South Africa. Must be issued by a registered electrical contractor and not older than two years (with no subsequent alterations).',
      actionNote:
        'Confirm your existing certificate is under 2 years old and covers solar inverters, DB boards, and pool pumps, or book a fresh inspection.',
      citationKey: 'OHS_ELECTRICAL_COC',
      citation: electricalCitation,
    },
    waterItem,
    beetleItem,
    gasItem,
    electricFenceItem,
  ];

  const requiredCount = items.filter((item) => item.status === 'REQUIRED').length;
  const contractualCount = items.filter((item) => item.status === 'CONTRACTUAL').length;
  const verifyCount = items.filter((item) => item.status === 'VERIFY_CONNECTION').length;
  const notApplicableCount = items.filter((item) => item.status === 'NOT_APPLICABLE').length;

  const activeCount = requiredCount + contractualCount + verifyCount;
  const summaryLine = `${requiredCount} statutory required · ${contractualCount} contractual · ${verifyCount > 0 ? `${verifyCount} to verify · ` : ''}${activeCount} of 5 transfer certificates to prepare`;

  return {
    items,
    requiredCount,
    contractualCount,
    verifyCount,
    notApplicableCount,
    summaryLine,
  };
}
