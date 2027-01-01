/**
 * ============================================================
 * FILE: src/types/developmentPipeline.ts
 * PURPOSE:
 *   Canonical evidence-tiered contracts for City of Cape Town Submitted BDM
 *   (Building Development Management) and LUM (Land Use Management) cases
 *   from ODP_SPLIT_11 FeatureServer layers 1 and 2 (DATA-031).
 *
 * RESPONSIBILITIES:
 *   - Define DevelopmentPipelineEvidenceTier, PipelineCaseCategory,
 *     DevelopmentPipelineCase, DevelopmentPipelineSummary, and
 *     DevelopmentPipelineResult.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS type layer consumed by developmentPipelineService,
 *   developmentPipelineRoutes, developmentPipelineClient, agent-core tool
 *   `development_pipeline`, and DevelopmentPipelineCard/Section.
 *
 * KEY ELEMENTS:
 *   - DevelopmentPipelineEvidenceTier
 *   - DevelopmentPipelineCase
 *   - DevelopmentPipelineSummary
 *   - DevelopmentPipelineResult
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript declarations)
 *
 * DATA FLOW:
 *   Input: none (type definitions only)
 *   Output: typed contracts across backend, agent-core, and UI
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-031).
 *   - 2026-12-31: Added optional `truncated` provenance flag for bounded pagination.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Never equate NO_ACTIVE_CASES_RECORDED with planning clearance.
 * ============================================================
 */

export type DevelopmentPipelineEvidenceTier =
  | 'TIER_1_OFFICIAL_REGISTER'
  | 'NO_ACTIVE_CASES_RECORDED'
  | 'UPSTREAM_UNAVAILABLE';

export type PipelineCaseCategory = 'BDM' | 'LUM';

export type PipelineMatchScope = 'PARCEL_EXACT' | 'NEARBY_CONTEXT';

export type PipelineRadiusOption = 100 | 250 | 500;

export interface DevelopmentPipelineCase {
  caseKey: string;
  category: PipelineCaseCategory;
  caseType: string | null;
  status: string | null;
  updatedAt: string | null;
  parcelKey: number | null;
  matchScope: PipelineMatchScope;
  distanceMeters: number | null;
  coordinates: [number, number] | null;
}

export interface DevelopmentPipelineSummary {
  parcelBdmCount: number;
  parcelLumCount: number;
  nearbyBdmCount: number;
  nearbyLumCount: number;
  inCirculationCount: number;
  latestUpdateDate: string | null;
  statusBreakdown: Record<string, number>;
}

export interface DevelopmentPipelineProvenance {
  dataset: string;
  datasetId: 'DATA-031';
  attribution: string;
  licence: string;
  retrievedAt: string;
  sourcesQueried: string[];
  partialWarning?: string;
  truncated?: boolean;
  failedSources?: string[];
}

export interface DevelopmentPipelineResult {
  evidenceTier: DevelopmentPipelineEvidenceTier;
  parcelSg26: string | null;
  parcelKey: number | null;
  center: [number, number];
  radiusMeters: number;
  parcelCases: DevelopmentPipelineCase[];
  nearbyCases: DevelopmentPipelineCase[];
  summary: DevelopmentPipelineSummary;
  statutoryNotice: string;
  provenance: DevelopmentPipelineProvenance;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export type DevelopmentPipelineParcelBand = 'none' | '1-2' | '3-5' | '6+';

export type DevelopmentPipelineNearbyBand = 'none' | '1-3' | '4-10' | '11+';

/**
 * Coarse, anonymized, non-PII public teaser summary returned to unauthenticated
 * guests. Never includes case keys, exact case types/statuses, coordinates,
 * applicant details, or gated commercial ODP fields.
 */
export interface DevelopmentPipelineTeaserSummary {
  evidenceTier: DevelopmentPipelineEvidenceTier;
  hasParcelCases: boolean;
  parcelActivityBand: DevelopmentPipelineParcelBand;
  nearbyActivityBand: DevelopmentPipelineNearbyBand;
  hasInCirculationCases: boolean;
  radiusMeters: number;
  commercialClearanceApproved: boolean;
  statutoryNotice: string;
}
