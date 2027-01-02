/**
 * ============================================================
 * FILE: src/types/tax.ts
 * PURPOSE:
 *   Domain contracts, interfaces, and validation schemas for South
 *   African property tax intelligence, focusing on the SARS Section 13quat
 *   Urban Development Zone (UDZ) accelerated tax depreciation incentive.
 *
 * RESPONSIBILITIES:
 *   - Define types for UDZ project classifications (Refurbishment, New Erection, Low-Cost Residential)
 *   - Define schedule structures for multi-year tax amortization and NPV calculations
 *   - Define spatial eligibility contracts for CoCT UDZ demarcations
 *   - Provide runtime assertions for WGS84 coordinates and monetary figures
 *
 * ARCHITECTURE ROLE:
 *   Canonical tax domain definitions consumed by UdzTaxService, UdzTaxSimulatorStudio,
 *   RightDetailDrawer, and agent-core tax tools.
 *
 * KEY ELEMENTS:
 *   - UdzProjectType, TaxEntity
 *   - UdzYearSchedule, UdzAmortizationResult
 *   - UdzEligibilityResult, UdzZoneBoundary
 *   - assertValidWgs84Coord
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript contract)
 *
 * DATA FLOW:
 *   Input:
 *     Property coordinates, capital expenditure budgets, tax rates, project type
 *   Output:
 *     Structured amortization schedules, tax savings, and spatial eligibility
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Initial creation for Antigravity Boost Product Evolution.
 *   - 2026-09-14 (Review Hardening): Added UdzAcquisitionMode supporting Section 13quat(3)
 *     developer deemed cost ratios (55% new, 30% refurbishment), completed flag on
 *     SarsComplianceRequirement, and deemedQualifyingPercent on calculation results.
 *   - 2026-09-14 (UDZ Task 2): Added boundaryQuality ('indicative-approximate' literal)
 *     + provenanceNote to UdzZoneBoundary and UdzEligibilityResult — bundled polygons
 *     are hand-drawn approximations, never statutory demarcations.
 *   - 2027-01-01: Added Income Tax Act Section 1(1) low-cost residential unit cap,
 *     1% monthly rental cap confirmation, and Section 13quat(5) 31 March 2030 sunset
 *     contracts on UdzCalculationInput and UdzAmortizationResult.
 *
 * AI AGENT NOTES:
 *   - Strictly adheres to SARS Section 13quat statutory rules.
 *   - Coordinates must be EPSG:4326 [longitude, latitude].
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_1E3,
  assertValidLngLat as assertValidLngLatGuard,
} from '../utils/coordinateGuards';

export type UdzProjectType = 'refurbishment' | 'new_erection' | 'low_cost_residential';

export type UdzResidentialUnitType = 'apartment' | 'standalone';

export type UdzAcquisitionMode = 'direct_cost' | 'developer_new' | 'developer_refurb';

export interface UdzLowCostEligibilityResult {
  eligible: boolean;
  unitType: UdzResidentialUnitType;
  costCapZar: number;
  unitCostZar: number | null;
  lowCostRentalCapConfirmed: boolean;
  bringIntoUseDate: string | null;
  sunsetDate: string;
  ineligibleReasons: string[];
}

export type TaxEntity = 'corporate' | 'individual_trust';

export interface UdzYearSchedule {
  year: number;
  ratePercent: number;
  writeOffZar: number;
  taxSavingsZar: number;
  cumulativeWriteOffZar: number;
  cumulativeTaxSavingsZar: number;
  discountedSavingsZar: number;
}

export interface SarsComplianceRequirement {
  id: string;
  title: string;
  code: string;
  description: string;
  mandatoryForClaim: boolean;
  completed?: boolean;
}

export interface UdzAmortizationResult {
  projectType: UdzProjectType;
  acquisitionMode: UdzAcquisitionMode;
  deemedQualifyingPercent: number;
  rawExpenditureZar: number;
  totalQualifyingCapexZar: number;
  marginalTaxRatePercent: number;
  discountRatePercent: number;
  totalWriteOffZar: number;
  totalTaxSavingsZar: number;
  npvTaxSavingsZar: number;
  annualSchedule: UdzYearSchedule[];
  sarsRequirements: SarsComplianceRequirement[];
  statutoryReference: string;
  disclaimer: string;
  lowCostEligibility?: UdzLowCostEligibilityResult;
  ineligibleReasons?: string[];
}

export interface UdzZoneBoundary {
  id: string;
  name: string;
  subcouncils: string[];
  description: string;
  /**
   * Data-quality flag for the bundled polygon. The shipped geometries are
   * hand-drawn approximations for advisory simulation — never statutory
   * demarcations. Kept as a literal so any future official dataset import
   * must consciously change this contract.
   */
  boundaryQuality: 'indicative-approximate';
  /**
   * Human-readable provenance pointer naming the official sources callers
   * must verify against (Government Gazette notice + SARS UDZ page).
   */
  provenanceNote: string;
  geometry: {
    type: 'Polygon';
    coordinates: number[][][]; // [lon, lat][]
  };
}

export interface UdzEligibilityResult {
  isEligible: boolean;
  zoneId: string | null;
  zoneName: string | null;
  distanceMeters: number; // 0 if inside
  nearestZoneName: string;
  /**
   * Provenance passthrough from the matched/nearest UdzZoneBoundary:
   * bundled polygons are indicative approximations, not statutory demarcations.
   */
  boundaryQuality: 'indicative-approximate';
  /** Provenance passthrough: verify-against-official-sources pointer. */
  provenanceNote: string;
  statutoryAct: string;
  authority: string;
  gazettedNotice: string;
  qualifyingPeriod: string;
}

export interface UdzCalculationInput {
  capexZar: number;
  projectType: UdzProjectType;
  acquisitionMode?: UdzAcquisitionMode; // default 'direct_cost' (100%)
  marginalTaxRatePercent?: number; // default 27% corporate
  discountRatePercent?: number; // default 10%
  coord?: [number, number]; // [lon, lat]
  /** Residential unit typology for Section 1(1) low-cost cap (R350,000 apartment vs R300,000 standalone). */
  unitType?: UdzResidentialUnitType;
  /** Cost per residential unit in ZAR (excluding land) for Section 1(1) low-cost residential cap enforcement. */
  unitCostZar?: number;
  /** Explicit confirmation that monthly rental does not exceed 1% of unit cost per Section 1(1). */
  lowCostRentalCapConfirmed?: boolean;
  /** Projected bring-into-use ISO date (YYYY-MM-DD) checked against the 31 March 2030 Section 13quat(5) sunset. */
  bringIntoUseDate?: string;
}

export type UdzPurchaseMode = 'direct_cost' | 'developer_purchase';

export interface UdzComparisonInput {
  refurbishmentCapexZar: number;
  newErectionCapexZar?: number;
  purchaseMode?: UdzPurchaseMode; // default 'direct_cost' (100% vs 30%/55% developer deemed)
  marginalTaxRatePercent?: number; // default 27% corporate
  discountRatePercent?: number; // default 10%
}

export interface UdzRefurbishmentComparisonResult {
  purchaseMode: UdzPurchaseMode;
  refurbishment: UdzAmortizationResult;
  newErection: UdzAmortizationResult;
  npvDeltaZar: number;
  totalTaxSavingsDeltaZar: number;
  paybackAdvantageYears: number;
  preferredStrategy: 'refurbishment' | 'new_erection' | 'neutral';
  summary: string;
  statutoryReference: string;
  disclaimer: string;
}

/**
 * Validates EPSG:4326 [longitude, latitude] coordinates with Null-Island rejection.
 */
export function assertValidWgs84Coord(coord: [number, number]): void {
  assertValidLngLatGuard(coord, {
    tolerance: NULL_ISLAND_EPSILON_1E3,
    requireTuple: true,
    messages: {
      invalidTuple: () => 'Coordinates must be a [longitude, latitude] tuple.',
      nonFinite: () => 'Coordinates must be finite numeric values.',
      outOfBounds: (lon, lat) =>
        `Coordinates out of EPSG:4326 bounds: lon=${lon}, lat=${lat}.`,
      nullIsland: () => 'SpatialThresholdFailure: Null-Island [0,0] coordinates rejected.',
    },
  });
}
