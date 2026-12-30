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
 *   - getDmsZoningParams(zoningRaw): Resolves statutory parameters from zoning codes (with SR1 fallback)
 *   - findExactDmsZoningParams(zoningRaw): Exact-match lookup over DMS_ZONING_DATABASE returning null for unmapped codes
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
 *   - 2026-12-29: Reconciled SR1 Bed & Breakfast out of primaryUses into additionalUses
 *     (matching CoCT MPBL Item 21(b) in dms2015RulesMatrix.ts), aligned GR4-GR6 Hotel
 *     as consentUse, and added LB1/LB2 base zone parameters.
 *   - 2026-09-10: Initial implementation modeling City of Cape Town DMS 2015 rights
 *   - 2026-09-22: Added statutory setback offsets and buildable footprint extrusion to createZoningEnvelopeFeature
 *   - 2026-12-29: Added findExactDmsZoningParams exact-match lookup helper to distinguish mapped vs unmapped DMS codes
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
import {
  dmsScheduleRepository,
  DMS_SCHEDULE_VERSION,
  type DmsZoneRules,
} from './permitwise/DmsScheduleRepository';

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

export class UnmappedZoningCodeError extends Error {
  readonly code: string = 'unmapped-zoning-code';
  readonly zoningCode: string;
  constructor(zoningCode: string, message?: string) {
    super(
      message ??
        `UnmappedZoningCodeError: Zoning code "${zoningCode || 'UNSPECIFIED'}" is missing or not codified in the CoCT DMS 2015 schedule (${DMS_SCHEDULE_VERSION}).`
    );
    this.name = 'UnmappedZoningCodeError';
    this.zoningCode = zoningCode;
  }
}

// ============================================================================
// DATA CONTRACTS & INTERFACES
// ============================================================================

export type DmsZoneCategory =
  | 'Single Residential'
  | 'General Residential'
  | 'Local Business'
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
  bylawSection: string;
  dmsScheduleVersion: string;
  maxPermissibleHeightMeters: number; // Wall plate / base height limit
  maxPermissibleHeightRoofMeters: number; // Top of roof / structure limit
  floorFactor: number; // Permissible floor factor (FAR)
  maxFloorSpaceCapM2: number | null; // Absolute statutory cap (e.g. 1500m² for SR1)
  maxCoveragePercent: number; // Site coverage limit (%)
  setbacks: DmsSetbacks;
  typicalStoreyHeightMeters: number;
  estimatedStoreys: number;
  primaryUses: string[];
  additionalUses?: string[];
  consentUses: string[];
  permitsResidentialDwellings: boolean;
}

export interface StatutoryBulkEnvelope {
  zoningCode: string;
  zoningName: string;
  baseZone: string;
  schemeName: string;
  bylawSection: string;
  dmsScheduleVersion: string;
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

function mapScheduleCategory(rules: DmsZoneRules): DmsZoneCategory {
  if (rules.code.startsWith('SR')) return 'Single Residential';
  if (rules.code.startsWith('GR')) return 'General Residential';
  if (rules.code.startsWith('LB')) return 'Local Business';
  if (rules.code.startsWith('GB')) return 'General Business';
  if (rules.code.startsWith('MU')) return 'Mixed Use';
  if (rules.code.startsWith('GI')) return 'General Industrial';
  if (rules.code.startsWith('CO')) return 'Community';
  if (rules.code.startsWith('OS')) return 'Open Space';
  return 'Other';
}

function formatSetbacks(streetM: number, commonM: number, rearM: number): DmsSetbacks {
  return {
    street: `${streetM.toFixed(1)}m`,
    streetMeters: streetM,
    commonBoundary: `${commonM.toFixed(1)}m`,
    commonBoundaryMeters: commonM,
    rear: `${rearM.toFixed(1)}m`,
    rearMeters: rearM,
  };
}

function adaptZoneRulesToBaseParams(rules: DmsZoneRules): DmsBaseZoneParams {
  const category = mapScheduleCategory(rules);
  const maxHeightM = rules.maxHeightM ?? 10.0;
  const maxHeightRoofM = Math.max(maxHeightM, rules.maxHeightRoofM ?? maxHeightM);
  const typicalStoreyHeightM = rules.typicalStoreyHeightM ?? 3.5;
  const streetM = rules.streetSetbackM ?? 0.0;
  const commonM = rules.commonSetbackM ?? 0.0;
  const rearM = rules.rearSetbackM ?? commonM;

  return Object.freeze({
    code: rules.code,
    name: rules.name,
    category,
    baseZone: `${category} (${rules.code})`,
    schemeName: 'City of Cape Town Development Management Scheme (DMS)',
    bylawSection: rules.bylawSection ?? 'CoCT DMS 2015',
    dmsScheduleVersion: DMS_SCHEDULE_VERSION,
    maxPermissibleHeightMeters: maxHeightM,
    maxPermissibleHeightRoofMeters: maxHeightRoofM,
    floorFactor: rules.maxFloorFactor ?? 0,
    maxFloorSpaceCapM2: rules.code === 'SR1' ? 1500 : null,
    maxCoveragePercent: rules.maxCoveragePct ?? 0,
    setbacks: Object.freeze(formatSetbacks(streetM, commonM, rearM)),
    typicalStoreyHeightMeters: typicalStoreyHeightM,
    estimatedStoreys: Math.max(1, Math.round(maxHeightM / typicalStoreyHeightM)),
    primaryUses: Object.freeze(rules.primaryUses.map((u) => u.useName)) as string[],
    additionalUses: Object.freeze(rules.additionalUses.map((u) => u.useName)) as string[],
    consentUses: Object.freeze(rules.consentUses.map((u) => u.useName)) as string[],
    permitsResidentialDwellings: Boolean(rules.permitsResidentialDwellings),
  });
}

function buildDmsZoningDatabase(): Readonly<Record<string, DmsBaseZoneParams>> {
  const allZones = dmsScheduleRepository.getAllZones();
  const adapted: Record<string, DmsBaseZoneParams> = {};
  for (const [code, rules] of Object.entries(allZones)) {
    adapted[code] = adaptZoneRulesToBaseParams(rules);
  }
  return Object.freeze(adapted);
}

/**
 * Authoritative 27-zone CoCT DMS 2015 base parameters projected directly
 * from the schema-validated, frozen DmsScheduleRepository (zero hardcoded tables).
 */
export const DMS_ZONING_DATABASE: Readonly<Record<string, DmsBaseZoneParams>> =
  buildDmsZoningDatabase();

// ============================================================================
// RESOLVER & ENGINE FUNCTIONS
// ============================================================================

// Performance Optimization: Pre-compile RegExp instances for base zone lookup
const BASE_ZONE_REGEX_MAP = new Map<string, RegExp>(
  Object.keys(DMS_ZONING_DATABASE).map(k => [k, new RegExp(`(^|[^A-Z0-9])${k}([^A-Z0-9]|$)`, 'i')])
);

// Pre-compiled exact-name patterns for full statutory zone designations (e.g. "Single Residential 1", "SR-1")
const EXACT_ZONE_NAME_PATTERNS: Array<{ code: keyof typeof DMS_ZONING_DATABASE; pattern: RegExp }> = [
  ...Object.keys(DMS_ZONING_DATABASE).map((code) => {
    const match = code.match(/^([A-Z]+)(\d+)$/);
    const prefix = match?.[1] ?? code;
    const num = match?.[2] ?? '';
    return {
      code,
      pattern: new RegExp(`(^|[^A-Z0-9])${prefix}[\\s-]${num}([^A-Z0-9]|$)`, 'i'),
    };
  }),
  { code: 'SR1', pattern: /\bSINGLE\s+RESIDENTIAL\s+1\b/i },
  { code: 'SR2', pattern: /\bSINGLE\s+RESIDENTIAL\s+2\b/i },
  { code: 'GR1', pattern: /\bGENERAL\s+RESIDENTIAL\s+1\b/i },
  { code: 'GR2', pattern: /\bGENERAL\s+RESIDENTIAL\s+2\b/i },
  { code: 'GR3', pattern: /\bGENERAL\s+RESIDENTIAL\s+3\b/i },
  { code: 'GR4', pattern: /\bGENERAL\s+RESIDENTIAL\s+4\b/i },
  { code: 'GR5', pattern: /\bGENERAL\s+RESIDENTIAL\s+5\b/i },
  { code: 'GR6', pattern: /\bGENERAL\s+RESIDENTIAL\s+6\b/i },
  { code: 'GB1', pattern: /\bGENERAL\s+BUSINESS\s+1\b/i },
  { code: 'GB2', pattern: /\bGENERAL\s+BUSINESS\s+2\b/i },
  { code: 'GB3', pattern: /\bGENERAL\s+BUSINESS\s+3\b/i },
  { code: 'GB4', pattern: /\bGENERAL\s+BUSINESS\s+4\b/i },
  { code: 'GB5', pattern: /\bGENERAL\s+BUSINESS\s+5\b/i },
  { code: 'GB6', pattern: /\bGENERAL\s+BUSINESS\s+6\b/i },
  { code: 'GB7', pattern: /\bGENERAL\s+BUSINESS\s+7\b/i },
  { code: 'MU1', pattern: /\bMIXED[\s-]+USE\s+1\b/i },
  { code: 'MU2', pattern: /\bMIXED[\s-]+USE\s+2\b/i },
  { code: 'MU3', pattern: /\bMIXED[\s-]+USE\s+3\b/i },
  { code: 'GI1', pattern: /\bGENERAL\s+INDUSTRIAL\s+1\b/i },
  { code: 'GI2', pattern: /\bGENERAL\s+INDUSTRIAL\s+2\b/i },
  { code: 'LB1', pattern: /\bLOCAL\s+BUSINESS\s+1\b/i },
  { code: 'LB2', pattern: /\bLOCAL\s+BUSINESS\s+2\b/i },
  { code: 'OS1', pattern: /\bOPEN\s+SPACE\s+1\b/i },
  { code: 'OS2', pattern: /\bOPEN\s+SPACE\s+2\b/i },
  { code: 'OS3', pattern: /\bOPEN\s+SPACE\s+3\b/i },
  { code: 'CO1', pattern: /\bCOMMUNITY\s+1\b/i },
  { code: 'CO2', pattern: /\bCOMMUNITY\s+2\b/i },
];

// Performance Optimization: Bounded cache for resolved zoning strings to achieve O(1) lookups
const EXACT_ZONING_LOOKUP_CACHE = new Map<string, DmsBaseZoneParams | null>();
const MAX_LOOKUP_CACHE_SIZE = 500;

/**
 * Resolves statutory DMS 2015 parameters ONLY when the raw zoning code or label
 * explicitly matches a codified entry in the 27-zone `DmsScheduleRepository`
 * (SR1-SR2, GR1-GR6, GB1-GB7, MU1-MU3, GI1-GI2, LB1-LB2, OS1-OS3, CO1-CO2,
 * plus spatial aliases R1 -> SR1, R2 -> SR2). Returns `null` for missing or
 * unmapped codes (e.g. AG, TR1, RU, UT, RI) instead of silently defaulting to SR1.
 */
export function resolveExactDmsZoningParams(zoningRaw?: string | null): DmsBaseZoneParams | null {
  if (!zoningRaw || typeof zoningRaw !== 'string') {
    return null;
  }

  const raw = zoningRaw.toUpperCase().trim();
  if (!raw || raw === 'N/A' || raw === 'UNKNOWN') {
    return null;
  }

  if (EXACT_ZONING_LOOKUP_CACHE.has(raw)) {
    return EXACT_ZONING_LOOKUP_CACHE.get(raw) ?? null;
  }

  let matched: DmsBaseZoneParams | null = null;

  // 1. Direct lookup via DmsScheduleRepository (handles exact keys + spatial aliases R1/R2)
  const directRules = dmsScheduleRepository.getZoneRules(raw);
  if (directRules && DMS_ZONING_DATABASE[directRules.code]) {
    matched = DMS_ZONING_DATABASE[directRules.code];
  }

  // 2. Standalone codified zone token inside a label (e.g. "General Industrial 1 (GI1)")
  if (!matched) {
    for (const [k, regex] of BASE_ZONE_REGEX_MAP.entries()) {
      if (regex.test(raw)) {
        matched = DMS_ZONING_DATABASE[k];
        break;
      }
    }
  }

  // 3. Hyphen/space separated codified token (e.g. "SR-1", "GI 1", "GB-5", "CO-1", "OS 2", "LB-1")
  if (!matched) {
    const compactMatch = raw.match(/(?:^|[^A-Z0-9])(SR|GR|GB|MU|GI|LB|OS|CO)[\s-]([1-7])(?:[^A-Z0-9]|$)/);
    if (compactMatch) {
      const candidate = `${compactMatch[1]}${compactMatch[2]}`;
      if (DMS_ZONING_DATABASE[candidate]) {
        matched = DMS_ZONING_DATABASE[candidate];
      }
    }
  }

  // 4. Full codified zone designation name (e.g. "Single Residential 2", "Community 1", "Open Space 2")
  if (!matched) {
    for (const { code, pattern } of EXACT_ZONE_NAME_PATTERNS) {
      if (pattern.test(raw)) {
        matched = DMS_ZONING_DATABASE[code];
        break;
      }
    }
  }

  if (EXACT_ZONING_LOOKUP_CACHE.size >= MAX_LOOKUP_CACHE_SIZE) {
    const firstKey = EXACT_ZONING_LOOKUP_CACHE.keys().next().value;
    if (firstKey !== undefined) {
      EXACT_ZONING_LOOKUP_CACHE.delete(firstKey);
    }
  }
  EXACT_ZONING_LOOKUP_CACHE.set(raw, matched);

  return matched;
}

/**
 * Alias for `resolveExactDmsZoningParams` performing an exact-match lookup
 * against `DMS_ZONING_DATABASE` without falling back to SR1.
 */
export function findExactDmsZoningParams(zoningRaw?: string | null): DmsBaseZoneParams | null {
  return resolveExactDmsZoningParams(zoningRaw);
}

/**
 * Resolves statutory DMS 2015 parameters from a zoning code or canonical designation
 * via `DmsScheduleRepository`. Fails closed by returning `null` when the zoning code
 * is missing or unrecognized (never coerces unmapped codes to SR1).
 */
export function getDmsZoningParams(zoningRaw?: string | null): DmsBaseZoneParams | null {
  return resolveExactDmsZoningParams(zoningRaw);
}

/**
 * Calculates statutory bulk metrics for a parcel of given land area and zoning code
 * via `DmsScheduleRepository.resolveEnvelope`, including all 27 canonical DMS 2015
 * zones and all 7 area-tiered SR1 Item 22 bands.
 * Throws `UnmappedZoningCodeError` when the zoning code is missing or unmapped.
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
  if (!params) {
    throw new UnmappedZoningCodeError(String(zoningCode ?? ''));
  }

  const envelope = dmsScheduleRepository.resolveEnvelope(params.code, parcelAreaM2);
  if (!envelope) {
    throw new UnmappedZoningCodeError(String(zoningCode ?? ''));
  }

  const uncappedGfa =
    params.code === 'SR1'
      ? Number((parcelAreaM2 * params.floorFactor).toFixed(2))
      : Number((parcelAreaM2 * envelope.floorFactor).toFixed(2));

  const maxFloorSpaceCapM2 = envelope.maxFloorSpaceCapM2;
  const isFloorSpaceCapped =
    maxFloorSpaceCapM2 !== null && uncappedGfa > maxFloorSpaceCapM2;

  const gfaM2 = Math.round(envelope.permissibleGfaSqm);
  const maxCoverageFootprintM2 = Math.round(envelope.maxCoverageSqm);
  const activeHeight = heightOption === 'roof'
    ? envelope.maxHeightRoofMeters
    : envelope.maxHeightMeters;

  const estimatedStoreys = Math.max(
    1,
    Math.round(activeHeight / (envelope.typicalStoreyHeightM || params.typicalStoreyHeightMeters || 3.3))
  );

  return {
    zoningCode: params.code,
    zoningName: params.name,
    baseZone: params.baseZone,
    schemeName: params.schemeName,
    bylawSection: envelope.bylawSection,
    dmsScheduleVersion: envelope.scheduleVersion,
    parcelAreaM2: Math.round(parcelAreaM2),
    maxPermissibleHeightMeters: envelope.maxHeightMeters,
    maxPermissibleHeightRoofMeters: envelope.maxHeightRoofMeters,
    floorFactor: envelope.floorFactor,
    uncappedGfaM2: uncappedGfa,
    gfaM2,
    isFloorSpaceCapped,
    maxFloorSpaceCapM2,
    maxCoveragePercent: envelope.coveragePct,
    maxCoverageFootprintM2,
    estimatedStoreys,
    setbacks: formatSetbacks(
      envelope.streetSetbackM,
      envelope.commonSetbackM,
      envelope.rearSetbackM,
    ),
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
  const zoningCode = (parcel.zoning ?? '').trim();

  if (!zoningCode) {
    throw new UnmappedZoningCodeError('');
  }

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
      if (!dmsParams) {
        return {
          buildablePolygon: null,
          buildableAreaSqm: 0,
          setbackMeters: { street: 0, common: 0 },
          coveragePermittedSqm: 0,
          isConstrained: true,
          sterilizedAreaSqm: safeErfAreaSqm,
          sterilizedPct: safeErfAreaSqm > 0 ? 100 : 0,
        };
      }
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

