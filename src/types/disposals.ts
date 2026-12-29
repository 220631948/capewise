/**
 * ============================================================
 * FILE: src/types/disposals.ts
 * PURPOSE:
 *   Canonical domain types for the Municipal Property Disposals workbench
 *   (/app/disposals), server-side cadastre/transit/parking/UDZ joins,
 *   DMS 2015 underwriting, and sealed MATR Bid Underwriting Briefs.
 *
 * RESPONSIBILITIES:
 *   - Define CadastreMatchStatus ('MATCHED' | 'UNMATCHED_CADASTRE')
 *   - Define MunicipalDisposalRecord and MunicipalDisposalUnderwriting
 *   - Define MunicipalDisposalsResponse, DisposalUnderwritingDetailResponse,
 *     and MatrBidBriefSealResponse API payloads
 *
 * ARCHITECTURE ROLE:
 *   Shared contract between src/server/routes/municipalDisposalsRoutes.ts,
 *   src/services/pdf/matrBidBriefPdfBuilder.ts, and src/pages/app/DisposalsPage.tsx.
 *
 * KEY ELEMENTS:
 *   - CadastreMatchStatus
 *   - MunicipalDisposalRecord
 *   - MunicipalDisposalsResponse
 *   - DisposalUnderwritingDetailResponse
 *   - MatrBidBriefSealResponse
 *
 * DEPENDENCIES:
 *   - geojson (Feature, FeatureCollection, Polygon, MultiPolygon, Point)
 *   - @/types/planning (HousingSuitabilityScore)
 *   - @/types/tax (UdzEligibilityResult)
 *   - @/services/planning/DevelopmentRightsService (DevelopmentRightsResult)
 *
 * DATA FLOW:
 *   Input:  Server-joined CoCT disposal, cadastre, MyCiTi, parking, and UDZ records
 *   Output: Provenance-stamped JSON and EPSG:4326 GeoJSON consumed by /app/disposals
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for server-joined municipal disposal workbench.
 *
 * AI AGENT NOTES:
 *   - All coordinates are strictly EPSG:4326 [longitude, latitude]; Null Island is rejected.
 *   - Missing statutory values (zoning, erf extent, reserve price, cadastre match) must
 *     remain null so UI and PDF renderers fail closed with "Unavailable".
 * ============================================================
 */

import type { Feature, FeatureCollection, Point, Polygon, MultiPolygon } from 'geojson';
import type { HousingSuitabilityScore } from './planning';
import type { UdzEligibilityResult } from './tax';
import type { DevelopmentRightsResult } from '../services/planning/DevelopmentRightsService';

export type CadastreMatchStatus = 'MATCHED' | 'UNMATCHED_CADASTRE';

export type ParkingZoneClass = 'Standard' | 'PT1' | 'PT2';

export interface DisposalCommercialClearance {
  approved: boolean;
  status: 'approved' | 'gated';
  policy: string;
  notice: string;
}

export interface DisposalProvenance {
  disposalsDatasetId: 'cct-property-disposals';
  cadastreDatasetId: 'cct-land-parcels';
  transitDatasetId: 'cct-myciti-stations';
  parkingDatasetId: 'cct-parking-zones';
  attribution: string;
  license: string;
  fetchedAt: string;
  cacheHit: boolean;
  tenantId: string;
  disclaimers: {
    gv2025: string;
    matr: string;
  };
}

export interface DisposalSpatialContextSummary {
  nearestTransitDistanceM: number | null;
  nearestTransitStopName: string | null;
  parkingZone: ParkingZoneClass | null;
  parkingZoneName: string | null;
  udz: UdzEligibilityResult | null;
}

export interface DisposalRatesEstimate {
  valuationBasisZar: number;
  taxableValueZar: number;
  exemptValueZar: number;
  monthlyPropertyRatesZar: number;
  monthlyWaterBaseZar: number;
  monthlyElectricityBaseZar: number;
  monthlyRefuseBaseZar: number;
  totalMonthlyUtilityEstimateZar: number;
  valuationTier: string;
  fiscalYear: 'FY2025';
  formulaReference: string;
}

export interface MunicipalDisposalUnderwriting {
  developmentRights: DevelopmentRightsResult | null;
  maxGfaSqm: number | null;
  coveragePct: number | null;
  maxCoverageSqm: number | null;
  parkingZone: ParkingZoneClass | null;
  parkingBaysRequired: number | null;
  reservePricePerBulkSqmZar: number | null;
  ratesEstimate: DisposalRatesEstimate | null;
  housingSuitability: HousingSuitabilityScore | null;
}

export interface MunicipalDisposalRecord {
  id: string;
  objectId: number | null;
  erfNumber: string;
  suburb: string;
  address: string | null;
  disposalMethod: string;
  reservePriceZar: number | null;
  auctionDate: string | null;
  cadastreMatchStatus: CadastreMatchStatus;
  cadastreParcelId: string | null;
  zoningCode: string | null;
  erfAreaSqm: number | null;
  centroid: [number, number] | null;
  geometry: Polygon | MultiPolygon | Point | null;
  spatialContext: DisposalSpatialContextSummary;
  underwriting: MunicipalDisposalUnderwriting;
  rawAttributes: Record<string, unknown>;
}

export interface MunicipalDisposalsResponse {
  items: MunicipalDisposalRecord[];
  geojson: FeatureCollection<Polygon | MultiPolygon | Point>;
  summary: {
    totalRecords: number;
    matchedCount: number;
    unmatchedCount: number;
    udzEligibleCount: number;
    ptReliefCount: number;
  };
  commercialClearance: DisposalCommercialClearance;
  provenance: DisposalProvenance;
  partialFailures: string[];
}

export interface DisposalUnderwritingDetailResponse {
  item: MunicipalDisposalRecord;
  feature: Feature<Polygon | MultiPolygon | Point> | null;
  commercialClearance: DisposalCommercialClearance;
  provenance: DisposalProvenance;
}

export interface MatrBidBriefSealResponse {
  status: 'sealed';
  sealId: string;
  shortCode: string;
  pdfBinarySha256: string;
  verificationPath: string;
  generatedAt: string;
  commercialClearance: DisposalCommercialClearance;
}
