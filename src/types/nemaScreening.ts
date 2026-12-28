/**
 * ============================================================
 * FILE: src/types/nemaScreening.ts
 * PURPOSE:
 *   Canonical domain types, statutory constants, and safe-harbor disclaimers
 *   for the deterministic NEMA multi-theme environmental pre-screener,
 *   Listing Notice 1/2/3 checklist, competent-authority router, and
 *   Specialist-Study Scoping Pack.
 *
 * RESPONSIBILITIES:
 *   - Define canonical tri-state theme verdicts ('INTERSECTS' | 'BUFFER_PROXIMITY'
 *     | 'NO_MAPPED_INTERSECTION' | 'UNKNOWN_COVERAGE')
 *   - Define sensitivity rating scale ('Very High' | 'High' | 'Medium' | 'Low' | 'Unknown')
 *   - Define the 5 environmental themes (biodiversity, freshwater, coastal, heritage, aquifer)
 *   - Define Listing Notice 1 (GN R.983), Listing Notice 2 (GN R.984), and
 *     Listing Notice 3 (GN R.985 Western Cape) checklist inputs and deterministic outputs
 *   - Define competent-authority routing records and specialist study recommendations
 *   - Define commercial CoCT ODP clearance gate metadata and statutory disclaimers
 *
 * ARCHITECTURE ROLE:
 *   Pure domain contract imported by NemaScreeningService, nemaScopingPdfExporter,
 *   dffeFootprintExporter, EnvironmentalPage, and NemaScreeningSummaryCard.
 * ============================================================
 */

import type { Feature, FeatureCollection, Polygon, MultiPolygon } from 'geojson';

export type NemaThemeKey =
  | 'biodiversity'
  | 'freshwater'
  | 'coastal'
  | 'heritage'
  | 'aquifer';

export type NemaThemeVerdict =
  | 'INTERSECTS'
  | 'BUFFER_PROXIMITY'
  | 'NO_MAPPED_INTERSECTION'
  | 'UNKNOWN_COVERAGE';

export type NemaSensitivityRating =
  | 'Very High'
  | 'High'
  | 'Medium'
  | 'Low'
  | 'Unknown';

export type NemaProcessRoute =
  | 'SCOPING_AND_EIA'
  | 'BASIC_ASSESSMENT'
  | 'PRE_APPLICATION_CONSULTATION';

export type CompetentAuthorityCode =
  | 'WC_DEADP'
  | 'DFFE'
  | 'HWC'
  | 'DWS'
  | 'COCT_EHM';

export interface NemaThemeProvenance {
  datasetId: string;
  datasetTitle: string;
  sourcePortal: string;
  sourceKind:
    | 'open_provincial_wcg'
    | 'promulgated_municipal_seed'
    | 'user_uploaded_overlay'
    | 'gated_commercial_odp'
    | 'unavailable';
  retrievedAt: string;
  commercialGateApplied: boolean;
}

export interface NemaThemeEvaluation {
  theme: NemaThemeKey;
  label: string;
  verdict: NemaThemeVerdict;
  sensitivityRating: NemaSensitivityRating;
  nearestDistanceMeters: number | null;
  matchedFeatures: string[];
  summary: string;
  statutoryTriggerSummary: string;
  disclaimer: string;
  provenance: NemaThemeProvenance;
}

export interface NemaChecklistInputs {
  parcelExtentM2: number;
  indigenousVegetationClearanceHa: number;
  linearInfrastructureKm: number;
  within100mHighWaterMark: boolean;
  within32mWatercourse: boolean;
  within500mWetland: boolean;
  inCriticalBiodiversityArea: boolean;
  structureAgeYears: number | null;
  isCrossBoundaryOrNationalPriority: boolean;
  involvesCoastalReclamationOrBulkDredging: boolean;
  isWithinCityOfCapeTownMetro: boolean;
}

export interface TriggeredNemaActivity {
  id: string;
  listingNotice: 'LN1' | 'LN2' | 'LN3' | 'NWA' | 'NHRA';
  governmentNotice: string;
  activityNumber: string;
  title: string;
  processImplication: NemaProcessRoute;
  triggerReason: string;
  authorityCode: CompetentAuthorityCode;
}

export interface CompetentAuthorityRouting {
  code: CompetentAuthorityCode;
  name: string;
  role: 'Competent Authority' | 'Commenting Authority' | 'Water Use Authority' | 'Heritage Authority';
  statute: string;
  reason: string;
  mandatory: boolean;
}

export interface SpecialistStudyRecommendation {
  id: string;
  discipline: string;
  priority: 'Mandatory' | 'Recommended' | 'Conditional';
  linkedThemes: NemaThemeKey[];
  linkedActivities: string[];
  scopeSummary: string;
}

export interface CommercialClearanceGateStatus {
  approved: boolean;
  status: 'APPROVED' | 'FAIL_CLOSED';
  excludedLayerIds: string[];
  notice: string;
}

export interface NemaScreeningParcelContext {
  parcelId: string;
  erfNumber: string;
  suburb: string;
  extentM2: number | null;
  coordinates: [number, number] | null;
  parcelProvenance: 'live-cadastre' | 'DEMO_FIXTURE_CADASTRE' | 'user-uploaded-gis';
  footprintGeometry: Feature<Polygon | MultiPolygon> | null;
}

export interface NemaUserOverlayInput {
  theme: 'biodiversity' | 'freshwater' | 'aquifer';
  label: string;
  featureCollection: FeatureCollection;
}

export interface NemaScreeningResult {
  evaluatedAt: string;
  parcel: NemaScreeningParcelContext;
  coordinatesValid: boolean;
  themes: Record<NemaThemeKey, NemaThemeEvaluation>;
  themeList: NemaThemeEvaluation[];
  checklistInputs: NemaChecklistInputs;
  processRoute: NemaProcessRoute;
  processRouteLabel: string;
  processRouteRationale: string;
  triggeredActivities: TriggeredNemaActivity[];
  competentAuthorities: CompetentAuthorityRouting[];
  specialistStudies: SpecialistStudyRecommendation[];
  commercialClearanceGate: CommercialClearanceGateStatus;
  statutoryDisclaimer: string;
}

export const NEMA_STATUTORY_DISCLAIMERS = {
  MASTER_SAFE_HARBOR:
    'STATUTORY PRE-SCREENING ADVISORY (NEMA ACT 107 OF 1998, NWA ACT 36 OF 1998, NHRA ACT 25 OF 1999, NEM:ICMA ACT 24 OF 2008): This pre-screening pack is a deterministic desk-top scoping indicator compiled from open Western Cape provincial layers, promulgated baseline overlays, and user-supplied GIS geometry. No mapped intersection NEVER certifies that a parcel is environmentally clear, flood-clear, or heritage-clear. Formal confirmation requires an EAPASA-registered Environmental Assessment Practitioner, site-specific specialist verification, and a national DFFE Screening Tool report.',
  UNKNOWN_COORDINATES:
    'Parcel coordinates or footprint geometry are missing, out of valid WGS84 (EPSG:4326) bounds, or located at invalid origin coordinates [0, 0]. All 5 themes return UNKNOWN_COVERAGE until valid EPSG:4326 geometry is supplied.',
  COMMERCIAL_GATE_FAIL_CLOSED:
    'Commercial City of Cape Town Open Data Portal redistribution clearance is pending (COCT_COMMERCIAL_CLEARANCE_APPROVED=false). Restricted commercial CoCT ODP biodiversity and hydrology layers are excluded fail-closed; screening continues using open Western Cape Government provincial layers and user-uploaded GIS overlays.',
  NO_MAPPED_INTERSECTION_BIODIVERSITY:
    'No mapped WCBSP CBA or ESA intersection in the queried open provincial dataset. Unmapped remnant indigenous vegetation or threatened species may still occur on site; ground-truthing by a botanical specialist is required.',
  NO_MAPPED_INTERSECTION_FRESHWATER:
    'No mapped watercourse (32m buffer) or NFEPA wetland (500m WULA buffer) intersection in the queried open provincial dataset. Ephemeral drainage lines, seasonal seeps, and unmapped wetlands require on-site aquatic specialist delineation.',
  NO_MAPPED_INTERSECTION_AQUIFER:
    'No mapped high-vulnerability provincial aquifer zone intersection in the queried open dataset. Site-specific geohydrological verification is still required for bulk earthworks, dewatering, or effluent discharge.',
} as const;
