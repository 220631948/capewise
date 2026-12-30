/**
 * ============================================================
 * FILE: src/types/consolidationYield.ts
 * PURPOSE:
 *   Data contracts and telemetry types for PBI-031 (Consolidation Yield
 *   & Unutilized Bulk Delta Engine).
 *
 * ARCHITECTURE ROLE:
 *   Single authoritative type contract for parcel assembly consolidation uplift,
 *   statutory DMS 2015 Item 21/22 bulk calculations, 1,000m² rezoning ladder,
 *   and municipal Development Charges (DC) advisory.
 * ============================================================
 */

import type { AssemblyEvaluationResult, CadastralParcelInput } from './siteAssembly';

export type BuiltBulkProvenance =
  | 'PROVENANCE_GIS_POLYGON'
  | 'PROVENANCE_USER_OVERRIDE'
  | 'PROVENANCE_ASSUMED_VACANT';

export interface ConsolidationYieldOptions {
  customBuiltFloorSpaceSqm?: number;
  parkingZone?: 'Standard' | 'PT1' | 'PT2';
  targetRezoningCode?: string;
}

export interface ConsolidationYieldRequest {
  assemblyId?: string;
  assemblyEvaluation?: AssemblyEvaluationResult;
  parcels?: CadastralParcelInput[];
  options?: ConsolidationYieldOptions;
}

export interface BaselineParcelYield {
  sg26: string;
  erfNumber: string;
  areaSqm: number;
  zoningCode: string;
  permissibleGfaSqm: number;
  floorFactor: number;
  maxCoverageSqm: number | null;
  coverageRatio: number | null;
  maxHeightMeters: number;
  wallplateHeightMeters?: number | null;
  streetSetbackM?: number;
  commonSetbackM?: number;
  maxDwellingUnits: number;
  estimatedBuiltGfaSqm: number;
  unutilizedHeadroomSqm: number;
  provenance: BuiltBulkProvenance;
}

export interface ConsolidatedEnvelopeYield {
  consolidatedAreaSqm: number;
  primaryZoningCode: string;
  isSplitZoned: boolean;
  permissibleGfaSqm: number;
  effectiveFloorFactor: number;
  maxCoverageSqm: number | null;
  maxHeightMeters: number;
  wallplateHeightMeters?: number | null;
  streetSetbackM?: number;
  commonSetbackM?: number;
  maxDwellingUnits: number;
  internalSetbackDissolvedMeters: number;
  buildableFootprintExpansionSqm: number;
}

export interface ConsolidationNetLift {
  gfaLiftSqm: number;
  gfaLiftPercent: number;
  footprintExpansionSqm: number;
  footprintExpansionPercent: number;
  dwellingUnitLift: number;
  unutilizedHeadroomSqm: number;
  unutilizedHeadroomPercent: number;
  provenance: BuiltBulkProvenance;
  advisories: string[];
}

export interface RezoningOpportunityOption {
  zoneCode: string;
  zoneTitle: string;
  category: 'GENERAL_RESIDENTIAL' | 'MIXED_USE' | 'COMMERCIAL';
  potentialGfaSqm: number;
  incrementalGfaSqm: number;
  maxHeightMeters: number;
  typicalFloorFactor: number;
  requiredApplicationType: string;
  thresholdMet: boolean;
}

export interface DevelopmentChargesAdvisory {
  applicable: boolean;
  noticeCode: 'DEVELOPMENT_CHARGES_APPLICABLE' | 'NO_ADDITIONAL_DC_TRIGGERED';
  statutoryReference: string; // e.g. "SPLUMA Section 49, CoCT MPBL Section 66 & CoCT Development Charges Policy"
  assessmentBasis: {
    netAdditionalGfaSqm: number;
    netAdditionalDwellingUnits: number;
    engineeringSectors: string[]; // ['WATER', 'SEWERAGE', 'ROADS_TRANSPORT', 'STORMWATER', 'ELECTRICITY']
  };
  disclaimer: string;
}

export interface ConsolidationYieldResult {
  ok: boolean;
  code?: string;
  message?: string;
  dmsScheduleVersion: string;
  evaluatedAt: string;
  totalParcels: number;
  isContiguous: boolean;
  baseline: {
    totalAreaSqm: number;
    totalPermissibleGfaSqm: number;
    totalEstimatedBuiltGfaSqm: number;
    totalDwellingUnits: number;
    parcels: BaselineParcelYield[];
  };
  consolidated: ConsolidatedEnvelopeYield;
  lift: ConsolidationNetLift;
  rezoningLadder: RezoningOpportunityOption[];
  developmentCharges: DevelopmentChargesAdvisory;
}
