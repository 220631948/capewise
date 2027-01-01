/**
 * ============================================================
 * FILE: src/services/permitwise/CompensationCalculatorService.ts
 * PURPOSE:
 *   Pure-TypeScript partial-taking compensation, servitude encumbrance
 *   valuation, and Expropriation Act 13 of 2024 Section 12(3) nil-compensation
 *   risk screening service. Composes with `calculatePropertyValuation` and
 *   `filterAndRankComparables` in `src/services/valuationService.ts` and
 *   verified citations in `src/services/permitwise/statutoryCitationRegistry.ts`.
 *
 * RESPONSIBILITIES:
 *   - Compute before-and-after market valuation using comparable sales or
 *     municipal roll fallback via `valuationService.ts`.
 *   - Quantify severed land value, injurious affection from bulk/setback loss
 *     or uneconomic remnant sterilization, and servitude encumbrance discounts.
 *   - Evaluate structured Expropriation Act 13 of 2024 Section 12(3)
 *     nil-compensation screening inputs into a transparent advisory risk band.
 *   - Surface Sections 7 to 11 procedural milestones and verified statutory
 *     citations with fail-closed provenance and advisory disclaimers.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by `PartialTakingSimulator.tsx` and unit
 *   tests. Stateless; no I/O, no DOM, no Firestore or Express dependencies.
 *
 * KEY ELEMENTS:
 *   - calculatePartialTakingCompensation(input): PartialTakingCompensationResult
 *   - evaluateNilCompensationRisk(inputs): NilCompensationScreeningResult
 *   - EXPROPRIATION_PROCEDURAL_MILESTONES (Sections 7 to 11)
 *   - SERVITUDE_DISCOUNT_FACTORS
 *
 * DEPENDENCIES:
 *   - ../valuationService (calculatePropertyValuation, filterAndRankComparables)
 *   - ../../types/valuation (ComparableSale, ComparableFilterOptions, ConfidenceCategory)
 *   - ./PartialTakingService (PartialTakingSimulationResult, PartialTakingEvidenceStatus)
 *   - ./statutoryCitationRegistry (getStatutoryCitation, StatutoryCitationEntry)
 *
 * DATA FLOW:
 *   Input:  PartialTakingSimulationResult + valuation context + optional Section 12(3) inputs
 *   Output: PartialTakingCompensationResult (before/after market value, severed value,
 *           injurious affection, servitude discount, total exposure, Section 12(3) risk,
 *           Sections 7-11 milestones, citations, provenance, disclaimer)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for Expropriation Act 13 of 2024 compensation and
 *     servitude encumbrance valuation modeling.
 *
 * AI AGENT NOTES:
 *   - Never hardcode municipal rates tariffs (coctFY2025 lives in SpatialComputationService).
 *   - Always emit fail-closed provenance (`USER_SUPPLIED_UNVERIFIED` / `UNKNOWN_COVERAGE`)
 *     and a clear advisory disclaimer.
 * ============================================================
 */

import {
  calculatePropertyValuation,
  filterAndRankComparables,
} from '../valuationService';
import type {
  ComparableFilterOptions,
  ComparableSale,
  ConfidenceCategory,
} from '../../types/valuation';
import type {
  PartialTakingEvidenceStatus,
  PartialTakingSimulationResult,
} from './PartialTakingService';
import {
  getStatutoryCitation,
  type StatutoryCitationEntry,
} from './statutoryCitationRegistry';

export type ServitudeType = 'stormwater' | 'electrical' | 'sewer' | 'right_of_way' | 'other';

export const SERVITUDE_DISCOUNT_FACTORS: Readonly<Record<ServitudeType, number>> = Object.freeze({
  stormwater: 0.65,
  electrical: 0.6,
  sewer: 0.55,
  right_of_way: 0.5,
  other: 0.5,
});

export interface NilCompensationScreeningInputs {
  /** Section 12(3)(a): Land not used, owner's main purpose is not development/income, held solely for appreciation. */
  heldSolelyForSpeculation?: boolean;
  /** Section 12(3)(b): Organ of state holds land not used for core functions and unlikely to be required in future. */
  organOfStateUnusedLand?: boolean;
  /** Section 12(3)(c): Owner has abandoned the land by failing to exercise control despite being reasonably capable. */
  ownerAbandonedLand?: boolean;
  /** Section 12(3)(d): Market value is equivalent to or less than present value of direct state investment/subsidy. */
  stateSubsidyExceedsMarketValue?: boolean;
  /** Public health, safety, or physical risk context relevant to equitable balance. */
  posesHealthSafetyRisk?: boolean;
}

export type NilCompensationRiskBand = 'LOW' | 'ELEVATED' | 'HIGH_STATUTORY_SCRUTINY';

export interface NilCompensationTriggeredCriterion {
  code: string;
  sectionRef: string;
  label: string;
  detail: string;
}

export interface ExpropriationProceduralMilestone {
  section: string;
  title: string;
  summary: string;
}

export interface NilCompensationScreeningResult {
  riskBand: NilCompensationRiskBand;
  triggeredCriteria: NilCompensationTriggeredCriterion[];
  summary: string;
  statutoryCitations: StatutoryCitationEntry[];
  proceduralMilestones: ExpropriationProceduralMilestone[];
  advisoryNote: string;
}

export interface CompensationValuationContext {
  parcelCoordinates?: [number, number];
  municipality?: string;
  recentSalesNearby?: ComparableSale[];
  comparableFilterOptions?: Partial<ComparableFilterOptions>;
  landValueZar?: number;
  improvementValueZar?: number;
  servitudeType?: ServitudeType;
  /** Optional custom servitude encumbrance discount factor in (0, 1]. */
  customServitudeDiscountFactor?: number;
}

export interface PartialTakingCompensationInput {
  simulation: PartialTakingSimulationResult;
  valuation: CompensationValuationContext;
  nilCompensationScreening?: NilCompensationScreeningInputs;
}

export interface PartialTakingCompensationResult {
  mode: PartialTakingSimulationResult['mode'];
  valuationMethod: string;
  confidenceScore: number | null;
  confidenceCategory: ConfidenceCategory | null;
  comparablesUsedCount: number;
  beforeMarketValueZar: number | null;
  afterMarketValueZar: number | null;
  unitLandValuePerSqmZar: number | null;
  severedLandValueZar: number | null;
  injuriousAffectionZar: number | null;
  servitudeDiscountFactor: number | null;
  servitudeEncumbranceDiscountZar: number | null;
  totalEstimatedCompensationZar: number | null;
  totalValueImpactPct: number | null;
  injuriousAffectionDrivers: string[];
  nilCompensationScreening: NilCompensationScreeningResult;
  statutoryCitations: StatutoryCitationEntry[];
  evidenceStatus: PartialTakingEvidenceStatus;
  authoritativeLayerCoverage: PartialTakingEvidenceStatus;
  advisoryDisclaimer: string;
}

export const EXPROPRIATION_PROCEDURAL_MILESTONES: readonly ExpropriationProceduralMilestone[] =
  Object.freeze([
    {
      section: 'Section 7',
      title: 'Notice of Intention to Expropriate & Investigation',
      summary:
        'Expropriating authority investigates suitability, serves written notice of intention, and invites owner and holder-of-rights objections or compensation statements.',
    },
    {
      section: 'Section 8',
      title: 'Notice of Expropriation',
      summary:
        'Formal written notice specifying property description, date of expropriation, possession date, and initial offer of compensation.',
    },
    {
      section: 'Section 9',
      title: 'Vesting of Ownership & Taking Possession',
      summary:
        'Ownership vests in the expropriating authority on the expropriation date; possession transfers on the agreed or notified date subject to statutory safeguards.',
    },
    {
      section: 'Section 10',
      title: 'Verification of Unregistered Rights',
      summary:
        'Authority verifies unregistered rights (such as leases, servitudes, or customary interests) disclosed after service of the notice.',
    },
    {
      section: 'Section 11',
      title: 'Offer, Negotiation & Determination of Compensation',
      summary:
        'Formal compensation offer, counter-claim exchange, mediation, or court determination applying Section 12 just-and-equitable principles.',
    },
  ]);

export const COMPENSATION_ADVISORY_DISCLAIMER =
  'Decision-support valuation and legal screening estimate only. Simulated compensation figures and Section 12(3) risk indicators are NOT a formal registered property valuation certificate or legal opinion. Actual compensation under Constitution Section 25(2)-(3) and Expropriation Act 13 of 2024 depends on verified comparables, title deed searches, and agreement or court determination.';

function roundZar(value: number): number {
  return Math.round(value);
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Screens structured parcel ownership/use attributes against Expropriation Act 13 of 2024
 * Section 12(3) nil-compensation circumstances and returns transparent advisory milestones.
 */
export function evaluateNilCompensationRisk(
  inputs?: NilCompensationScreeningInputs,
): NilCompensationScreeningResult {
  const triggeredCriteria: NilCompensationTriggeredCriterion[] = [];

  if (inputs?.heldSolelyForSpeculation) {
    triggeredCriteria.push({
      code: 'S12_3_A_SPECULATION',
      sectionRef: 'Expropriation Act 13 of 2024 Section 12(3)(a)',
      label: 'Land held solely for appreciation without development or income use',
      detail:
        'Parcel is not being used and the owner’s main purpose is not to develop the land or use it to generate income, but to benefit from appreciation of its market value.',
    });
  }

  if (inputs?.organOfStateUnusedLand) {
    triggeredCriteria.push({
      code: 'S12_3_B_ORGAN_OF_STATE',
      sectionRef: 'Expropriation Act 13 of 2024 Section 12(3)(b)',
      label: 'Unused organ-of-state land not required for core functions',
      detail:
        'Land is held by an organ of state, is not used for its core functions, and is not likely to be required for future core functions.',
    });
  }

  if (inputs?.ownerAbandonedLand) {
    triggeredCriteria.push({
      code: 'S12_3_C_ABANDONED',
      sectionRef: 'Expropriation Act 13 of 2024 Section 12(3)(c)',
      label: 'Owner abandoned the land by failing to exercise control',
      detail:
        'Owner has abandoned the land by failing to exercise control over it despite being reasonably capable of doing so.',
    });
  }

  if (inputs?.stateSubsidyExceedsMarketValue) {
    triggeredCriteria.push({
      code: 'S12_3_D_STATE_SUBSIDY',
      sectionRef: 'Expropriation Act 13 of 2024 Section 12(3)(d)',
      label: 'Direct state investment/subsidy equals or exceeds market value',
      detail:
        'Market value of the land is equivalent to, or less than, the present value of direct state investment or subsidy in its acquisition and beneficial capital improvement.',
    });
  }

  if (inputs?.posesHealthSafetyRisk) {
    triggeredCriteria.push({
      code: 'S12_3_HEALTH_SAFETY',
      sectionRef: 'Expropriation Act 13 of 2024 Section 12(3)',
      label: 'Condition of land poses a public health, safety, or physical risk',
      detail:
        'Nature or condition of the property poses a health, safety, or physical risk to persons or other property, weighing into the just-and-equitable balance.',
    });
  }

  let riskBand: NilCompensationRiskBand;
  let summary: string;
  if (triggeredCriteria.length >= 2) {
    riskBand = 'HIGH_STATUTORY_SCRUTINY';
    summary = `${triggeredCriteria.length} Section 12(3) indicators flagged. High statutory scrutiny for nil or below-market compensation; specialist property-law review is essential before acquisition or objection.`;
  } else if (triggeredCriteria.length === 1) {
    riskBand = 'ELEVATED';
    summary =
      '1 Section 12(3) indicator flagged. Elevated statutory scrutiny; document active development intent, rates compliance, and capital expenditure to support just-and-equitable compensation under Section 12(1).';
  } else {
    riskBand = 'LOW';
    summary =
      'No Section 12(3) nil-compensation triggers selected. Standard Section 12(1) just-and-equitable compensation principles apply, subject to full factual and title verification.';
  }

  const statutoryCitations: StatutoryCitationEntry[] = [
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTION_12_1'),
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTION_12_3'),
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTIONS_7_11'),
    getStatutoryCitation('ROAD_RESERVE_WIDENING'),
  ];

  return {
    riskBand,
    triggeredCriteria,
    summary,
    statutoryCitations,
    proceduralMilestones: [...EXPROPRIATION_PROCEDURAL_MILESTONES],
    advisoryNote:
      'Section 12(3) is permissive rather than automatic; nil compensation requires consideration of all relevant circumstances under Section 12(1) and Constitution Section 25(3), with judicial oversight.',
  };
}

/**
 * Computes before-and-after market valuation, severed land value, injurious affection
 * from bulk/setback impairment, servitude encumbrance discounts, and Section 12(3)
 * nil-compensation screening.
 */
export function calculatePartialTakingCompensation(
  input: PartialTakingCompensationInput,
): PartialTakingCompensationResult {
  const { simulation, valuation } = input;
  const nilScreening = evaluateNilCompensationRisk(input.nilCompensationScreening);

  const originalAreaSqm = simulation.originalAreaSqm;
  const residualAreaSqm = simulation.residualAreaSqm;
  const severedAreaSqm = simulation.severedAreaSqm;

  // 1. Before-parcel valuation via valuationService.ts
  let beforeMarketValueZar: number | null = null;
  let valuationMethod = 'Insufficient Data';
  let confidenceScore: number | null = null;
  let confidenceCategory: ConfidenceCategory | null = null;
  let comparablesUsedCount = 0;

  const hasSales = Array.isArray(valuation.recentSalesNearby) && valuation.recentSalesNearby.length > 0;
  const municipalBaseline =
    (valuation.landValueZar ?? 0) + (valuation.improvementValueZar ?? 0);

  if (hasSales) {
    const ranked = filterAndRankComparables(
      valuation.parcelCoordinates,
      originalAreaSqm,
      simulation.zoningCode,
      municipalBaseline > 0 ? municipalBaseline : null,
      valuation.recentSalesNearby,
      valuation.comparableFilterOptions,
    );

    if (ranked.distanceWeightedValuationZar && ranked.distanceWeightedValuationZar > 0) {
      beforeMarketValueZar = roundZar(ranked.distanceWeightedValuationZar);
      valuationMethod = 'Distance-Weighted Comparable Sales Model';
      confidenceScore = ranked.confidenceScore;
      confidenceCategory = ranked.confidenceCategory;
      comparablesUsedCount = ranked.filteredCount;
    }
  }

  if (beforeMarketValueZar === null) {
    const fallback = calculatePropertyValuation(
      originalAreaSqm,
      simulation.zoningCode,
      valuation.municipality,
      valuation.recentSalesNearby,
      valuation.landValueZar,
      valuation.improvementValueZar,
    );
    if (fallback.estimatedValue && fallback.estimatedValue > 0) {
      beforeMarketValueZar = roundZar(fallback.estimatedValue);
      valuationMethod = fallback.valuationMethod;
      confidenceScore = fallback.confidenceScore;
      confidenceCategory = fallback.confidenceCategory;
      comparablesUsedCount = hasSales ? valuation.recentSalesNearby!.length : 0;
    }
  }

  const statutoryCitations: StatutoryCitationEntry[] = [
    getStatutoryCitation('ROAD_RESERVE_WIDENING'),
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTION_12_1'),
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTION_12_3'),
    getStatutoryCitation('EXPROPRIATION_ACT_2024_SECTIONS_7_11'),
  ];

  // If no valuation baseline is available, fail cleanly with nulls and screening intact
  if (beforeMarketValueZar === null || originalAreaSqm <= 0) {
    return {
      mode: simulation.mode,
      valuationMethod,
      confidenceScore,
      confidenceCategory,
      comparablesUsedCount,
      beforeMarketValueZar: null,
      afterMarketValueZar: null,
      unitLandValuePerSqmZar: null,
      severedLandValueZar: null,
      injuriousAffectionZar: null,
      servitudeDiscountFactor:
        simulation.mode === 'servitude_corridor'
          ? resolveServitudeDiscountFactor(valuation)
          : null,
      servitudeEncumbranceDiscountZar: null,
      totalEstimatedCompensationZar: null,
      totalValueImpactPct: null,
      injuriousAffectionDrivers: [],
      nilCompensationScreening: nilScreening,
      statutoryCitations,
      evidenceStatus: simulation.evidenceStatus,
      authoritativeLayerCoverage: simulation.authoritativeLayerCoverage,
      advisoryDisclaimer: COMPENSATION_ADVISORY_DISCLAIMER,
    };
  }

  const unitLandValuePerSqmZar = round2(beforeMarketValueZar / originalAreaSqm);
  const proportionalSeveredValue = (beforeMarketValueZar * severedAreaSqm) / originalAreaSqm;
  const residualBaselineValue = Math.max(0, beforeMarketValueZar - proportionalSeveredValue);

  const injuriousAffectionDrivers: string[] = [];
  let injuriousAffectionRaw = 0;

  if (!simulation.isDisjoint && !simulation.isTotalTaking) {
    // Disproportionate DMS bulk loss (GFA loss % exceeds raw land area loss %)
    const excessGfaLossPct = Math.max(0, simulation.gfaLossPct - simulation.areaLossPct);
    if (excessGfaLossPct > 0.5) {
      const bulkImpairment = residualBaselineValue * (excessGfaLossPct / 100);
      injuriousAffectionRaw += bulkImpairment;
      injuriousAffectionDrivers.push(
        `Disproportionate DMS bulk loss: GFA drops ${simulation.gfaLossPct.toFixed(1)}% vs ${simulation.areaLossPct.toFixed(1)}% land loss (+${excessGfaLossPct.toFixed(1)}% bulk impairment on residual).`,
      );
    }

    // Disproportionate buildable footprint sterilization from re-applied setbacks
    const excessFootprintLossPct = Math.max(
      0,
      simulation.buildableAreaLossPct - simulation.areaLossPct,
    );
    if (excessFootprintLossPct > 2) {
      // Weighted at 50% of residual value sensitivity to avoid double-counting GFA impairment
      const footprintImpairment =
        residualBaselineValue * (excessFootprintLossPct / 100) * 0.5;
      injuriousAffectionRaw += footprintImpairment;
      injuriousAffectionDrivers.push(
        `Setback sterilization on residual parcel: buildable footprint drops ${simulation.buildableAreaLossPct.toFixed(1)}% vs ${simulation.areaLossPct.toFixed(1)}% land loss.`,
      );
    }

    // Uneconomic remnant impairment (residual loses up to 80% of its standalone marketability)
    if (simulation.isUneconomicRemnant) {
      const remnantFloor = residualBaselineValue * 0.8;
      if (injuriousAffectionRaw < remnantFloor) {
        injuriousAffectionRaw = remnantFloor;
      }
      injuriousAffectionDrivers.push(
        'Uneconomic remnant flagged: severe impairment to standalone marketability of residual land.',
      );
    }

    // Cap injurious affection at the residual land baseline value
    injuriousAffectionRaw = Math.min(residualBaselineValue, injuriousAffectionRaw);
  }

  let severedLandValueZar: number;
  let injuriousAffectionZar: number;
  let servitudeDiscountFactor: number | null = null;
  let servitudeEncumbranceDiscountZar: number | null = null;
  let totalEstimatedCompensationZar: number;
  let afterMarketValueZar: number;

  if (simulation.mode === 'servitude_corridor') {
    servitudeDiscountFactor = resolveServitudeDiscountFactor(valuation);
    severedLandValueZar = roundZar(proportionalSeveredValue);
    // For servitudes, owner retains dominium; value discount applies factor to encumbered corridor
    // plus 50% of any residual buildable-footprint injurious affection.
    const corridorDiscount = proportionalSeveredValue * servitudeDiscountFactor;
    const servitudeInjuriousAffection = injuriousAffectionRaw * 0.5;
    injuriousAffectionZar = roundZar(servitudeInjuriousAffection);
    servitudeEncumbranceDiscountZar = roundZar(
      Math.min(beforeMarketValueZar, corridorDiscount + servitudeInjuriousAffection),
    );
    totalEstimatedCompensationZar = servitudeEncumbranceDiscountZar;
    afterMarketValueZar = Math.max(0, roundZar(beforeMarketValueZar - servitudeEncumbranceDiscountZar));
  } else {
    severedLandValueZar = roundZar(proportionalSeveredValue);
    injuriousAffectionZar = roundZar(injuriousAffectionRaw);
    totalEstimatedCompensationZar = roundZar(
      Math.min(beforeMarketValueZar, severedLandValueZar + injuriousAffectionZar),
    );
    afterMarketValueZar = simulation.isTotalTaking
      ? 0
      : Math.max(0, roundZar(beforeMarketValueZar - totalEstimatedCompensationZar));
  }

  const totalValueImpactPct =
    beforeMarketValueZar > 0
      ? round2(((beforeMarketValueZar - afterMarketValueZar) / beforeMarketValueZar) * 100)
      : 0;

  return {
    mode: simulation.mode,
    valuationMethod,
    confidenceScore,
    confidenceCategory,
    comparablesUsedCount,
    beforeMarketValueZar,
    afterMarketValueZar,
    unitLandValuePerSqmZar,
    severedLandValueZar,
    injuriousAffectionZar,
    servitudeDiscountFactor,
    servitudeEncumbranceDiscountZar,
    totalEstimatedCompensationZar,
    totalValueImpactPct,
    injuriousAffectionDrivers,
    nilCompensationScreening: nilScreening,
    statutoryCitations,
    evidenceStatus: simulation.evidenceStatus,
    authoritativeLayerCoverage: simulation.authoritativeLayerCoverage,
    advisoryDisclaimer: COMPENSATION_ADVISORY_DISCLAIMER,
  };
}

function resolveServitudeDiscountFactor(valuation: CompensationValuationContext): number {
  if (
    typeof valuation.customServitudeDiscountFactor === 'number' &&
    Number.isFinite(valuation.customServitudeDiscountFactor) &&
    valuation.customServitudeDiscountFactor > 0 &&
    valuation.customServitudeDiscountFactor <= 1
  ) {
    return valuation.customServitudeDiscountFactor;
  }
  const servitudeType = valuation.servitudeType ?? 'stormwater';
  return SERVITUDE_DISCOUNT_FACTORS[servitudeType] ?? SERVITUDE_DISCOUNT_FACTORS.other;
}
