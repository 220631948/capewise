/**
 * ============================================================
 * FILE: src/types/spatial.ts
 * PURPOSE:
 *   Unified spatial data contract for all CapeWise GIS and urban
 *   planning modules. Enforces EPSG:4326 [longitude, latitude]
 *   ordering, coordinate-range guards, polygon topology validation,
 *   and shared GeoJSON/feature types used across services and
 *   Firestore persistence. One source of truth — no redeclarations
 *   inside component files.
 *
 * RESPONSIBILITIES:
 *   - Define EPSG:4326 coordinate primitives and GeoJSON feature
 *     interfaces
 *   - Export spatial enums (zoning codes, valuation tiers, risk
 *     ratings) shared by services and store
 *   - Provide typed utilities for coordinate validation and
 *     topology checks
 *   - Ensure null-island guardrails: reject calculations centred
 *     precisely around [0, 0]
 *
 * ARCHITECTURE ROLE:
 *   Shared contract imported by services (SpatialComputationService,
 *   SpatialAnalysisBus), Firestore security rules, and map
 *   components. Components must never re-declare spatial types.
 *
 * KEY ELEMENTS:
 *   - Wgs84Coord: [lon, lat] tuple type with range guards
 *   - GeoJSON Feature & Geometry interfaces aligned with EPSG:4326
 *   - ZoningCode enum (residential / commercial / mixed / industrial)
 *   - ValuationBand / MunicipalValuationBand for CoCT rate formulas
 *   - RiskRating enum (low / medium / high) for property notes
 *   - CmaFilterOptions, CmaCandidate, CmaAnalysisResult for CMA Studio
 *   - spatialValidity() guard function
 *   - nullIslandGuard() guard function
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript types)
 *
 * DATA FLOW:
 *   Input:
 *     Coordinate pairs from Firestore reads, Turf.js outputs,
 *     Google Geocoder API responses, PostGIS WKB conversions
 *   Output:
 *     Validated Wgs84Coord tuples, typed Feature objects for
 *     MapLibre/Mapbox vector sources, validated valuation bands
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added optional structured zoningClassificationStatus,
 *     zoningClassification, and zoningGateReason fields to ValuationMatrixResult
 *     for fail-closed CoCT DMS zoning gating.
 *   - 2026-09-15: Migrated HeatmapMode to spatial contract.
 *   - 2026-09-11: Added CmaFilterOptions, CmaCandidate, and CmaAnalysisResult contracts.
 *   - 2026-08-27: Initial spatial contract extraction from
 *     LandingMiniMap and LiveMvpGisCard sandbox code
 *   - 2026-08-27: Added null-island guard and EPSG:4326 ordering
 *     invariants per AGENTS.md §2
 *   - 2026-08-27: ZoningCode enum extracted from component
 *     declarations into shared types
 *   - 2026-08-27: ValuationBand interface added for CoCT tier
 *     calculations per AGENTS.md §5
 *   - 2026-09-03: Removed duplicate ErfRecord.properties field
 *     (kept typed version with ZoningCode/MunicipalValuationBand)
 *   - 2026-09-03: Made all ParcelProperties fields optional (?:)
 *     to match CoCT open-data reality (fields frequently absent)
 *   - 2026-09-03: Added metrics? to ComparablePropertySale for
 *     areaDeltaPercent/isZoningExactMatch used in ComparableSalesPanel
 *   - 2026-09-03: Fixed validateCoordinate cast to Wgs84Coord
 *
 * AI AGENT NOTES:
 *   - Do NOT re-declare any type from this file inside component
 *     source code; import from `src/types/spatial` instead
 *   - All coordinate pairs emitted through JSON, proxies, or
 *     Turf.js must be [longitude, latitude] order
 *   - Null-island guard: throw structured exception if a spatial
 *     buffer or analytic calculation centres on [0, 0]
 *   - All zoning code strings (e.g. "GB1", "MU", "SR2-Commercial")
 *     must map through ZoningCode enum, not used raw
 *   - ValuationBand.residentialRateFactor defaults to 0.0063;
 *     commercialRateFactor to 0.0126 (both decimal percentages)
 *   - Before storing or analysing geometry, run polygon topology
 *     validation: crossing boundaries, self-intersecting rings,
 *     orphan vertices (per AGENTS.md §4 topology checks)
 * ============================================================
 */

import {
  NULL_ISLAND_EPSILON_EXACT,
  isValidLongitude as isValidLongitudeGuard,
  isValidLatitude as isValidLatitudeGuard,
  isWithinWgs84Bounds,
  isNullIsland as isNullIslandGuard,
} from '../utils/coordinateGuards';

export type Wgs84Coord = [longitude: number, latitude: number];

export const isValidLongitude = (v: number): v is number =>
  isValidLongitudeGuard(v);

export const isValidLatitude = (v: number): v is number =>
  isValidLatitudeGuard(v);

export const isValidWgs84Coord = (coord: Wgs84Coord): boolean =>
  isWithinWgs84Bounds(coord[0], coord[1]);

export const nullIslandGuard = (coord: Wgs84Coord): void => {
  if (isNullIslandGuard(coord[0], coord[1], NULL_ISLAND_EPSILON_EXACT)) {
    throw new Error(
      "Geographic threshold failure: spatial calculation centred on Null Island [0,0], which is not a valid location.",
    );
  }
};

export const validateCoordinate = (coord: unknown): coord is Wgs84Coord => {
  if (!Array.isArray(coord) || coord.length !== 2) return false;
  return isWithinWgs84Bounds(coord[0], coord[1]);
};

export enum ZoningCode {
  Residential = "RES",
  Commercial = "COM",
  MixedUse = "MU",
  Industrial = "IND",
  Government = "GB1",
  ServiceCommercial = "SR2-Commercial",
  LightIndustrial = "LI",
}

export const isCommercialZoning = (code: ZoningCode): boolean => {
  return (
    code === ZoningCode.Commercial ||
    code === ZoningCode.MixedUse ||
    code === ZoningCode.Government ||
    code === ZoningCode.ServiceCommercial ||
    code === ZoningCode.Industrial
  );
};

export enum RiskRating {
  Low = "low",
  Medium = "medium",
  High = "high",
}

export interface MunicipalValuationBand {
  id: string;
  name: string;
  minValZar: number;
  maxValZar: number;
  tier: string;
  residentialRateFactor: number; // decimal percentage (e.g. 0.0063)
  commercialRateFactor: number; // decimal percentage (e.g. 0.0126)
  rebatePercent: number; // standard percentage discount
  fixedWaterTariffZar: number;
  fixedElectricityServiceZar: number;
  fixedRefuseChargeZar: number;
  description: string;
}

export interface GeoJSONFeature {
  type: "Feature";
  geometry: GeoJSONGeometry;
  properties: Record<string, unknown>;
}

export interface GeoJSONGeometry {
  type: "Point" | "MultiPoint" | "LineString" | "MultiLineString" | "Polygon" | "MultiPolygon" | "GeometryCollection";
  coordinates: unknown;
}

export interface CoCTPropertyRecord {
  erfNumber: string;
  propertyId: string;
  longitude: number;
  latitude: number;
  zoning: ZoningCode;
  currentValuationZar: number;
  valuationBand: MunicipalValuationBand;
  lastUpdated: string;
}

// Comparative sale match result
export interface ComparableMatch {
  propertyId: string;
  score: number;
  distanceMetres: number;
  zoningCompatibility: boolean;
}

// Erf record as stored in Firestore / CADASTRE
export interface ErfRecord {
  id: string;
  erfNumber: string;
  propertyId?: string;
  address?: string;
  suburb?: string;
  allotmentArea?: string;
  municipality?: string;
  zoning?: string;
  zoningCategory?: string;
  areaSqm?: number;
  center?: { lng: number; lat: number };
  lastValuation?: number;
  valuationSource?: string;
  owner?: string;
  properties?: {
    erfNumber?: string;
    propertyId?: string;
    zoning?: ZoningCode;
    currentValuationZar?: number;
    valuationBand?: MunicipalValuationBand;
    [key: string]: unknown;
  };
}

// Parcel record used in property search & planning
export interface ParcelRecord {
  id: string;
  erfNumber: string;
  address: string;
  suburb: string;
  center: { lng: number; lat: number };
  areaSqm: number;
  zoning: string;
  currentValuationZar?: number;
  properties?: ParcelProperties & Record<string, unknown>;
}

// CoCT valuation band (alias for MunicipalValuationBand, kept for API compatibility)
export type ValuationBand = MunicipalValuationBand;

// Valuation matrix type (legacy alias, ValuationMatrixResult is the preferred type)
export type ValuationMatrix = ValuationMatrixResult;

// ============================================================
// EPSG:4326 coordinate primitives re-exported from the domain seam
// ============================================================

export type LngLatTuple = [longitude: number, latitude: number];

export type ProjectedXY = [x: number, y: number];

export type LatLng = {
  latitude: number;
  longitude: number;
};

// ============================================================
// Property-related types
// ============================================================

export interface ParcelProperties {
  erfNumber?: string;
  propertyId?: string;
  zoning?: ZoningCode;
  currentValuationZar?: number;
  valuationBand?: MunicipalValuationBand;
}

export interface ParcelData {
  parcelId: string;
  propertyAddress: string;
  areaM2: number;
  // Additional parcel data fields can be added here
}

// ============================================================
// Valuation types
// ============================================================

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
  zoningClassificationStatus?: 'resolved' | 'gated';
  zoningClassification?:
    | 'residential'
    | 'commercial'
    | 'industrial'
    | 'agricultural'
    | 'community'
    | 'open_space'
    | 'transport'
    | 'utility'
    | 'unclassified';
  zoningGateReason?: string | null;
}

export interface ComparablePropertySale {
  id: string;
  erfNumber: string;
  address: string;
  zoning: string;
  zoningCategory: string;
  areaSqm: number;
  valuationZar: number | null;
  geomEPSG4326: unknown;
  distanceMeters: number;
  score: number;
  scoreBreakdown: {
    zoningSimilarity: number;
    areaProximity: number;
    valuationProximity: number;
    geographicProximity: number;
  };
  metrics?: {
    areaDeltaPercent: number;
    isZoningExactMatch: boolean;
  };
}

// ============================================================
// Spatial validation result
// ============================================================

export interface SpatialValidationResult {
  isValid: boolean;
  errorReason?: string | null;
  geometryType?: unknown;
  coordinateCount?: number;
  hasSelfIntersection: boolean;
  boundingBox?: unknown;
}

// ============================================================
// CMA Comparable Sales Studio Contracts
// ============================================================

export interface CmaFilterOptions {
  radiusKm?: number;
  strictZoning?: boolean;
  maxMonths?: number;
}

export interface CmaCandidate {
  id: string;
  distanceKm: number;
  zoning: string;
  zoningMatch: boolean;
  monthsAgo: number;
  areaSqm: number;
  valuation: number;
  pricePerM2: number;
  score: number;
  [key: string]: unknown;
}

export interface CmaAnalysisResult<T extends CmaCandidate = CmaCandidate> {
  filtered: T[];
  avgPricePerM2: number;
  subjectPricePerM2: number;
  valuationVariancePercent: number;
  sampleSize: number;
}

// ============================================================
// Map basemap style
// ============================================================

export type UnifiedBaseStyle = 'satellite' | 'roadmap' | 'hybrid' | 'terrain' | 'none' | 'dark' | 'streets' | 'outdoor' | 'navigation' | 'mapbox' | string;

// ============================================================
// Heatmap overlay mode
// ============================================================

export type HeatmapMode = 'none' | 'valuation' | 'price_sqm' | 'zoning_density';