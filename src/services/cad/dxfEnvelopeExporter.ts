/**
 * ============================================================
 * FILE: src/services/cad/dxfEnvelopeExporter.ts
 * PURPOSE:
 *   Pure-TypeScript 4-layer AutoCAD R12 (AC1009) ASCII DXF exporter for
 *   single-erf boundary, DMS 2015 setback envelope, optional 3D massing
 *   extrusion with floor/roof caps, and canonical non-PLS statutory advisory
 *   disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] polygon rings and reject Null
 *     Island [0, 0] or non-finite/out-of-bounds vertices.
 *   - Validate codified DMS 2015 zoning codes strictly via
 *     resolveExactDmsZoningParams without silent SR1 coercion.
 *   - Project vertices to local right-handed metric metres, true South-Oriented
 *     Hartebeesthoek94 Lo19 (EPSG:2048: +Y Westing, +X Southing) via
 *     coordinateTransformService.wgs84ToLo19, or WGS84 UTM 34S (EPSG:32734),
 *     with $MEASUREMENT=1 and explicit 999 CRS comments.
 *   - Derive inward DMS 2015 setback footprint via modular @turf/buffer using
 *     area-resolved calculateStatutoryBulk setbacks (never redistributing
 *     restricted CoCT zoning_dms geometry).
 *   - Emit 2D preview DXF (3 layers: boundary, setbacks, disclaimer) or full
 *     4-layer 3D massing DXF (adds 03_MASSING_ENVELOPE 3DFACE walls and
 *     triangulated floor/roof caps).
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf spatial/CAD serializer shared by src/server/routes/cadDxfRoutes.ts
 *   and unit tests. Zero native CAD binaries or server-only imports.
 *
 * KEY ELEMENTS:
 *   - CadDxfInputError: typed 4xx input/geometry/zoning validation error
 *   - exportParcelDxfEnvelope(input): DxfExportResult
 *   - DxfCoordinateMode: 'local_metric' | 'georeferenced_lo19' | 'utm_34s'
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/buffer, @turf/helpers (modular, never barrel)
 *   - ../ZoningEnvelopeMassingService (resolveExactDmsZoningParams, calculateStatutoryBulk)
 *   - ../coordinateTransformService (wgs84ToLo19)
 *   - ../dossierStatutoryConstants (CAD_DXF_STATUTORY_DISCLAIMER)
 *   - ../earthObservation/utmProjection (wgs84ToUtm)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: validated EPSG:4326 polygon ring + codified zoningCode + options
 *   Output: AutoCAD R12 ASCII DXF string + summary metrics + 2D SVG schematic paths
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Unified Lo19 EPSG:2048 projection on wgs84ToLo19 (+Westing Y,
 *     +Southing X), switched setbacks to area-resolved bulk.setbacks, enforced
 *     fail-closed findExactDmsZoningParams validation, and imported canonical
 *     CAD_DXF_STATUTORY_DISCLAIMER.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
 *   - 2026-12-31: Target AutoCAD R12 (AC1009), strict South-Oriented EPSG:2048
 *     via wgs84ToLo19, triangulated 3D caps + $EXTMAX Z, and strict zoning check.
 *   - 2026-12-31: Enforce fail-closed DMS zoning lookup via resolveExactDmsZoningParams
 *     and throw typed CadDxfInputError for input/geometry/zoning validation errors.
 *
 * AI AGENT NOTES:
 *   - Interchange boundary is strictly EPSG:4326 [longitude, latitude].
 *   - Never redistribute CoCT ODP_SPLIT_5/0 zoning_dms polygons inside DXF.
 *   - Keep canonical non-Professional Land Surveyor advisory disclaimer on layer
 *     04_CONSTRAINTS_DISCLAIMER in every exported file.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBuffer from '@turf/buffer';
import { lineString as turfLineString, polygon as turfPolygon } from '@turf/helpers';
import turfLength from '@turf/length';
import {
  calculateStatutoryBulk,
  resolveExactDmsZoningParams,
} from '../ZoningEnvelopeMassingService.ts';
import { wgs84ToLo19 } from '../coordinateTransformService.ts';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '../dossierStatutoryConstants.ts';
import { wgs84ToUtm } from '../earthObservation/utmProjection.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';

export class CadDxfInputError extends Error {
  readonly code: string;

  constructor(message: string, code = 'CAD_GEOMETRY_ERROR') {
    super(message);
    this.name = 'CadDxfInputError';
    this.code = code;
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export type DxfCoordinateMode =
  | 'local_metric'
  | 'georeferenced_lo19'
  | 'utm_34s';

export type DxfLngLat = readonly [number, number];

export interface DxfEnvelopeInput {
  ring: readonly DxfLngLat[];
  zoningCode: string;
  erfNumber?: string | null;
  sg26Code?: string | null;
  suburb?: string | null;
  coordinateMode?: DxfCoordinateMode;
  includeMassing?: boolean;
  proposedHeightM?: number | null;
  retrievedAt?: string;
}

export interface DxfEnvelopeSummary {
  erfNumber: string | null;
  sg26Code: string | null;
  suburb: string | null;
  zoningCode: string;
  coordinateMode: DxfCoordinateMode;
  epsg: number | null;
  units: 'meters';
  dxfVersion: 'AC1009';
  measurement: 1;
  parcelAreaM2: number;
  buildableAreaM2: number;
  maxHeightM: number;
  streetSetbackM: number;
  commonBoundarySetbackM: number;
  rearSetbackM: number;
  appliedUniformInsetM: number;
  setbackMethod: 'uniform-conservative-fallback';
  setbackLimitation: string;
  setbackDegenerate: boolean;
  layers: string[];
  includeMassing: boolean;
  disclaimer: string;
  retrievedAt: string;
}

export interface DxfExportResult {
  dxf: string;
  summary: DxfEnvelopeSummary;
  previewSvgPaths: {
    boundary: string;
    setback: string | null;
    viewBox: string;
  };
}

export const DXF_LAYER_BOUNDARY = '01_ERF_BOUNDARY';
export const DXF_LAYER_SETBACKS = '02_DMS_SETBACKS';
export const DXF_LAYER_MASSING = '03_MASSING_ENVELOPE';
export const DXF_LAYER_DISCLAIMER = '04_CONSTRAINTS_DISCLAIMER';

export const DXF_LAYER_TRENCH_CENTERLINE = '01_TRENCH_CENTERLINE';
export const DXF_LAYER_CORRIDOR_RESERVE = '02_CORRIDOR_RESERVE';
export const DXF_LAYER_CONFLICT_MARKERS = '03_WAYLEAVE_CONFLICTS';

export const DXF_STATUTORY_DISCLAIMER = CAD_DXF_STATUTORY_DISCLAIMER;

export const DXF_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary linear corridor alignment derived from City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit or Professional Land Surveyor (PLS) certified plan.';

function sanitizeDxfText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, ' ').trim();
}

function fmtCoord(value: number): string {
  const cleaned = Object.is(value, -0) ? 0 : value;
  return cleaned.toFixed(4);
}

/**
 * Projects WGS84 [lng, lat] to official South African south-oriented
 * Hartebeesthoek94 Lo19 (EPSG:2048) coordinates: [Westing Y, Southing X] in metres.
 */
export function wgs84ToLo19Metric(lng: number, lat: number): [number, number] {
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new Error(`Invalid WGS84 coordinates [${lng}, ${lat}] for Lo19 projection.`);
  }
  const { y, x } = wgs84ToLo19(lng, lat);
  return [y, x];
}

function normalizeClosedRing(rawRing: readonly DxfLngLat[]): [number, number][] {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    throw new CadDxfInputError(
      'Parcel polygon ring must contain at least 3 vertices.',
      'CAD_GEOMETRY_ERROR',
    );
  }
  const ring: [number, number][] = rawRing.map((pt) => {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new CadDxfInputError(
        'Each polygon vertex must be a [longitude, latitude] tuple.',
        'CAD_GEOMETRY_ERROR',
      );
    }
    const [lng, lat] = pt;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new CadDxfInputError(
        `Rejected invalid or Null-Island vertex [${String(lng)}, ${String(lat)}].`,
        'CAD_GEOMETRY_ERROR',
      );
    }
    return [lng, lat];
  });

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  if (ring.length < 4) {
    throw new CadDxfInputError(
      'Closed parcel polygon ring must contain at least 4 coordinates.',
      'CAD_GEOMETRY_ERROR',
    );
  }
  return ring;
}

function projectRing(
  ring: readonly [number, number][],
  mode: DxfCoordinateMode,
  originWgs84: [number, number],
): [number, number][] {
  if (mode === 'utm_34s') {
    return ring.map(([lng, lat]) => wgs84ToUtm(lng, lat, 32734));
  }
  if (mode === 'georeferenced_lo19') {
    return ring.map(([lng, lat]) => {
      const lo = wgs84ToLo19(lng, lat);
      return [lo.y, lo.x];
    });
  }
  const originLo = wgs84ToLo19(originWgs84[0], originWgs84[1]);
  const originEasting = -originLo.y;
  const originNorthing = -originLo.x;
  return ring.map(([lng, lat]) => {
    const lo = wgs84ToLo19(lng, lat);
    return [-lo.y - originEasting, -lo.x - originNorthing];
  });
}

function buildDxfComments(
  mode: DxfCoordinateMode,
  originWgs84: [number, number],
  retrievedAt: string,
): string[] {
  const comments: string[] = [
    '999', 'CapeWise Architect 4-Layer Parcel Envelope DXF (AutoCAD R12 / AC1009)',
    '999', 'UNITS: Metric (metres); $MEASUREMENT=1 (AutoCAD R12 has no $INSUNITS - confirm metres on import)',
  ];
  if (mode === 'georeferenced_lo19') {
    comments.push(
      '999',
      'CRS: EPSG:2048 Hartebeesthoek94 Lo19 South-Oriented (Metres) - X=+Y (Westing), Y=+X (Southing)',
    );
  } else if (mode === 'utm_34s') {
    comments.push(
      '999',
      'CRS: EPSG:32734 WGS84 / UTM zone 34S (Metres, right-handed Easting, Northing)',
    );
  } else {
    const originLo = wgs84ToLo19(originWgs84[0], originWgs84[1]);
    const originEasting = -originLo.y;
    const originNorthing = -originLo.x;
    comments.push(
      '999',
      `CRS: Local Metric Origin [0, 0] (Metres, right-handed Easting=-Y, Northing=-X) shifted from EPSG:2048 Lo19 centroid (${originEasting.toFixed(2)}E, ${originNorthing.toFixed(2)}N)`,
    );
  }
  comments.push('999', `GeneratedAt: ${sanitizeDxfText(retrievedAt)}`);
  return comments;
}

function buildDxfHeader(
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  maxZ: number,
): string[] {
  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1009',
    '9', '$MEASUREMENT', '70', '1',
    '9', '$EXTMIN', '10', fmtCoord(minX), '20', fmtCoord(minY), '30', '0.0000',
    '9', '$EXTMAX', '10', fmtCoord(maxX), '20', fmtCoord(maxY), '30', fmtCoord(maxZ),
    '0', 'ENDSEC',
  ];
}

function buildDxfTables(layers: ReadonlyArray<{ name: string; color: number; lineType?: string }>): string[] {
  const lines = [
    '0', 'SECTION',
    '2', 'TABLES',
    '0', 'TABLE',
    '2', 'LTYPE',
    '70', '2',
    '0', 'LTYPE',
    '2', 'CONTINUOUS',
    '70', '0',
    '3', 'Solid line',
    '72', '65',
    '73', '0',
    '40', '0.0',
    '0', 'LTYPE',
    '2', 'DASHED',
    '70', '0',
    '3', 'Dashed setback line',
    '72', '65',
    '73', '2',
    '40', '1.5',
    '49', '1.0',
    '49', '-0.5',
    '0', 'ENDTAB',
    '0', 'TABLE',
    '2', 'LAYER',
    '70', String(layers.length),
  ];

  for (const layer of layers) {
    lines.push(
      '0', 'LAYER',
      '2', layer.name,
      '70', '0',
      '62', String(layer.color),
      '6', layer.lineType ?? 'CONTINUOUS',
    );
  }
  lines.push('0', 'ENDTAB', '0', 'ENDSEC');
  return lines;
}

function emitClosedPolyline(layer: string, pts: readonly [number, number][], elevation = 0): string[] {
  const open = pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
    ? pts.slice(0, -1)
    : pts;
  const zStr = fmtCoord(elevation);
  const lines = [
    '0', 'POLYLINE',
    '8', layer,
    '66', '1',
    '10', '0.0000',
    '20', '0.0000',
    '30', zStr,
    '70', '1',
  ];
  for (const [x, y] of open) {
    lines.push(
      '0', 'VERTEX',
      '8', layer,
      '10', fmtCoord(x),
      '20', fmtCoord(y),
      '30', zStr,
    );
  }
  lines.push('0', 'SEQEND', '8', layer);
  return lines;
}

function emit3DFaceQuad(
  layer: string,
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
  p4: [number, number, number],
): string[] {
  return [
    '0', '3DFACE',
    '8', layer,
    '10', fmtCoord(p1[0]), '20', fmtCoord(p1[1]), '30', fmtCoord(p1[2]),
    '11', fmtCoord(p2[0]), '21', fmtCoord(p2[1]), '31', fmtCoord(p2[2]),
    '12', fmtCoord(p3[0]), '22', fmtCoord(p3[1]), '32', fmtCoord(p3[2]),
    '13', fmtCoord(p4[0]), '23', fmtCoord(p4[1]), '33', fmtCoord(p4[2]),
  ];
}

function emit3DFaceTriangle(
  layer: string,
  p1: [number, number, number],
  p2: [number, number, number],
  p3: [number, number, number],
): string[] {
  return emit3DFaceQuad(layer, p1, p2, p3, p3);
}

function cross2D(
  o: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pointInTriangle2D(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
): boolean {
  const eps = 1e-10;
  const c1 = cross2D(a, b, p);
  const c2 = cross2D(b, c, p);
  const c3 = cross2D(c, a, p);
  return c1 >= -eps && c2 >= -eps && c3 >= -eps;
}

/**
 * Pure-TS ear-clipping triangulator for simple 2D polygons (convex or concave).
 * Returns triangle index triples into the input vertex array (CCW winding).
 */
function triangulateSimplePolygon(pts: readonly [number, number][]): Array<[number, number, number]> {
  const cleanIndices: number[] = [];
  for (let i = 0; i < pts.length; i += 1) {
    const prevIdx = cleanIndices.length > 0 ? cleanIndices[cleanIndices.length - 1] : -1;
    if (
      prevIdx === -1 ||
      Math.hypot(pts[i][0] - pts[prevIdx][0], pts[i][1] - pts[prevIdx][1]) > 1e-9
    ) {
      cleanIndices.push(i);
    }
  }
  if (
    cleanIndices.length > 1 &&
    Math.hypot(
      pts[cleanIndices[0]][0] - pts[cleanIndices[cleanIndices.length - 1]][0],
      pts[cleanIndices[0]][1] - pts[cleanIndices[cleanIndices.length - 1]][1],
    ) <= 1e-9
  ) {
    cleanIndices.pop();
  }
  if (cleanIndices.length < 3) return [];

  // Compute signed area to normalize winding to CCW
  let signedArea2 = 0;
  for (let i = 0; i < cleanIndices.length; i += 1) {
    const a = pts[cleanIndices[i]];
    const b = pts[cleanIndices[(i + 1) % cleanIndices.length]];
    signedArea2 += a[0] * b[1] - b[0] * a[1];
  }
  const ring = signedArea2 < 0 ? [...cleanIndices].reverse() : [...cleanIndices];

  const triangles: Array<[number, number, number]> = [];
  let guard = ring.length * ring.length + 10;

  while (ring.length > 3 && guard > 0) {
    guard -= 1;
    let earClipped = false;

    for (let i = 0; i < ring.length; i += 1) {
      const prevIdx = ring[(i - 1 + ring.length) % ring.length];
      const currIdx = ring[i];
      const nextIdx = ring[(i + 1) % ring.length];
      const a = pts[prevIdx];
      const b = pts[currIdx];
      const c = pts[nextIdx];

      if (cross2D(a, b, c) <= 1e-10) continue;

      let containsOther = false;
      for (let j = 0; j < ring.length; j += 1) {
        const candidateIdx = ring[j];
        if (candidateIdx === prevIdx || candidateIdx === currIdx || candidateIdx === nextIdx) {
          continue;
        }
        if (pointInTriangle2D(pts[candidateIdx], a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        triangles.push([prevIdx, currIdx, nextIdx]);
        ring.splice(i, 1);
        earClipped = true;
        break;
      }
    }

    if (!earClipped) {
      // Degenerate/collinear fallback: clip first non-zero-area triple
      let clippedFallback = false;
      for (let i = 0; i < ring.length; i += 1) {
        const prevIdx = ring[(i - 1 + ring.length) % ring.length];
        const currIdx = ring[i];
        const nextIdx = ring[(i + 1) % ring.length];
        if (Math.abs(cross2D(pts[prevIdx], pts[currIdx], pts[nextIdx])) > 1e-10) {
          triangles.push([prevIdx, currIdx, nextIdx]);
          ring.splice(i, 1);
          clippedFallback = true;
          break;
        }
      }
      if (!clippedFallback) {
        ring.pop();
      }
    }
  }

  if (ring.length === 3) {
    triangles.push([ring[0], ring[1], ring[2]]);
  }
  return triangles;
}

function emitText(layer: string, x: number, y: number, height: number, text: string): string[] {
  return [
    '0', 'TEXT',
    '8', layer,
    '10', fmtCoord(x),
    '20', fmtCoord(y),
    '30', '0.0000',
    '40', fmtCoord(height),
    '1', sanitizeDxfText(text),
  ];
}

function toSvgPath(
  pts: readonly [number, number][],
  minX: number,
  maxY: number,
  scale: number,
  pad: number,
): string {
  if (pts.length === 0) return '';
  return (
    pts
      .map(([x, y], idx) => {
        const sx = pad + (x - minX) * scale;
        const sy = pad + (maxY - y) * scale;
        return `${idx === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
      })
      .join(' ') + ' Z'
  );
}

export function exportParcelDxfEnvelope(input: DxfEnvelopeInput): DxfExportResult {
  const closedRing = normalizeClosedRing(input.ring);
  const mode: DxfCoordinateMode = input.coordinateMode ?? 'local_metric';
  const includeMassing = input.includeMassing === true;
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();

  const polyFeature = turfPolygon([closedRing]);
  const parcelAreaM2 = Number(turfArea(polyFeature).toFixed(2));
  if (!Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    throw new CadDxfInputError(
      'Parcel polygon must have a positive geodesic area.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const rawZoning = typeof input.zoningCode === 'string' ? input.zoningCode.trim() : '';
  if (!rawZoning) {
    throw new CadDxfInputError(
      'Zoning code is required and cannot be empty.',
      'UNSUPPORTED_ZONING_CODE',
    );
  }
  const dmsParams = resolveExactDmsZoningParams(rawZoning);
  if (!dmsParams) {
    throw new CadDxfInputError(
      `Unrecognized DMS 2015 zoning code "${rawZoning}". Provide a codified CoCT zoning code (e.g. SR1, GR2, GB1, MU1, GI1).`,
      'UNSUPPORTED_ZONING_CODE',
    );
  }
  const zoningCode = dmsParams.code;
  const bulk = calculateStatutoryBulk({ parcelAreaM2, zoningCode });

  const streetSetbackM = Math.max(0, bulk.setbacks.streetMeters);
  const commonBoundarySetbackM = Math.max(0, bulk.setbacks.commonBoundaryMeters);
  const rearSetbackM = Math.max(0, bulk.setbacks.rearMeters);
  const positiveSetbacks = [streetSetbackM, commonBoundarySetbackM, rearSetbackM].filter((v) => v > 0);
  // Boundary-edge classification (street vs common vs rear) is unavailable from raw parcel rings alone,
  // so apply the smallest non-zero statutory setback uniformly and disclose the limitation explicitly.
  const appliedUniformInsetM = positiveSetbacks.length > 0 ? Math.min(...positiveSetbacks) : 0;
  const setbackLimitation =
    `Uniform ${appliedUniformInsetM.toFixed(1)}m inset preview (street ${streetSetbackM}m / common ${commonBoundarySetbackM}m / rear ${rearSetbackM}m); street-frontage vs rear-boundary classification requires SG diagram verification.`;

  const setbackRingsWgs84: [number, number][][] = [];
  let setbackDegenerate = false;
  if (appliedUniformInsetM > 0) {
    const buffered = turfBuffer(polyFeature, -appliedUniformInsetM, { units: 'meters' });
    const geom = buffered?.geometry;
    if (geom?.type === 'Polygon' && geom.coordinates[0]?.length >= 4) {
      setbackRingsWgs84.push(geom.coordinates[0].map((c) => [c[0], c[1]]));
    } else if (geom?.type === 'MultiPolygon') {
      for (const polyCoords of geom.coordinates) {
        if (polyCoords[0]?.length >= 4) {
          setbackRingsWgs84.push(polyCoords[0].map((c) => [c[0], c[1]]));
        }
      }
      if (setbackRingsWgs84.length === 0) setbackDegenerate = true;
    } else {
      setbackDegenerate = true;
    }
  } else {
    setbackRingsWgs84.push(closedRing);
  }

  // Compute centroid origin in WGS84 for local_metric mode
  const open = closedRing.slice(0, -1);
  const originWgs84: [number, number] = [
    open.reduce((acc, pt) => acc + pt[0], 0) / open.length,
    open.reduce((acc, pt) => acc + pt[1], 0) / open.length,
  ];

  const projectedBoundary = projectRing(closedRing, mode, originWgs84);
  const projectedSetbacks = setbackRingsWgs84.map((r) => projectRing(r, mode, originWgs84));

  const xs = projectedBoundary.map((p) => p[0]);
  const ys = projectedBoundary.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 1);

  const buildableAreaM2 = Number(
    setbackRingsWgs84
      .reduce((acc, r) => acc + turfArea(turfPolygon([r])), 0)
      .toFixed(2),
  );
  const maxHeightM =
    typeof input.proposedHeightM === 'number' && Number.isFinite(input.proposedHeightM) && input.proposedHeightM > 0
      ? input.proposedHeightM
      : bulk.maxPermissibleHeightMeters;

  const layerDefs: Array<{ name: string; color: number; lineType?: string }> = [
    { name: DXF_LAYER_BOUNDARY, color: 5 }, // Blue
    { name: DXF_LAYER_SETBACKS, color: 3, lineType: 'DASHED' }, // Green dashed
  ];
  if (includeMassing) {
    layerDefs.push({ name: DXF_LAYER_MASSING, color: 4 }); // Cyan 3D massing
  }
  layerDefs.push({ name: DXF_LAYER_DISCLAIMER, color: 7 }); // White/black text

  const entities: string[] = [];
  entities.push(...emitClosedPolyline(DXF_LAYER_BOUNDARY, projectedBoundary, 0));

  for (const setbackRing of projectedSetbacks) {
    entities.push(...emitClosedPolyline(DXF_LAYER_SETBACKS, setbackRing, 0));
    if (includeMassing && setbackRing.length >= 4) {
      const ringPts = setbackRing.slice(0, -1);
      for (let i = 0; i < ringPts.length; i += 1) {
        const a = ringPts[i];
        const b = ringPts[(i + 1) % ringPts.length];
        entities.push(
          ...emit3DFaceQuad(
            DXF_LAYER_MASSING,
            [a[0], a[1], 0],
            [b[0], b[1], 0],
            [b[0], b[1], maxHeightM],
            [a[0], a[1], maxHeightM],
          ),
        );
      }
      const capTriangles = triangulateSimplePolygon(ringPts);
      for (const [ia, ib, ic] of capTriangles) {
        const pa = ringPts[ia];
        const pb = ringPts[ib];
        const pc = ringPts[ic];
        // Floor cap (z = 0, downward normal)
        entities.push(
          ...emit3DFaceTriangle(
            DXF_LAYER_MASSING,
            [pa[0], pa[1], 0],
            [pc[0], pc[1], 0],
            [pb[0], pb[1], 0],
          ),
        );
        // Roof cap (z = maxHeightM, upward normal)
        entities.push(
          ...emit3DFaceTriangle(
            DXF_LAYER_MASSING,
            [pa[0], pa[1], maxHeightM],
            [pb[0], pb[1], maxHeightM],
            [pc[0], pc[1], maxHeightM],
          ),
        );
      }
      entities.push(...emitClosedPolyline(DXF_LAYER_MASSING, setbackRing, maxHeightM));
    }
  }

  const textHeight = Math.max(0.6, span * 0.032);
  const labelY = minY - textHeight * 2.2;
  const erfLabel = input.erfNumber ? `ERF ${input.erfNumber}` : 'ERF UNSPECIFIED';
  const sgLabel = input.sg26Code ? ` | SG26 ${input.sg26Code}` : '';
  const suburbLabel = input.suburb ? ` | ${input.suburb}` : '';
  const crsLabel =
    mode === 'utm_34s'
      ? 'EPSG:32734 (UTM 34S, m)'
      : mode === 'georeferenced_lo19'
        ? 'EPSG:2048 (Lo19 South-Oriented: +Y Westing, +X Southing, m)'
        : 'Local Metric (m, right-handed centroid origin)';

  entities.push(
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY,
      textHeight,
      `${erfLabel}${sgLabel}${suburbLabel} | ${zoningCode} | Max H ${maxHeightM.toFixed(1)}m | Area ${parcelAreaM2.toFixed(1)}m2`,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 1.6,
      textHeight * 0.85,
      `Units: Metric (m) | CRS: ${crsLabel} | Generated: ${retrievedAt.slice(0, 10)}`,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 3.1,
      textHeight * 0.72,
      setbackLimitation,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 4.5,
      textHeight * 0.78,
      DXF_STATUTORY_DISCLAIMER,
    ),
  );

  const extMaxZ = includeMassing ? maxHeightM : 0;
  const dxfLines = [
    ...buildDxfComments(mode, originWgs84, retrievedAt),
    ...buildDxfHeader(minX, labelY - textHeight * 6.0, maxX, maxY, extMaxZ),
    ...buildDxfTables(layerDefs),
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ];

  // Build normalized 240x160 SVG preview paths in upright right-handed metres
  // so schematic previews remain north-up even when DXF output uses south-oriented EPSG:2048.
  const svgBoundaryPts =
    mode === 'local_metric'
      ? projectedBoundary
      : projectRing(closedRing, 'local_metric', originWgs84);
  const svgSetbackPts =
    mode === 'local_metric'
      ? projectedSetbacks
      : setbackRingsWgs84.map((r) => projectRing(r, 'local_metric', originWgs84));
  const svgXs = svgBoundaryPts.map((p) => p[0]);
  const svgYs = svgBoundaryPts.map((p) => p[1]);
  const svgMinX = Math.min(...svgXs);
  const svgMaxX = Math.max(...svgXs);
  const svgMinY = Math.min(...svgYs);
  const svgMaxY = Math.max(...svgYs);

  const width = 240;
  const height = 160;
  const pad = 16;
  const dx = Math.max(svgMaxX - svgMinX, 0.01);
  const dy = Math.max(svgMaxY - svgMinY, 0.01);
  const scale = Math.min((width - pad * 2) / dx, (height - pad * 2) / dy);
  const offsetX = pad + (width - pad * 2 - dx * scale) / 2;
  const offsetY = pad + (height - pad * 2 - dy * scale) / 2;

  const boundarySvg = toSvgPath(svgBoundaryPts, svgMinX, svgMaxY, scale, 0)
    .replace(/([ML])(-?[\d.]+),(-?[\d.]+)/g, (_m, cmd: string, sx: string, sy: string) => {
      return `${cmd}${(Number(sx) + offsetX).toFixed(1)},${(Number(sy) + offsetY).toFixed(1)}`;
    });
  const setbackSvg = svgSetbackPts.length > 0
    ? svgSetbackPts
        .map((r) =>
          toSvgPath(r, svgMinX, svgMaxY, scale, 0).replace(
            /([ML])(-?[\d.]+),(-?[\d.]+)/g,
            (_m, cmd: string, sx: string, sy: string) => {
              return `${cmd}${(Number(sx) + offsetX).toFixed(1)},${(Number(sy) + offsetY).toFixed(1)}`;
            },
          ),
        )
        .join(' ')
    : null;

  return {
    dxf: `${dxfLines.join('\r\n')}\r\n`,
    summary: {
      erfNumber: input.erfNumber ?? null,
      sg26Code: input.sg26Code ?? null,
      suburb: input.suburb ?? null,
      zoningCode,
      coordinateMode: mode,
      epsg: mode === 'utm_34s' ? 32734 : mode === 'georeferenced_lo19' ? 2048 : null,
      units: 'meters',
      dxfVersion: 'AC1009',
      measurement: 1,
      parcelAreaM2,
      buildableAreaM2,
      maxHeightM,
      streetSetbackM,
      commonBoundarySetbackM,
      rearSetbackM,
      appliedUniformInsetM,
      setbackMethod: 'uniform-conservative-fallback',
      setbackLimitation,
      setbackDegenerate,
      layers: layerDefs.map((l) => l.name),
      includeMassing,
      disclaimer: DXF_STATUTORY_DISCLAIMER,
      retrievedAt,
    },
    previewSvgPaths: {
      boundary: boundarySvg,
      setback: setbackSvg,
      viewBox: `0 0 ${width} ${height}`,
    },
  };
}

export interface DxfCorridorConflictMarkerInput {
  layer: string;
  label: string;
  coordinates: DxfLngLat;
  distanceMeters?: number | null;
}

export interface DxfCorridorInput {
  coordinates: readonly DxfLngLat[];
  halfWidthMeters: number;
  corridorName?: string | null;
  coordinateMode?: DxfCoordinateMode;
  homesPassedCount?: number | null;
  homesPassedPerKm?: number | null;
  conflicts?: readonly DxfCorridorConflictMarkerInput[];
  retrievedAt?: string;
}

export interface DxfCorridorSummary {
  corridorName: string;
  coordinateMode: DxfCoordinateMode;
  epsg: number | null;
  units: 'meters';
  dxfVersion: 'AC1009';
  measurement: 1;
  trenchLengthMeters: number;
  trenchLengthKm: number;
  halfWidthMeters: number;
  vertexCount: number;
  conflictMarkerCount: number;
  homesPassedCount: number | null;
  homesPassedPerKm: number | null;
  layers: string[];
  disclaimer: string;
  retrievedAt: string;
}

export interface DxfCorridorExportResult {
  dxf: string;
  summary: DxfCorridorSummary;
  previewSvgPaths: {
    centerline: string;
    corridorReserve: string;
    viewBox: string;
  };
}

function normalizeOpenLineString(rawCoords: readonly DxfLngLat[]): [number, number][] {
  if (!Array.isArray(rawCoords) || rawCoords.length < 2) {
    throw new CadDxfInputError(
      'Corridor trench polyline must contain at least 2 [longitude, latitude] vertices.',
      'CAD_GEOMETRY_ERROR',
    );
  }
  return rawCoords.map((pt, idx) => {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new CadDxfInputError(
        `Corridor vertex #${idx + 1} must be a [longitude, latitude] tuple.`,
        'CAD_GEOMETRY_ERROR',
      );
    }
    const [lng, lat] = pt;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new CadDxfInputError(
        `Rejected invalid or Null-Island corridor vertex #${idx + 1} [${String(lng)}, ${String(lat)}].`,
        'CAD_GEOMETRY_ERROR',
      );
    }
    return [lng, lat];
  });
}

function emitOpenPolyline(layer: string, pts: readonly [number, number][], elevation = 0): string[] {
  const zStr = fmtCoord(elevation);
  const lines = [
    '0', 'POLYLINE',
    '8', layer,
    '66', '1',
    '10', '0.0000',
    '20', '0.0000',
    '30', zStr,
    '70', '0',
  ];
  for (const [x, y] of pts) {
    lines.push(
      '0', 'VERTEX',
      '8', layer,
      '10', fmtCoord(x),
      '20', fmtCoord(y),
      '30', zStr,
    );
  }
  lines.push('0', 'SEQEND', '8', layer);
  return lines;
}

function emitCircle(layer: string, x: number, y: number, radius: number): string[] {
  return [
    '0', 'CIRCLE',
    '8', layer,
    '10', fmtCoord(x),
    '20', fmtCoord(y),
    '30', '0.0000',
    '40', fmtCoord(radius),
  ];
}

function toOpenSvgPath(
  pts: readonly [number, number][],
  minX: number,
  maxY: number,
  scale: number,
  offsetX: number,
  offsetY: number,
): string {
  if (pts.length === 0) return '';
  return pts
    .map(([x, y], idx) => {
      const sx = offsetX + (x - minX) * scale;
      const sy = offsetY + (maxY - y) * scale;
      return `${idx === 0 ? 'M' : 'L'}${sx.toFixed(1)},${sy.toFixed(1)}`;
    })
    .join(' ');
}

/**
 * Exports a linear trench corridor alignment to AutoCAD R12 (AC1009) ASCII DXF with:
 * - 01_TRENCH_CENTERLINE: open POLYLINE (70=0)
 * - 02_CORRIDOR_RESERVE: closed dashed POLYLINE buffer boundary (70=1)
 * - 03_WAYLEAVE_CONFLICTS: conflict marker circles + TEXT callouts
 * - 04_CONSTRAINTS_DISCLAIMER: advisory wayleave disclaimer (never PLS or WMS permit)
 */
export function exportCorridorDxfAlignment(input: DxfCorridorInput): DxfCorridorExportResult {
  const lineCoords = normalizeOpenLineString(input.coordinates);
  if (
    typeof input.halfWidthMeters !== 'number' ||
    !Number.isFinite(input.halfWidthMeters) ||
    input.halfWidthMeters <= 0 ||
    input.halfWidthMeters > 5_000
  ) {
    throw new CadDxfInputError(
      'Corridor halfWidthMeters must be a positive finite number up to 5000m.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const mode: DxfCoordinateMode = input.coordinateMode ?? 'local_metric';
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();
  const corridorName = (input.corridorName ?? '').trim() || 'Proposed Trench Corridor';

  const lineFeature = turfLineString(lineCoords);
  const trenchLengthKmRaw = turfLength(lineFeature, { units: 'kilometers' });
  const trenchLengthMeters = Number((trenchLengthKmRaw * 1000).toFixed(2));
  const trenchLengthKm = Number(trenchLengthKmRaw.toFixed(4));
  if (!Number.isFinite(trenchLengthMeters) || trenchLengthMeters <= 0) {
    throw new CadDxfInputError(
      'Corridor trench polyline must have a positive geodesic length.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const buffered = turfBuffer(lineFeature, input.halfWidthMeters, { units: 'meters' });
  const reserveRingsWgs84: [number, number][][] = [];
  const geom = buffered?.geometry;
  if (geom?.type === 'Polygon' && geom.coordinates[0]?.length >= 4) {
    reserveRingsWgs84.push(geom.coordinates[0].map((c) => [c[0], c[1]]));
  } else if (geom?.type === 'MultiPolygon') {
    for (const polyCoords of geom.coordinates) {
      if (polyCoords[0]?.length >= 4) {
        reserveRingsWgs84.push(polyCoords[0].map((c) => [c[0], c[1]]));
      }
    }
  }
  if (reserveRingsWgs84.length === 0) {
    throw new CadDxfInputError(
      'Unable to compute corridor reserve polygon for DXF export.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const validConflictMarkers: Array<{
    layer: string;
    label: string;
    coordinates: [number, number];
    distanceMeters: number | null;
  }> = [];
  for (const marker of input.conflicts ?? []) {
    if (!Array.isArray(marker.coordinates) || marker.coordinates.length < 2) {
      throw new CadDxfInputError(
        'Each conflict marker must provide a [longitude, latitude] tuple.',
        'CAD_GEOMETRY_ERROR',
      );
    }
    const [lng, lat] = marker.coordinates;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new CadDxfInputError(
        `Rejected invalid or Null-Island conflict marker coordinate [${String(lng)}, ${String(lat)}].`,
        'CAD_GEOMETRY_ERROR',
      );
    }
    validConflictMarkers.push({
      layer: marker.layer,
      label: marker.label,
      coordinates: [lng, lat],
      distanceMeters:
        typeof marker.distanceMeters === 'number' && Number.isFinite(marker.distanceMeters)
          ? marker.distanceMeters
          : null,
    });
  }

  const originWgs84: [number, number] = [
    lineCoords.reduce((acc, pt) => acc + pt[0], 0) / lineCoords.length,
    lineCoords.reduce((acc, pt) => acc + pt[1], 0) / lineCoords.length,
  ];

  const projectedLine = projectRing(lineCoords, mode, originWgs84);
  const projectedReserves = reserveRingsWgs84.map((r) => projectRing(r, mode, originWgs84));
  const projectedMarkers = validConflictMarkers.map((m) => {
    const [projected] = projectRing([m.coordinates], mode, originWgs84);
    return { ...m, projected };
  });

  const allPts: [number, number][] = [
    ...projectedLine,
    ...projectedReserves.flat(),
    ...projectedMarkers.map((m) => m.projected),
  ];
  const xs = allPts.map((p) => p[0]);
  const ys = allPts.map((p) => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  const span = Math.max(maxX - minX, maxY - minY, 1);

  const layerDefs: Array<{ name: string; color: number; lineType?: string }> = [
    { name: DXF_LAYER_TRENCH_CENTERLINE, color: 5 }, // Blue solid centerline
    { name: DXF_LAYER_CORRIDOR_RESERVE, color: 3, lineType: 'DASHED' }, // Green dashed reserve
    { name: DXF_LAYER_CONFLICT_MARKERS, color: 1 }, // Red conflict callouts
    { name: DXF_LAYER_DISCLAIMER, color: 7 }, // White/black advisory text
  ];

  const entities: string[] = [];
  entities.push(...emitOpenPolyline(DXF_LAYER_TRENCH_CENTERLINE, projectedLine, 0));
  for (const reserveRing of projectedReserves) {
    entities.push(...emitClosedPolyline(DXF_LAYER_CORRIDOR_RESERVE, reserveRing, 0));
  }

  const textHeight = Math.max(0.8, span * 0.025);
  const markerRadius = Math.max(1.5, Math.min(input.halfWidthMeters * 0.35, span * 0.015));
  for (const marker of projectedMarkers) {
    const [mx, my] = marker.projected;
    const distTag =
      marker.distanceMeters !== null ? ` (${Math.round(marker.distanceMeters)}m)` : '';
    entities.push(
      ...emitCircle(DXF_LAYER_CONFLICT_MARKERS, mx, my, markerRadius),
      ...emitText(
        DXF_LAYER_CONFLICT_MARKERS,
        mx + markerRadius * 1.4,
        my + markerRadius * 0.5,
        textHeight * 0.72,
        `CONFLICT [${marker.layer}]: ${marker.label}${distTag}`,
      ),
    );
  }

  const labelY = minY - textHeight * 2.4;
  const crsLabel =
    mode === 'utm_34s'
      ? 'EPSG:32734 (UTM 34S, m)'
      : mode === 'georeferenced_lo19'
        ? 'EPSG:2048 (Lo19 South-Oriented: +Y Westing, +X Southing, m)'
        : 'Local Metric (m, alignment origin)';
  const densityLabel =
    typeof input.homesPassedCount === 'number' && Number.isFinite(input.homesPassedCount)
      ? ` | Homes Passed: ${input.homesPassedCount}` +
        (typeof input.homesPassedPerKm === 'number' && Number.isFinite(input.homesPassedPerKm)
          ? ` (${input.homesPassedPerKm.toFixed(1)}/km)`
          : '')
      : '';

  entities.push(
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY,
      textHeight,
      `CORRIDOR: ${corridorName} | Length ${trenchLengthMeters.toFixed(1)}m (${trenchLengthKm.toFixed(3)} km) | Half-Width ${input.halfWidthMeters.toFixed(1)}m${densityLabel}`,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 1.6,
      textHeight * 0.82,
      `CRS: ${crsLabel} | Conflicts Flagged: ${projectedMarkers.length} | Generated: ${retrievedAt.slice(0, 10)}`,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 3.2,
      textHeight * 0.75,
      DXF_WAYLEAVE_DISCLAIMER,
    ),
  );

  const dxfLines = [
    ...buildDxfComments(mode, originWgs84, retrievedAt),
    ...buildDxfHeader(minX, labelY - textHeight * 5.0, maxX, maxY, 0),
    ...buildDxfTables(layerDefs),
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ];

  // Build normalized 240x160 SVG preview paths
  const width = 240;
  const height = 160;
  const pad = 16;
  const dx = Math.max(maxX - minX, 0.01);
  const dy = Math.max(maxY - minY, 0.01);
  const scale = Math.min((width - pad * 2) / dx, (height - pad * 2) / dy);
  const offsetX = pad + (width - pad * 2 - dx * scale) / 2;
  const offsetY = pad + (height - pad * 2 - dy * scale) / 2;

  const centerlineSvg = toOpenSvgPath(projectedLine, minX, maxY, scale, offsetX, offsetY);
  const reserveSvg = projectedReserves
    .map((r) =>
      toSvgPath(r, minX, maxY, scale, 0).replace(
        /([ML])(-?[\d.]+),(-?[\d.]+)/g,
        (_m, cmd: string, sx: string, sy: string) =>
          `${cmd}${(Number(sx) + offsetX).toFixed(1)},${(Number(sy) + offsetY).toFixed(1)}`,
      ),
    )
    .join(' ');

  return {
    dxf: `${dxfLines.join('\r\n')}\r\n`,
    summary: {
      corridorName,
      coordinateMode: mode,
      epsg: mode === 'utm_34s' ? 32734 : mode === 'georeferenced_lo19' ? 2048 : null,
      units: 'meters',
      dxfVersion: 'AC1009',
      measurement: 1,
      trenchLengthMeters,
      trenchLengthKm,
      halfWidthMeters: input.halfWidthMeters,
      vertexCount: lineCoords.length,
      conflictMarkerCount: projectedMarkers.length,
      homesPassedCount: input.homesPassedCount ?? null,
      homesPassedPerKm: input.homesPassedPerKm ?? null,
      layers: layerDefs.map((l) => l.name),
      disclaimer: DXF_WAYLEAVE_DISCLAIMER,
      retrievedAt,
    },
    previewSvgPaths: {
      centerline: centerlineSvg,
      corridorReserve: reserveSvg,
      viewBox: `0 0 ${width} ${height}`,
    },
  };
}
