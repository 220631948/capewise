/**
 * ============================================================
 * FILE: src/types/solarReport.ts
 * PURPOSE:
 *   Domain contracts for PBI-050 Solar Evidence Manifest, Sealed
 *   Screening Report, and Tariff Staleness Monitor (FEAT-SOL-001 S5/S6).
 *   Defines the immutable evidence manifest, permissions checklist,
 *   screening dossier, and staleness alert types shared by the manifest
 *   generator, permissions service, staleness monitor, PDF service, and
 *   Express endpoints.
 *
 * RESPONSIBILITIES:
 *   - Define SolarEvidenceManifest binding site geometry, weather source,
 *     tariff versions, simulation SHA-256 hash, and dataset licences.
 *   - Define SolarPermissionsChecklist with PROPOSED_REFERENCE statutory links.
 *   - Define SolarScreeningDossier aggregating manifest, two-branch
 *     comparison, financing metrics, permissions, and optional seal record.
 *   - Define TariffStalenessWarning emitted when effective dates expire.
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate contract.
 *
 * ARCHITECTURE ROLE:
 *   Core contract shared by solarManifestGenerator, solarPermissionsService,
 *   tariffStalenessMonitor, solarDossierPdfService, and server.ts solar
 *   report endpoints under FEAT-SOL-001.
 *
 * KEY ELEMENTS:
 *   - SolarEvidenceManifest, SolarPermissionsChecklist, SolarScreeningDossier
 *   - TariffStalenessWarning, StalenessSeverity, PilotFixture
 *   - ReportSealRecord imported from reports/types.ts
 *
 * DEPENDENCIES:
 *   - src/types/solarDispatch.ts (TwoBranchComparisonResult)
 *   - src/types/solarFinancing.ts (SolarFinancingMetrics)
 *   - src/services/reports/types.ts (ReportSealRecord)
 *   - None at runtime (pure TypeScript contract)
 *
 * DATA FLOW:
 *   Input:  Site geometry, PVGIS TMY metadata, tariff plan versions,
 *           dispatch simulation payload, financial assumptions.
 *   Output: Typed manifest, permissions checklist, screening dossier,
 *           and staleness warnings.
 *
 * CHANGE NOTES:
 *   - Authored for PBI-050 (FEAT-SOL-001 S5/S6).
 *   - Evidence manifest and simulation inputs are cryptographically sealed
 *     with SHA-256; financial projections are labeled MODELLED.
 *
 * AI AGENT NOTES:
 *   - All coordinates must be [longitude, latitude] in EPSG:4326.
 *   - Financial outputs carry 'MODELLED' provenance — never imply statutory guarantee.
 *   - Permissions checklist officialReferences are PROPOSED_REFERENCE only — advisory, not a legal determination.
 * ============================================================
 */

import type { TwoBranchComparisonResult } from './solarDispatch';
import type { SolarFinancingMetrics } from './solarFinancing';
import type { ReportSealRecord } from '../services/reports/types';

export interface SolarEvidenceManifest {
  manifestId: string;
  manifestVersion: '1.0.0';
  siteId: string;
  erfNumber?: string;
  suburb?: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  projectedCrs: string; // e.g. 'EPSG:32734'
  createdAt: string; // ISO 8601
  pvSystem: {
    capacityKwp: number;
    azimuthDegrees: number;
    tiltDegrees: number;
    moduleAreaM2: number;
    provenance: 'USER_AUTHORED' | 'MODELLED';
  };
  weatherSource: {
    source: 'PVGIS_TMY_SARAH2';
    datasetRange: string;
    solarRadiationKwhM2Year: number;
    sourceHash: string;
  };
  tariffsApplied: {
    coctTariffPlanId: string;
    eskomTariffPlanId: string;
    effectiveFiscalYear: string;
    discrepancyFlagged: boolean;
  };
  simulationHash: string; // SHA-256 of dispatch result payload
  datasetLicences: {
    dataset: string;
    licenceType: string;
    attributionRequired: boolean;
  }[];
  provenance: 'VERIFIED_MANIFEST';
  sha256Digest?: string; // SHA-256 of canonical manifest JSON (D-29)
}

export interface Nrs097LimitAssessment {
  standard: 'NRS 097-2-3';
  inverterCapacityKva: number;
  mainCircuitBreakerRatingKva: number;
  simplifiedLimitKva: number;
  maxBreakerLimitKva: number;
  exceedsSimplifiedLimit: boolean;
  exceedsBreakerLimit: boolean;
  status:
    | 'WITHIN_SIMPLIFIED_LIMIT'
    | 'REQUIRES_NETWORK_STUDY'
    | 'EXCEEDS_BREAKER_LIMIT'
    | 'NOT_APPLICABLE_OFF_GRID';
  advisoryNote: string;
}

export interface SolarPermissionsChecklist {
  ssegApplicationRequired: boolean;
  ssegCategory: 'GRID_TIED_FEED_IN' | 'GRID_TIED_NO_FEED_IN' | 'OFF_GRID';
  requiresCityApproval: boolean;
  heritageReviewTriggered: boolean;
  heritageReason?: string;
  nrs097LimitAssessment?: Nrs097LimitAssessment;
  recommendedNextSteps: string[];
  officialReferences: {
    title: string;
    url: string;
    regulatoryAuthority: 'CITY_OF_CAPE_TOWN' | 'ESKOM' | 'HERITAGE_WESTERN_CAPE' | 'NERSA';
    status: 'PROPOSED_REFERENCE';
  }[];
}

export interface SolarScreeningDossier {
  dossierId: string;
  manifest: SolarEvidenceManifest;
  twoBranchComparison: TwoBranchComparisonResult;
  financingMetrics: SolarFinancingMetrics;
  eskomFinancingMetrics?: SolarFinancingMetrics;
  permissionsChecklist: SolarPermissionsChecklist;
  sealRecord?: ReportSealRecord;
  isSealed: boolean;
  generatedAt: string;
  provenance: 'MODELLED';
}

export type StalenessSeverity = 'FRESH' | 'STALE_SOON' | 'STALE_EXPIRED';

export interface TariffStalenessWarning {
  tariffPlanId: string;
  distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';
  effectiveFrom: string;
  effectiveTo: string;
  severity: StalenessSeverity;
  daysUntilExpiry: number | null;
  message: string;
}

export interface PilotFixture {
  caseId: 'CASE_1' | 'CASE_2' | 'CASE_3';
  name: string;
  suburb: string;
  erfNumber?: string;
  coordinates: [number, number]; // [lng, lat] EPSG:4326
  distributor: 'CITY_OF_CAPE_TOWN' | 'ESKOM_DIRECT';
  tariffClass: 'RESIDENTIAL' | 'COMMERCIAL_SMALL' | 'COMMERCIAL_LARGE';
  heritageOverlay: boolean;
  exportIntended: boolean;
  expectedSseCategory: 'GRID_TIED_FEED_IN' | 'GRID_TIED_NO_FEED_IN' | 'OFF_GRID';
  expectedHeritageTriggered: boolean;
}
