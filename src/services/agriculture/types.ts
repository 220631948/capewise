/**
 * ============================================================
 * FILE: src/services/agriculture/types.ts
 * PURPOSE:
 *   Canonical domain types for the Western Cape agricultural intelligence
 *   workbench, mirrored provincial GIS feeds, 3-year seasonal NDVI analytics,
 *   SALA Act 70 of 1970 screening, DWS WARMS Section 21 checklists, and
 *   tenant-isolated evidence attachments.
 *
 * RESPONSIBILITIES:
 *   - Define strongly typed contracts shared by backend services, Express
 *     routes, PDF dossier builders, and React workbench components
 *   - Enforce explicit provenance and fail-closed availability fields
 *
 * ARCHITECTURE ROLE:
 *   Pure TypeScript types module with zero runtime dependencies.
 *
 * KEY ELEMENTS:
 *   - ProvincialFarmParcel, CapeNatureProtectedArea, DwsQuaternaryCatchment,
 *     WcgAgroClimaticSoil, FarmNdviSeasonPoint, FarmNdviSeriesResult,
 *     SalaStatus, WarmsStatus, AgriculturalEvidenceDocument,
 *     AgricultureComplianceRecord, ProvincialFeedProvenance
 *
 * DEPENDENCIES:
 *   - geojson (type-only)
 * ============================================================
 */

import type { Geometry, MultiPolygon, Polygon } from 'geojson';

export type ProvincialFeedId =
  | 'wcg-farm-cadastre'
  | 'capenature-protected-areas'
  | 'dws-quaternary-catchments'
  | 'wcg-agro-soils';

export type ProvincialProvenanceStatus =
  | 'live'
  | 'cached_seed'
  | 'degraded_offline'
  | 'stale';

export interface ProvincialFeedProvenance {
  feedId: ProvincialFeedId;
  label: string;
  provider: string;
  sourceUrl: string;
  status: ProvincialProvenanceStatus;
  recordCount: number;
  fetchedAt: string | null;
  errorMessage: string | null;
  attribution: string;
}

export interface ProvincialFarmParcel {
  prclKey: string;
  farmName: string;
  portionNo: string;
  rdName: string;
  district: string;
  municipality: string;
  areaM2: number;
  areaHa: number;
  csgLink: string | null;
  centroid: [number, number]; // EPSG:4326 [longitude, latitude]
  bbox: [number, number, number, number]; // [minLng, minLat, maxLng, maxLat]
  geometry: Polygon | MultiPolygon;
  sourceProvider: string;
  sourceUrl: string;
  provenanceStatus: ProvincialProvenanceStatus;
  fetchedAt: string;
}

export interface CapeNatureProtectedArea {
  siteCode: string;
  siteName: string;
  category: 'Nature Reserve' | 'Wilderness Area' | 'CBA' | 'Fynbos Corridor';
  biome: string;
  centroid: [number, number]; // EPSG:4326 [longitude, latitude]
  geometry: Polygon | MultiPolygon;
  sourceProvider: string;
  sourceUrl: string;
  provenanceStatus: ProvincialProvenanceStatus;
  fetchedAt: string;
}

export interface DwsQuaternaryCatchment {
  quaternaryCode: string;
  waterManagementArea: string;
  riverBasin: string;
  meanAnnualRunoffMm: number;
  groundwaterYieldLps: number;
  aquiferType: string;
  waterStressTier: 'Low' | 'Moderate' | 'High' | 'Critical';
  centroid: [number, number]; // EPSG:4326 [longitude, latitude]
  geometry: Polygon | MultiPolygon;
  sourceProvider: string;
  sourceUrl: string;
  provenanceStatus: ProvincialProvenanceStatus;
  fetchedAt: string;
}

export interface WcgAgroClimaticSoil {
  soilCode: string;
  soilAssociation: string;
  capabilityClass: 'Class I' | 'Class II' | 'Class III' | 'Class IV' | 'Class V' | 'Class VI' | 'Class VII';
  dominantTexture: string;
  effectiveDepthCm: number;
  annualRainfallMm: number;
  chillUnits: number;
  viticultureSuitability: string;
  centroid: [number, number]; // EPSG:4326 [longitude, latitude]
  geometry: Polygon | MultiPolygon;
  sourceProvider: string;
  sourceUrl: string;
  provenanceStatus: ProvincialProvenanceStatus;
  fetchedAt: string;
}

export interface FarmNdviSeasonPoint {
  seasonLabel: string; // e.g. '2024 Q1 (Summer)'
  year: number;
  quarter: 1 | 2 | 3 | 4;
  meanNdvi: number | null;
  minNdvi: number | null;
  maxNdvi: number | null;
  cloudCoverPercent: number | null;
  sceneId: string | null;
  acquisitionDate: string | null;
  dataAvailability: 'available' | 'unavailable';
}

export interface FarmNdviSeriesResult {
  prclKey: string;
  yearsCovered: number;
  points: FarmNdviSeasonPoint[];
  averageNdvi: number | null;
  trend: 'improving' | 'stable' | 'declining' | 'unavailable';
  dataAvailability: 'available' | 'partial' | 'unavailable';
  unavailableReason?: string;
  provenance: {
    provider: string;
    collection: string;
    attribution: string;
    computedAt: string;
    titilerConfigured: boolean;
  };
}

export type SalaStatus =
  | 'screening_required'
  | 'consent_required'
  | 'consent_verified'
  | 'exempt';

export type WarmsStatus =
  | 'unverified'
  | 'registered_elu'
  | 'general_authorisation'
  | 'wul_verified'
  | 'non_compliant';

export type WarmsSection21Use =
  | '21(a) Taking water from a water resource'
  | '21(b) Storing water'
  | '21(c) Impeding or diverting flow in a watercourse'
  | '21(e) Engaging in a controlled activity (irrigation)'
  | '21(i) Altering bed, banks, course or characteristics of a watercourse';

export interface AgriculturalEvidenceDocument {
  id: string;
  tenantId: string;
  uploadedByUid: string;
  prclKey: string;
  category: 'sala_consent' | 'warms_certificate' | 'title_deed' | 'soil_lab_report' | 'other';
  fileName: string;
  contentType: string;
  sizeBytes: number;
  blobPath: string; // Tenant-scoped Azure Blob path
  status: 'uploaded' | 'verified' | 'pending_review' | 'rejected';
  uploadedAt: string;
}

export interface AgricultureComplianceRecord {
  id: string;
  tenantId: string;
  prclKey: string;
  dealId: string | null;
  salaStatus: SalaStatus;
  salaSubdivisionProposed: boolean;
  salaConsentNumber: string | null;
  salaNotes: string | null;
  warmsStatus: WarmsStatus;
  warmsRegistrationNumber: string | null;
  warmsSection21Uses: string[];
  warmsAnnualVolumeM3: number | null;
  evidenceDocuments: AgriculturalEvidenceDocument[];
  updatedByUid: string;
  updatedAt: string;
}

export interface FarmWuiSummary {
  wuiDistanceMeters: number | null;
  nearestProtectedAreaName: string | null;
  nearestProtectedAreaCategory: string | null;
  exposureTier: 'Inside Protected Interface' | 'High (<500m)' | 'Moderate (500m-2km)' | 'Low (>2km)' | 'Unavailable';
  provenanceStatus: ProvincialProvenanceStatus;
}

export interface FarmIntelligenceBundle {
  farm: ProvincialFarmParcel;
  soil: WcgAgroClimaticSoil | null;
  catchment: DwsQuaternaryCatchment | null;
  wui: FarmWuiSummary;
  ndvi: FarmNdviSeriesResult;
  compliance: AgricultureComplianceRecord;
  ruralRates: {
    status: 'unverified_local_tariff';
    municipality: string;
    monthlyRatesZar: null;
    notice: string;
  };
  feeds: ProvincialFeedProvenance[];
}

export interface FarmComparisonRow {
  prclKey: string;
  farmName: string;
  portionNo: string;
  rdName: string;
  district: string;
  areaHa: number;
  soilCapabilityClass: string | null;
  viticultureSuitability: string | null;
  quaternaryCode: string | null;
  waterStressTier: string | null;
  wuiDistanceMeters: number | null;
  averageNdvi: number | null;
  ndviTrend: FarmNdviSeriesResult['trend'];
  salaStatus: SalaStatus;
  warmsStatus: WarmsStatus;
  evidenceCount: number;
}

export interface GeoJsonFeatureInput {
  geometry: Geometry;
  properties: Record<string, unknown>;
}
