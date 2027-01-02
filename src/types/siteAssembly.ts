/**
 * ============================================================
 * FILE: src/types/siteAssembly.ts
 * PURPOSE:
 *   Defines the domain data contracts, interfaces, and calculation schemas
 *   for multi-parcel cadastral site assembly, statutory bulk FAR modeling,
 *   dual-scenario rezoning comparisons, and Gemini AI planning feasibility reviews.
 *
 * RESPONSIBILITIES:
 *   - Declare AssembledParcel, BulkScenario, and StatutoryFeasibilityReport schemas
 *   - Define SiteAssemblyProject and SiteAssemblyState for cross-session persistence
 *   - Model 3D building envelope extrusion parameters (height, setbacks, FAR)
 *
 * ARCHITECTURE ROLE:
 *   Shared domain contracts for site assembly services, RightDetailDrawer studio tabs,
 *   MapLibre 3D extrusion layers, and PDF planning reports.
 *
 * KEY ELEMENTS:
 *   - AssembledParcel (individual cadastre parcel in assembly)
 *   - BulkScenario (As-Is vs Proposed bulk parameters)
 *   - ScenarioComparison (differential lift metrics)
 *   - StatutoryFeasibilityReport (Gemini AI structured review)
 *   - SiteAssemblyProject (persistent Firestore schema)
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     Selected cadastral parcels from MapPage or Erf search
 *   Output:
 *     Typed parameters for calculation engine, UI studio cards, and 3D layers
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added SiteAssemblySummary for lightweight saved scenario lists
 *     without eager GeoJSON geometry parsing.
 *   - All spatial geometries adhere to EPSG:4326 WGS84 [lng, lat] coordinate standards
 *   - 2026-11-01 (PBI-030): added the cadastral union evaluation contracts
 *     (`CadastralParcelInput` … `AssemblyEvaluationResult`). They live here rather than in a
 *     new `services/permitwise/types/cadastralAssembly.ts` so the repository keeps one
 *     assembly type owner (AGENTS.md §19.14 duty 8).
 *
 * AI AGENT NOTES:
 *   - Maintain strict typing on statutory calculation fields to prevent NaN or undefined
 *   - `isContiguous` is a Rook's-contiguity verdict (shared 1D boundary), never a
 *     "union produced one polygon" heuristic — see CadastralAssemblyService.ts
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';

export interface AssembledParcel {
  id: string;
  erfNumber: string;
  suburb: string;
  municipality: string;
  areaSqm: number;
  currentZoning: string;
  currentValuationZar: number;
  geometry: Feature<Polygon | MultiPolygon>;
}

export interface BulkScenario {
  id: string;
  name: string;
  zoningCode: string;
  zoningName: string;
  far: number;
  blendedFar?: number;
  isContiguous?: boolean;
  maxHeightMeters: number;
  maxCoveragePercent: number;
  permissibleGlaSqm: number;
  groundFloorFootprintSqm: number;
  estimatedStoreys: number;
  estimatedResidentialUnits: number;
  requiredParkingBays: number;
  estimatedGdvZar: number;
  monthlyRatesZar: number;
  primaryUses: string[];
  setbacks: {
    street: string;
    side: string;
    rear: string;
  };
}

export interface ScenarioComparison {
  glaDeltaSqm: number;
  glaPercentageLift: number;
  unitsDelta: number;
  gdvDeltaZar: number;
  ratesDeltaZar: number;
  parkingDeltaBays: number;
}

export interface DevelopmentMixItem {
  category: string;
  percentage: number;
  allocatedGlaSqm: number;
}

export interface StatutoryHurdle {
  title: string;
  severity: 'LOW' | 'MEDIUM' | 'HIGH';
  byLawReference: string;
  description: string;
  mitigationStrategy: string;
}

export type FeasibilityRecommendationRating =
  | 'HIGHLY_FEASIBLE'
  | 'CONDITIONAL_APPROVAL_LIKELY'
  | 'HIGH_RISK_REVISE_SCOPE'
  | 'UNVERIFIED_OFFLINE';

export interface StatutoryFeasibilityReport {
  overallFeasibilityScore: number | null; // 0 - 100, or null when AI review is unavailable/unverified
  recommendationRating: FeasibilityRecommendationRating;
  summaryCommentary: string;
  recommendedMix: DevelopmentMixItem[];
  statutoryHurdles: StatutoryHurdle[];
  infrastructureImpact: {
    waterSewerCapacity: string;
    electricalGridSupply: string;
    trafficAndAccessScore: number | null; // 0 - 100, or null when unverified
  };
  projectedGdvZar: number;
  estimatedTimelineMonths: number | null;
  generatedAt: string;
  isOfflineFallback?: boolean;
  aiUnavailableReason?: string;
}

export interface DevelopmentProformaInputs {
  landAcquisitionCostZar: number;
  hardConstructionCostPerSqmZar: number;
  professionalFeesPercent: number;
  developmentChargesZar: number;
  contingencyPercent: number;
  salesRatePerSqmZar: number;
}

export interface DevelopmentProformaSummary {
  permissibleGlaSqm: number;
  grossDevelopmentValueZar: number;
  landAcquisitionCostZar: number;
  hardConstructionCostZar: number;
  professionalFeesZar: number;
  developmentChargesZar: number;
  contingencyZar: number;
  totalDevelopmentCostZar: number;
  netDevelopmentProfitZar: number;
  profitOnCostPercent: number;
  profitOnGdvPercent: number;
  residualLandValueZar: number;
}

export interface SiteAssemblyScenarioOverrides {
  far?: number | null;
  maxHeightMeters?: number | null;
  maxCoveragePercent?: number | null;
}

export interface SiteAssemblySummary {
  id: string;
  tenantId: string;
  ownerUid?: string;
  createdByUid: string;
  projectId: string | null;
  title: string;
  parcelCount: number;
  combinedAreaSqm: number;
  asIsZoningCode: string;
  proposedZoningCode: string;
  createdAt: string;
  updatedAt: string;
}

export interface SiteAssemblyDetailPayload {
  parcels: AssembledParcel[];
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  combinedPerimeterMeters: number;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  proposedOverrides?: SiteAssemblyScenarioOverrides;
  comparison: ScenarioComparison;
  proformaInputs?: DevelopmentProformaInputs;
  proformaSummary?: DevelopmentProformaSummary;
  feasibilityReport?: StatutoryFeasibilityReport;
}
export interface SiteAssemblyProject {
  id: string;
  tenantId: string;
  ownerUid?: string;
  projectId: string | null;
  title: string;
  description?: string;
  parcels: AssembledParcel[];
  combinedAreaSqm: number;
  combinedPerimeterMeters: number;
  mergedGeometry: Feature<Polygon | MultiPolygon> | null;
  asIsScenario: BulkScenario;
  proposedScenario: BulkScenario;
  proposedOverrides?: SiteAssemblyScenarioOverrides;
  comparison: ScenarioComparison;
  proformaInputs?: DevelopmentProformaInputs;
  proformaSummary?: DevelopmentProformaSummary;
  feasibilityReport?: StatutoryFeasibilityReport;
  createdAt: string;
  updatedAt: string;
  createdByUid: string;
}

// ---------------------------------------------------------------------------
// PBI-030 — Multi-Parcel Cadastral Union & Contiguity Evaluation (QDR-111..119)
// Contracts for `src/services/permitwise/CadastralAssemblyService.ts` and
// `POST /api/permitwise/assembly/evaluate`.
// ---------------------------------------------------------------------------

export interface CadastralParcelInput {
  sg26: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  areaSqm: number;
  geometry: Feature<Polygon | MultiPolygon>;
}

export type AssemblyLayerCoverageStatus =
  | 'UNKNOWN_COVERAGE'
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL';

export interface AssemblyServitudeOverlapMetric {
  servitudeType?: string;
  corridorWidthMeters?: number;
  encumberedAreaSqm: number;
  encumberedPercent?: number;
  coverageStatus?: AssemblyLayerCoverageStatus;
  affectedSg26s?: string[];
}

export interface AssemblyServitudeSummary {
  totalEncumberedAreaSqm: number;
  encumberedPercent: number;
  overlapCount: number;
  coverageStatus: AssemblyLayerCoverageStatus;
}

export interface AssemblyEvaluationRequest {
  parcels: CadastralParcelInput[];
  options?: {
    /** Sliver-healing tolerance in millimetres. Default 50 (QDR-111). */
    snapToleranceMm?: number;
    /** When false, split zoning escalates to a BLOCKER advisory. Default true. */
    allowSplitZoning?: boolean;
    /** Optional structured servitude corridor overlap metrics across the assemblage. */
    servitudeOverlaps?: AssemblyServitudeOverlapMetric[];
    /** Explicit coverage status for municipal servitude GIS layers (fails closed to UNKNOWN_COVERAGE). */
    servitudeLayerCoverage?: AssemblyLayerCoverageStatus;
  };
}

export type AssemblyAdvisoryCode =
  | 'NON_CONTIGUOUS_ASSEMBLY'
  | 'SPLIT_ZONING_APPLICATION_REQUIRED'
  | 'SERVITUDE_INVESTIGATION_ADVISORY'
  | 'DIAGONAL_CORNER_TOUCH_REJECTED'
  | 'CADASTRAL_SLIVER_GAP_HEALED';

export interface AssemblyAdvisoryNotice {
  code: AssemblyAdvisoryCode;
  severity: 'INFO' | 'WARNING' | 'BLOCKER';
  title: string;
  message: string;
  affectedSg26s?: string[];
}

export interface AssemblyZoningSlice {
  zoningCode: string;
  areaSqm: number;
  percentage: number;
}

export interface AssemblyCluster {
  clusterId: string;
  isPrimary: boolean;
  parcelSg26s: string[];
  totalAreaSqm: number;
  perimeterMeters: number;
  geometry: Feature<Polygon | MultiPolygon>;
  hasSplitZoning: boolean;
  /** True when at least one internal boundary was only bridged by the snap tolerance. */
  sliverGapHealed: boolean;
  zoningBreakdown: AssemblyZoningSlice[];
}

export interface AssemblyParcelSummary {
  sg26: string;
  erfNumber: string;
  allotmentArea: string;
  zoningCode: string;
  areaSqm: number;
}

export interface AssemblyAdjoiningPair {
  sg26A: string;
  sg26B: string;
  zoningCodeA: string;
  zoningCodeB: string;
  sharedLengthMeters: number;
}

export interface AssemblyEvaluationResult {
  isContiguous: boolean;
  totalParcelsSubmitted: number;
  clusterCount: number;
  clusters: AssemblyCluster[];
  primaryCluster: AssemblyCluster | null;
  disconnectedParcels: string[];
  totalAssembledAreaSqm: number;
  internalCommonBoundaryLengthMeters: number;
  minimumClusterDistanceMeters?: number;
  /** Normalized parcel summaries evaluated in this assemblage (enables assemblyEvaluation-only consolidation calls). */
  parcels?: AssemblyParcelSummary[];
  adjoiningPairs?: AssemblyAdjoiningPair[];
  advisories: AssemblyAdvisoryNotice[];
  /** Fail-closed coverage status for municipal servitude layers (defaults to UNKNOWN_COVERAGE). */
  servitudeCoverageStatus?: AssemblyLayerCoverageStatus;
  /** Structured summary when servitude overlap metrics are provided. */
  servitudeSummary?: AssemblyServitudeSummary;
  evaluatedAt: string;
  versionPinned: {
    engineVersion: string;
    dmsVersion: string;
  };
}
