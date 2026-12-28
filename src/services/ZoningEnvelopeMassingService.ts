/**
 * ============================================================
 * FILE: src/services/ZoningEnvelopeMassingService.ts
 * PURPOSE:
 *   Models the City of Cape Town Development Management Scheme (DMS)
 *   statutory zoning rights and generates interactive 3D massing building
 *   envelopes for parcels. Calculates permissible heights, floor factors,
 *   statutory GFA caps, site coverage footprints, setbacks, and storeys.
 *
 * RESPONSIBILITIES:
 *   - Codify DMS statutory zoning parameters across all standard base zones
 *     (Single Residential, General Residential, General Business, Mixed Use, Industrial)
 *   - Calculate statutory Gross Floor Area (GFA = parcelArea * floorFactor)
 *     with statutory caps (e.g., SR1 1500m² maximum floor space cap)
 *   - Enforce EPSG:4326 coordinates, Null-Island [0,0] rejection, and clean
 *     polygon ring topology with structured exceptions
 *   - Generate GeoJSON Feature and FeatureCollection payloads for MapLibre
 *     3D fill-extrusion layers (#0e98d9 brand styling, 0.45 opacity, edge highlight)
 *   - Provide dynamic camera pitch and perspective coordination configurations
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by MapPage.tsx (3D fill-extrusion rendering &
 *   camera coordination), RightDetailDrawer (3D Massing card & statutory metrics),
 *   and automated verification test scripts.
 *
 * KEY ELEMENTS:
 *   - DmsBaseZoneParams, StatutoryBulkEnvelope, ZoningEnvelopeFeature interfaces
 *   - DMS_ZONING_DATABASE record containing all statutory base zone parameters
 *   - getDmsZoningParams(zoningRaw): Resolves statutory parameters from zoning codes
 *   - calculateStatutoryBulk(options): Deterministic bulk and GFA calculator
 *   - createZoningEnvelopeFeature(parcel): Assembles 3D MapLibre fill-extrusion GeoJSON
 *   - SpatialThresholdFailure, SpatialBoundaryFailure, ZoningEnvelopeGeometryError
 *   - get3DMassingCameraConfig, get2DOverviewCameraConfig
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *
 * DATA FLOW:
 *   Input:
 *     Parcel geometry, area (m²), and zoning classification code
 *   Output:
 *     StatutoryBulkEnvelope calculation metrics and MapLibre 3D fill-extrusion GeoJSON
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Initial implementation modeling City of Cape Town DMS 2015 rights
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint extrusion to createZoningEnvelopeFeature
 *
 * AI AGENT NOTES:
 *   - Coordinates must strictly adhere to WGS84 EPSG:4326 [longitude, latitude]
 *   - Null-Island [0,0] coordinates must throw SpatialThresholdFailure
 *   - NaN or out-of-bounds coordinates must throw SpatialBoundaryFailure
 *   - Incomplete or corrupted geometries must throw ZoningEnvelopeGeometryError
 * ============================================================
 */

import type { Feature, Polygon, MultiPolygon } from 'geojson';
import buffer from '@turf/buffer';
import area from '@turf/area';
import { DevelopmentRightsService } from './planning/DevelopmentRightsService';
import { defaultDmsScheduleRepository } from './permitwise/DmsScheduleRepository';
import type { DmsZoneRules } from './permitwise/dms2015RulesMatrix';

// ============================================================================
// STRUCTURED SPATIAL EXCEPTIONS
// ============================================================================

export class SpatialThresholdFailure extends Error {
  readonly code: string = 'null-island-rejected';
  constructor(message: string = 'SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.') {
    super(message);
    this.name = 'SpatialThresholdFailure';
  }
}

export class SpatialBoundaryFailure extends Error {
  readonly code: string = 'out-of-bounds';
  constructor(message: string = 'SpatialBoundaryFailure: Coordinates fall outside valid projection boundaries or are NaN.') {
    super(message);
    this.name = 'SpatialBoundaryFailure';
  }
}

export class ZoningEnvelopeGeometryError extends Error {
  readonly code: string = 'invalid-geometry';
  constructor(message: string = 'ZoningEnvelopeGeometryError: Invalid or corrupted parcel geometry.') {
    super(message);
    this.name = 'ZoningEnvelopeGeometryError';
  }
}

// ============================================================================
// DATA CONTRACTS & INTERFACES
// ============================================================================

export type DmsZoneCategory =
  | 'Single Residential'
  | 'General Residential'
  | 'General Business'
  | 'Mixed Use'
  | 'General Industrial'
  | 'Community'
  | 'Open Space'
  | 'Other';

export interface DmsSetbacks {
  street: string;
  streetMeters: number;
  commonBoundary: string;
  commonBoundaryMeters: number;
  rear: string;
  rearMeters: number;
}

export interface DmsBaseZoneParams {
  code: string;
  name: string;
  category: DmsZoneCategory;
  baseZone: string;
  schemeName: string;
  maxPermissibleHeightMeters: number; // Wall plate / base height limit
  maxPermissibleHeightRoofMeters: number; // Top of roof / structure limit
  floorFactor: number; // Permissible floor factor (FAR)
  maxFloorSpaceCapM2: number | null; // Absolute statutory cap (e.g. 1500m² for SR1)
  maxCoveragePercent: number; // Site coverage limit (%)
  setbacks: DmsSetbacks;
  typicalStoreyHeightMeters: number;
  estimatedStoreys: number;
  primaryUses: string[];
  consentUses: string[];
}

export interface StatutoryBulkEnvelope {
  zoningCode: string;
  zoningName: string;
  baseZone: string;
  schemeName: string;
  parcelAreaM2: number;
  maxPermissibleHeightMeters: number;
  maxPermissibleHeightRoofMeters: number;
  floorFactor: number;
  uncappedGfaM2: number;
  gfaM2: number; // Statutory Gross Floor Area (clamped by cap if applicable)
  isFloorSpaceCapped: boolean;
  maxFloorSpaceCapM2: number | null;
  maxCoveragePercent: number;
  maxCoverageFootprintM2: number;
  estimatedStoreys: number;
  setbacks: DmsSetbacks;
  statutoryDisclaimer: string;
}

export interface ZoningEnvelopeFeatureProperties extends StatutoryBulkEnvelope {
  id: string;
  erfNumber?: string;
  height: number; // MapLibre fill-extrusion-height
  baseHeight: number; // MapLibre fill-extrusion-base
  color: string; // MapLibre fill-extrusion-color (#0e98d9)
  opacity: number; // MapLibre fill-extrusion-opacity (~0.45)
  edgeColor: string; // Line edge highlight color
  edgeWidth: number; // Line edge highlight width
  appliedSetbacks?: boolean;
  buildableAreaSqm?: number;
  coveragePermittedSqm?: number;
  sterilizedAreaSqm?: number;
  sterilizedPct?: number;
  streetSetbackM?: number;
  commonSetbackM?: number;
  isSetbackConstrained?: boolean;
}

export type ZoningEnvelopeFeature = Feature<Polygon | MultiPolygon, ZoningEnvelopeFeatureProperties>;

export interface BuildableFootprintResult {
  buildablePolygon: GeoJSON.Polygon | null;
  buildableAreaSqm: number;
  setbackMeters: { street: number; common: number };
  coveragePermittedSqm: number;
  isConstrained: boolean;
  sterilizedAreaSqm: number;
  sterilizedPct: number;
}

// ============================================================================
// CITY OF CAPE TOWN DMS (2015) STATUTORY PARAMETERS DATABASE
// ============================================================================

export const DMS_STATUTORY_DISCLAIMER =
  'Statutory advisory notice: Figures are simulated in accordance with the City of Cape Town Development Management Scheme (DMS). Formal development rights, departures, and overlays must be confirmed via Section 13 zoning certificates issued by the City of Cape Town.';

function mapMassingCategory(rules: DmsZoneRules): DmsZoneCategory {
  switch (rules.category) {
    case 'RESIDENTIAL':
      return rules.code.startsWith('SR') ? 'Single Residential' : 'General Residential';
    case 'COMMERCIAL':
      return 'General Business';
    case 'MIXED_USE':
      return 'Mixed Use';
    case 'INDUSTRIAL':
      return 'General Industrial';
    case 'COMMUNITY':
      return 'Community';
    case 'OPEN_SPACE':
      return 'Open Space';
    default:
      return 'Other';
  }
}

function projectDmsZoneToBaseParams(rules: DmsZoneRules): DmsBaseZoneParams {
  const category = mapMassingCategory(rules);
  const typicalStoreyHeightMeters = rules.typicalStoreyHeightM || 3.3;
  return {
    code: rules.code,
    name: rules.name,
    category,
    baseZone: `${category} (${rules.code})`,
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    maxPermissibleHeightMeters: rules.maxHeightM,
    maxPermissibleHeightRoofMeters: rules.maxHeightRoofM,
    floorFactor: rules.maxFloorFactor,
    maxFloorSpaceCapM2: rules.maxFloorSpaceCapM2,
    maxCoveragePercent: rules.maxCoveragePct,
    setbacks: {
      street: rules.setbackDescriptions.street,
      streetMeters: rules.streetSetbackM,
      commonBoundary: rules.setbackDescriptions.commonBoundary,
      commonBoundaryMeters: rules.commonSetbackM,
      rear: rules.setbackDescriptions.rear,
      rearMeters: rules.rearSetbackM,
    },
    typicalStoreyHeightMeters,
    estimatedStoreys: Math.max(1, Math.round(rules.maxHeightM / typicalStoreyHeightMeters)),
    primaryUses: rules.primaryUses.map((u) => u.useName),
    consentUses: rules.consentUses.map((u) => u.useName),
  };
}

export const DMS_ZONING_DATABASE: Record<string, DmsBaseZoneParams> = Object.fromEntries(
  defaultDmsScheduleRepository
    .getAllZones()
    .map((rules) => [rules.code, projectDmsZoneToBaseParams(rules)])
);

// ============================================================================
// RESOLVER & ENGINE FUNCTIONS
// ============================================================================

// Performance Optimization: Bounded cache for resolved zoning strings to achieve O(1) lookups
const DYNAMIC_ZONING_LOOKUP_CACHE = new Map<string, DmsBaseZoneParams>();
const MAX_LOOKUP_CACHE_SIZE = 500;

/**
 * Resolves statutory DMS parameters from any raw zoning code, R1/R2 alias,
 * or descriptive string via the canonical DmsScheduleRepository.
 */
export function getDmsZoningParams(zoningRaw?: string): DmsBaseZoneParams {
  if (!zoningRaw) {
    return DMS_ZONING_DATABASE.SR1;
  }

  const raw = zoningRaw.toUpperCase().trim();

  // 0. High-performance cache lookup
  const cached = DYNAMIC_ZONING_LOOKUP_CACHE.get(raw);
  if (cached) {
    return cached;
  }

  // 1. Canonical repository normalization (covers all 23 base zones + R1/R2 aliases)
  const canonicalCode = defaultDmsScheduleRepository.normalizeCode(raw);
  if (canonicalCode && DMS_ZONING_DATABASE[canonicalCode]) {
    if (DYNAMIC_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
      const firstKey = DYNAMIC_ZONING_LOOKUP_CACHE.keys().next().value;
      if (firstKey !== undefined) DYNAMIC_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
    DYNAMIC_ZONING_LOOKUP_CACHE.set(raw, DMS_ZONING_DATABASE[canonicalCode]);
    return DMS_ZONING_DATABASE[canonicalCode];
  }

  let resolvedParams: DmsBaseZoneParams;

  // 2. Fallback descriptive category keyword checks
  if (raw.includes('BUSINESS 7') || raw.includes('GB7')) resolvedParams = DMS_ZONING_DATABASE.GB7;
  else if (raw.includes('BUSINESS 1') || raw.includes('GB1') || raw.includes('COMMERCIAL') || raw.includes('RETAIL')) resolvedParams = DMS_ZONING_DATABASE.GB1;
  else if (raw.includes('MIXED USE 2') || raw.includes('MU2')) resolvedParams = DMS_ZONING_DATABASE.MU2;
  else if (raw.includes('MIXED USE') || raw.includes('MU1')) resolvedParams = DMS_ZONING_DATABASE.MU1;
  else if (raw.includes('GENERAL RESIDENTIAL 2') || raw.includes('GR2') || raw.includes('FLATS') || raw.includes('APARTMENTS')) resolvedParams = DMS_ZONING_DATABASE.GR2;
  else if (raw.includes('INDUSTRIAL') || raw.includes('FACTORY') || raw.includes('GI1')) resolvedParams = DMS_ZONING_DATABASE.GI1;
  else if (raw.includes('INCREMENTAL') || raw.includes('SR2')) resolvedParams = DMS_ZONING_DATABASE.SR2;
  else if (raw.includes('COMMUNITY') || raw.includes('CIVIC') || raw.includes('CO1')) resolvedParams = DMS_ZONING_DATABASE.CO1;
  else if (raw.includes('OPEN SPACE') || raw.includes('PARK') || raw.includes('OS1')) resolvedParams = DMS_ZONING_DATABASE.OS1;
  else resolvedParams = DMS_ZONING_DATABASE.SR1;

  // Store in cache (maintain maximum size limit)
  if (DYNAMIC_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
    const firstKey = DYNAMIC_ZONING_LOOKUP_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      DYNAMIC_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
  }
  DYNAMIC_ZONING_LOOKUP_CACHE.set(raw, resolvedParams);

  return resolvedParams;
}

/**
 * Calculates statutory bulk metrics for a parcel of given land area and zoning code.
 */
export function calculateStatutoryBulk(options: {
  parcelAreaM2: number;
  zoningCode: string;
  heightOption?: 'wallPlate' | 'roof';
}): StatutoryBulkEnvelope {
  const { parcelAreaM2, zoningCode, heightOption = 'wallPlate' } = options;

  if (typeof parcelAreaM2 !== 'number' || isNaN(parcelAreaM2) || !isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Invalid parcel area: ${parcelAreaM2}`);
  }

  const params = getDmsZoningParams(zoningCode);
  const uncappedGfa = Number((parcelAreaM2 * params.floorFactor).toFixed(2));

  // Enforce statutory caps (e.g. SR1 1500m² cap)
  const isFloorSpaceCapped = params.maxFloorSpaceCapM2 !== null && uncappedGfa > params.maxFloorSpaceCapM2;
  const gfaM2 = isFloorSpaceCapped && params.maxFloorSpaceCapM2 !== null
    ? params.maxFloorSpaceCapM2
    : uncappedGfa;

  const maxCoverageFootprintM2 = Number((parcelAreaM2 * (params.maxCoveragePercent / 100)).toFixed(2));
  const activeHeight = heightOption === 'roof'
    ? params.maxPermissibleHeightRoofMeters
    : params.maxPermissibleHeightMeters;

  const estimatedStoreys = Math.max(
    1,
    Math.round(activeHeight / (params.typicalStoreyHeightMeters || 3.3))
  );

  return {
    zoningCode: params.code,
    zoningName: params.name,
    baseZone: params.baseZone,
    schemeName: params.schemeName,
    parcelAreaM2: Math.round(parcelAreaM2),
    maxPermissibleHeightMeters: params.maxPermissibleHeightMeters,
    maxPermissibleHeightRoofMeters: params.maxPermissibleHeightRoofMeters,
    floorFactor: params.floorFactor,
    uncappedGfaM2: uncappedGfa,
    gfaM2: Math.round(gfaM2),
    isFloorSpaceCapped,
    maxFloorSpaceCapM2: params.maxFloorSpaceCapM2,
    maxCoveragePercent: params.maxCoveragePercent,
    maxCoverageFootprintM2: Math.round(maxCoverageFootprintM2),
    estimatedStoreys,
    setbacks: params.setbacks,
    statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
  };
}

// ============================================================================
// SPATIAL GEOMETRY & TOPOLOGY VALIDATION
// ============================================================================

/**
 * Validates coordinate pair strictly adhering to EPSG:4326 WGS84 rules.
 * Throws SpatialThresholdFailure on Null Island [0,0].
 * Throws SpatialBoundaryFailure on NaN, infinite, or out-of-range coords.
 */
export function validateCoordinateTuple(coord: unknown): [number, number] {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new SpatialBoundaryFailure('SpatialBoundaryFailure: Invalid coordinate array structure.');
  }

  const [lng, lat] = coord;

  if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat) || !isFinite(lng) || !isFinite(lat)) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Coordinates [Lng: ${lng}, Lat: ${lat}] are NaN or non-finite.`);
  }

  // Null Island guardrail
  if (Math.abs(lng) < 1e-7 && Math.abs(lat) < 1e-7) {
    throw new SpatialThresholdFailure('SpatialThresholdFailure: Null-Island [0,0] coordinates strictly rejected.');
  }

  // Geographic boundary bounds guardrail [-180, 180] and [-90, 90]
  if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
    throw new SpatialBoundaryFailure(`SpatialBoundaryFailure: Coordinates [Lng: ${lng}, Lat: ${lat}] fall outside valid WGS84 range.`);
  }

  return [lng, lat];
}

/**
 * Validates linear ring topology of a GeoJSON polygon ring.
 * Enforces closure, minimum 4 vertices, and valid coordinates.
 */
export function validatePolygonRing(ring: unknown[]): [number, number][] {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new ZoningEnvelopeGeometryError(
      `ZoningEnvelopeGeometryError: Degenerate polygon ring with ${ring?.length ?? 0} points (minimum 4 required).`
    );
  }

  const validatedRing: [number, number][] = ring.map(validateCoordinateTuple);

  const first = validatedRing[0];
  const last = validatedRing[validatedRing.length - 1];

  if (Math.abs(first[0] - last[0]) > 1e-6 || Math.abs(first[1] - last[1]) > 1e-6) {
    throw new ZoningEnvelopeGeometryError(
      `ZoningEnvelopeGeometryError: Unclosed polygon ring; start coordinate [${first}] does not match end coordinate [${last}].`
    );
  }

  return validatedRing;
}

/**
 * Validates full geometry (Polygon or MultiPolygon) ensuring clean topology and EPSG:4326 integrity.
 */
export function assertValidGeometry(geometry: unknown): Polygon | MultiPolygon {
  if (!geometry || typeof geometry !== 'object') {
    throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Geometry object is null or undefined.');
  }

  const geom = geometry as { type?: string; coordinates?: unknown };

  if (!geom.type || !geom.coordinates) {
    throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Missing geometry type or coordinates.');
  }

  if (geom.type === 'Polygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Polygon coordinates must be a non-empty array of rings.');
    }
    const cleanRings = (geom.coordinates as unknown[][]).map(validatePolygonRing);
    return {
      type: 'Polygon',
      coordinates: cleanRings,
    };
  }

  if (geom.type === 'MultiPolygon') {
    if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) {
      throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: MultiPolygon coordinates must be non-empty.');
    }
    const cleanPolys = (geom.coordinates as unknown[][][]).map(polyRings => {
      if (!Array.isArray(polyRings) || polyRings.length === 0) {
        throw new ZoningEnvelopeGeometryError('ZoningEnvelopeGeometryError: Empty polygon inside MultiPolygon.');
      }
      return polyRings.map(validatePolygonRing);
    });
    return {
      type: 'MultiPolygon',
      coordinates: cleanPolys,
    };
  }

  throw new ZoningEnvelopeGeometryError(
    `ZoningEnvelopeGeometryError: Unsupported geometry type: ${geom.type}. Only Polygon or MultiPolygon are accepted.`
  );
}

// ============================================================================
// GEOJSON MASSING ENVELOPE BUILDER
// ============================================================================

export interface ParcelEnvelopeInput {
  id?: string | number;
  erfNumber?: string | number;
  areaSqm?: number;
  zoning?: string;
  geometry: unknown;
  heightOption?: 'wallPlate' | 'roof';
  applySetbacks?: boolean;
}

/**
 * Assembles a verified 3D Massing & Building Envelope GeoJSON Feature ready for MapLibre GL.
 */
export function createZoningEnvelopeFeature(parcel: ParcelEnvelopeInput): ZoningEnvelopeFeature {
  const cleanGeometry = assertValidGeometry(parcel.geometry);
  const areaSqm = parcel.areaSqm && parcel.areaSqm > 0 ? parcel.areaSqm : 500;
  const zoningCode = parcel.zoning || 'SR1';

  const bulk = calculateStatutoryBulk({
    parcelAreaM2: areaSqm,
    zoningCode,
    heightOption: parcel.heightOption,
  });

  const id = String(parcel.id || parcel.erfNumber || 'envelope-parcel');

  let finalGeometry: Polygon | MultiPolygon = cleanGeometry;
  let buildableMetrics: Record<string, unknown> = {};

  if (parcel.applySetbacks) {
    try {
      const buildable = ZoningEnvelopeMassingService.calculateBuildableFootprint(
        cleanGeometry,
        zoningCode,
        areaSqm
      );
      if (buildable.buildablePolygon) {
        finalGeometry = buildable.buildablePolygon;
      }
      buildableMetrics = {
        buildableAreaSqm: buildable.buildableAreaSqm,
        coveragePermittedSqm: buildable.coveragePermittedSqm,
        sterilizedAreaSqm: buildable.sterilizedAreaSqm,
        sterilizedPct: buildable.sterilizedPct,
        streetSetbackM: buildable.setbackMeters.street,
        commonSetbackM: buildable.setbackMeters.common,
        isSetbackConstrained: buildable.isConstrained,
      };
    } catch (err) {
      console.warn('[ZoningEnvelopeMassingService] Failed to calculate buildable footprint setback geometry:', err);
    }
  }

  return {
    type: 'Feature',
    geometry: finalGeometry,
    properties: {
      ...bulk,
      ...buildableMetrics,
      id,
      erfNumber: parcel.erfNumber ? String(parcel.erfNumber) : undefined,
      height: bulk.maxPermissibleHeightMeters,
      baseHeight: 0,
      color: '#0e98d9', // Brand primary-500 cyan-blue styling
      opacity: 0.45,
      edgeColor: '#0284c7', // Darker cyan outline for crisp edge highlight
      edgeWidth: 2.5,
      appliedSetbacks: Boolean(parcel.applySetbacks),
    },
  };
}

// ============================================================================
// CAMERA COORDINATION HELPERS
// ============================================================================

export interface MassingCameraCoordination {
  pitch: number;
  bearing: number;
  center?: [number, number];
  duration: number;
}

/**
 * Computes 3D massing camera perspective configuration.
 */
export function get3DMassingCameraConfig(center?: [number, number]): MassingCameraCoordination {
  if (center) {
    validateCoordinateTuple(center);
  }
  return {
    pitch: 45,
    bearing: -15, // Slight perspective bearing tilt
    center,
    duration: 850,
  };
}

/**
 * Computes 2D top-down reset camera configuration.
 */
export function get2DOverviewCameraConfig(): MassingCameraCoordination {
  return {
    pitch: 0,
    bearing: 0,
    duration: 650,
  };
}

// ============================================================================
// STATUTORY SETBACK & BUILDABLE FOOTPRINT GENERATOR
// ============================================================================

export class ZoningEnvelopeMassingService {
  static calculateStatutoryBulk = calculateStatutoryBulk;
  static getDmsZoningParams = getDmsZoningParams;
  static createZoningEnvelopeFeature = createZoningEnvelopeFeature;
  static get3DMassingCameraConfig = get3DMassingCameraConfig;
  static get2DOverviewCameraConfig = get2DOverviewCameraConfig;

  /**
   * Calculates the statutory setback envelope and buildable footprint polygon
   * for a parcel geometry based on City of Cape Town DMS 2015 zoning rights.
   */
  static calculateBuildableFootprint(
    parcelGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
    zoningCode: string,
    erfAreaSqm: number
  ): BuildableFootprintResult {
    const safeErfAreaSqm =
      typeof erfAreaSqm === 'number' && !isNaN(erfAreaSqm) && erfAreaSqm > 0 ? erfAreaSqm : 0;

    let streetSetbackM: number;
    let commonSetbackM: number;
    let coveragePermittedSqm: number;

    try {
      const rights = DevelopmentRightsService.evaluateDevelopmentRights({
        zoningCode,
        erfAreaSqm: safeErfAreaSqm,
      });
      streetSetbackM = rights.setbacks.streetSetbackM;
      commonSetbackM = rights.setbacks.commonSetbackM;
      coveragePermittedSqm = rights.maxCoverageSqm;
    } catch {
      const dmsParams = getDmsZoningParams(zoningCode);
      streetSetbackM = dmsParams.setbacks.streetMeters;
      commonSetbackM = dmsParams.setbacks.commonBoundaryMeters;
      coveragePermittedSqm =
        safeErfAreaSqm > 0 ? Math.round((safeErfAreaSqm * dmsParams.maxCoveragePercent) / 100) : 0;
    }

    // Guardrail: Null, undefined, or empty geometry returns safe degradation
    if (!parcelGeometry) {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: safeErfAreaSqm,
        sterilizedPct: safeErfAreaSqm > 0 ? 100 : 0,
      };
    }

    // Guardrail: Topology and EPSG:4326 coordinate validation (rejects Null-Island [0,0])
    let cleanGeometry: Polygon | MultiPolygon;
    try {
      cleanGeometry = assertValidGeometry(parcelGeometry);
    } catch {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: safeErfAreaSqm,
        sterilizedPct: safeErfAreaSqm > 0 ? 100 : 0,
      };
    }

    // Derive effective erf area from polygon geometry if erfAreaSqm was not specified or 0
    let effectiveErfArea = safeErfAreaSqm;
    if (effectiveErfArea <= 0) {
      try {
        effectiveErfArea = Math.round(area(cleanGeometry));
        if (effectiveErfArea > 0) {
          const rights = DevelopmentRightsService.evaluateDevelopmentRights({
            zoningCode,
            erfAreaSqm: effectiveErfArea,
          });
          streetSetbackM = rights.setbacks.streetSetbackM;
          commonSetbackM = rights.setbacks.commonSetbackM;
          coveragePermittedSqm = rights.maxCoverageSqm;
        }
      } catch {
        // Retain previously resolved setback numbers
      }
    }

    const effectiveSetback = (streetSetbackM + commonSetbackM) / 2;

    // Zero-setback condition (e.g. GB5 zero-line commercial zones)
    if (effectiveSetback <= 0) {
      let buildablePolygon: GeoJSON.Polygon | null = null;
      if (cleanGeometry.type === 'Polygon') {
        buildablePolygon = cleanGeometry;
      } else if (cleanGeometry.type === 'MultiPolygon') {
        let bestPoly: GeoJSON.Polygon | null = null;
        let maxPolyArea = 0;
        for (const coords of cleanGeometry.coordinates) {
          if (coords && coords[0] && coords[0].length >= 4) {
            const cand: GeoJSON.Polygon = { type: 'Polygon', coordinates: coords };
            const a = area(cand);
            if (a > maxPolyArea) {
              maxPolyArea = a;
              bestPoly = cand;
            }
          }
        }
        buildablePolygon = bestPoly;
      }

      if (!buildablePolygon) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      const buildableAreaSqm = Math.round(area(buildablePolygon) * 100) / 100;
      const sterilizedAreaSqm = Math.max(0, Math.round((effectiveErfArea - buildableAreaSqm) * 100) / 100);
      const sterilizedPct =
        effectiveErfArea > 0
          ? Math.min(100, Math.max(0, Math.round((sterilizedAreaSqm / effectiveErfArea) * 1000) / 10))
          : 0;

      return {
        buildablePolygon,
        buildableAreaSqm,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained: buildableAreaSqm < 30 || sterilizedPct >= 75,
        sterilizedAreaSqm,
        sterilizedPct,
      };
    }

    // Inset the parcel boundary using negative buffer in kilometers
    try {
      const buffered = buffer(cleanGeometry, -(effectiveSetback / 1000), { units: 'kilometers' });

      if (!buffered || !buffered.geometry) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      let buildablePolygon: GeoJSON.Polygon | null = null;
      if (buffered.geometry.type === 'Polygon') {
        const coords = buffered.geometry.coordinates;
        if (coords && coords.length > 0 && coords[0] && coords[0].length >= 4) {
          buildablePolygon = buffered.geometry as GeoJSON.Polygon;
        }
      } else if (buffered.geometry.type === 'MultiPolygon') {
        let bestPoly: GeoJSON.Polygon | null = null;
        let maxPolyArea = 0;
        for (const polyCoords of buffered.geometry.coordinates) {
          if (polyCoords && polyCoords[0] && polyCoords[0].length >= 4) {
            const cand: GeoJSON.Polygon = { type: 'Polygon', coordinates: polyCoords };
            const a = area(cand);
            if (a > maxPolyArea) {
              maxPolyArea = a;
              bestPoly = cand;
            }
          }
        }
        buildablePolygon = bestPoly;
      }

      if (!buildablePolygon) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      const buildableAreaSqm = Math.round(area(buildablePolygon) * 100) / 100;
      if (buildableAreaSqm <= 0) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: streetSetbackM, common: commonSetbackM },
          coveragePermittedSqm,
          isConstrained: true,
          sterilizedAreaSqm: effectiveErfArea,
          sterilizedPct: 100,
        };
      }

      const sterilizedAreaSqm = Math.max(0, Math.round((effectiveErfArea - buildableAreaSqm) * 100) / 100);
      const sterilizedPct =
        effectiveErfArea > 0
          ? Math.min(100, Math.max(0, Math.round((sterilizedAreaSqm / effectiveErfArea) * 1000) / 10))
          : 0;
      const isConstrained = buildableAreaSqm < 30 || sterilizedPct >= 75;

      return {
        buildablePolygon,
        buildableAreaSqm,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained,
        sterilizedAreaSqm,
        sterilizedPct,
      };
    } catch {
      return {
        buildablePolygon: null,
        buildableAreaSqm: 0,
        setbackMeters: { street: streetSetbackM, common: commonSetbackM },
        coveragePermittedSqm,
        isConstrained: true,
        sterilizedAreaSqm: effectiveErfArea,
        sterilizedPct: 100,
      };
    }
  }
}

/**
 * Functional export alias for calculateBuildableFootprint.
 */
export function calculateBuildableFootprint(
  parcelGeometry: GeoJSON.Polygon | GeoJSON.MultiPolygon | null | undefined,
  zoningCode: string,
  erfAreaSqm: number
): BuildableFootprintResult {
  return ZoningEnvelopeMassingService.calculateBuildableFootprint(parcelGeometry, zoningCode, erfAreaSqm);
}

