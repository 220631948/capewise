/**
 * ============================================================
 * FILE: src/types/spatial.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's types layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/types/spatial.ts
 * PURPOSE:
 *   The SHARED home for CapeWise spatial and municipal-domain contracts
 *   (mandated by AGENTS.md §6). Defines WGS84 coordinate types, cadastral
 *   parcel geometry, CoCT valuation bands, rates/utility matrices, and
 *   comparable-sale shapes, plus a design-spec comment enforcing EPSG
 *   invariants.
 *
 * RESPONSIBILITIES:
 *   - Mandate EPSG:4326 ([lng, lat]) for stored/transported coordinates and
 *     document that EPSG:3857 is viewport-only (Maplibre).
 *   - Shape cadastral parcels (ParcelProperties / ParcelData), CoCT rate
 *     bands and valuation matrices, comparable matches, and spatial
 *     validation results.
 *
 * ARCHITECTURE ROLE:
 *   Imported by src/services/SpatialComputationService.ts (rates math,
 *   buffers, validation) and src/components/property/ComparableSalesPanel.tsx,
 *   among spatial consumers. Single source of truth — no duplicated types.
 *
 * KEY ELEMENTS:
 *   - LatLng, LngLatTuple, ProjectedXY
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
 *
 * CHANGE NOTES:
 *   - Coordinates MUST stay [lng, lat]; flipping breaks every consumer and
 *     violates the Null-Island/range guardrails.
 *   - ValuationBand and MunicipalValuationBand are two distinct band shapes
 *     (legacy vs live); do not merge them.
 *   - ParcelProperties has an index signature escape hatch for OpenData.
 *
 * AI AGENT NOTES:
 *   - Do NOT duplicate these types elsewhere (AGENTS.md §6).
 *   - Preserve the top-of-file design-spec comment when editing.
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
