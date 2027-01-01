/**
 * ============================================================
 * FILE: src/types/gridCapacity.ts
 * PURPOSE:
 *   Canonical evidence-tiered contracts for City of Cape Town Electricity
 *   Transmission Capacity (132kV/66kV, ODP_SPLIT_12/FeatureServer/36) and
 *   Electricity Distribution Capacity (main substations, ODP_SPLIT_12/FeatureServer/37).
 *
 * RESPONSIBILITIES:
 *   - Define GridCapacityEvidenceTier, TransmissionCapacityZone,
 *     DistributionCapacityZone, and GridCapacityResult.
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-TS contract across gridCapacityService, gridCapacityRoutes,
 *   gridCapacityClient, agent-core tool `grid_capacity`, and GridCapacityCard/Section.
 *
 * KEY ELEMENTS:
 *   - GridCapacityEvidenceTier
 *   - TransmissionCapacityZone
 *   - DistributionCapacityZone
 *   - GridCapacityResult
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript declarations)
 *
 * DATA FLOW:
 *   Input: none (types only)
 *   Output: typed contracts across backend, agent-core, and UI
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added GridEnergizabilityTier and PublicGridCapacityPreview
 *     bounded preview contracts for the public /grid-capacity screener.
 *   - 2026-12-26: Created for Beyond Limits Cycle 3 (DATA-032).
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Unmapped zones must carry an Eskom direct-supply caveat, never a denial/clearance claim.
 * ============================================================
 */

export type GridCapacityEvidenceTier =
  | 'TIER_1_OFFICIAL_GRID_CAPACITY'
  | 'NO_MAPPED_CAPACITY_ZONE'
  | 'UPSTREAM_UNAVAILABLE';

export type GridEnergizabilityTier =
  | 'ENERGIZABLE'
  | 'CONSTRAINED'
  | 'ESKOM_OR_UNMAPPED'
  | 'UPSTREAM_UNAVAILABLE';

export type SupplyAuthority = 'CCT' | 'ESKOM' | 'UNKNOWN';

export type SuburbSupplyAuthority = 'CCT' | 'ESKOM' | 'MIXED' | 'UNKNOWN';

export interface ServingSubstationInfo {
  objectId: number;
  name: string;
  voltageKv: number | null;
  voltageLabel: string | null;
  sourceLayer: 'ODP_SPLIT_12/FeatureServer/37' | 'ODP_SPLIT_12/FeatureServer/36';
  zoneType: 'distribution' | 'transmission';
}

export interface NearestSubstationInfo {
  objectId: number;
  name: string | null;
  voltageKv: number | null;
  voltageLabel: string | null;
  distanceMeters: number;
  coordinates: [number, number];
}

export type WheelingEligibilityStatus = 'ELIGIBLE' | 'CONDITIONAL' | 'INELIGIBLE';

export type WheelingCriterionStatus = 'met' | 'unmet' | 'pending';

export interface WheelingEligibilityCriterion {
  id: 'supply_authority' | 'tariff_class' | 'ami_meter';
  label: string;
  status: WheelingCriterionStatus;
  detail: string;
}

export interface WheelingEligibilityAssessment {
  status: WheelingEligibilityStatus;
  summary: string;
  criteria: WheelingEligibilityCriterion[];
  amiMeterNote: string;
}

export interface TransmissionCapacityZone {
  objectId: number;
  substation: string | null;
  statusCode: string | null;
  voltageKv: number | null;
  installedMva: number | null;
  spareBreakers: number | null;
  assessmentYear: number | null;
}

export interface DistributionCapacityZone {
  objectId: number;
  mainSubstation: string | null;
  voltageKv: number | null;
  voltageLabel: string | null;
  installedMva: number | null;
  firmMva: number | null;
  firmNumeric: number | null;
  spareCapacityFlag: number | null;
  transformerCount: number | null;
  spareBreakers: number | null;
  txDxClass: string | null;
  existingFault3phKa: number | null;
  futureFault3phKa: number | null;
  assessmentYear: number | null;
}

export interface GridCapacityProvenance {
  dataset: string;
  datasetId: 'DATA-032';
  attribution: string;
  licence: string;
  retrievedAt: string;
  sourcesQueried: string[];
  partialWarning?: string;
  truncated?: boolean;
  failedSources?: string[];
}

export interface GridCapacityResult {
  evidenceTier: GridCapacityEvidenceTier;
  coordinates: [number, number];
  parcelSg26: string | null;
  supplyAuthority?: SupplyAuthority;
  supplyAuthorityRaw?: string | null;
  servingSubstation?: ServingSubstationInfo | null;
  nearestSubstation?: NearestSubstationInfo | null;
  transmissionZones: TransmissionCapacityZone[];
  distributionZones: DistributionCapacityZone[];
  supplyAreaNote: string;
  statutoryNotice: string;
  provenance: GridCapacityProvenance;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

/**
 * Bounded, redacted public preview returned by GET /api/public/infrastructure/grid-capacity.
 * Intentionally omits raw engineering telemetry (installedMva, firmMva, firmNumeric,
 * spareBreakers, transformerCount, existingFault3phKa, futureFault3phKa).
 */
export interface PublicGridCapacityPreview {
  energizabilityTier: GridEnergizabilityTier;
  evidenceTier: GridCapacityEvidenceTier;
  coordinates: [number, number];
  parcelSg26: string | null;
  primaryMainSubstation: string | null;
  voltageBandLabel: string | null;
  supplyAreaNote: string;
  statutoryNotice: string;
  provenance: GridCapacityProvenance;
  telemetryLocked: true;
  unavailableReason?: 'timeout' | 'upstream_error' | 'invalid_response';
}

export type GridCapacityBand = 'available' | 'constrained' | 'unmapped' | 'unknown';

/**
 * Coarse, anonymized, non-PII public teaser summary returned to unauthenticated
 * guests. Never includes substation names, exact MVA ratings, breaker counts,
 * fault levels, or gated commercial ODP fields.
 */
export interface GridCapacityTeaserSummary {
  evidenceTier: GridCapacityEvidenceTier;
  mappedZone: boolean;
  capacityBand: GridCapacityBand;
  hasTransmissionCoverage: boolean;
  hasDistributionCoverage: boolean;
  supplyAreaNote: string;
  commercialClearanceApproved: boolean;
  statutoryNotice: string;
}
