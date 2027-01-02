/**
 * ============================================================
 * FILE: src/services/planning/InclusionaryIncentiveService.ts
 * PURPOSE:
 *   Pure deterministic calculation engine comparing City of Cape Town
 *   statutory base zoning rights against inclusionary housing density
 *   bonuses, PT1/PT2 public transport parking reductions, six-service
 *   MPBL Item 139 Development Charges (DC) rebates, SARS Section
 *   13quat(3A)(a) 7-year low-cost residential tax allowances, and
 *   indicative Social Housing Restructuring Zone (SHRZ) overlap.
 *
 * RESPONSIBILITIES:
 *   - Validate parcel zoning, erf area, and EPSG:4326 [lng, lat] coordinates
 *     fail-closed (rejecting missing/unknown zoning, <= 0 area, and Null
 *     Island [0, 0] via assertValidWgs84Coord)
 *   - Evaluate statutory base rights and parking standards via
 *     DevelopmentRightsService.evaluateDevelopmentRights and DmsScheduleRepository
 *   - Incorporate transit proximity context via HousingSuitabilityService
 *   - Model base-rights vs inclusionary-bonus GFA, market vs affordable
 *     unit splits, and PT1/PT2 parking bay savings
 *   - Invoke DevelopmentChargesService.estimate with ssruOrAffordableExemption
 *     toggled to compute six-service CoCT bulk charge rebates
 *   - Invoke UdzTaxService.checkEligibility and UdzTaxService.calculateAmortization
 *     (projectType: 'low_cost_residential') when inside an indicative UDZ
 *   - Evaluate indicative SHRZ boundary overlap separately from UDZ boundaries
 *   - Label every output with explicit provenance separating draft municipal
 *     policy assumptions from promulgated statutory rules and indicative polygons
 *
 * ARCHITECTURE ROLE:
 *   Domain calculation service consumed by InclusionaryIncentiveCalculator
 *   (lazy-loaded tab in ParcelDetailPage.tsx).
 *
 * KEY ELEMENTS:
 *   - InclusionaryIncentiveService.evaluateInclusionaryIncentives(input)
 *   - InclusionaryIncentiveService.checkShrzEligibility(coord)
 *   - DEFAULT_INCLUSIONARY_ASSUMPTIONS
 *   - InclusionaryIncentiveInput, InclusionaryIncentiveResult
 *
 * DEPENDENCIES:
 *   - @turf/helpers (point, polygon)
 *   - @turf/boolean-point-in-polygon
 *   - @turf/point-to-polygon-distance
 *   - ./DevelopmentRightsService
 *   - ./DevelopmentChargesService
 *   - ./HousingSuitabilityService
 *   - ../permitwise/DmsScheduleRepository
 *   - ../permitwise/dms2015RulesMatrix
 *   - ../tax/UdzTaxService
 *   - @/types/tax (assertValidWgs84Coord, UdzEligibilityResult, UdzAmortizationResult)
 *   - @/types/planning (DevelopmentChargesEstimate, DcLandUseCategory, HousingSuitabilitySpatialContext)
 *   - @/data/coctShrzBoundaries
 *
 * DATA FLOW:
 *   Input:  InclusionaryIncentiveInput (parcel zoning, erf area, [lng, lat], policy assumptions)
 *   Output: InclusionaryIncentiveResult (available stacked model or fail-closed unavailable result)
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial creation for Inclusionary Housing and SHRZ
 *     Incentive-Stacking Calculator.
 *   - 2027-01-01: Enforced explicit multi-unit DMS 2015 zone allowlist
 *     (excluding SR1/SR2 under DMS 2015 Item 21), enforced Income Tax Act
 *     Section 1(1) low-cost unit cost/rental caps and Section 13quat(5)
 *     31 March 2030 sunset with explicit 11-year Section 13quat(3)(a)
 *     new_erection fallback, propagated National Government Gazette SHRZ
 *     metadata, and corrected UDZ Gazette citations to No. 26866 and 36195.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Never fabricate fallback zoning, erf area, or coordinates; always fail
 *     closed with status 'unavailable' or 'ineligible_zoning'.
 *   - Keep draft inclusionary policy parameters explicitly labeled as draft
 *     modeling assumptions, separate from promulgated statutory rules.
 * ============================================================
 */

import { point, polygon } from '@turf/helpers';
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon';
import { pointToPolygonDistance } from '@turf/point-to-polygon-distance';
import {
  DevelopmentRightsService,
  type DevelopmentRightsResult,
} from './DevelopmentRightsService';
import { DevelopmentChargesService } from './DevelopmentChargesService';
import { HousingSuitabilityService } from './HousingSuitabilityService';
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
} from '../permitwise/DmsScheduleRepository';
import { normalizeDmsZoningCode } from '../permitwise/dms2015RulesMatrix';
import { UdzTaxService, isBringIntoUseDatePastSunset } from '../tax/UdzTaxService';
import {
  assertValidWgs84Coord,
  type UdzAmortizationResult,
  type UdzEligibilityResult,
  type UdzLowCostEligibilityResult,
  type UdzResidentialUnitType,
} from '@/types/tax';
import type {
  DcLandUseCategory,
  DevelopmentChargesEstimate,
  HousingSuitabilitySpatialContext,
} from '@/types/planning';
import {
  COCT_SHRZ_BOUNDARIES,
  COCT_SHRZ_METADATA,
  type ShrzEligibilityResult,
} from '@/data/coctShrzBoundaries';

export type InclusionaryParkingZone = 'Standard' | 'PT1' | 'PT2';

export type InclusionaryUdzSchedulePreference = 'low_cost_residential' | 'new_erection';

export type InclusionaryUdzScheduleApplied = 'low_cost_residential' | 'new_erection' | 'none';

export type InclusionaryProvenanceKind =
  | 'draft_municipal_policy'
  | 'promulgated_statutory'
  | 'indicative_spatial';

export interface InclusionaryAssumptions {
  /** Share of total proposed residential units allocated as affordable (%, draft policy assumption) */
  setAsideSharePct: number;
  /** Percentage uplift applied to base floor factor (%, draft policy assumption) */
  bonusFloorFactorPct: number;
  /** Average gross floor area per dwelling unit in m² */
  averageUnitSizeSqm: number;
  /** Public transport parking area classification under DMS 2015 */
  parkingZone: InclusionaryParkingZone;
  /** Whether to apply CoCT MPBL Item 139 affordable housing DC exemption */
  applyAffordableDcExemption: boolean;
  /** Estimated building construction cost per m² in ZAR (excluding land per s13quat(1)) */
  estimatedBuildCostPerSqmZar: number;
  /** Corporate/taxpayer marginal tax rate (%) for UDZ s13quat simulation */
  marginalTaxRatePercent: number;
  /** Annual discount rate (%) for UDZ tax savings NPV */
  discountRatePercent: number;
  /** Selected UDZ schedule: 7-yr low-cost s13quat(3A)(a) or 11-yr standard s13quat(3)(a) new erection */
  udzTaxSchedulePreference: InclusionaryUdzSchedulePreference;
  /** Residential unit typology for Section 1(1) low-cost cap (R350,000 apartment / R300,000 standalone) */
  unitType: UdzResidentialUnitType;
  /** Explicit confirmation that monthly rental will not exceed 1% of unit cost per Section 1(1) */
  lowCostRentalCapConfirmed: boolean;
  /** Projected bring-into-use ISO date (YYYY-MM-DD) checked against 31 March 2030 s13quat(5) sunset */
  bringIntoUseDate: string;
}

export const DEFAULT_INCLUSIONARY_ASSUMPTIONS: Readonly<InclusionaryAssumptions> = Object.freeze({
  setAsideSharePct: 20,
  bonusFloorFactorPct: 25,
  averageUnitSizeSqm: 55,
  parkingZone: 'Standard',
  applyAffordableDcExemption: true,
  estimatedBuildCostPerSqmZar: 14500,
  marginalTaxRatePercent: 27,
  discountRatePercent: 10,
  udzTaxSchedulePreference: 'low_cost_residential',
  unitType: 'apartment',
  lowCostRentalCapConfirmed: false,
  bringIntoUseDate: '2028-03-31',
});

export interface InclusionaryIncentiveInput {
  zoningCode?: string | null;
  erfAreaSqm?: number | null;
  coordinates?: [number, number] | null;
  parcelLabel?: string | null;
  suburb?: string | null;
  setAsideSharePct?: number;
  bonusFloorFactorPct?: number;
  averageUnitSizeSqm?: number;
  parkingZone?: InclusionaryParkingZone;
  applyAffordableDcExemption?: boolean;
  estimatedBuildCostPerSqmZar?: number;
  marginalTaxRatePercent?: number;
  discountRatePercent?: number;
  udzTaxSchedulePreference?: InclusionaryUdzSchedulePreference;
  unitType?: UdzResidentialUnitType;
  lowCostRentalCapConfirmed?: boolean;
  bringIntoUseDate?: string;
  spatialContext?: HousingSuitabilitySpatialContext;
}

export interface InclusionaryScenarioComparison {
  baseFloorFactor: number;
  bonusFloorFactor: number;
  baseGfaSqm: number;
  bonusGfaSqm: number;
  additionalGfaSqm: number;
  baseUnits: number;
  totalBonusScenarioUnits: number;
  marketUnits: number;
  affordableUnits: number;
  netUnitGain: number;
  effectiveSetAsidePct: number;
  averageUnitSizeSqm: number;
}

export interface InclusionaryParkingComparison {
  parkingZone: InclusionaryParkingZone;
  standardRatioPerUnit: number;
  activeRatioPerUnit: number;
  baseScenarioBaysStandard: number;
  baseScenarioBaysActive: number;
  bonusScenarioBaysStandard: number;
  bonusScenarioBaysActive: number;
  /** Parking bays saved on the bonus scheme due to PT1/PT2 vs Standard ratio */
  parkingBaySavingsFromTransitZone: number;
  /** Net change in required bays: bonus scheme (active zone) minus base scheme (active zone) */
  parkingBayDeltaVsBase: number;
  transitContextNote: string;
  transitScore: number | null;
}

export interface InclusionaryDcComparison {
  landUseCategory: DcLandUseCategory;
  applyAffordableDcExemption: boolean;
  fullSchemeGrossDcZar: number;
  affordableExemptionRebateZar: number;
  netPayableDcExclVatZar: number;
  netPayableDcInclVatZar: number;
  fullSchemeEstimate: DevelopmentChargesEstimate;
  affordableExemptionEstimate: DevelopmentChargesEstimate;
  marketUnitsEstimate: DevelopmentChargesEstimate;
  disclaimer: string;
  tariffEffectiveDate: string;
  financialYear: string;
  statutoryReference: string;
}

export interface InclusionaryUdzSummary {
  eligibility: UdzEligibilityResult;
  amortization: UdzAmortizationResult | null;
  qualifyingAffordableGfaSqm: number;
  qualifyingCapexZar: number;
  unitCostZar: number;
  s13quatLowCostEligible: boolean;
  s13quatScheduleApplied: InclusionaryUdzScheduleApplied;
  lowCostEligibility: UdzLowCostEligibilityResult;
  canFallbackToNewErection: boolean;
  npvTaxSavingsZar: number;
  totalTaxSavingsZar: number;
  scheduleSummary: string;
}

export interface StackedIncentiveSummary {
  baseGfaSqm: number;
  bonusGfaSqm: number;
  additionalGfaSqm: number;
  marketUnits: number;
  affordableUnits: number;
  totalBonusScenarioUnits: number;
  parkingBayDeltaVsBase: number;
  parkingBaySavingsFromTransitZone: number;
  dcRebateZar: number;
  udzTaxNpvZar: number;
  totalStackedFinancialBenefitZar: number;
}

export interface InclusionaryProvenanceDisclosures {
  draftPolicyLabel: string;
  draftPolicyNote: string;
  statutoryRulesLabel: string;
  statutoryRulesNote: string;
  spatialBoundariesLabel: string;
  spatialBoundariesNote: string;
}

export interface InclusionaryIncentiveAvailableResult {
  status: 'available';
  zoningCode: string;
  zoningCategory: DevelopmentRightsResult['zoningCategory'];
  erfAreaSqm: number;
  coordinates: [number, number];
  dmsScheduleVersion: string;
  assumptions: InclusionaryAssumptions;
  developmentRights: DevelopmentRightsResult;
  scenario: InclusionaryScenarioComparison;
  parking: InclusionaryParkingComparison;
  developmentCharges: InclusionaryDcComparison;
  shrz: ShrzEligibilityResult;
  udz: InclusionaryUdzSummary;
  stackedSummary: StackedIncentiveSummary;
  provenance: InclusionaryProvenanceDisclosures;
  unavailableReasons: [];
}

export interface InclusionaryIncentiveUnavailableResult {
  status: 'unavailable' | 'ineligible_zoning';
  zoningCode: string | null;
  zoningCategory: DevelopmentRightsResult['zoningCategory'] | null;
  erfAreaSqm: number | null;
  coordinates: [number, number] | null;
  unavailableReasons: string[];
  provenance: InclusionaryProvenanceDisclosures;
}

export type InclusionaryIncentiveResult =
  | InclusionaryIncentiveAvailableResult
  | InclusionaryIncentiveUnavailableResult;

/**
 * Explicit allowlist of City of Cape Town DMS 2015 zones permitting multi-unit
 * residential apartment development eligible for inclusionary bonus stacking.
 * Excludes single-residential zones (SR1, SR2 under DMS 2015 Item 21) and
 * single-dwelling group housing (GR1).
 */
export const ELIGIBLE_INCLUSIONARY_DMS_ZONES: ReadonlySet<string> = new Set([
  'GR2', 'GR3', 'GR4', 'GR5', 'GR6',
  'MU1', 'MU2', 'MU3',
  'GB1', 'GB2', 'GB3', 'GB4', 'GB5', 'GB6', 'GB7',
  'LB1', 'LB2',
]);

const SINGLE_RESIDENTIAL_DMS_ZONES: ReadonlySet<string> = new Set(['SR1', 'SR2']);

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(max, Math.max(min, num));
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function resolveInclusionaryDcLandUse(zoningCode: string): DcLandUseCategory {
  const upper = zoningCode.toUpperCase();
  if (upper.startsWith('SR')) return 'single_residential';
  if (upper.startsWith('GR')) return 'general_residential';
  return 'mixed_use';
}

function buildProvenanceDisclosures(dmsScheduleVersion: string): InclusionaryProvenanceDisclosures {
  return {
    draftPolicyLabel: 'Draft CoCT Inclusionary Housing Policy (Modeling Assumptions)',
    draftPolicyNote:
      'Inclusionary set-aside share, bonus floor factor uplift, and average unit size are user-adjustable draft municipal policy modeling assumptions — not yet promulgated as a binding City of Cape Town by-law.',
    statutoryRulesLabel: 'Promulgated Statutory Schedules (DMS 2015, MPBL Item 139, Income Tax Act, Social Housing Act)',
    statutoryRulesNote: `Base floor area, site coverage, and Standard/PT1/PT2 parking ratios follow City of Cape Town DMS 2015 (${dmsScheduleVersion}). Six-service bulk charge rebates follow CoCT MPBL Item 139 (FY 2025/26, advisory only). Accelerated 7-year low-cost residential (Section 13quat(3A)(a), subject to Income Tax Act Section 1(1) R350,000 apartment / R300,000 standalone cost caps, 1% monthly rental cap, and 31 March 2030 Section 13quat(5) sunset) and 11-year standard new-erection (Section 13quat(3)(a)) allowances follow Income Tax Act No. 58 of 1962.`,
    spatialBoundariesLabel: 'Gazetted SHRZ & Indicative UDZ Spatial Boundaries (Verification Required)',
    spatialBoundariesNote:
      'SHRZ polygons are simplified from National Department of Human Settlements and City of Cape Town Open Data GIS layers promulgated by the National Minister of Human Settlements in the National Government Gazette under the Social Housing Act No. 16 of 2008. UDZ polygons are indicative approximations for screening only. Confirm parcel-edge inclusion against the official National Government Gazette SHRZ notices, Government Gazette No. 26866 and No. 36195 (City of Cape Town UDZ), and SARS UDZ guidance before relying on any spatial incentive.',
  };
}

export class InclusionaryIncentiveService {
  /**
   * Evaluates whether a given EPSG:4326 [longitude, latitude] coordinate falls
   * within an indicative Cape Town Social Housing Restructuring Zone (SHRZ),
   * strictly separate from UDZ boundaries. Rejects Null Island [0, 0] and
   * out-of-range coordinates via assertValidWgs84Coord.
   */
  public static checkShrzEligibility(coord: [number, number]): ShrzEligibilityResult {
    assertValidWgs84Coord(coord);
    const evalPt = point(coord);

    for (const zone of COCT_SHRZ_BOUNDARIES) {
      const poly = polygon(zone.geometry.coordinates);
      if (booleanPointInPolygon(evalPt, poly)) {
        return {
          isEligible: true,
          zoneId: zone.id,
          zoneName: zone.name,
          gazetteNotice: zone.gazetteNotice,
          effectiveDate: zone.effectiveDate,
          distanceMeters: 0,
          nearestZoneName: zone.name,
          boundaryQuality: zone.boundaryQuality,
          provenanceNote: zone.provenanceNote,
          statutoryReference: COCT_SHRZ_METADATA.statutoryReference,
          authority: COCT_SHRZ_METADATA.authority,
        };
      }
    }

    let minDistanceKm = Infinity;
    let nearestZone = COCT_SHRZ_BOUNDARIES[0];
    for (const zone of COCT_SHRZ_BOUNDARIES) {
      const poly = polygon(zone.geometry.coordinates);
      const distKm = pointToPolygonDistance(evalPt, poly, { units: 'kilometers' });
      if (distKm < minDistanceKm) {
        minDistanceKm = distKm;
        nearestZone = zone;
      }
    }

    return {
      isEligible: false,
      zoneId: null,
      zoneName: null,
      gazetteNotice: null,
      effectiveDate: null,
      distanceMeters: Math.round(minDistanceKm * 1000),
      nearestZoneName: nearestZone.name,
      boundaryQuality: nearestZone.boundaryQuality,
      provenanceNote: nearestZone.provenanceNote,
      statutoryReference: COCT_SHRZ_METADATA.statutoryReference,
      authority: COCT_SHRZ_METADATA.authority,
    };
  }

  /**
   * Pure deterministic parcel-level calculator comparing base DMS 2015 zoning
   * rights against inclusionary density bonuses and stacked statutory incentives.
   * Fails closed with explicit reasons when zoning, erf area, or coordinates are
   * missing or invalid.
   */
  public static evaluateInclusionaryIncentives(
    input: InclusionaryIncentiveInput
  ): InclusionaryIncentiveResult {
    const provenance = buildProvenanceDisclosures(DMS_SCHEDULE_VERSION);
    const unavailableReasons: string[] = [];

    const rawZoning = typeof input.zoningCode === 'string' ? input.zoningCode.trim() : '';
    const normalizedZoning = rawZoning
      ? normalizeDmsZoningCode(rawZoning, { defaultToSr1: false })
      : '';
    const zoneRules = normalizedZoning
      ? dmsScheduleRepository.getZoneRules(normalizedZoning)
      : undefined;

    if (!rawZoning) {
      unavailableReasons.push('Zoning classification is missing on this parcel record.');
    } else if (!zoneRules) {
      unavailableReasons.push(
        `Zoning code "${rawZoning}" is not a recognized City of Cape Town DMS 2015 base zone.`
      );
    }

    const rawArea = Number(input.erfAreaSqm);
    const hasValidArea = Number.isFinite(rawArea) && rawArea > 0;
    if (!hasValidArea) {
      unavailableReasons.push('Cadastral erf area (m²) is missing or zero.');
    }

    let validCoord: [number, number] | null = null;
    if (!input.coordinates || !Array.isArray(input.coordinates) || input.coordinates.length !== 2) {
      unavailableReasons.push('Valid WGS84 [longitude, latitude] parcel coordinates are missing.');
    } else {
      try {
        assertValidWgs84Coord(input.coordinates);
        validCoord = [input.coordinates[0], input.coordinates[1]];
      } catch {
        unavailableReasons.push(
          'Parcel coordinates are invalid or at zero origin and cannot be used for spatial checks.'
        );
      }
    }

    if (unavailableReasons.length > 0 || !zoneRules || !validCoord) {
      return {
        status: 'unavailable',
        zoningCode: zoneRules ? zoneRules.code : rawZoning || null,
        zoningCategory: null,
        erfAreaSqm: hasValidArea ? rawArea : null,
        coordinates: validCoord,
        unavailableReasons,
        provenance,
      };
    }

    const parkingZone: InclusionaryParkingZone =
      input.parkingZone ??
      input.spatialContext?.parkingZone ??
      DEFAULT_INCLUSIONARY_ASSUMPTIONS.parkingZone;

    const devRights = DevelopmentRightsService.evaluateDevelopmentRights({
      zoningCode: zoneRules.code,
      erfAreaSqm: rawArea,
      parkingZone,
    });

    if (!ELIGIBLE_INCLUSIONARY_DMS_ZONES.has(zoneRules.code)) {
      const reason = SINGLE_RESIDENTIAL_DMS_ZONES.has(zoneRules.code)
        ? `Zoning ${zoneRules.code} (${devRights.zoningCategory}) is restricted to single-dwelling residential use under City of Cape Town DMS 2015 Item 21 and does not permit multi-unit inclusionary apartment density stacking. Formal rezoning to a multi-unit DMS 2015 zone (GR2–GR6, MU1–MU3, GB1–GB7, or LB1–LB2) is required before inclusionary apartment bonuses apply.`
        : `Zoning ${zoneRules.code} (${devRights.zoningCategory}) does not support multi-unit residential inclusionary housing density bonuses. Supported multi-unit DMS 2015 zones: GR2–GR6, MU1–MU3, GB1–GB7, LB1, and LB2.`;
      return {
        status: 'ineligible_zoning',
        zoningCode: zoneRules.code,
        zoningCategory: devRights.zoningCategory,
        erfAreaSqm: rawArea,
        coordinates: validCoord,
        unavailableReasons: [reason],
        provenance,
      };
    }

    const assumptions: InclusionaryAssumptions = {
      setAsideSharePct: clampNumber(
        input.setAsideSharePct,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.setAsideSharePct,
        0,
        100
      ),
      bonusFloorFactorPct: clampNumber(
        input.bonusFloorFactorPct,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.bonusFloorFactorPct,
        0,
        100
      ),
      averageUnitSizeSqm: clampNumber(
        input.averageUnitSizeSqm,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.averageUnitSizeSqm,
        20,
        250
      ),
      parkingZone,
      applyAffordableDcExemption:
        input.applyAffordableDcExemption ??
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.applyAffordableDcExemption,
      estimatedBuildCostPerSqmZar: clampNumber(
        input.estimatedBuildCostPerSqmZar,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.estimatedBuildCostPerSqmZar,
        0,
        100000
      ),
      marginalTaxRatePercent: clampNumber(
        input.marginalTaxRatePercent,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.marginalTaxRatePercent,
        0,
        100
      ),
      discountRatePercent: clampNumber(
        input.discountRatePercent,
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.discountRatePercent,
        0,
        100
      ),
      udzTaxSchedulePreference:
        input.udzTaxSchedulePreference === 'new_erection'
          ? 'new_erection'
          : DEFAULT_INCLUSIONARY_ASSUMPTIONS.udzTaxSchedulePreference,
      unitType:
        input.unitType === 'standalone'
          ? 'standalone'
          : DEFAULT_INCLUSIONARY_ASSUMPTIONS.unitType,
      lowCostRentalCapConfirmed:
        input.lowCostRentalCapConfirmed ??
        DEFAULT_INCLUSIONARY_ASSUMPTIONS.lowCostRentalCapConfirmed,
      bringIntoUseDate:
        typeof input.bringIntoUseDate === 'string' && input.bringIntoUseDate.trim()
          ? input.bringIntoUseDate.trim()
          : DEFAULT_INCLUSIONARY_ASSUMPTIONS.bringIntoUseDate,
    };

    const envelope = dmsScheduleRepository.resolveEnvelope(zoneRules.code, rawArea);
    const baseGfaSqm = devRights.maxGfaSqm;
    const baseFloorFactor = round2(
      envelope ? envelope.floorFactor : rawArea > 0 ? baseGfaSqm / rawArea : 0
    );
    const bonusFloorFactor = round2(
      baseFloorFactor * (1 + assumptions.bonusFloorFactorPct / 100)
    );
    const bonusGfaSqm = Math.round(rawArea * bonusFloorFactor);
    const additionalGfaSqm = Math.max(0, bonusGfaSqm - baseGfaSqm);

    const baseUnits = Math.floor(baseGfaSqm / assumptions.averageUnitSizeSqm);
    const totalBonusScenarioUnits = Math.floor(bonusGfaSqm / assumptions.averageUnitSizeSqm);
    const rawAffordableUnits =
      totalBonusScenarioUnits > 0 && assumptions.setAsideSharePct > 0
        ? Math.max(1, Math.round(totalBonusScenarioUnits * (assumptions.setAsideSharePct / 100)))
        : 0;
    const affordableUnits = Math.min(totalBonusScenarioUnits, rawAffordableUnits);
    const marketUnits = Math.max(0, totalBonusScenarioUnits - affordableUnits);
    const netUnitGain = totalBonusScenarioUnits - baseUnits;
    const effectiveSetAsidePct =
      totalBonusScenarioUnits > 0
        ? round2((affordableUnits / totalBonusScenarioUnits) * 100)
        : 0;

    // Parking reductions reusing DevelopmentRightsService + DmsScheduleRepository + HousingSuitabilityService
    const standardRatioPerUnit =
      zoneRules.parkingRules?.standardRatio ??
      Math.max(1, devRights.parkingStandard.mainDwellingBays);
    const activeRatioPerUnit =
      parkingZone === 'PT2'
        ? (zoneRules.parkingRules?.pt2Ratio ?? 0)
        : parkingZone === 'PT1'
          ? (zoneRules.parkingRules?.pt1Ratio ?? round2(standardRatioPerUnit * 0.75))
          : standardRatioPerUnit;

    const baseScenarioBaysStandard = Math.ceil(baseUnits * standardRatioPerUnit);
    const baseScenarioBaysActive = Math.ceil(baseUnits * activeRatioPerUnit);
    const bonusScenarioBaysStandard = Math.ceil(totalBonusScenarioUnits * standardRatioPerUnit);
    const bonusScenarioBaysActive = Math.ceil(totalBonusScenarioUnits * activeRatioPerUnit);
    const parkingBaySavingsFromTransitZone = Math.max(
      0,
      bonusScenarioBaysStandard - bonusScenarioBaysActive
    );
    const parkingBayDeltaVsBase = bonusScenarioBaysActive - baseScenarioBaysActive;

    const suitability = HousingSuitabilityService.evaluateParcelSuitability(
      {
        id: input.parcelLabel || 'parcel',
        erfNumber: input.parcelLabel || 'parcel',
        suburb: input.suburb || 'Cape Town',
        allotmentArea: input.suburb || 'Cape Town',
        areaSqm: rawArea,
        zoning: zoneRules.code,
        zoningCategory: devRights.zoningCategory,
        center: { lng: validCoord[0], lat: validCoord[1] },
      },
      undefined,
      'inclusionary-transit-context',
      {
        ...(input.spatialContext ?? {}),
        parkingZone,
      }
    );
    const transitBreakdown = suitability.breakdown.find(
      (item) => item.criterion === 'transportProximity'
    );
    const transitContextNote =
      transitBreakdown?.contributionNote ??
      `Evaluated under DMS 2015 ${parkingZone} public transport parking ratio (${activeRatioPerUnit} bays/unit).`;
    const transitScore =
      transitBreakdown && transitBreakdown.status !== 'unavailable'
        ? transitBreakdown.rawScore
        : null;

    // Bulk Engineering Development Charges via DevelopmentChargesService.estimate
    const dcLandUseCategory = resolveInclusionaryDcLandUse(zoneRules.code);
    const fullSchemeEstimate = DevelopmentChargesService.estimate({
      landUseCategory: dcLandUseCategory,
      baselineUnits: 0,
      proposedUnits: totalBonusScenarioUnits,
      ssruOrAffordableExemption: false,
    });
    const affordableExemptionEstimate = DevelopmentChargesService.estimate({
      landUseCategory: dcLandUseCategory,
      baselineUnits: 0,
      proposedUnits: affordableUnits,
      ssruOrAffordableExemption: assumptions.applyAffordableDcExemption,
    });
    const marketUnitsEstimate = DevelopmentChargesService.estimate({
      landUseCategory: dcLandUseCategory,
      baselineUnits: 0,
      proposedUnits: marketUnits,
      ssruOrAffordableExemption: false,
    });

    const affordableExemptionRebateZar = assumptions.applyAffordableDcExemption
      ? affordableExemptionEstimate.exemptionDiscountZar
      : 0;
    const netPayableDcExclVatZar = assumptions.applyAffordableDcExemption
      ? marketUnitsEstimate.netPayableZar
      : fullSchemeEstimate.netPayableZar;
    const netPayableDcInclVatZar = assumptions.applyAffordableDcExemption
      ? marketUnitsEstimate.netPayableInclVatZar
      : fullSchemeEstimate.netPayableInclVatZar;

    // Spatial boundary checks: SHRZ (separate) and UDZ
    const shrz = this.checkShrzEligibility(validCoord);
    const udzEligibility = UdzTaxService.checkEligibility(validCoord);

    const qualifyingAffordableGfaSqm = Math.round(
      affordableUnits * assumptions.averageUnitSizeSqm
    );
    const qualifyingCapexZar = Math.round(
      qualifyingAffordableGfaSqm * assumptions.estimatedBuildCostPerSqmZar
    );
    const unitCostZar = Math.round(
      assumptions.averageUnitSizeSqm * assumptions.estimatedBuildCostPerSqmZar
    );

    const lowCostEligibility = UdzTaxService.evaluateLowCostResidentialEligibility({
      unitType: assumptions.unitType,
      unitCostZar,
      lowCostRentalCapConfirmed: assumptions.lowCostRentalCapConfirmed,
      bringIntoUseDate: assumptions.bringIntoUseDate,
    });
    const isPastSunset = isBringIntoUseDatePastSunset(assumptions.bringIntoUseDate);
    const s13quatLowCostEligible = udzEligibility.isEligible && lowCostEligibility.eligible;
    const canFallbackToNewErection = udzEligibility.isEligible && !isPastSunset;

    let s13quatScheduleApplied: InclusionaryUdzScheduleApplied = 'none';
    let udzAmortization: UdzAmortizationResult | null = null;

    if (udzEligibility.isEligible && !isPastSunset) {
      if (assumptions.udzTaxSchedulePreference === 'new_erection') {
        s13quatScheduleApplied = 'new_erection';
        udzAmortization = UdzTaxService.calculateAmortization({
          capexZar: qualifyingCapexZar,
          projectType: 'new_erection',
          acquisitionMode: 'direct_cost',
          marginalTaxRatePercent: assumptions.marginalTaxRatePercent,
          discountRatePercent: assumptions.discountRatePercent,
          coord: validCoord,
          bringIntoUseDate: assumptions.bringIntoUseDate,
        });
      } else if (lowCostEligibility.eligible) {
        s13quatScheduleApplied = 'low_cost_residential';
        udzAmortization = UdzTaxService.calculateAmortization({
          capexZar: qualifyingCapexZar,
          projectType: 'low_cost_residential',
          acquisitionMode: 'direct_cost',
          marginalTaxRatePercent: assumptions.marginalTaxRatePercent,
          discountRatePercent: assumptions.discountRatePercent,
          coord: validCoord,
          unitType: assumptions.unitType,
          unitCostZar,
          lowCostRentalCapConfirmed: assumptions.lowCostRentalCapConfirmed,
          bringIntoUseDate: assumptions.bringIntoUseDate,
        });
      }
    }

    const udzTaxNpvZar = udzAmortization ? udzAmortization.npvTaxSavingsZar : 0;
    const udzTotalTaxSavingsZar = udzAmortization ? udzAmortization.totalTaxSavingsZar : 0;
    const totalStackedFinancialBenefitZar = Math.round(
      affordableExemptionRebateZar + udzTaxNpvZar
    );

    let udzScheduleSummary: string;
    if (!udzEligibility.isEligible) {
      udzScheduleSummary = `Unavailable — parcel lies approximately ${udzEligibility.distanceMeters.toLocaleString('en-ZA')} m outside the nearest indicative UDZ boundary (${udzEligibility.nearestZoneName}).`;
    } else if (isPastSunset) {
      udzScheduleSummary = `R 0 — Projected bring-into-use date (${assumptions.bringIntoUseDate}) is past the 31 March 2030 Section 13quat(5) statutory sunset date.`;
    } else if (s13quatScheduleApplied === 'low_cost_residential') {
      udzScheduleSummary =
        'Section 13quat(3A)(a) 7-year low-cost residential allowance: 25% Year 1, 13% Years 2 to 6, 10% Year 7 (excluding land cost).';
    } else if (s13quatScheduleApplied === 'new_erection') {
      udzScheduleSummary =
        'Section 13quat(3)(a) standard 11-year new-erection allowance: 20% Year 1, 8% Years 2 to 11 (excluding land cost).';
    } else {
      udzScheduleSummary = `R 0 for Section 13quat(3A)(a) low-cost residential tax relief — ${lowCostEligibility.ineligibleReasons.join(' ')} Toggle to the standard 11-year Section 13quat(3)(a) new-erection schedule if eligible.`;
    }

    return {
      status: 'available',
      zoningCode: zoneRules.code,
      zoningCategory: devRights.zoningCategory,
      erfAreaSqm: rawArea,
      coordinates: validCoord,
      dmsScheduleVersion: devRights.dmsScheduleVersion ?? DMS_SCHEDULE_VERSION,
      assumptions,
      developmentRights: devRights,
      scenario: {
        baseFloorFactor,
        bonusFloorFactor,
        baseGfaSqm,
        bonusGfaSqm,
        additionalGfaSqm,
        baseUnits,
        totalBonusScenarioUnits,
        marketUnits,
        affordableUnits,
        netUnitGain,
        effectiveSetAsidePct,
        averageUnitSizeSqm: assumptions.averageUnitSizeSqm,
      },
      parking: {
        parkingZone,
        standardRatioPerUnit,
        activeRatioPerUnit,
        baseScenarioBaysStandard,
        baseScenarioBaysActive,
        bonusScenarioBaysStandard,
        bonusScenarioBaysActive,
        parkingBaySavingsFromTransitZone,
        parkingBayDeltaVsBase,
        transitContextNote,
        transitScore,
      },
      developmentCharges: {
        landUseCategory: dcLandUseCategory,
        applyAffordableDcExemption: assumptions.applyAffordableDcExemption,
        fullSchemeGrossDcZar: fullSchemeEstimate.grossTotalZar,
        affordableExemptionRebateZar,
        netPayableDcExclVatZar,
        netPayableDcInclVatZar,
        fullSchemeEstimate,
        affordableExemptionEstimate,
        marketUnitsEstimate,
        disclaimer: fullSchemeEstimate.disclaimer,
        tariffEffectiveDate: fullSchemeEstimate.tariffEffectiveDate,
        financialYear: fullSchemeEstimate.financialYear,
        statutoryReference: fullSchemeEstimate.statutoryReference,
      },
      shrz,
      udz: {
        eligibility: udzEligibility,
        amortization: udzAmortization,
        qualifyingAffordableGfaSqm,
        qualifyingCapexZar,
        unitCostZar,
        s13quatLowCostEligible,
        s13quatScheduleApplied,
        lowCostEligibility,
        canFallbackToNewErection,
        npvTaxSavingsZar: udzTaxNpvZar,
        totalTaxSavingsZar: udzTotalTaxSavingsZar,
        scheduleSummary: udzScheduleSummary,
      },
      stackedSummary: {
        baseGfaSqm,
        bonusGfaSqm,
        additionalGfaSqm,
        marketUnits,
        affordableUnits,
        totalBonusScenarioUnits,
        parkingBayDeltaVsBase,
        parkingBaySavingsFromTransitZone,
        dcRebateZar: affordableExemptionRebateZar,
        udzTaxNpvZar,
        totalStackedFinancialBenefitZar,
      },
      provenance,
      unavailableReasons: [],
    };
  }
}
