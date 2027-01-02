/**
 * ============================================================
 * FILE: src/types/infrastructureSiting.ts
 * PURPOSE:
 *   Canonical pure-TypeScript contracts for parcel-level telecom (5G mast),
 *   EV fast-charging hub, and front-of-meter grid-scale BESS siting screening
 *   across City of Cape Town parcels.
 *
 * RESPONSIBILITIES:
 *   - Define InfrastructureAssetProfile, SitingVerdict, BufferLayerKey,
 *     SpatialBufferCheckResult, SitingScorecard, DmsItem130Assessment,
 *     InfrastructureSitingRequest, and InfrastructureSitingResult.
 *
 * ARCHITECTURE ROLE:
 *   Shared contract across infrastructureSitingService, infrastructureSitingRoutes,
 *   infrastructureSitingClient, agent-core tool `infrastructure_siting_screen`,
 *   and InfrastructureSitingPanel.
 *
 * KEY ELEMENTS:
 *   - InfrastructureAssetProfile
 *   - SitingVerdict
 *   - SpatialBufferCheckResult
 *   - SitingScorecard
 *   - InfrastructureSitingResult
 *
 * DEPENDENCIES:
 *   - ./gridCapacity (GridCapacityResult, GridCapacityEvidenceTier)
 *   - ../services/permitwise/dms2015Registry (RegulatoryStatus)
 *
 * DATA FLOW:
 *   Input: none (types only)
 *   Output: typed contracts across backend, agent-core, and UI
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 *
 * AI AGENT NOTES:
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Missing MVA, spare breakers, or buffer distances MUST be explicit null,
 *     never fabricated numeric defaults.
 * ============================================================
 */

import type { GridCapacityEvidenceTier, GridCapacityResult } from './gridCapacity';
import type { RegulatoryStatus } from '../services/permitwise/dms2015Registry';

export type InfrastructureAssetProfile =
  | '5g_mast'
  | 'ev_charging_hub'
  | 'grid_scale_bess';

export type SitingVerdict =
  | 'PASS'
  | 'CONSENT_REQUIRED'
  | 'BLOCKED'
  | 'INCOMPLETE_DATA';

export type BufferLayerKey =
  | 'electricitySubstations'
  | 'heritage'
  | 'roadCenterline'
  | 'schools'
  | 'health';

export type BufferCheckStatus =
  | 'CLEAR'
  | 'FLAGGED'
  | 'PRESENT'
  | 'UNAVAILABLE';

export interface SpatialBufferCheckResult {
  layerKey: BufferLayerKey;
  label: string;
  radiusMeters: number;
  status: BufferCheckStatus;
  featureCount: number | null;
  nearestDistanceM: number | null;
  note: string;
  sourceUrl: string;
}

export interface DmsItem130Assessment {
  applicable: boolean;
  bylawReference: string;
  policyReference: string;
  freestandingMaxHeightM: number;
  zoneMaxHeightM: number | null;
  effectiveHeightLimitM: number | null;
  minCommonSetbackM: number;
  rooftopProjectionLimitM: number;
  rooftopConsentStatus: RegulatoryStatus | null;
  flags: string[];
}

export interface SitingSubScore {
  score: number | null;
  weight: number;
  status: 'CLEAR' | 'CONDITIONAL' | 'CONSTRAINED' | 'UNKNOWN';
  rationale: string;
}

export interface SitingSubScores {
  gridHeadroom: SitingSubScore;
  statutoryConsent: SitingSubScore;
  roadAccess: SitingSubScore;
  bufferClearance: SitingSubScore;
}

export interface SitingScorecard {
  compositeScore: number;
  verdict: SitingVerdict;
  headroomClearBadgeAllowed: boolean;
  subScores: SitingSubScores;
}

export interface SitingSubstationSummary {
  evidenceTier: GridCapacityEvidenceTier;
  primarySubstationName: string | null;
  voltageLabel: string | null;
  installedMva: number | null;
  firmMva: number | null;
  spareCapacityFlag: number | null;
  spareBreakers: number | null;
  transmissionZoneCount: number;
  distributionZoneCount: number;
}

export interface SitingStatutoryAssessment {
  zoneCode: string;
  zoneName: string;
  statutoryUseName: string;
  regulatoryStatus: RegulatoryStatus;
  applicationType: string | null;
  policyReference: string;
  explanation: string;
  conditions: string[];
  dmsItem130: DmsItem130Assessment;
}

export interface InfrastructureSitingNotices {
  statutoryDisclaimer: string;
  gridCapacityNotice: string;
  gridSupplyNote: string;
  unmappedSupplyNoteApplied: boolean;
}

export interface InfrastructureSitingProvenance {
  evaluatedAt: string;
  sourcesQueried: string[];
  partialWarnings: string[];
}

export interface InfrastructureSitingRequest {
  coordinates: [number, number] | { lng: number; lat: number } | null | undefined;
  profile: InfrastructureAssetProfile;
  zoningCode?: string | null;
  parcelSg26?: string | null;
  erfAreaSqm?: number | null;
}

export interface InfrastructureSitingResult {
  profile: InfrastructureAssetProfile;
  profileLabel: string;
  coordinates: [number, number];
  parcelSg26: string | null;
  scorecard: SitingScorecard;
  substationSummary: SitingSubstationSummary;
  gridCapacity: GridCapacityResult;
  statutory: SitingStatutoryAssessment;
  buffers: SpatialBufferCheckResult[];
  notices: InfrastructureSitingNotices;
  provenance: InfrastructureSitingProvenance;
}

export type InfrastructureSuitabilityBand =
  | 'HIGH'
  | 'MODERATE'
  | 'CONSTRAINED'
  | 'INCOMPLETE_DATA';

/**
 * Redacted guest teaser payload returned to unauthenticated callers on
 * POST /api/infrastructure/siting-screen. Withholds substation MVA figures,
 * spare breaker counts, and parcel-level spatial buffer distances/layers until
 * authentication.
 */
export interface InfrastructureSitingTeaser {
  profile: InfrastructureAssetProfile;
  profileLabel: string;
  coordinates: [number, number];
  parcelSg26: string | null;
  telemetryLocked: true;
  coctCommercialClearanceApproved: boolean;
  suitabilityBand: InfrastructureSuitabilityBand;
  verdict: SitingVerdict;
  substationSummary: {
    evidenceTier: GridCapacityEvidenceTier;
    gridBand: 'HEADROOM_MAPPED' | 'CONSTRAINED' | 'ESKOM_OR_UNMAPPED' | 'UNAVAILABLE';
    primarySubstationName: string | null;
    voltageLabel: string | null;
    installedMva: null;
    firmMva: null;
    spareCapacityFlag: null;
    spareBreakers: null;
  };
  statutory: {
    zoneCode: string;
    zoneName: string;
    statutoryUseName: string;
    regulatoryStatus: RegulatoryStatus;
    applicationType: string | null;
    dmsItem130Applicable: boolean;
    dmsItem130FlagCount: number;
  };
  bufferSummary: {
    buffersLocked: true;
    checkedLayerCount: number;
    flaggedLayerCount: number;
    clearLayerCount: number;
    unavailableLayerCount: number;
  };
  notices: InfrastructureSitingNotices;
  evaluatedAt: string;
}
