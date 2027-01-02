/**
 * ============================================================
 * FILE: src/services/permitwise/PartialTakingService.ts
 * PURPOSE:
 *   Pure-TypeScript partial-taking and servitude corridor geometry excision
 *   service for Cape Town parcels. Validates EPSG:4326 [lng, lat] geometry
 *   via `coordinateGuards.ts`, excises user-supplied road-widening polygons,
 *   frontage strips, or buffered servitude corridors using modular `@turf/*`
 *   operations, and computes before-and-after CoCT DMS 2015 statutory bulk,
 *   coverage, buildable footprint, setback shifts, and uneconomic remnant flags.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0]
 *     or non-finite/out-of-bounds geometries via `src/utils/coordinateGuards.ts`.
 *   - Construct frontage-strip polygons or buffered servitude corridors when
 *     parametric taking dimensions are supplied.
 *   - Excise taking/encumbrance geometry from parcel geometry using modular
 *     `@turf/intersect`, `@turf/difference`, `@turf/area`, and `@turf/buffer`.
 *   - Run `calculateStatutoryBulk` and `ZoningEnvelopeMassingService.calculateBuildableFootprint`
 *     on both the original parcel and the residual parcel.
 *   - Detect uneconomic remnants and emit fail-closed provenance metadata.
 *
 * ARCHITECTURE ROLE:
 *   Pure domain service consumed by `CompensationCalculatorService.ts`,
 *   `PartialTakingSimulator.tsx`, and unit test suites. Zero DOM, Firestore,
 *   or Express dependencies so it runs identically in Vite browser bundles
 *   and Node `tsx --test`.
 *
 * KEY ELEMENTS:
 *   - simulatePartialTaking(input): PartialTakingSimulationResult
 *   - buildFrontageStripPolygon(parcelGeometry, edge, widthMeters): Feature<Polygon>
 *   - buildServitudeCorridorPolygon(parcelGeometry, spec): Feature<Polygon | MultiPolygon>
 *   - validateGeoJsonCoordinates(geometry): void
 *   - PartialTakingValidationError
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/bbox, @turf/buffer, @turf/difference, @turf/helpers, @turf/intersect
 *   - ../../utils/coordinateGuards
 *   - ../ZoningEnvelopeMassingService
 *
 * DATA FLOW:
 *   Input:  PartialTakingSimulationInput (EPSG:4326 parcel + taking/servitude spec + zoningCode)
 *   Output: PartialTakingSimulationResult (original/residual geometries, area/bulk/setback deltas,
 *           uneconomic remnant flags, fail-closed provenance, and advisory disclaimer)
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created for partial-taking, bulk delta, and compensation simulation.
 *
 * AI AGENT NOTES:
 *   - Never import `@turf/turf` barrel; only modular `@turf/*` packages.
 *   - All coordinates must remain EPSG:4326 [lng, lat] and reject Null Island [0, 0].
 *   - When authoritative municipal road-reserve or servitude GIS layers are absent,
 *     report `USER_SUPPLIED_UNVERIFIED` or `UNKNOWN_COVERAGE` — never claim clear.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBbox from '@turf/bbox';
import turfBuffer from '@turf/buffer';
import turfDifference from '@turf/difference';
import {
  feature as turfFeature,
  featureCollection as turfFeatureCollection,
  lineString as turfLineString,
  polygon as turfPolygon,
} from '@turf/helpers';
import turfIntersect from '@turf/intersect';
import type { Feature, LineString, MultiPolygon, Polygon, Position } from 'geojson';
import {
  NULL_ISLAND_EPSILON_1E4,
  assertValidLngLat,
} from '../../utils/coordinateGuards';
import {
  ZoningEnvelopeMassingService,
  calculateStatutoryBulk,
  type BuildableFootprintResult,
  type StatutoryBulkEnvelope,
} from '../ZoningEnvelopeMassingService';

export type TakingMode = 'polygon' | 'frontage_strip' | 'servitude_corridor';

export type FrontageEdge = 'north' | 'south' | 'east' | 'west';

export type ServitudeAlignment =
  | 'north_south'
  | 'east_west'
  | 'boundary_north'
  | 'boundary_south'
  | 'boundary_east'
  | 'boundary_west'
  | 'diagonal';

export type PartialTakingEvidenceStatus =
  | 'UNKNOWN_COVERAGE'
  | 'USER_SUPPLIED_UNVERIFIED'
  | 'SERVER_VERIFIED_SPATIAL';

export interface PartialTakingPolygonSpec {
  mode: 'polygon';
  geometry: Polygon | MultiPolygon | Feature<Polygon | MultiPolygon>;
}

export interface FrontageStripSpec {
  mode: 'frontage_strip';
  edge: FrontageEdge;
  widthMeters: number;
}

export interface ServitudeCorridorSpec {
  mode: 'servitude_corridor';
  widthMeters: number;
  /** Optional explicit EPSG:4326 centerline; if omitted, derived from `alignment` across the parcel bbox. */
  centerline?: LineString | Feature<LineString>;
  alignment?: ServitudeAlignment;
}

export type PartialTakingSpec =
  | PartialTakingPolygonSpec
  | FrontageStripSpec
  | ServitudeCorridorSpec;

export interface PartialTakingSimulationInput {
  parcelGeometry: Polygon | MultiPolygon | Feature<Polygon | MultiPolygon>;
  zoningCode: string;
  taking: PartialTakingSpec;
  heightOption?: 'wallPlate' | 'roof';
  /** Optional provenance override; defaults fail-closed to USER_SUPPLIED_UNVERIFIED. */
  evidenceStatus?: PartialTakingEvidenceStatus;
  /** Authoritative municipal road-reserve / servitude GIS layer coverage status. */
  authoritativeLayerCoverage?: PartialTakingEvidenceStatus;
}

export interface SetbackShiftMetrics {
  originalStreetM: number;
  residualStreetM: number | null;
  streetDeltaM: number;
  originalCommonM: number;
  residualCommonM: number | null;
  commonDeltaM: number;
  originalRearM: number;
  residualRearM: number | null;
  rearDeltaM: number;
  didShift: boolean;
}

export interface PartialTakingSimulationResult {
  mode: TakingMode;
  zoningCode: string;
  originalGeometry: Polygon | MultiPolygon;
  takingGeometry: Polygon | MultiPolygon;
  severedGeometry: Polygon | MultiPolygon | null;
  residualGeometry: Polygon | MultiPolygon | null;
  originalAreaSqm: number;
  severedAreaSqm: number;
  residualAreaSqm: number;
  areaLossPct: number;
  isDisjoint: boolean;
  isTotalTaking: boolean;
  originalBulk: StatutoryBulkEnvelope;
  residualBulk: StatutoryBulkEnvelope | null;
  gfaLossSqm: number;
  gfaLossPct: number;
  coverageLossSqm: number;
  coverageLossPct: number;
  originalFootprint: BuildableFootprintResult;
  residualFootprint: BuildableFootprintResult | null;
  buildableAreaLossSqm: number;
  buildableAreaLossPct: number;
  setbackShift: SetbackShiftMetrics;
  isUneconomicRemnant: boolean;
  uneconomicRemnantReasons: string[];
  evidenceStatus: PartialTakingEvidenceStatus;
  authoritativeLayerCoverage: PartialTakingEvidenceStatus;
  advisoryDisclaimer: string;
}

export const PARTIAL_TAKING_ADVISORY_DISCLAIMER =
  'Decision-support simulation estimate only. Outputs rely on user-supplied geometry or parametric assumptions and are NOT a formal legal opinion, Surveyor-General diagram, or registered property valuation certificate. Authoritative municipal road-reserve and servitude GIS layers are not verified here; confirm title deeds and City of Cape Town records.';

const METERS_PER_DEGREE_LAT = 111_320;
const MIN_VIABLE_REMNANT_AREA_SQM = 100;
const MIN_VIABLE_BUILDABLE_FOOTPRINT_SQM = 30;
const SEVERE_LOSS_PCT_THRESHOLD = 75;

export class PartialTakingValidationError extends Error {
  public readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = 'PartialTakingValidationError';
    this.code = code;
  }
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function unwrapPolyGeometry(
  input: Polygon | MultiPolygon | Feature<Polygon | MultiPolygon> | null | undefined,
  label: string,
): Polygon | MultiPolygon {
  if (!input || typeof input !== 'object') {
    throw new PartialTakingValidationError(
      'INVALID_GEOMETRY',
      `${label} geometry is required.`,
    );
  }
  const raw = input.type === 'Feature' ? input.geometry : input;
  if (!raw || (raw.type !== 'Polygon' && raw.type !== 'MultiPolygon')) {
    throw new PartialTakingValidationError(
      'UNSUPPORTED_GEOMETRY_TYPE',
      `${label} must be a GeoJSON Polygon or MultiPolygon.`,
    );
  }
  return raw;
}

function unwrapLineGeometry(
  input: LineString | Feature<LineString>,
  label: string,
): LineString {
  const raw = input.type === 'Feature' ? input.geometry : input;
  if (!raw || raw.type !== 'LineString' || !Array.isArray(raw.coordinates) || raw.coordinates.length < 2) {
    throw new PartialTakingValidationError(
      'INVALID_LINE_GEOMETRY',
      `${label} must be a GeoJSON LineString with at least 2 positions.`,
    );
  }
  return raw;
}

function validatePosition(pos: Position, label: string): void {
  if (!Array.isArray(pos) || pos.length < 2) {
    throw new PartialTakingValidationError(
      'INVALID_COORDINATE',
      `${label} contains a malformed coordinate tuple.`,
    );
  }
  try {
    assertValidLngLat([pos[0], pos[1]], {
      tolerance: NULL_ISLAND_EPSILON_1E4,
      requireTuple: true,
      messages: {
        nonFinite: (lng, lat) =>
          `${label} contains non-finite EPSG:4326 coordinate [${lng}, ${lat}].`,
        outOfBounds: (lng, lat) =>
          `${label} coordinate [${lng}, ${lat}] is outside valid EPSG:4326 WGS84 bounds.`,
        nullIsland: (lng, lat) =>
          `${label} coordinate [${lng}, ${lat}] rejected by Null-Island [0, 0] guard.`,
      },
    });
  } catch (err) {
    throw new PartialTakingValidationError(
      'INVALID_COORDINATE',
      err instanceof Error ? err.message : `${label} coordinate validation failed.`,
    );
  }
}

function validateRing(ring: Position[], label: string): void {
  if (!Array.isArray(ring) || ring.length < 4) {
    throw new PartialTakingValidationError(
      'DEGENERATE_RING',
      `${label} polygon ring must contain at least 4 coordinates.`,
    );
  }
  for (const pos of ring) {
    validatePosition(pos, label);
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-6 || Math.abs(first[1] - last[1]) > 1e-6) {
    throw new PartialTakingValidationError(
      'UNCLOSED_RING',
      `${label} polygon ring must be closed (first and last positions must match).`,
    );
  }
}

/**
 * Validates every EPSG:4326 `[lng, lat]` position in a Polygon, MultiPolygon, or LineString,
 * rejecting Null Island `[0, 0]`, non-finite numbers, and out-of-bounds coordinates.
 */
export function validateGeoJsonCoordinates(
  geometry: Polygon | MultiPolygon | LineString,
  label = 'Geometry',
): void {
  if (geometry.type === 'LineString') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length < 2) {
      throw new PartialTakingValidationError(
        'DEGENERATE_LINE',
        `${label} LineString must contain at least 2 positions.`,
      );
    }
    for (const pos of geometry.coordinates) {
      validatePosition(pos, label);
    }
    return;
  }

  if (geometry.type === 'Polygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
      throw new PartialTakingValidationError(
        'EMPTY_POLYGON',
        `${label} Polygon must contain at least one linear ring.`,
      );
    }
    for (const ring of geometry.coordinates) {
      validateRing(ring, label);
    }
    return;
  }

  if (geometry.type === 'MultiPolygon') {
    if (!Array.isArray(geometry.coordinates) || geometry.coordinates.length === 0) {
      throw new PartialTakingValidationError(
        'EMPTY_MULTIPOLYGON',
        `${label} MultiPolygon must contain at least one polygon.`,
      );
    }
    for (const poly of geometry.coordinates) {
      if (!Array.isArray(poly) || poly.length === 0) {
        throw new PartialTakingValidationError(
          'EMPTY_POLYGON',
          `${label} MultiPolygon contains an empty polygon.`,
        );
      }
      for (const ring of poly) {
        validateRing(ring, label);
      }
    }
  }
}

function metersToDegreesLat(meters: number): number {
  return meters / METERS_PER_DEGREE_LAT;
}

function metersToDegreesLng(meters: number, latDeg: number): number {
  const cosLat = Math.max(0.01, Math.cos((latDeg * Math.PI) / 180));
  return meters / (METERS_PER_DEGREE_LAT * cosLat);
}

/**
 * Builds an EPSG:4326 rectangular road-widening strip cutting inward from the selected
 * parcel bounding-box edge by `widthMeters`.
 */
export function buildFrontageStripPolygon(
  parcelGeometry: Polygon | MultiPolygon,
  edge: FrontageEdge,
  widthMeters: number,
): Feature<Polygon> {
  if (typeof widthMeters !== 'number' || !Number.isFinite(widthMeters) || widthMeters <= 0) {
    throw new PartialTakingValidationError(
      'INVALID_STRIP_WIDTH',
      'Frontage strip width must be a finite positive number in meters.',
    );
  }

  const [minLng, minLat, maxLng, maxLat] = turfBbox(turfFeature(parcelGeometry));
  const midLat = (minLat + maxLat) / 2;
  const dLat = metersToDegreesLat(widthMeters);
  const dLng = metersToDegreesLng(widthMeters, midLat);
  // Slight lateral overhang (1m) ensures clean clipping along skewed parcel edges
  const padLat = metersToDegreesLat(1);
  const padLng = metersToDegreesLng(1, midLat);

  let stripMinLng = minLng - padLng;
  let stripMaxLng = maxLng + padLng;
  let stripMinLat = minLat - padLat;
  let stripMaxLat = maxLat + padLat;

  switch (edge) {
    case 'north':
      stripMinLat = maxLat - dLat;
      stripMaxLat = maxLat + padLat;
      break;
    case 'south':
      stripMinLat = minLat - padLat;
      stripMaxLat = minLat + dLat;
      break;
    case 'east':
      stripMinLng = maxLng - dLng;
      stripMaxLng = maxLng + padLng;
      break;
    case 'west':
      stripMinLng = minLng - padLng;
      stripMaxLng = minLng + dLng;
      break;
  }

  return turfPolygon([
    [
      [stripMinLng, stripMinLat],
      [stripMaxLng, stripMinLat],
      [stripMaxLng, stripMaxLat],
      [stripMinLng, stripMaxLat],
      [stripMinLng, stripMinLat],
    ],
  ]);
}

/**
 * Builds a buffered servitude corridor polygon using `@turf/buffer` from either
 * a user-supplied EPSG:4326 LineString or a parcel-derived alignment.
 */
export function buildServitudeCorridorPolygon(
  parcelGeometry: Polygon | MultiPolygon,
  spec: ServitudeCorridorSpec,
): Feature<Polygon | MultiPolygon> {
  if (
    typeof spec.widthMeters !== 'number' ||
    !Number.isFinite(spec.widthMeters) ||
    spec.widthMeters <= 0
  ) {
    throw new PartialTakingValidationError(
      'INVALID_CORRIDOR_WIDTH',
      'Servitude corridor width must be a finite positive number in meters.',
    );
  }

  let lineFeature: Feature<LineString>;
  if (spec.centerline) {
    const rawLine = unwrapLineGeometry(spec.centerline, 'Servitude centerline');
    validateGeoJsonCoordinates(rawLine, 'Servitude centerline');
    lineFeature = turfFeature(rawLine);
  } else {
    const [minLng, minLat, maxLng, maxLat] = turfBbox(turfFeature(parcelGeometry));
    const midLng = (minLng + maxLng) / 2;
    const midLat = (minLat + maxLat) / 2;
    const padLat = metersToDegreesLat(1);
    const padLng = metersToDegreesLng(1, midLat);
    const alignment: ServitudeAlignment = spec.alignment ?? 'east_west';

    let coords: Position[];
    switch (alignment) {
      case 'north_south':
        coords = [
          [midLng, minLat - padLat],
          [midLng, maxLat + padLat],
        ];
        break;
      case 'east_west':
        coords = [
          [minLng - padLng, midLat],
          [maxLng + padLng, midLat],
        ];
        break;
      case 'boundary_north':
        coords = [
          [minLng - padLng, maxLat],
          [maxLng + padLng, maxLat],
        ];
        break;
      case 'boundary_south':
        coords = [
          [minLng - padLng, minLat],
          [maxLng + padLng, minLat],
        ];
        break;
      case 'boundary_east':
        coords = [
          [maxLng, minLat - padLat],
          [maxLng, maxLat + padLat],
        ];
        break;
      case 'boundary_west':
        coords = [
          [minLng, minLat - padLat],
          [minLng, maxLat + padLat],
        ];
        break;
      case 'diagonal':
        coords = [
          [minLng - padLng, minLat - padLat],
          [maxLng + padLng, maxLat + padLat],
        ];
        break;
    }
    lineFeature = turfLineString(coords);
  }

  const halfWidthKm = spec.widthMeters / 2 / 1000;
  const buffered = turfBuffer(lineFeature, halfWidthKm, { units: 'kilometers' });
  if (
    !buffered ||
    !buffered.geometry ||
    (buffered.geometry.type !== 'Polygon' && buffered.geometry.type !== 'MultiPolygon')
  ) {
    throw new PartialTakingValidationError(
      'BUFFER_FAILED',
      'Failed to construct buffered servitude corridor geometry.',
    );
  }
  return buffered as Feature<Polygon | MultiPolygon>;
}

/**
 * Synthesizes an approximate rectangular EPSG:4326 parcel polygon around a center coordinate
 * when only centroid + areaSqm are available (e.g. summary parcel cards). Always paired with
 * `USER_SUPPLIED_UNVERIFIED` provenance.
 */
export function buildApproximateParcelPolygon(
  centerLngLat: readonly [number, number],
  areaSqm: number,
  aspectRatio = 1.4,
): Polygon {
  assertValidLngLat(centerLngLat, {
    tolerance: NULL_ISLAND_EPSILON_1E4,
    requireTuple: true,
  });
  const safeArea = Number.isFinite(areaSqm) && areaSqm > 0 ? areaSqm : 500;
  const safeAspect = Number.isFinite(aspectRatio) && aspectRatio > 0.2 ? aspectRatio : 1.4;
  const widthM = Math.sqrt(safeArea * safeAspect);
  const heightM = safeArea / widthM;
  const halfLng = metersToDegreesLng(widthM / 2, centerLngLat[1]);
  const halfLat = metersToDegreesLat(heightM / 2);

  const minLng = centerLngLat[0] - halfLng;
  const maxLng = centerLngLat[0] + halfLng;
  const minLat = centerLngLat[1] - halfLat;
  const maxLat = centerLngLat[1] + halfLat;

  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLng, minLat],
        [maxLng, minLat],
        [maxLng, maxLat],
        [minLng, maxLat],
        [minLng, minLat],
      ],
    ],
  };
}

/**
 * Executes a deterministic partial-taking or servitude-corridor excision simulation
 * on a Cape Town parcel, returning geometric, DMS 2015 bulk, coverage, setback, and
 * uneconomic remnant deltas.
 */
export function simulatePartialTaking(
  input: PartialTakingSimulationInput,
): PartialTakingSimulationResult {
  const parcelGeom = unwrapPolyGeometry(input.parcelGeometry, 'Parcel');
  validateGeoJsonCoordinates(parcelGeom, 'Parcel');

  const parcelFeature = turfFeature(parcelGeom);
  const originalAreaSqm = round2(turfArea(parcelFeature));
  if (!Number.isFinite(originalAreaSqm) || originalAreaSqm <= 0) {
    throw new PartialTakingValidationError(
      'ZERO_AREA_PARCEL',
      'Parcel polygon must have a positive surface area.',
    );
  }

  let takingFeature: Feature<Polygon | MultiPolygon>;
  if (input.taking.mode === 'polygon') {
    const takingGeom = unwrapPolyGeometry(input.taking.geometry, 'Taking');
    validateGeoJsonCoordinates(takingGeom, 'Taking');
    takingFeature = turfFeature(takingGeom);
  } else if (input.taking.mode === 'frontage_strip') {
    takingFeature = buildFrontageStripPolygon(
      parcelGeom,
      input.taking.edge,
      input.taking.widthMeters,
    );
  } else {
    takingFeature = buildServitudeCorridorPolygon(parcelGeom, input.taking);
  }

  const takingGeom = takingFeature.geometry;
  const zoningCode = input.zoningCode?.trim() || 'SR1';

  // Compute severed overlap via @turf/intersect
  const intersected = turfIntersect(
    turfFeatureCollection([parcelFeature, takingFeature]),
  ) as Feature<Polygon | MultiPolygon> | null;

  const rawSeveredArea = intersected ? turfArea(intersected) : 0;
  const isDisjoint = !intersected || !Number.isFinite(rawSeveredArea) || rawSeveredArea < 0.01;

  // Compute residual polygon via @turf/difference
  const diffed = isDisjoint
    ? parcelFeature
    : (turfDifference(
        turfFeatureCollection([parcelFeature, takingFeature]),
      ) as Feature<Polygon | MultiPolygon> | null);

  const rawResidualArea = diffed ? turfArea(diffed) : 0;
  const isTotalTaking = !isDisjoint && (!diffed || !Number.isFinite(rawResidualArea) || rawResidualArea < 0.01);

  const severedAreaSqm = isDisjoint
    ? 0
    : isTotalTaking
      ? originalAreaSqm
      : round2(Math.min(originalAreaSqm, rawSeveredArea));
  const residualAreaSqm = isDisjoint
    ? originalAreaSqm
    : isTotalTaking
      ? 0
      : round2(Math.max(0, rawResidualArea));
  const areaLossPct = round2((severedAreaSqm / originalAreaSqm) * 100);

  const severedGeometry: Polygon | MultiPolygon | null = isDisjoint
    ? null
    : intersected
      ? intersected.geometry
      : null;
  const residualGeometry: Polygon | MultiPolygon | null = isTotalTaking
    ? null
    : diffed
      ? diffed.geometry
      : null;

  // Before-and-after DMS 2015 bulk & buildable footprint
  const originalBulk = calculateStatutoryBulk({
    parcelAreaM2: originalAreaSqm,
    zoningCode,
    heightOption: input.heightOption,
  });
  const originalFootprint = ZoningEnvelopeMassingService.calculateBuildableFootprint(
    parcelGeom,
    zoningCode,
    originalAreaSqm,
  );

  const residualBulk: StatutoryBulkEnvelope | null =
    residualAreaSqm > 0
      ? calculateStatutoryBulk({
          parcelAreaM2: residualAreaSqm,
          zoningCode,
          heightOption: input.heightOption,
        })
      : null;

  const residualFootprint: BuildableFootprintResult | null =
    residualGeometry && residualAreaSqm > 0
      ? ZoningEnvelopeMassingService.calculateBuildableFootprint(
          residualGeometry,
          zoningCode,
          residualAreaSqm,
        )
      : null;

  const gfaLossSqm = round2(
    Math.max(0, originalBulk.gfaM2 - (residualBulk?.gfaM2 ?? 0)),
  );
  const gfaLossPct =
    originalBulk.gfaM2 > 0 ? round2((gfaLossSqm / originalBulk.gfaM2) * 100) : 0;

  const coverageLossSqm = round2(
    Math.max(
      0,
      originalBulk.maxCoverageFootprintM2 - (residualBulk?.maxCoverageFootprintM2 ?? 0),
    ),
  );
  const coverageLossPct =
    originalBulk.maxCoverageFootprintM2 > 0
      ? round2((coverageLossSqm / originalBulk.maxCoverageFootprintM2) * 100)
      : 0;

  const buildableAreaLossSqm = round2(
    Math.max(
      0,
      originalFootprint.buildableAreaSqm - (residualFootprint?.buildableAreaSqm ?? 0),
    ),
  );
  const buildableAreaLossPct =
    originalFootprint.buildableAreaSqm > 0
      ? round2((buildableAreaLossSqm / originalFootprint.buildableAreaSqm) * 100)
      : isTotalTaking
        ? 100
        : 0;

  const originalStreetM = originalBulk.setbacks.streetMeters;
  const originalCommonM = originalBulk.setbacks.commonBoundaryMeters;
  const originalRearM = originalBulk.setbacks.rearMeters;
  const residualStreetM = residualBulk ? residualBulk.setbacks.streetMeters : null;
  const residualCommonM = residualBulk ? residualBulk.setbacks.commonBoundaryMeters : null;
  const residualRearM = residualBulk ? residualBulk.setbacks.rearMeters : null;

  const streetDeltaM =
    residualStreetM !== null ? round2(residualStreetM - originalStreetM) : 0;
  const commonDeltaM =
    residualCommonM !== null ? round2(residualCommonM - originalCommonM) : 0;
  const rearDeltaM =
    residualRearM !== null ? round2(residualRearM - originalRearM) : 0;

  const setbackShift: SetbackShiftMetrics = {
    originalStreetM,
    residualStreetM,
    streetDeltaM,
    originalCommonM,
    residualCommonM,
    commonDeltaM,
    originalRearM,
    residualRearM,
    rearDeltaM,
    didShift: streetDeltaM !== 0 || commonDeltaM !== 0 || rearDeltaM !== 0,
  };

  // Uneconomic remnant detection
  const uneconomicRemnantReasons: string[] = [];
  if (isTotalTaking) {
    uneconomicRemnantReasons.push(
      'Total land taking leaves zero residual parcel area.',
    );
  } else if (!isDisjoint) {
    if (residualAreaSqm < MIN_VIABLE_REMNANT_AREA_SQM) {
      uneconomicRemnantReasons.push(
        `Residual parcel area (${residualAreaSqm.toFixed(1)} m²) falls below the ${MIN_VIABLE_REMNANT_AREA_SQM} m² practical urban erf viability threshold.`,
      );
    }
    if (
      !residualFootprint ||
      residualFootprint.buildableAreaSqm < MIN_VIABLE_BUILDABLE_FOOTPRINT_SQM
    ) {
      uneconomicRemnantReasons.push(
        `Residual buildable footprint after DMS setbacks (${(residualFootprint?.buildableAreaSqm ?? 0).toFixed(1)} m²) is below ${MIN_VIABLE_BUILDABLE_FOOTPRINT_SQM} m².`,
      );
    } else if (residualFootprint.isConstrained && !originalFootprint.isConstrained) {
      uneconomicRemnantReasons.push(
        `Re-applied DMS setbacks sterilize ${residualFootprint.sterilizedPct.toFixed(1)}% of the residual parcel.`,
      );
    }
    if (areaLossPct >= SEVERE_LOSS_PCT_THRESHOLD || gfaLossPct >= SEVERE_LOSS_PCT_THRESHOLD) {
      uneconomicRemnantReasons.push(
        `Severe taking impact: ${areaLossPct.toFixed(1)}% land loss and ${gfaLossPct.toFixed(1)}% permissible GFA loss.`,
      );
    }
  }

  const evidenceStatus: PartialTakingEvidenceStatus =
    input.evidenceStatus ?? 'USER_SUPPLIED_UNVERIFIED';
  const authoritativeLayerCoverage: PartialTakingEvidenceStatus =
    input.authoritativeLayerCoverage ?? 'UNKNOWN_COVERAGE';

  return {
    mode: input.taking.mode,
    zoningCode: originalBulk.zoningCode,
    originalGeometry: parcelGeom,
    takingGeometry: takingGeom,
    severedGeometry,
    residualGeometry,
    originalAreaSqm,
    severedAreaSqm,
    residualAreaSqm,
    areaLossPct,
    isDisjoint,
    isTotalTaking,
    originalBulk,
    residualBulk,
    gfaLossSqm,
    gfaLossPct,
    coverageLossSqm,
    coverageLossPct,
    originalFootprint,
    residualFootprint,
    buildableAreaLossSqm,
    buildableAreaLossPct,
    setbackShift,
    isUneconomicRemnant: uneconomicRemnantReasons.length > 0,
    uneconomicRemnantReasons,
    evidenceStatus,
    authoritativeLayerCoverage,
    advisoryDisclaimer: PARTIAL_TAKING_ADVISORY_DISCLAIMER,
  };
}
