/**
 * ============================================================
 * FILE: src/services/permitwise/Section82NotificationService.ts
 * PURPOSE:
 *   Deterministic City of Cape Town Municipal Planning By-law (MPBL 2015)
 *   Section 82 spatial buffer, affected-parties register, notice letter,
 *   on-site notice board specification, and cartographic Locality & Buffer
 *   Map PDF generator.
 *
 * RESPONSIBILITIES:
 *   - Compute affected erven from a subject parcel polygon or centroid
 *     using modular @turf/buffer and queryIntersectingFeatures
 *   - Support four selection modes: abutting (0.5m boundary tolerance),
 *     across_street (road-reserve crossing buffer), radius_50m, radius_100m
 *   - Classify each intersecting erf by relationship (abutting,
 *     across_street, within_radius), metric distance, SG26 / erf number,
 *     suburb, street address, and zoning code
 *   - Exclude subject parcel and deduplicate by canonical erf identifier
 *   - Enforce EPSG:4326 [lng, lat] and Null Island [0, 0] validation on
 *     all input and output coordinates
 *   - Enforce POPIA PII scrubbing via scrubParcelData and scrubObject
 *     before any export or optional LLM drafting payload
 *   - Gate commercial CoCT ODP reuse behind COCT_COMMERCIAL_CLEARANCE_APPROVED
 *     and label fixture data as DEMO_FIXTURE_CADASTRE
 *   - Export RFC4180 UTF-8 BOM CSV, EPSG:4326 GeoJSON, notice letter
 *     templates, on-site notice board specs, and A4/A3 Locality Map PDFs
 *
 * ARCHITECTURE ROLE:
 *   Domain service consumed by lazy-loaded Section82NoticeDrawer (mounted
 *   in ParcelPlanningTab and RezoningWizard).
 *
 * KEY ELEMENTS:
 *   - Section82BufferMode, Section82Relationship, Section82AffectedParcel
 *   - Section82SubjectParcel, Section82ComputationResult
 *   - Section82NotificationService (computeAffectedParties, buildCsv,
 *     buildGeoJson, generateNoticeLetter, generateOnSiteNoticeBoardSpec,
 *     composeLocalityMapPdf, buildGoodAdministrationSummary, scrubForLlm)
 *
 * DEPENDENCIES:
 *   - @turf/buffer, @turf/centroid, @turf/distance, @turf/boolean-intersects,
 *     @turf/point-to-polygon-distance, @turf/helpers (modular subpackages only)
 *   - @/services/spatialAnalysisBus (validateLngLat, assertValidLngLat,
 *     queryIntersectingFeatures, collectAllVectorFeatures)
 *   - @/services/cadastreExportService (escapeCsvCell, escapeCsvCellAlwaysQuotedString)
 *   - @/services/geminiService (geminiService.scrubParcelData)
 *   - @/server/middleware/llmPayloadScrubber (scrubObject, SCRUB_KEYS)
 *   - @/config/complianceFlags (COCT_COMMERCIAL_CLEARANCE_APPROVED)
 *   - @/services/cartographicPrintService (dynamic import for PDF composition)
 *   - @/services/legendService (LegendType, LegendOrientation)
 *   - @/services/permitwise/statutoryDisclaimers
 *
 * DATA FLOW:
 *   Input: Subject parcel (polygon or centroid + erf metadata), buffer mode,
 *          and candidate cadastre GeoJSON features.
 *   Output: Deterministic, POPIA-scrubbed Section82ComputationResult plus
 *           CSV, GeoJSON, notice letter, notice board spec, and PDF artifacts.
 *
 * AI AGENT NOTES:
 *   - Never import @turf/turf barrel; use modular @turf/* subpackages only.
 *   - Never scrape or reference web1.capetown.gov.za.
 *   - Always keep pdf-lib / cartographicPrintService dynamically imported.
 *   - Every coordinate input and output must be EPSG:4326 [lng, lat].
 * ============================================================
 */

import turfBuffer from '@turf/buffer';
import turfCentroid from '@turf/centroid';
import turfDistance from '@turf/distance';
import turfBooleanIntersects from '@turf/boolean-intersects';
import turfPointToPolygonDistance from '@turf/point-to-polygon-distance';
import { feature as turfFeature, point as turfPoint } from '@turf/helpers';
import type { LngLatTuple } from '@/types/domain';
import {
  assertValidLngLat,
  collectAllVectorFeatures,
  queryIntersectingFeatures,
  validateLngLat,
} from '@/services/spatialAnalysisBus';
import {
  escapeCsvCell,
  escapeCsvCellAlwaysQuotedString,
} from '@/services/cadastreExportService';
import { geminiService } from '@/services/geminiService';
import { scrubObject, SCRUB_KEYS } from '@/server/middleware/llmPayloadScrubber';
import { COCT_COMMERCIAL_CLEARANCE_APPROVED } from '@/config/complianceFlags';
import {
  LegendOrientation,
  LegendType,
  type LegendDescriptor,
} from '@/services/legendService';
import type {
  ComposedPdfResult,
  PrintOrientation,
  PrintPaperSize,
} from '@/services/cartographicPrintService';
import {
  REZONING_STATUTORY_DISCLAIMER,
  SECTION_82_SACPLAN_BANNER,
} from '@/services/permitwise/statutoryDisclaimers';

export type Section82BufferMode =
  | 'abutting'
  | 'across_street'
  | 'radius_50m'
  | 'radius_100m';

export type Section82Relationship =
  | 'abutting'
  | 'across_street'
  | 'within_radius';

export type Section82DataProvenance =
  | 'DEMO_FIXTURE_CADASTRE'
  | 'COCT_ODP_COMMERCIAL'
  | 'SESSION_CADASTRE_LAYER';

export interface Section82BufferModeSpec {
  mode: Section82BufferMode;
  label: string;
  shortLabel: string;
  radiusMeters: number;
  description: string;
  statutoryBasis: string;
}

export const SECTION_82_ABUTTING_TOLERANCE_METERS = 0.5;
export const SECTION_82_ACROSS_STREET_DEFAULT_METERS = 25;

export const SECTION_82_BUFFER_MODES: Record<
  Section82BufferMode,
  Section82BufferModeSpec
> = {
  abutting: {
    mode: 'abutting',
    label: 'Abutting Erven (0.5m tolerance)',
    shortLabel: 'Abutting (0.5m)',
    radiusMeters: SECTION_82_ABUTTING_TOLERANCE_METERS,
    description:
      'Parcels sharing a common boundary or corner vertex with the subject erf (0.5m cadastral boundary tolerance).',
    statutoryBasis: 'CoCT MPBL 2015 s82(1) — immediate abutting owners',
  },
  across_street: {
    mode: 'across_street',
    label: 'Across-Street Erven (25m road reserve)',
    shortLabel: 'Across-Street (25m)',
    radiusMeters: SECTION_82_ACROSS_STREET_DEFAULT_METERS,
    description:
      'Abutting erven plus properties directly opposite across the abutting public road reserve (default 25m crossing buffer).',
    statutoryBasis: 'CoCT MPBL 2015 s82(1)-(2) — abutting & across-road reserve',
  },
  radius_50m: {
    mode: 'radius_50m',
    label: '50m Notification Radius',
    shortLabel: '50m Radius',
    radiusMeters: 50,
    description:
      'All erven intersecting a 50-metre perimeter buffer around the subject parcel (typical Section 42(b) departure notice).',
    statutoryBasis: 'CoCT MPBL 2015 s82(2) — 50m surrounding locality',
  },
  radius_100m: {
    mode: 'radius_100m',
    label: '100m Notification Radius',
    shortLabel: '100m Radius',
    radiusMeters: 100,
    description:
      'All erven intersecting a 100-metre perimeter buffer around the subject parcel (rezoning, consent use, or major departure).',
    statutoryBasis: 'CoCT MPBL 2015 s82(2) — 100m extended locality',
  },
};

export interface Section82SubjectParcel {
  id?: string;
  sg26?: string;
  erfNumber: string;
  suburb: string;
  streetAddress?: string;
  zoningCode?: string;
  extentM2?: number;
  /** Optional EPSG:4326 [lng, lat] centroid. Required if geometry is absent. */
  center?: LngLatTuple;
  /** Optional EPSG:4326 Polygon, MultiPolygon, or Point geometry. */
  geometry?: GeoJSON.Polygon | GeoJSON.MultiPolygon | GeoJSON.Point | null;
  provenance?: string;
}

export interface Section82AffectedParcel {
  canonicalId: string;
  sg26: string | null;
  erfNumber: string;
  streetAddress: string;
  suburb: string;
  zoningCode: string;
  relationship: Section82Relationship;
  distanceMeters: number;
  center: LngLatTuple;
  geometry: GeoJSON.Geometry;
  provenance: Section82DataProvenance;
}

export interface Section82RelationshipCounts {
  total: number;
  abutting: number;
  acrossStreet: number;
  withinRadius: number;
}

export interface Section82ComputationResult {
  subject: {
    canonicalId: string;
    sg26: string | null;
    erfNumber: string;
    suburb: string;
    streetAddress: string;
    zoningCode: string;
    center: LngLatTuple;
    geometry: GeoJSON.Geometry;
  };
  mode: Section82BufferMode;
  bufferRadiusMeters: number;
  acrossStreetMeters: number;
  bufferFeature: GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
  affectedParcels: Section82AffectedParcel[];
  counts: Section82RelationshipCounts;
  provenance: Section82DataProvenance;
  commercialOdPReuseAllowed: boolean;
  excludedCommercialFeaturesCount: number;
  computedAt: string;
  statutoryDisclaimer: string;
  sacplanBanner: string;
}

export interface Section82ComputeOptions {
  mode: Section82BufferMode;
  candidateFeatures?: GeoJSON.Feature[];
  /** Custom road-reserve crossing width in meters (default: 25m). */
  acrossStreetMeters?: number;
  /** Override commercial ODP clearance check (defaults to COCT_COMMERCIAL_CLEARANCE_APPROVED). */
  commercialClearanceApproved?: boolean;
  /** Whether to include demo fixture cadastre when candidateFeatures is omitted. */
  includeDemoFixtures?: boolean;
}

export interface Section82NoticeDocumentOptions {
  applicationType?: string;
  proposedDescription?: string;
  proposedZoning?: string;
  caseReference?: string;
  districtOffice?: string;
  commentPeriodDays?: number;
  noticeDateIso?: string;
}

export interface Section82NoticeBoardSpec {
  minimumSize: string;
  dimensionsMm: { width: number; height: number };
  mountingHeightMeters: string;
  materialSpec: string;
  commentPeriodDays: number;
  languages: readonly ['English', 'Afrikaans', 'isiXhosa'];
  requiredHeadings: string[];
  renderedSpecText: string;
  sacplanBanner: string;
  statutoryDisclaimer: string;
}

export interface Section82LocalityPdfOptions {
  paperSize?: PrintPaperSize;
  orientation?: PrintOrientation;
  mapSnapshotDataUrl?: string | null;
  zoom?: number;
  bearing?: number;
  applicationType?: string;
  caseReference?: string;
  generatedAt?: string;
  enterpriseEligible?: boolean;
}

export const SECTION_82_CSV_HEADERS = [
  'Canonical Erf ID',
  'SG26 Code',
  'Erf Number',
  'Street Address',
  'Suburb',
  'Zoning Code',
  'Relationship',
  'Distance (m)',
  'Longitude (EPSG:4326)',
  'Latitude (EPSG:4326)',
  'Buffer Mode',
  'Buffer Radius (m)',
  'Data Provenance',
] as const;

const RELATIONSHIP_LABELS: Record<Section82Relationship, string> = {
  abutting: 'Abutting',
  across_street: 'Across-Street',
  within_radius: 'Within Radius',
};

/**
 * Recursively validates every coordinate pair in a GeoJSON geometry as
 * EPSG:4326 [lng, lat] and rejects Null Island [0, 0] and out-of-range values.
 */
function assertValidGeometryCoordinates(
  geom: GeoJSON.Geometry,
  context: string
): void {
  const walk = (coords: unknown): void => {
    if (!Array.isArray(coords) || coords.length === 0) {
      throw new Error(`[EPSG:4326] ${context} — empty or malformed coordinates.`);
    }
    if (typeof coords[0] === 'number' || typeof coords[1] === 'number') {
      const tuple: LngLatTuple = [Number(coords[0]), Number(coords[1])];
      assertValidLngLat(tuple, context);
      return;
    }
    for (const child of coords) {
      walk(child);
    }
  };

  if (geom.type === 'GeometryCollection') {
    if (!geom.geometries.length) {
      throw new Error(`[EPSG:4326] ${context} — empty GeometryCollection.`);
    }
    for (const child of geom.geometries) {
      assertValidGeometryCoordinates(child, context);
    }
    return;
  }

  walk(geom.coordinates);
}

/**
 * Checks whether a candidate geometry has valid EPSG:4326 coordinates without throwing.
 */
function isCandidateGeometryValid(geom: GeoJSON.Geometry | null | undefined): boolean {
  if (!geom) return false;
  try {
    assertValidGeometryCoordinates(geom, 'candidate parcel geometry');
    return true;
  } catch {
    return false;
  }
}

/**
 * Computes a validated EPSG:4326 [lng, lat] centroid for a geometry.
 */
function computeValidatedCenter(
  geom: GeoJSON.Geometry,
  context: string
): LngLatTuple {
  if (geom.type === 'Point') {
    const coords: LngLatTuple = [geom.coordinates[0], geom.coordinates[1]];
    assertValidLngLat(coords, context);
    return coords;
  }
  const c = turfCentroid(turfFeature(geom));
  const coords: LngLatTuple = [c.geometry.coordinates[0], c.geometry.coordinates[1]];
  assertValidLngLat(coords, context);
  return coords;
}

/**
 * Strips all POPIA-restricted owner PII from any parcel-like object using
 * both client-side `scrubParcelData` and server-side `scrubObject`.
 */
export function scrubSection82Payload<T extends Record<string, unknown>>(
  raw: T
): Record<string, unknown> {
  const cloned = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
  const clientScrubbed = geminiService.scrubParcelData(cloned) as Record<string, unknown>;
  const deepScrubbed = scrubObject(clientScrubbed);

  // Belt-and-braces defensive pass over SCRUB_KEYS case-insensitively
  const lowerScrubKeys = new Set(Array.from(SCRUB_KEYS, (k) => k.toLowerCase()));
  const stripRecursive = (obj: unknown): void => {
    if (!obj || typeof obj !== 'object') return;
    if (Array.isArray(obj)) {
      for (const item of obj) stripRecursive(item);
      return;
    }
    const rec = obj as Record<string, unknown>;
    for (const key of Object.keys(rec)) {
      if (lowerScrubKeys.has(key.toLowerCase())) {
        delete rec[key];
      } else {
        stripRecursive(rec[key]);
      }
    }
  };
  stripRecursive(deepScrubbed);
  return deepScrubbed;
}

function normalizeToken(value: unknown): string {
  if (value === null || value === undefined) return '';
  return String(value).trim();
}

function extractStringProp(
  props: Record<string, unknown>,
  keys: string[]
): string {
  for (const key of keys) {
    const val = props[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
    if (typeof val === 'number' && Number.isFinite(val)) {
      return String(val);
    }
  }
  return '';
}

function deriveCanonicalErfId(
  sg26: string | null,
  erfNumber: string,
  suburb: string,
  fallbackId?: string
): string {
  if (sg26 && sg26.trim().length >= 10) {
    return sg26.trim().toUpperCase();
  }
  const cleanErf = erfNumber.replace(/^erf\s*/i, '').trim().toUpperCase();
  const cleanSuburb = suburb.trim().toUpperCase();
  if (cleanErf && cleanSuburb) {
    return `ERF-${cleanErf}-${cleanSuburb.replace(/\s+/g, '_')}`;
  }
  if (cleanErf) {
    return `ERF-${cleanErf}`;
  }
  return (fallbackId || 'UNKNOWN').trim().toUpperCase();
}

function isCommercialCoctOdpFeature(props: Record<string, unknown>): boolean {
  const source = extractStringProp(props, ['source', 'dataSource', 'provenance', 'datasetId']).toLowerCase();
  const commercialFlag = props.commercialCoctOdp === true || props.isCoctOdpCommercial === true;
  if (commercialFlag) return true;
  return (
    source.includes('coct_odp_commercial') ||
    source.includes('cct-odp-commercial')
  );
}

function resolveFeatureProvenance(
  props: Record<string, unknown>,
  usedFallbackFixtures: boolean
): Section82DataProvenance {
  if (
    props.isMockFixture === true ||
    extractStringProp(props, ['provenance']).toUpperCase() === 'DEMO_FIXTURE_CADASTRE' ||
    extractStringProp(props, ['provenance']).toUpperCase() === 'ESTIMATED' ||
    usedFallbackFixtures
  ) {
    return 'DEMO_FIXTURE_CADASTRE';
  }
  if (isCommercialCoctOdpFeature(props)) {
    return 'COCT_ODP_COMMERCIAL';
  }
  return 'SESSION_CADASTRE_LAYER';
}

function collectExteriorRingPoints(geom: GeoJSON.Geometry): LngLatTuple[] {
  const pts: LngLatTuple[] = [];
  if (geom.type === 'Point') {
    pts.push([geom.coordinates[0], geom.coordinates[1]]);
  } else if (geom.type === 'Polygon' && geom.coordinates[0]) {
    for (const c of geom.coordinates[0]) {
      pts.push([c[0], c[1]]);
    }
  } else if (geom.type === 'MultiPolygon') {
    for (const poly of geom.coordinates) {
      if (poly[0]) {
        for (const c of poly[0]) {
          pts.push([c[0], c[1]]);
        }
      }
    }
  } else if (geom.type === 'LineString') {
    for (const c of geom.coordinates) {
      pts.push([c[0], c[1]]);
    }
  }
  return pts;
}

/**
 * Computes minimum edge/vertex distance in meters between subject and candidate
 * geometries in WGS84. Returns 0 when geometries directly touch or intersect.
 */
function computeBoundaryDistanceMeters(
  subjectGeom: GeoJSON.Geometry,
  subjectCenter: LngLatTuple,
  candidateGeom: GeoJSON.Geometry,
  candidateCenter: LngLatTuple
): number {
  try {
    const subjFeat = turfFeature(subjectGeom);
    const candFeat = turfFeature(candidateGeom);

    if (
      (subjectGeom.type === 'Polygon' || subjectGeom.type === 'MultiPolygon') &&
      (candidateGeom.type === 'Polygon' || candidateGeom.type === 'MultiPolygon')
    ) {
      if (turfBooleanIntersects(subjFeat, candFeat)) {
        return 0;
      }

      let minKm = Infinity;
      const subjPts = collectExteriorRingPoints(subjectGeom);
      const candPts = collectExteriorRingPoints(candidateGeom);

      for (const p of subjPts) {
        const d = turfPointToPolygonDistance(
          turfPoint(p),
          candFeat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
          { units: 'kilometers' }
        );
        if (d < minKm) minKm = d;
      }
      for (const p of candPts) {
        const d = turfPointToPolygonDistance(
          turfPoint(p),
          subjFeat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
          { units: 'kilometers' }
        );
        if (d < minKm) minKm = d;
      }

      if (Number.isFinite(minKm)) {
        return Math.max(0, Math.round(minKm * 1000 * 10) / 10);
      }
    }

    if (
      subjectGeom.type === 'Point' &&
      (candidateGeom.type === 'Polygon' || candidateGeom.type === 'MultiPolygon')
    ) {
      const dKm = turfPointToPolygonDistance(
        turfPoint(subjectCenter),
        candFeat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        { units: 'kilometers' }
      );
      return Math.max(0, Math.round(dKm * 1000 * 10) / 10);
    }

    if (
      candidateGeom.type === 'Point' &&
      (subjectGeom.type === 'Polygon' || subjectGeom.type === 'MultiPolygon')
    ) {
      const dKm = turfPointToPolygonDistance(
        turfPoint(candidateCenter),
        subjFeat as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>,
        { units: 'kilometers' }
      );
      return Math.max(0, Math.round(dKm * 1000 * 10) / 10);
    }
  } catch {
    // Fallback to centroid Haversine distance below
  }

  const distKm = turfDistance(turfPoint(subjectCenter), turfPoint(candidateCenter), {
    units: 'kilometers',
  });
  return Math.max(0, Math.round(distKm * 1000 * 10) / 10);
}

/**
 * Generates a validated EPSG:4326 buffer polygon around a subject geometry
 * using modular @turf/buffer with 64 steps.
 */
function buildValidatedBufferFeature(
  subjectGeom: GeoJSON.Geometry,
  radiusMeters: number,
  context: string
): GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon> {
  if (!Number.isFinite(radiusMeters) || radiusMeters <= 0 || radiusMeters >= 50_000) {
    throw new Error(`[Section82] Invalid buffer radius ${radiusMeters}m (must be > 0 and < 50,000m).`);
  }

  const buffered = turfBuffer(turfFeature(subjectGeom), radiusMeters, {
    units: 'meters',
    steps: 64,
  });

  if (!buffered || !buffered.geometry) {
    throw new Error(`[Section82] @turf/buffer returned null for ${context} (${radiusMeters}m).`);
  }

  assertValidGeometryCoordinates(buffered.geometry, `${context} output buffer`);
  return buffered as GeoJSON.Feature<GeoJSON.Polygon | GeoJSON.MultiPolygon>;
}

/**
 * Extracts a normalized subject geometry + validated EPSG:4326 center.
 * Fails fast on Null Island [0, 0] or out-of-range coordinates.
 */
function resolveSubjectGeometryAndCenter(subject: Section82SubjectParcel): {
  geometry: GeoJSON.Geometry;
  center: LngLatTuple;
} {
  if (subject.geometry) {
    assertValidGeometryCoordinates(subject.geometry, 'subject parcel geometry');
    const center = subject.center
      ? (() => {
          assertValidLngLat(subject.center, 'subject parcel center');
          return subject.center;
        })()
      : computeValidatedCenter(subject.geometry, 'subject parcel centroid');
    return { geometry: subject.geometry, center };
  }

  if (!subject.center) {
    throw new Error(
      '[EPSG:4326] subject parcel requires either a valid geometry or [lng, lat] center.'
    );
  }

  assertValidLngLat(subject.center, 'subject parcel center');
  return {
    geometry: {
      type: 'Point',
      coordinates: [subject.center[0], subject.center[1]],
    },
    center: [subject.center[0], subject.center[1]],
  };
}

export class Section82NotificationService {
  /**
   * Computes deterministic affected erven for MPBL Section 82 notification
   * from a subject parcel polygon or centroid and candidate cadastre features.
   */
  static computeAffectedParties(
    subject: Section82SubjectParcel,
    options: Section82ComputeOptions
  ): Section82ComputationResult {
    const { mode } = options;
    const modeSpec = SECTION_82_BUFFER_MODES[mode];
    if (!modeSpec) {
      throw new Error(`[Section82] Unsupported buffer mode: ${String(mode)}`);
    }

    const acrossStreetMeters =
      options.acrossStreetMeters ?? SECTION_82_ACROSS_STREET_DEFAULT_METERS;
    if (!Number.isFinite(acrossStreetMeters) || acrossStreetMeters <= SECTION_82_ABUTTING_TOLERANCE_METERS) {
      throw new Error(
        `[Section82] acrossStreetMeters (${acrossStreetMeters}) must exceed abutting tolerance (${SECTION_82_ABUTTING_TOLERANCE_METERS}m).`
      );
    }

    const bufferRadiusMeters =
      mode === 'across_street' ? acrossStreetMeters : modeSpec.radiusMeters;

    // 1. Validate subject coordinates / geometry (Null Island + EPSG:4326 bounds)
    const { geometry: subjectGeometry, center: subjectCenter } =
      resolveSubjectGeometryAndCenter(subject);

    const subjectSg26 = normalizeToken(subject.sg26) || null;
    const subjectErf = normalizeToken(subject.erfNumber) || 'Unknown';
    const subjectSuburb = normalizeToken(subject.suburb) || 'Cape Town';
    const subjectAddress = normalizeToken(subject.streetAddress) || `Erf ${subjectErf}, ${subjectSuburb}`;
    const subjectZoning = normalizeToken(subject.zoningCode) || 'Unknown';
    const subjectCanonicalId = deriveCanonicalErfId(
      subjectSg26,
      subjectErf,
      subjectSuburb,
      subject.id
    );

    // 2. Build primary buffer + classification sub-buffers via @turf/buffer
    const abuttingBuffer = buildValidatedBufferFeature(
      subjectGeometry,
      SECTION_82_ABUTTING_TOLERANCE_METERS,
      'Section 82 abutting buffer'
    );
    const acrossStreetBuffer =
      mode === 'abutting'
        ? null
        : buildValidatedBufferFeature(
            subjectGeometry,
            acrossStreetMeters,
            'Section 82 across-street buffer'
          );
    const primaryBuffer =
      mode === 'abutting'
        ? abuttingBuffer
        : mode === 'across_street' && acrossStreetBuffer
        ? acrossStreetBuffer
        : buildValidatedBufferFeature(
            subjectGeometry,
            bufferRadiusMeters,
            `Section 82 ${mode} buffer`
          );

    // 3. Gather candidate features (respecting commercial ODP clearance gate)
    const commercialAllowed =
      options.commercialClearanceApproved ?? COCT_COMMERCIAL_CLEARANCE_APPROVED;
    const usedFallbackFixtures = !options.candidateFeatures;
    const rawCandidates: GeoJSON.Feature[] = options.candidateFeatures
      ? options.candidateFeatures
      : collectAllVectorFeatures({
          includeMockFixtures: options.includeDemoFixtures ?? true,
        });

    let excludedCommercialFeaturesCount = 0;
    const filteredCandidates: GeoJSON.Feature[] = [];

    for (const candidate of rawCandidates) {
      if (!candidate || !candidate.geometry) continue;
      if (!isCandidateGeometryValid(candidate.geometry)) continue;
      const props = (candidate.properties ?? {}) as Record<string, unknown>;
      if (!commercialAllowed && isCommercialCoctOdpFeature(props)) {
        excludedCommercialFeaturesCount += 1;
        continue;
      }
      filteredCandidates.push(candidate);
    }

    // 4. Query intersecting features via spatialAnalysisBus.queryIntersectingFeatures
    const { flat: intersectingRaw } = queryIntersectingFeatures(
      primaryBuffer,
      filteredCandidates
    );

    // Precompute abutting and across-street intersections for deterministic classification
    const abuttingHitSet = new Set<unknown>(
      mode === 'abutting'
        ? intersectingRaw
        : queryIntersectingFeatures(abuttingBuffer, intersectingRaw).flat
    );
    const acrossStreetHitSet = new Set<unknown>(
      mode === 'abutting'
        ? []
        : mode === 'across_street'
        ? intersectingRaw
        : acrossStreetBuffer
        ? queryIntersectingFeatures(acrossStreetBuffer, intersectingRaw).flat
        : []
    );

    // 5. Deduplicate by canonical erf ID, exclude subject parcel, and scrub POPIA PII
    const deduped = new Map<string, Section82AffectedParcel>();

    for (const rawFeat of intersectingRaw) {
      const feat = rawFeat as GeoJSON.Feature;
      if (!feat || !feat.geometry) continue;

      const rawProps = (feat.properties ?? {}) as Record<string, unknown>;
      const scrubbedProps = scrubSection82Payload(rawProps);

      const sg26 =
        extractStringProp(scrubbedProps, [
          'sg26',
          'sg26Code',
          'SG26',
          'SG_CODE',
          'SG21',
        ]) || null;
      const erfNumber =
        extractStringProp(scrubbedProps, [
          'erfNumber',
          'ERF_NO',
          'erf_no',
          'ERF',
          'erf',
          'OBJECTID',
        ]) || normalizeToken(feat.id) || 'Unknown';
      const suburb =
        extractStringProp(scrubbedProps, [
          'suburb',
          'SUBURB',
          'allotmentArea',
          'ALLOTMENT',
          'OFC_SBRB_NAME',
        ]) || subjectSuburb;
      const streetAddress =
        extractStringProp(scrubbedProps, [
          'streetAddress',
          'address',
          'ADDRESS',
          'FULL_ADR',
          'ADR_NO',
        ]) || `Erf ${erfNumber}, ${suburb}`;
      const zoningCode =
        extractStringProp(scrubbedProps, [
          'zoningCode',
          'ZONING_CODE',
          'zoning',
          'ZONING',
          'INT_ZONE_CODE',
        ]) || 'Unknown';

      const canonicalId = deriveCanonicalErfId(
        sg26,
        erfNumber,
        suburb,
        feat.id != null ? String(feat.id) : undefined
      );

      // Exclude the subject parcel by canonical ID, SG26, feature ID, or exact Erf+Suburb match
      const isSubject =
        canonicalId === subjectCanonicalId ||
        (subjectSg26 !== null && sg26 !== null && sg26.toUpperCase() === subjectSg26.toUpperCase()) ||
        (subject.id && feat.id != null && String(feat.id) === String(subject.id)) ||
        (erfNumber.toUpperCase() === subjectErf.toUpperCase() &&
          suburb.toUpperCase() === subjectSuburb.toUpperCase());

      if (isSubject) continue;

      const candidateCenter = computeValidatedCenter(
        feat.geometry,
        `affected parcel ${canonicalId} centroid`
      );
      if (!validateLngLat(candidateCenter).valid) continue;

      const distanceMeters = computeBoundaryDistanceMeters(
        subjectGeometry,
        subjectCenter,
        feat.geometry,
        candidateCenter
      );

      let relationship: Section82Relationship;
      if (abuttingHitSet.has(rawFeat) || distanceMeters <= SECTION_82_ABUTTING_TOLERANCE_METERS) {
        relationship = 'abutting';
      } else if (
        mode !== 'abutting' &&
        (acrossStreetHitSet.has(rawFeat) || distanceMeters <= acrossStreetMeters)
      ) {
        relationship = 'across_street';
      } else {
        relationship = 'within_radius';
      }

      const provenance = resolveFeatureProvenance(scrubbedProps, usedFallbackFixtures);

      const record: Section82AffectedParcel = {
        canonicalId,
        sg26,
        erfNumber,
        streetAddress,
        suburb,
        zoningCode,
        relationship,
        distanceMeters: relationship === 'abutting' && distanceMeters <= SECTION_82_ABUTTING_TOLERANCE_METERS ? 0 : distanceMeters,
        center: candidateCenter,
        geometry: feat.geometry,
        provenance,
      };

      const existing = deduped.get(canonicalId);
      if (!existing || record.distanceMeters < existing.distanceMeters) {
        deduped.set(canonicalId, record);
      }
    }

    // Deterministic sort: distance ascending, then canonicalId ascending
    const affectedParcels = Array.from(deduped.values()).sort((a, b) => {
      if (a.distanceMeters !== b.distanceMeters) {
        return a.distanceMeters - b.distanceMeters;
      }
      return a.canonicalId.localeCompare(b.canonicalId);
    });

    const counts: Section82RelationshipCounts = {
      total: affectedParcels.length,
      abutting: affectedParcels.filter((p) => p.relationship === 'abutting').length,
      acrossStreet: affectedParcels.filter((p) => p.relationship === 'across_street').length,
      withinRadius: affectedParcels.filter((p) => p.relationship === 'within_radius').length,
    };

    const overallProvenance: Section82DataProvenance =
      affectedParcels.some((p) => p.provenance === 'DEMO_FIXTURE_CADASTRE') ||
      subject.provenance === 'DEMO_FIXTURE_CADASTRE' ||
      usedFallbackFixtures
        ? 'DEMO_FIXTURE_CADASTRE'
        : affectedParcels.some((p) => p.provenance === 'COCT_ODP_COMMERCIAL')
        ? 'COCT_ODP_COMMERCIAL'
        : 'SESSION_CADASTRE_LAYER';

    return {
      subject: {
        canonicalId: subjectCanonicalId,
        sg26: subjectSg26,
        erfNumber: subjectErf,
        suburb: subjectSuburb,
        streetAddress: subjectAddress,
        zoningCode: subjectZoning,
        center: subjectCenter,
        geometry: subjectGeometry,
      },
      mode,
      bufferRadiusMeters,
      acrossStreetMeters,
      bufferFeature: {
        ...primaryBuffer,
        properties: {
          role: 'section_82_buffer',
          mode,
          bufferRadiusMeters,
          subjectErf,
          subjectSuburb,
          provenance: overallProvenance,
        },
      },
      affectedParcels,
      counts,
      provenance: overallProvenance,
      commercialOdPReuseAllowed: commercialAllowed,
      excludedCommercialFeaturesCount,
      computedAt: new Date().toISOString(),
      statutoryDisclaimer: REZONING_STATUTORY_DISCLAIMER,
      sacplanBanner: SECTION_82_SACPLAN_BANNER,
    };
  }

  /**
   * Builds a POPIA-safe RFC4180 UTF-8 CSV (with BOM) Affected-Parties Register
   * reusing formatting helpers from `cadastreExportService.ts`.
   */
  static buildCsv(result: Section82ComputationResult): string {
    const BOM = '\uFEFF';
    const headerRow = SECTION_82_CSV_HEADERS.map(escapeCsvCell).join(',');

    const rows = result.affectedParcels.map((parcel) => {
      assertValidLngLat(parcel.center, `CSV export parcel ${parcel.canonicalId}`);
      const [lng, lat] = parcel.center;

      return [
        escapeCsvCellAlwaysQuotedString(parcel.canonicalId),
        escapeCsvCellAlwaysQuotedString(parcel.sg26 ?? ''),
        escapeCsvCellAlwaysQuotedString(parcel.erfNumber),
        escapeCsvCellAlwaysQuotedString(parcel.streetAddress),
        escapeCsvCellAlwaysQuotedString(parcel.suburb),
        escapeCsvCellAlwaysQuotedString(parcel.zoningCode),
        escapeCsvCellAlwaysQuotedString(RELATIONSHIP_LABELS[parcel.relationship]),
        String(parcel.distanceMeters),
        String(lng),
        String(lat),
        escapeCsvCellAlwaysQuotedString(result.mode),
        String(result.bufferRadiusMeters),
        escapeCsvCellAlwaysQuotedString(parcel.provenance),
      ].join(',');
    });

    return BOM + [headerRow, ...rows].join('\r\n');
  }

  /**
   * Builds a POPIA-safe EPSG:4326 GeoJSON FeatureCollection containing the
   * subject parcel, buffer ring, and all affected erven.
   */
  static buildGeoJson(
    result: Section82ComputationResult
  ): GeoJSON.FeatureCollection & { properties: Record<string, unknown> } {
    assertValidLngLat(result.subject.center, 'GeoJSON subject parcel');
    assertValidGeometryCoordinates(result.bufferFeature.geometry, 'GeoJSON buffer ring');

    const features: GeoJSON.Feature[] = [
      {
        type: 'Feature',
        id: `subject:${result.subject.canonicalId}`,
        geometry: result.subject.geometry,
        properties: scrubSection82Payload({
          role: 'subject_parcel',
          canonicalId: result.subject.canonicalId,
          sg26: result.subject.sg26,
          erfNumber: result.subject.erfNumber,
          streetAddress: result.subject.streetAddress,
          suburb: result.subject.suburb,
          zoningCode: result.subject.zoningCode,
          longitude: result.subject.center[0],
          latitude: result.subject.center[1],
          datum: 'WGS84 / EPSG:4326',
          provenance: result.provenance,
        }),
      },
      {
        type: 'Feature',
        id: `buffer:${result.subject.canonicalId}:${result.mode}`,
        geometry: result.bufferFeature.geometry,
        properties: {
          role: 'section_82_buffer',
          mode: result.mode,
          bufferRadiusMeters: result.bufferRadiusMeters,
          subjectErf: result.subject.erfNumber,
          datum: 'WGS84 / EPSG:4326',
          provenance: result.provenance,
        },
      },
      ...result.affectedParcels.map((parcel): GeoJSON.Feature => {
        assertValidLngLat(parcel.center, `GeoJSON affected parcel ${parcel.canonicalId}`);
        return {
          type: 'Feature',
          id: parcel.canonicalId,
          geometry: parcel.geometry,
          properties: scrubSection82Payload({
            role: 'affected_party',
            canonicalId: parcel.canonicalId,
            sg26: parcel.sg26,
            erfNumber: parcel.erfNumber,
            streetAddress: parcel.streetAddress,
            suburb: parcel.suburb,
            zoningCode: parcel.zoningCode,
            relationship: parcel.relationship,
            relationshipLabel: RELATIONSHIP_LABELS[parcel.relationship],
            distanceMeters: parcel.distanceMeters,
            longitude: parcel.center[0],
            latitude: parcel.center[1],
            datum: 'WGS84 / EPSG:4326',
            provenance: parcel.provenance,
          }),
        };
      }),
    ];

    return {
      type: 'FeatureCollection',
      properties: {
        name: `MPBL Section 82 Affected-Parties Register — Erf ${result.subject.erfNumber}`,
        crs: 'EPSG:4326',
        datum: 'WGS84',
        mode: result.mode,
        bufferRadiusMeters: result.bufferRadiusMeters,
        affectedCount: result.counts.total,
        counts: result.counts,
        provenance: result.provenance,
        computedAt: result.computedAt,
        statutoryDisclaimer: result.statutoryDisclaimer,
      },
      features,
    };
  }

  /**
   * Generates a pre-filled, POPIA-safe MPBL Section 82 notice letter template
   * addressed to "The Registered Owner / Occupier" with 30-day comment period,
   * trilingual language placeholders, and statutory advisory disclaimers.
   */
  static generateNoticeLetter(
    result: Section82ComputationResult,
    options: Section82NoticeDocumentOptions = {}
  ): string {
    const applicationType =
      options.applicationType?.trim() ||
      'Application in terms of Section 42(b) (Permanent Departure) / Section 42(a) (Rezoning) of the City of Cape Town Municipal Planning By-law, 2015';
    const proposedDescription =
      options.proposedDescription?.trim() ||
      (options.proposedZoning
        ? `Proposed rezoning from ${result.subject.zoningCode} to ${options.proposedZoning} and associated development parameter departures.`
        : `Proposed land use development / regulation departure on Erf ${result.subject.erfNumber}, ${result.subject.suburb}.`);
    const caseReference = options.caseReference?.trim() || '[CASE ID / LUM REFERENCE NUMBER]';
    const districtOffice =
      options.districtOffice?.trim() ||
      `City of Cape Town — Development Management (${result.subject.suburb} District Office)`;
    const commentPeriodDays = options.commentPeriodDays ?? 30;
    const noticeDate = (options.noticeDateIso ?? result.computedAt).slice(0, 10);
    const closingDateObj = new Date(`${noticeDate}T00:00:00Z`);
    closingDateObj.setUTCDate(closingDateObj.getUTCDate() + commentPeriodDays);
    const closingDate = Number.isNaN(closingDateObj.getTime())
      ? '[CLOSING DATE: +30 CALENDAR DAYS]'
      : closingDateObj.toISOString().slice(0, 10);

    const modeSpec = SECTION_82_BUFFER_MODES[result.mode];

    const lines = [
      '========================================================================',
      result.sacplanBanner,
      '========================================================================',
      '',
      'NOTICE OF LAND USE PLANNING APPLICATION IN TERMS OF SECTION 82 OF THE',
      'CITY OF CAPE TOWN MUNICIPAL PLANNING BY-LAW, 2015 (MPBL)',
      '',
      `Date of Notice:         ${noticeDate}`,
      `Municipal Case Ref:     ${caseReference}`,
      `District Office:        ${districtOffice}`,
      `Data Provenance:        ${result.provenance}`,
      '',
      'TO: The Registered Owner / Occupier',
      '    [Affected Erf Number & Street Address from Attached POPIA-Safe Register]',
      '    (Personal owner identifiers intentionally omitted in compliance with POPIA)',
      '',
      'SUBJECT PROPERTY DETAILS',
      `  Erf Number:           Erf ${result.subject.erfNumber}${result.subject.sg26 ? ` (SG26: ${result.subject.sg26})` : ''}`,
      `  Street Address:       ${result.subject.streetAddress}`,
      `  Suburb:               ${result.subject.suburb}`,
      `  Current Zoning:       ${result.subject.zoningCode}`,
      `  WGS84 Coordinates:    ${result.subject.center[0].toFixed(6)}, ${result.subject.center[1].toFixed(6)} (EPSG:4326 [lng, lat])`,
      '',
      'NATURE OF APPLICATION',
      `  Statutory Pathway:    ${applicationType}`,
      `  Proposal Summary:     ${proposedDescription}`,
      `  Notification Extent:  ${modeSpec.label} (${result.counts.total} affected erven identified: ${result.counts.abutting} abutting, ${result.counts.acrossStreet} across-street, ${result.counts.withinRadius} within radius)`,
      '',
      `INVITATION TO COMMENT OR OBJECT (${commentPeriodDays}-DAY STATUTORY PERIOD)`,
      `Notice is hereby given in terms of Section 82 of the City of Cape Town Municipal Planning By-law, 2015 that the above-mentioned application has been prepared for submission. Any person having an interest in the application may submit written comments, objections, or representations in terms of Section 90 of the MPBL within ${commentPeriodDays} calendar days from the date of this notice (Closing Date: ${closingDate}).`,
      '',
      'SUBMISSION OF COMMENTS / OBJECTIONS',
      '  - Email:              comments_objections.[district]@capetown.gov.za',
      `  - Hand Delivery:      ${districtOffice} — [Insert Street Address]`,
      '  - Inspection:         The full application motivation and plans may be inspected during office hours or via the City of Cape Town Development Management Portal.',
      '  - Mandatory Details:  Quote Case Reference, your full name, erf number/address, contact details, interest in the application, and reasons for comment/objection.',
      '',
      'OFFICIAL LANGUAGE PLACEHOLDERS (CITY OF CAPE TOWN TRILINGUAL POLICY)',
      '  - [ENGLISH]:          Insert final approved English summary of proposal.',
      '  - [AFRIKAANS]:        Voeg finale goedgekeurde Afrikaanse opsomming van aansoek hier in (30-dae kommentaartydperk).',
      '  - [ISIXHOSA]:         Faka isishwankathelo sokugqibela sesiXhosa sesicelo apha (ixesha leentsuku ezingama-30 lokuphawula).',
      '',
      '------------------------------------------------------------------------',
      result.statutoryDisclaimer,
      '------------------------------------------------------------------------',
    ];

    return lines.join('\n');
  }

  /**
   * Generates MPBL Section 81/82 on-site notice board specifications including
   * physical dimensions, mounting standards, 30-day display period, trilingual
   * language placeholders, SACPLAN banner, and statutory disclaimer.
   */
  static generateOnSiteNoticeBoardSpec(
    result: Section82ComputationResult,
    options: Section82NoticeDocumentOptions = {}
  ): Section82NoticeBoardSpec {
    const commentPeriodDays = options.commentPeriodDays ?? 30;
    const caseReference = options.caseReference?.trim() || '[CASE ID / LUM REFERENCE NUMBER]';
    const noticeDate = (options.noticeDateIso ?? result.computedAt).slice(0, 10);
    const closingDateObj = new Date(`${noticeDate}T00:00:00Z`);
    closingDateObj.setUTCDate(closingDateObj.getUTCDate() + commentPeriodDays);
    const closingDate = Number.isNaN(closingDateObj.getTime())
      ? '[CLOSING DATE: +30 CALENDAR DAYS]'
      : closingDateObj.toISOString().slice(0, 10);

    const requiredHeadings = [
      'APPLICATION FOR LAND USE PLANNING APPROVAL (MPBL 2015 SECTION 81/82)',
      `ERF ${result.subject.erfNumber}, ${result.subject.suburb.toUpperCase()}`,
      `CLOSING DATE FOR COMMENTS / OBJECTIONS: ${closingDate} (${commentPeriodDays} DAYS)`,
    ];

    const renderedSpecText = [
      '========================================================================',
      result.sacplanBanner,
      '========================================================================',
      '',
      'MPBL 2015 SECTION 81 / 82 ON-SITE NOTICE BOARD SPECIFICATION',
      '',
      '1. PHYSICAL DIMENSIONS & LEGIBILITY',
      '   - Minimum Board Size:   ISO A1 Portrait (594 mm x 841 mm)',
      '   - Substrate:            Weatherproof laminated corriboard / chromadek panel',
      '   - Mounting Height:      1.2 m to 1.8 m above ground level on street-facing boundary',
      '   - Visibility:           Unobstructed view from public road reserve; one board per street frontage',
      '   - Typography:           Heading >= 24pt bold; body >= 14pt high-contrast dark text on light background',
      '',
      '2. STATUTORY DISPLAY & 30-DAY COMMENT PERIOD',
      `   - Display Start Date:   ${noticeDate}`,
      `   - Closing Date:         ${closingDate} (minimum ${commentPeriodDays} calendar days continuous display)`,
      '   - Proof of Display:     Date-stamped wide and close-up photographs on Day 1 and Day 30 + signed affidavit',
      '',
      '3. SUBJECT PARCEL & APPLICATION HEADER',
      `   - Case Reference:       ${caseReference}`,
      `   - Subject Property:     Erf ${result.subject.erfNumber} (${result.subject.streetAddress}, ${result.subject.suburb})`,
      `   - Current Zoning:       ${result.subject.zoningCode}`,
      `   - Buffer Scope:         ${SECTION_82_BUFFER_MODES[result.mode].label} (${result.counts.total} affected erven)`,
      `   - Data Provenance:      ${result.provenance}`,
      '',
      '4. TRILINGUAL LANGUAGE PLACEHOLDERS (ENGLISH / AFRIKAANS / ISIXHOSA)',
      '   [ENGLISH BLOCK]',
      `   Notice of application on Erf ${result.subject.erfNumber}, ${result.subject.suburb}. Written comments/objections close on ${closingDate} (${commentPeriodDays}-day period).`,
      '',
      '   [AFRIKAANS BLOCK]',
      `   Kennisgewing van grondgebruikaansoek op Erf ${result.subject.erfNumber}, ${result.subject.suburb}. Skriftelike kommentaar/besware sluit op ${closingDate} (${commentPeriodDays}-dae tydperk).`,
      '',
      '   [ISIXHOSA BLOCK]',
      `   Isaziso sesicelo socwangciso losetyenziso lomhlaba kwi-Erf ${result.subject.erfNumber}, ${result.subject.suburb}. Izimvo okanye izichaso ezibhaliweyo zivala nge-${closingDate} (ixesha leentsuku ezingama-${commentPeriodDays}).`,
      '',
      '------------------------------------------------------------------------',
      result.statutoryDisclaimer,
      '------------------------------------------------------------------------',
    ].join('\n');

    return {
      minimumSize: 'ISO A1 (594 mm x 841 mm)',
      dimensionsMm: { width: 594, height: 841 },
      mountingHeightMeters: '1.2m - 1.8m above ground on street-facing boundary',
      materialSpec: 'Weatherproof laminated corriboard or chromadek',
      commentPeriodDays,
      languages: ['English', 'Afrikaans', 'isiXhosa'],
      requiredHeadings,
      renderedSpecText,
      sacplanBanner: result.sacplanBanner,
      statutoryDisclaimer: result.statutoryDisclaimer,
    };
  }

  /**
   * Builds a verified, provenance-backed SPLUMA Section 7 "Good Administration"
   * summary for `RezoningWizard.tsx`, replacing hardcoded static compliance claims.
   */
  static buildGoodAdministrationSummary(result: Section82ComputationResult): string {
    const modeSpec = SECTION_82_BUFFER_MODES[result.mode];
    return (
      `MPBL Section 82 notification buffer computed (${modeSpec.label}, ${result.bufferRadiusMeters}m): ` +
      `${result.counts.total} affected erven identified around Erf ${result.subject.erfNumber} (${result.subject.suburb}) ` +
      `[${result.counts.abutting} abutting, ${result.counts.acrossStreet} across-street, ${result.counts.withinRadius} within radius]. ` +
      `POPIA-scrubbed register, 30-day notice letter template, A1 notice board spec, and locality map generated ` +
      `(source: ${result.provenance}; advisory pre-screening pending SACPLAN verification).`
    );
  }

  /**
   * Returns a POPIA-scrubbed summary object safe for optional LLM drafting prompts.
   */
  static buildLlmSafeSummary(result: Section82ComputationResult): Record<string, unknown> {
    return scrubSection82Payload({
      subjectErf: result.subject.erfNumber,
      subjectSuburb: result.subject.suburb,
      subjectZoning: result.subject.zoningCode,
      mode: result.mode,
      bufferRadiusMeters: result.bufferRadiusMeters,
      counts: result.counts,
      provenance: result.provenance,
      affectedErvenSummary: result.affectedParcels.slice(0, 50).map((p) => ({
        erfNumber: p.erfNumber,
        suburb: p.suburb,
        zoningCode: p.zoningCode,
        relationship: p.relationship,
        distanceMeters: p.distanceMeters,
      })),
    });
  }

  /**
   * Renders an A4 or A3 Locality and Buffer Map PDF through
   * `composeCartographicMapPdf` (dynamically imported to keep `pdf-lib` out
   * of eager map bundles). Includes subject parcel, buffer ring, affected
   * erven legend, north arrow, geodesic scale bar, Lo19/WGS84 coordinate
   * stamp, and statutory advisory disclaimer.
   */
  static async composeLocalityMapPdf(
    result: Section82ComputationResult,
    options: Section82LocalityPdfOptions = {}
  ): Promise<ComposedPdfResult> {
    assertValidLngLat(result.subject.center, 'Locality Map PDF center');

    const paperSize: PrintPaperSize = options.paperSize ?? 'A4';
    const orientation: PrintOrientation = options.orientation ?? 'landscape';
    const modeSpec = SECTION_82_BUFFER_MODES[result.mode];

    const legendDescriptors: LegendDescriptor[] = [
      {
        id: 'section-82-locality',
        title: `Section 82 Buffer (${modeSpec.shortLabel})`,
        type: LegendType.UNIQUE_VALUES,
        orientation: LegendOrientation.VERTICAL,
        items: [
          {
            index: 0,
            label: `Subject Erf ${result.subject.erfNumber} (${result.subject.zoningCode})`,
            colour: '#0e98d9',
            count: 1,
          },
          {
            index: 1,
            label: `Notification Buffer Ring (${result.bufferRadiusMeters}m)`,
            colour: '#f59e0b',
          },
          {
            index: 2,
            label: `Abutting Erven (${result.counts.abutting})`,
            colour: '#dc2626',
            count: result.counts.abutting,
          },
          {
            index: 3,
            label: `Across-Street Erven (${result.counts.acrossStreet})`,
            colour: '#ea580c',
            count: result.counts.acrossStreet,
          },
          {
            index: 4,
            label: `Within-Radius Erven (${result.counts.withinRadius})`,
            colour: '#16a34a',
            count: result.counts.withinRadius,
          },
        ],
      },
    ];

    const { composeCartographicMapPdf } = await import(
      '@/services/cartographicPrintService'
    );

    const zoom =
      options.zoom ??
      (result.bufferRadiusMeters <= 25
        ? 18
        : result.bufferRadiusMeters <= 50
        ? 17.5
        : 16.5);

    return composeCartographicMapPdf({
      paperSize,
      orientation,
      title: `MPBL Section 82 Locality & Buffer Map — Erf ${result.subject.erfNumber}`,
      subtitle: `${result.subject.suburb} | ${modeSpec.label} | ${result.counts.total} Affected Erven | Source: ${result.provenance}`,
      notes: `${options.caseReference ? `Ref: ${options.caseReference} | ` : ''}${result.statutoryDisclaimer}`,
      contextLabel: `ERF ${result.subject.erfNumber} (${result.subject.zoningCode})`,
      generatedAt: options.generatedAt ?? result.computedAt,
      mapSnapshotDataUrl: options.mapSnapshotDataUrl ?? null,
      center: result.subject.center,
      zoom,
      bearing: options.bearing ?? 0,
      legendDescriptors,
      showLegend: true,
      showScaleBar: true,
      showNorthArrow: true,
      showCoordinateStamp: true,
      enterpriseEligible: options.enterpriseEligible ?? false,
    });
  }
}
