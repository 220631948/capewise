/**
 * ============================================================
 * FILE: src/types/subdivisionYield.ts
 * PURPOSE:
 *   Canonical domain types for the Single-Erf Subdivision Yield Engine
 *   under City of Cape Town DMS 2015 and MPBL 2015 s42(d).
 *
 * RESPONSIBILITIES:
 *   - Define request parameters for single-erf subdivision simulation
 *   - Define portion-level area, panhandle, street frontage, and setback results
 *   - Define fail-closed eligibility statuses and structured warning codes
 *   - Maintain EPSG:4326 [longitude, latitude] coordinate tuple typing
 *
 * ARCHITECTURE ROLE:
 *   Shared type contract consumed by SubdivisionYieldService, ConveyancerPackService,
 *   SubdivisionYieldPanel, and automated unit tests.
 *
 * KEY ELEMENTS:
 *   - SubdivisionAccessType, SubdivisionEligibilityStatus, SubdivisionWarningCode
 *   - SubdivisionYieldRequest, SubdivisionPortionResult, SubdivisionYieldResult
 *
 * DEPENDENCIES:
 *   - @/services/permitwise/consentPrerequisiteChecklist (ChecklistItem)
 *
 * DATA FLOW:
 *   Input: Parcel attributes + subdivision simulation parameters
 *   Output: Deterministic portion breakdown, warnings, and MPBL checklists
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for single-erf subdivision yield & conveyancing workspace.
 * ============================================================
 */

import type { ChecklistItem } from '@/services/permitwise/consentPrerequisiteChecklist';

export type SubdivisionAccessType = 'DIRECT_STREET' | 'PANHANDLE';

export type SubdivisionEligibilityStatus =
  | 'ELIGIBLE_INDICATIVE'
  | 'CONDITIONAL_WARNINGS'
  | 'INELIGIBLE'
  | 'UNVERIFIED_FAIL_CLOSED';

export type SubdivisionWarningCode =
  | 'UNVERIFIED_ZONE'
  | 'MISSING_SUBZONE_MIN_ERF'
  | 'BELOW_MIN_ERF_SIZE'
  | 'PANHANDLE_WIDTH_NON_COMPLIANT'
  | 'STREET_FRONTAGE_NON_COMPLIANT'
  | 'RESIDUAL_BUILDING_LINE_CONFLICT'
  | 'EXISTING_COVERAGE_EXCEEDED'
  | 'MISSING_OVERLAY_DATA'
  | 'RESTRICTIVE_CLAUSE_UNRESOLVED'
  | 'INVALID_COORDINATES';

export interface SubdivisionWarning {
  code: SubdivisionWarningCode;
  severity: 'error' | 'warning' | 'info';
  title: string;
  detail: string;
  statutoryReference?: string;
}

export interface SubdivisionPortionResult {
  portionIndex: number;
  label: string;
  grossAreaSqm: number;
  netBuildableAreaSqm: number;
  panhandleDeductedSqm: number;
  accessType: SubdivisionAccessType;
  panhandleWidthM?: number;
  streetFrontageM: number;
  meetsMinErfSize: boolean;
  meetsAccessRule: boolean;
  meetsFrontageRule: boolean;
  requiredStreetSetbackM: number;
  requiredCommonSetbackM: number;
}

export interface SubdivisionAppliedRules {
  minErfSizeSqm: number | null;
  panhandleMinWidthM: number | null;
  panhandleMaxWidthM: number | null;
  minStreetFrontageM: number | null;
  streetSetbackM: number | null;
  commonSetbackM: number | null;
  maxCoveragePct: number | null;
}

export interface RequiredMpblApplication {
  code: 'MPBL_S42_D' | 'MPBL_S42_B' | 'MPBL_S42_G';
  label: string;
  reason: string;
}

export interface SubdivisionYieldRequest {
  sg26?: string;
  erfNumber?: string;
  zoningCode?: string | null;
  /** Optional subzone or overlay code (e.g. 'SR1-500', 'SR1-1000'). Fails closed if unrecognized. */
  subzoneCode?: string | null;
  /** Total parent erf area in square meters. */
  erfAreaSqm: number;
  /** Desired number of resulting portions (minimum 2). */
  targetPortions: number;
  /** Access configuration for rear/split portions. */
  accessType?: SubdivisionAccessType;
  /** Panhandle access leg width in meters (typically 3.0m - 4.0m). */
  panhandleWidthM?: number;
  /** Panhandle access leg length in meters (defaults to estimated erf depth if omitted). */
  panhandleLengthM?: number;
  /** Existing parent erf street frontage width in meters. */
  streetFrontageM?: number;
  /** Optional existing building footprint area on the parent/front portion (m²). */
  existingStructureFootprintSqm?: number;
  /** Optional residual distance from existing structure to proposed new subdivision boundary (m). */
  existingStructureDistanceToNewBoundaryM?: number;
  /** Whether municipal overlay layers (heritage, HPOZ, scenic drive, minimum erf overlay) were verified. */
  overlayDataVerified?: boolean;
  /** Whether an unresolved restrictive title-deed clause banning subdivision is present. */
  hasRestrictiveSubdivisionClause?: boolean;
  /** Optional parcel centroid in EPSG:4326 [longitude, latitude]; Null Island [0,0] is rejected. */
  coordinates?: [number, number];
}

export interface SubdivisionYieldResult {
  ok: boolean;
  status: SubdivisionEligibilityStatus;
  evaluatedAt: string;
  zoningCode: string;
  subzoneCode?: string;
  parentAreaSqm: number;
  targetPortions: number;
  maxCompliantPortions: number;
  appliedRules: SubdivisionAppliedRules;
  portions: SubdivisionPortionResult[];
  warnings: SubdivisionWarning[];
  requiredApplications: RequiredMpblApplication[];
  checklist: ChecklistItem[];
  statutoryDisclaimer: string;
}
