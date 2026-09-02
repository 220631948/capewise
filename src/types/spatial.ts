/**
 * ============================================================
 * FILE: src/types/spatial.ts
 * PURPOSE:
 *   The SHARED home for CapeWise spatial and municipal-domain contracts
 *   (mandated by AGENTS.md §6). Defines WGS84 coordinate types, cadastral
 *   parcel geometry, CoCT valuation bands, rates/utility matrices, and
 *   comparable-sale shapes, plus a design-spec comment enforcing EPSG
 *   invariants. Hosts the canonical UnifiedBaseStyle for basemap theming.
 *
 * RESPONSIBILITIES:
 *   - Mandate EPSG:4326 ([lng, lat]) for stored/transported coordinates and
 *     document that EPSG:3857 is viewport-only (Maplibre).
 *   - Shape cadastral parcels (ParcelProperties / ParcelData), CoCT rate
 *     bands and valuation matrices, comparable matches, and spatial
 *     validation results.
 *   - Export UnifiedBaseStyle as the single basemap union consumed by
 *     MapPage, LayerPanel, FloatingMapFAB, and BaseMapToggle.
 *
 * ARCHITECTURE ROLE:
 *   Imported by src/services/SpatialComputationService.ts (rates math,
 *   buffers, validation) and src/components/property/ComparableSalesPanel.tsx,
 *   among spatial consumers. Single source of truth — no duplicated types.
 *   UnifiedBaseStyle is re-exported by src/types/domain.ts for seam consumers.
 *
 * KEY ELEMENTS:
 *   - LatLng, LngLatTuple, ProjectedXY, UnifiedBaseStyle
 *   - ParcelProperties, ParcelData
 *   - ValuationBand, ValuationMatrix, ComparableMatch
 *   - SpatialValidationResult
 *   - MunicipalValuationBand, ValuationMatrixResult, ComparablePropertySale
 *
 * DEPENDENCIES:
 *   - none (self-contained; no external libs)
 *
 * DATA FLOW:
 *   Input:
 *     Spatial computation services fill validation results, rate matrices,
 *     and comparable matches from parcel + valuation data.
 *   Output:
 *     Panels and the CoCT rates/utility calculations read these contracts.
 *     Map consumers read UnifiedBaseStyle for basemap switching.
 *
 * CHANGE NOTES:
 *   - Coordinates MUST stay [lng, lat]; flipping breaks every consumer and
 *     violates the Null-Island/range guardrails.
 *   - ValuationBand and MunicipalValuationBand are two distinct band shapes
 *     (legacy vs live); do not merge them.
 *   - ParcelProperties has an index signature escape hatch for OpenData.
 *   - UnifiedBaseStyle unifies the 4 prior basemap unions (MapBaseStyle,
 *     BaseMapType, LayerPanel/MapController inline unions) into one canonical
 *     superset per FOUNDATION seam; keep it as the only basemap type.
 *
 * AI AGENT NOTES:
 *   - Do NOT duplicate these types elsewhere (AGENTS.md §6).
 *   - Preserve the top-of-file design-spec comment when editing.
 *   - Import UnifiedBaseStyle from here or via src/types/domain.ts — do not
 *     re-declare inline "satellite"|"hybrid" unions in components.
 * ============================================================
 */
/**
 * CapeWise GIS — Phase 2 Spatial Data Contracts
 * 
 * DESIGN SPECIFICATION:
 * - EPSG:4326 (WGS84) is strictly mandated for all data transmission, databases,
 *   API interfaces, and client-side calculations using Turf.js (coordinates expressed as [lng, lat]).
 * - EPSG:3857 (Spherical Mercator) is utilized automatically by the client map rendering engines
 *   (Maplibre GL) for visual reprojection onto the standard web canvas viewport.
 */

export interface LatLng {
  lat: number;
  lng: number;
}

/**
 * Cadastral Parcel attributes mapped against CoCT (City of Cape Town) open data models
 */
export interface ParcelProperties {
  OBJECTID?: number;
  OFC_VAL?: number;            // Official Municipal Valuation
  OFFICIAL_VALUE?: number;
  OFFICIAL_VAL?: number;
  ZONING?: string;             // Planning zoning code (e.g., 'SR1', 'GB1')
  SUBURB?: string;             // Suburb designation
  ERF_NO?: string | number;    // Erf Number
  LU_DEED_NO?: string;         // Title Deed ownership record identifier
  SHAPE_Area?: number;         // Cadastred surface area in square meters (calculated under EPSG:3857 / UTM Zone 34S)
  [key: string]: any;          // Escape hatch for other OpenData layer properties
}

export interface ParcelData {
  id: string;
  type: "Feature";
  geometry: {
    type: "Polygon" | "MultiPolygon";
    coordinates: number[][][] | number[][][][];
  };
  properties: ParcelProperties;
}

/**
 * Municipal Valuation Band & Slab descriptor representing legislative tiers in CCT
 */
export interface ValuationBand {
  tier: number;
  name: string;
  description: string;
  residentialRateFactor: number; // Tariff factor expressed as fractional percentage
  commercialRateFactor: number;  // Tariff factor for business-zoned parcels
  fixedWaterTariffZar: number;   // Fixed basic access tariff
  fixedElectricityServiceZar: number; // Standard fixed grid connection fee
  fixedRefuseChargeZar: number;  // Standard solid waste collection tariff
  rebatePercent: number;         // Municipal standard pensioner/indigent rebate adjustment
  exemptionThresholdZar: number; // Statutory exemption valuation portion
}

/**
 * Calculated Municipal Rates, Taxes, and Services Breakdown matrix
 */
export interface ValuationMatrix {
  valuationZar: number;
  taxableValueZar: number;
  exemptValueZar: number;
  monthlyPropertyRatesZar: number;
  monthlyWaterBaseZar: number;
  monthlyElectricityBaseZar: number;
  monthlyRefuseBaseZar: number;
  totalMonthlyUtilityEstimateZar: number;
  band: ValuationBand;
  isCommercial: boolean;
  timestamp: string;
}

/**
 * Comparable sales and matches for spatial proximity evaluation (within 1KM Buffer)
 */
export interface ComparableMatch {
  id: string;
  latitude: number;
  longitude: number;
  distanceKm: number;
  valuationZar: number | null;
  zoning: string;
  areaSqm: number | null;
  saleDate?: string;
  rankScore: number; // Calculated match score out of 100%
  address?: string;
}

// ==========================================================
// Phase 2 Direct Spatial Computation and Service-Level Types
// ==========================================================

export interface SpatialValidationResult {
  isValid: boolean;
  errorReason: string | null;
  geometryType: string | null;
  coordinateCount: number;
  hasSelfIntersection: boolean;
  boundingBox: [number, number, number, number] | null;
}

export interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number;
  commercialRateFactor: number;
  rebatePercent: number;
  fixedWaterTariffZar: number;
  fixedElectricityServiceZar: number;
  fixedRefuseChargeZar: number;
  description: string;
}

export interface ValuationMatrixResult {
  valuationZar: number;
  taxableValueZar: number;
  exemptValueZar: number;
  monthlyPropertyRatesZar: number;
  monthlyWaterBaseZar: number;
  monthlyElectricityBaseZar: number;
  monthlyRefuseBaseZar: number;
  totalMonthlyUtilityEstimateZar: number;
  isCommercial: boolean;
  band: MunicipalValuationBand;
  freshnessTimestamp: string;
}

export interface ComparablePropertySale {
  id: string;
  erfNumber: string;
  address: string;
  zoning: string;
  zoningCategory: string;
  areaSqm: number;
  valuationZar: number | null;
  geomEPSG4326: any;
  distanceMeters: number;
  score: number;
  scoreBreakdown: {
    zoningSimilarity: number;
    areaProximity: number;
    valuationProximity: number;
    geographicProximity: number;
  };
  metrics: {
    areaDeltaPercent: number;
    valuationVariancePercent: number | null;
    isZoningExactMatch: boolean;
  };
}

export type LngLatTuple = [number, number];
export type ProjectedXY = [number, number];

/**
 * Canonical basemap style union — single source per FOUNDATION seam.
 * Unifies the four prior inline unions:
 *  - FloatingMapFAB MapBaseStyle ('dark'|'satellite'|'streets'|'topo'|'light'|'esri-*')
 *  - BaseMapToggle BaseMapType ('satellite'|'hybrid'|'roadmap'|'esri-*')
 *  - LayerPanel / MapController / MapPage inline ('satellite'|'hybrid'|'terrain'|'roadmap')
 * Hybrid and roadmap are MapLibre/Carto raster styles; terrain is hillshade;
 * dark/light/streets/topo map to Carto/MapLibre vector styles; esri-* map to ArcGIS.
 */
export type UnifiedBaseStyle =
  | 'satellite'
  | 'hybrid'
  | 'roadmap'
  | 'terrain'
  | 'dark'
  | 'streets'
  | 'light'
  | 'topo'
  | 'esri-dark'
  | 'esri-topo'
  | 'esri-imagery';

/** @deprecated Use UnifiedBaseStyle — kept for backward compat during migration. */
export type MapBaseStyleLegacy = UnifiedBaseStyle;
/** @deprecated Use UnifiedBaseStyle. */
export type BaseMapTypeLegacy = UnifiedBaseStyle;
