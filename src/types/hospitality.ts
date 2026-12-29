/**
 * ============================================================
 * FILE: src/types/hospitality.ts
 * PURPOSE:
 *   Canonical domain types and API contracts for the CapeWise STR &
 *   Hospitality Portfolio Screening Studio (/app/hospitality).
 *
 * RESPONSIBILITIES:
 *   - Define batch screening input/output contracts (up to 25 erven)
 *   - Define deterministic STR zoning compliance, Item 137 parking,
 *     FY2026/27 & FY2025 municipal rates delta, and seasonal yield types
 *   - Define room-count sensitivity matrix and tenant-scoped saved scenario types
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate tuples
 *
 * ARCHITECTURE ROLE:
 *   Shared zero-runtime-dependency contract imported by HospitalityScreeningEngine,
 *   hospitalityRoutes, HospitalityPortfolioPdfService, and HospitalityStudioPage.
 *
 * KEY ELEMENTS:
 *   - HospitalityComplianceStatus, HospitalityParcelInput, HospitalityScreenResult
 *   - HospitalityRatesDelta, SeasonalYieldAssumptions, SeasonalYieldResult
 *   - RoomCountSensitivityRow, HospitalityScenarioRecord
 *
 * DEPENDENCIES:
 *   - ../services/planning/DevelopmentRightsService (HospitalityAccommodationType, HospitalityParkingResult)
 *   - ../types/rental (ComparableRental)
 *
 * DATA FLOW:
 *   Input:  Client studio parameters and parcel candidates
 *   Output: Typed screening results, sensitivity grids, and persisted scenarios
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for /app/hospitality STR portfolio studio.
 * ============================================================
 */

import type {
  HospitalityAccommodationType,
  HospitalityParkingResult,
} from '../services/planning/DevelopmentRightsService';
import type { ComparableRental } from './rental';

export type HospitalityComplianceStatus =
  | 'PRIMARY_RIGHT'
  | 'ADDITIONAL_USE'
  | 'CONSENT_REQUIRED'
  | 'REZONING_REQUIRED'
  | 'ZONING_UNAVAILABLE';

export type ParkingZoneCode = 'Standard' | 'PT1' | 'PT2';

export interface HospitalityParcelInput {
  erfId: string;
  erfNumber: string;
  suburb: string;
  /** EPSG:4326 [longitude, latitude]; [0, 0] is strictly rejected. */
  centroid: [number, number];
  zoningCode?: string | null;
  marketValueZar?: number | null;
  erfAreaSqm?: number | null;
  parkingZone?: ParkingZoneCode;
  recentRentalsNearby?: ComparableRental[];
}

export interface SeasonalYieldAssumptions {
  guestRooms: number;
  residentOperator: boolean;
  /** Average Daily Rate per occupied room (or per unit if whole-property) in ZAR. */
  adrZar: number | null;
  /** Peak season (Dec-Mar, 121 days) occupancy percentage (0-100). */
  peakOccupancyPct: number | null;
  /** Shoulder season (Apr, May, Oct, Nov, 122 days) occupancy percentage (0-100). */
  shoulderOccupancyPct: number | null;
  /** Off-peak season (Jun-Sep, 122 days) occupancy percentage (0-100). */
  offPeakOccupancyPct: number | null;
  /** Operating expenses as % of gross revenue (management, linen, OTA, utilities). */
  operatingExpensePct: number;
  parkingZone: ParkingZoneCode;
}

export interface HospitalityComplianceAssessment {
  status: HospitalityComplianceStatus;
  normalizedZoneCode: string | null;
  zoneName: string;
  accommodationType: HospitalityAccommodationType | null;
  statutoryUseName: string | null;
  applicationType: string | null;
  sectionReference: string | null;
  allowedRoomsWithoutConsent: number | null;
  consentTriggerRoomCount: number | null;
  rezoningTriggerRoomCount: number | null;
  commercialRatesTriggered: boolean;
  conditions: string[];
  explanation: string;
}

export interface HospitalityRatesDelta {
  marketValueZar: number;
  fy2026_27: {
    residentialAnnualZar: number;
    residentialMonthlyZar: number;
    commercialAnnualZar: number;
    commercialMonthlyZar: number;
    annualDeltaZar: number;
    monthlyDeltaZar: number;
    multiplier: number | null;
    residentialExemptionZar: number;
    rebateCapExceeded: boolean;
  };
  fy2025: {
    residentialAnnualZar: number;
    residentialMonthlyZar: number;
    commercialAnnualZar: number;
    commercialMonthlyZar: number;
    annualDeltaZar: number;
    monthlyDeltaZar: number;
  };
}

export interface SeasonalYieldResult {
  status: 'COMPUTED' | 'ASSUMPTIONS_REQUIRED';
  reason?: string;
  guestRooms: number;
  adrZar: number | null;
  blendedOccupancyPct: number | null;
  annualRoomNightsSold: number | null;
  grossAnnualRevenueZar: number | null;
  operatingExpensesZar: number | null;
  effectiveAnnualRatesZar: number | null;
  residentialAnnualRatesZar: number | null;
  commercialAnnualRatesZar: number | null;
  netOperatingIncomeZar: number | null;
  grossYieldPct: number | null;
  netYieldPct: number | null;
  longTermRentalBaseline: {
    estimatedMonthlyRentZar: number | null;
    estimatedAnnualRentZar: number | null;
    estimationMethod: string;
    netYieldPct: number | null;
  };
}

export interface HospitalityScreenedParcel {
  rank: number | null;
  erfId: string;
  erfNumber: string;
  suburb: string;
  centroid: [number, number];
  zoningCode: string | null;
  marketValueZar: number | null;
  erfAreaSqm: number | null;
  lookupStatus: 'ok' | 'partial_failure' | 'zoning_unavailable';
  lookupError?: string;
  compliance: HospitalityComplianceAssessment;
  parking: HospitalityParkingResult | null;
  ratesDelta: HospitalityRatesDelta | null;
  yieldSummary: SeasonalYieldResult;
}

export interface HospitalityBatchPartialFailure {
  erfId: string;
  erfNumber: string;
  code: string;
  message: string;
}

export interface HospitalityBatchScreenRequest {
  parcels: HospitalityParcelInput[];
  assumptions: SeasonalYieldAssumptions;
}

export interface HospitalityBatchScreenResponse {
  screenedAt: string;
  totalRequested: number;
  totalScreened: number;
  partialFailures: HospitalityBatchPartialFailure[];
  results: HospitalityScreenedParcel[];
  assumptions: SeasonalYieldAssumptions;
  statutoryDisclaimer: string;
}

export interface RoomCountSensitivityRow {
  guestRooms: number;
  residentOperator: boolean;
  complianceStatus: HospitalityComplianceStatus;
  statutoryUseName: string | null;
  applicationType: string | null;
  isConsentThreshold: boolean;
  isRezoningThreshold: boolean;
  isCommercialRatesThreshold: boolean;
  commercialRatesTriggered: boolean;
  parkingBaysRequired: number;
  effectiveAnnualRatesZar: number | null;
  ratesDeltaAnnualZar: number | null;
  grossAnnualRevenueZar: number | null;
  netOperatingIncomeZar: number | null;
  netYieldPct: number | null;
}

export interface HospitalityScenarioRecord {
  id: string;
  tenantId: string;
  name: string;
  notes?: string;
  parcels: HospitalityParcelInput[];
  assumptions: SeasonalYieldAssumptions;
  createdByUid: string;
  createdAt: string;
  updatedAt: string;
}

export interface HospitalityScenarioCreateInput {
  name: string;
  notes?: string;
  parcels: HospitalityParcelInput[];
  assumptions: SeasonalYieldAssumptions;
}
