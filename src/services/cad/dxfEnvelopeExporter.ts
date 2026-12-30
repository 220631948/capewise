/**
 * ============================================================
 * FILE: src/services/cad/dxfEnvelopeExporter.ts
 * PURPOSE:
 *   Pure-TypeScript 4-layer AutoCAD R2000 ASCII DXF exporter for single-erf
 *   boundary, DMS 2015 setback envelope, optional 3D massing extrusion, and
 *   statutory PPA §41 non-PLS advisory disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] polygon rings and reject Null
 *     Island [0, 0] or non-finite/out-of-bounds vertices.
 *   - Project vertices to local metric metres ($INSUNITS=6), Hartebeesthoek94
 *     Lo19 (EPSG:2048), or WGS84 UTM 34S (EPSG:32734).
 *   - Derive inward DMS 2015 setback footprint via modular @turf/buffer using
 *     CapeWise's DMS 2015 schedule parameters (never redistributing restricted
 *     CoCT zoning_dms geometry).
 *   - Emit 2D preview DXF (3 layers: boundary, setbacks, disclaimer) or full
 *     4-layer 3D massing DXF (adds 03_MASSING_ENVELOPE 3DFACE extrusion).
 *
 * ARCHITECTURE ROLE:
 *   Pure leaf spatial/CAD serializer shared by src/server/routes/cadDxfRoutes.ts
 *   and unit tests. Zero native CAD binaries or server-only imports.
 *
 * KEY ELEMENTS:
 *   - exportParcelDxfEnvelope(input): DxfExportResult
 *   - DxfCoordinateMode: 'local_metric' | 'georeferenced_lo19' | 'utm_34s'
 *   - buildPreviewSvgPaths(): normalized 2D SVG schematic paths
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/buffer, @turf/helpers (modular, never barrel)
 *   - ../ZoningEnvelopeMassingService (getDmsZoningParams, calculateStatutoryBulk)
 *   - ../earthObservation/utmProjection (wgs84ToUtm)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: validated EPSG:4326 polygon ring + zoningCode + options
 *   Output: ASCII DXF string + summary metrics + 2D SVG schematic paths
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
 *
 * AI AGENT NOTES:
 *   - Interchange boundary is strictly EPSG:4326 [longitude, latitude].
 *   - Never redistribute CoCT ODP_SPLIT_5/0 zoning_dms polygons inside DXF.
 *   - Keep PPA §41 / non-Professional Land Surveyor disclaimer on layer
 *     04_CONSTRAINTS_DISCLAIMER in every exported file.
 * ============================================================
 */

import turfArea from '@turf/area';
import turfBuffer from '@turf/buffer';
import { lineString as turfLineString, polygon as turfPolygon } from '@turf/helpers';
import turfLength from '@turf/length';
import {
  calculateStatutoryBulk,
  getDmsZoningParams,
} from '../ZoningEnvelopeMassingService.ts';
import { wgs84ToUtm } from '../earthObservation/utmProjection.ts';
import {
  isValidLngLat,
  NULL_ISLAND_EPSILON_1E4,
} from '../../utils/coordinateGuards.ts';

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
  insunits: 6;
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

export const DXF_STATUTORY_DISCLAIMER =
  'ADVISORY ONLY (Planning Profession Act Section 41): Derived from Cape Town open cadastral boundary and DMS 2015 schedule parameters. Not surveyed or certified by a Professional Land Surveyor (PLS).';

export const DXF_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary linear corridor alignment derived from City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit or Professional Land Surveyor (PLS) certified plan.';

// WGS84 ellipsoid constants for Lo19 (EPSG:2048, central meridian 19°E, south-facing SA convention -> standard easting/northing in metres)
const WGS84_A = 6_378_137.0;
const WGS84_F = 1 / 298.257_223_563;
const WGS84_E2 = 2 * WGS84_F - WGS84_F * WGS84_F;
const WGS84_EP2 = WGS84_E2 / (1 - WGS84_E2);

function sanitizeDxfText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, ' ').trim();
}

function fmtCoord(value: number): string {
  const cleaned = Object.is(value, -0) ? 0 : value;
  return cleaned.toFixed(4);
}

/**
 * Forward Transverse Mercator projection to Lo19 metric coordinates centered on 19°E.
 * Emits standard right-handed Cartesian metres (easting positive east, northing positive north).
 */
export function wgs84ToLo19Metric(lng: number, lat: number): [number, number] {
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new Error(`Invalid WGS84 coordinates [${lng}, ${lat}] for Lo19 projection.`);
  }
  const lon0Deg = 19.0;
  const phi = (lat * Math.PI) / 180;
  const lam = ((lng - lon0Deg) * Math.PI) / 180;
  const sinPhi = Math.sin(phi);
  const cosPhi = Math.cos(phi);
  const tanPhi = Math.tan(phi);
  const N = WGS84_A / Math.sqrt(1 - WGS84_E2 * sinPhi * sinPhi);
  const T = tanPhi * tanPhi;
  const C = WGS84_EP2 * cosPhi * cosPhi;
  const A = cosPhi * lam;
  const e4 = WGS84_E2 * WGS84_E2;
  const e6 = e4 * WGS84_E2;
  const M =
    WGS84_A *
    ((1 - WGS84_E2 / 4 - (3 * e4) / 64 - (5 * e6) / 256) * phi -
      ((3 * WGS84_E2) / 8 + (3 * e4) / 32 + (45 * e6) / 1024) * Math.sin(2 * phi) +
      ((15 * e4) / 256 + (45 * e6) / 1024) * Math.sin(4 * phi) -
      ((35 * e6) / 3072) * Math.sin(6 * phi));

  const easting =
    N *
    (A +
      ((1 - T + C) * Math.pow(A, 3)) / 6 +
      ((5 - 18 * T + T * T + 72 * C - 58 * WGS84_EP2) * Math.pow(A, 5)) / 120);
  const northing =
    M +
    N *
      tanPhi *
      (Math.pow(A, 2) / 2 +
        ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
        ((61 - 58 * T + T * T + 600 * C - 330 * WGS84_EP2) * Math.pow(A, 6)) / 720);

  return [easting, northing];
}

function normalizeClosedRing(rawRing: readonly DxfLngLat[]): [number, number][] {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    throw new Error('Parcel polygon ring must contain at least 3 vertices.');
  }
  const ring: [number, number][] = rawRing.map((pt) => {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new Error('Each polygon vertex must be a [longitude, latitude] tuple.');
    }
    const [lng, lat] = pt;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new Error(`Rejected invalid or Null-Island vertex [${String(lng)}, ${String(lat)}].`);
    }
    return [lng, lat];
  });

  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first[0] !== last[0] || first[1] !== last[1]) {
    ring.push([first[0], first[1]]);
  }
  if (ring.length < 4) {
    throw new Error('Closed parcel polygon ring must contain at least 4 coordinates.');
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
    return ring.map(([lng, lat]) => wgs84ToLo19Metric(lng, lat));
  }
  const [originX, originY] = wgs84ToLo19Metric(originWgs84[0], originWgs84[1]);
  return ring.map(([lng, lat]) => {
    const [x, y] = wgs84ToLo19Metric(lng, lat);
    return [x - originX, y - originY];
  });
}

function buildDxfHeader(insunits: number, minX: number, minY: number, maxX: number, maxY: number): string[] {
  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$INSUNITS', '70', String(insunits),
    '9', '$EXTMIN', '10', fmtCoord(minX), '20', fmtCoord(minY), '30', '0.0000',
    '9', '$EXTMAX', '10', fmtCoord(maxX), '20', fmtCoord(maxY), '30', '0.0000',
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

function emitClosedLwPolyline(layer: string, pts: readonly [number, number][], elevation = 0): string[] {
  const open = pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
    ? pts.slice(0, -1)
    : pts;
  const lines = [
    '0', 'LWPOLYLINE',
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbPolyline',
    '90', String(open.length),
    '70', '1',
    '38', fmtCoord(elevation),
  ];
  for (const [x, y] of open) {
    lines.push('10', fmtCoord(x), '20', fmtCoord(y));
  }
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
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbFace',
    '10', fmtCoord(p1[0]), '20', fmtCoord(p1[1]), '30', fmtCoord(p1[2]),
    '11', fmtCoord(p2[0]), '21', fmtCoord(p2[1]), '31', fmtCoord(p2[2]),
    '12', fmtCoord(p3[0]), '22', fmtCoord(p3[1]), '32', fmtCoord(p3[2]),
    '13', fmtCoord(p4[0]), '23', fmtCoord(p4[1]), '33', fmtCoord(p4[2]),
  ];
}

function emitText(layer: string, x: number, y: number, height: number, text: string): string[] {
  return [
    '0', 'TEXT',
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbText',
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
    throw new Error('Parcel polygon must have a positive geodesic area.');
  }

  const zoningCode = input.zoningCode.trim().toUpperCase() || 'SR1';
  const dmsParams = getDmsZoningParams(zoningCode);
  const bulk = calculateStatutoryBulk({ parcelAreaM2, zoningCode });

  const streetSetbackM = Math.max(0, dmsParams.setbacks.streetMeters);
  const commonBoundarySetbackM = Math.max(0, dmsParams.setbacks.commonBoundaryMeters);
  const rearSetbackM = Math.max(0, dmsParams.setbacks.rearMeters);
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
  entities.push(...emitClosedLwPolyline(DXF_LAYER_BOUNDARY, projectedBoundary, 0));

  for (const setbackRing of projectedSetbacks) {
    entities.push(...emitClosedLwPolyline(DXF_LAYER_SETBACKS, setbackRing, 0));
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
      entities.push(...emitClosedLwPolyline(DXF_LAYER_MASSING, setbackRing, maxHeightM));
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
        ? 'EPSG:2048 (Lo19 Cape Town, m)'
        : 'Local Metric (m, centroid origin)';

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
      `CRS: ${crsLabel} | Generated: ${retrievedAt.slice(0, 10)}`,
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

  const dxfLines = [
    ...buildDxfHeader(6, minX, labelY - textHeight * 6.0, maxX, maxY),
    ...buildDxfTables(layerDefs),
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    '0', 'EOF',
  ];

  // Build normalized 240x160 SVG preview paths for client UI card
  const width = 240;
  const height = 160;
  const pad = 16;
  const dx = Math.max(maxX - minX, 0.01);
  const dy = Math.max(maxY - minY, 0.01);
  const scale = Math.min((width - pad * 2) / dx, (height - pad * 2) / dy);
  const offsetX = pad + (width - pad * 2 - dx * scale) / 2;
  const offsetY = pad + (height - pad * 2 - dy * scale) / 2;

  const boundarySvg = toSvgPath(projectedBoundary, minX, maxY, scale, 0)
    .replace(/([ML])(-?[\d.]+),(-?[\d.]+)/g, (_m, cmd: string, sx: string, sy: string) => {
      return `${cmd}${(Number(sx) + offsetX).toFixed(1)},${(Number(sy) + offsetY).toFixed(1)}`;
    });
  const setbackSvg = projectedSetbacks.length > 0
    ? projectedSetbacks
        .map((r) =>
          toSvgPath(r, minX, maxY, scale, 0).replace(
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
      insunits: 6,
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
  insunits: 6;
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
    throw new Error('Corridor trench polyline must contain at least 2 [longitude, latitude] vertices.');
  }
  return rawCoords.map((pt, idx) => {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new Error(`Corridor vertex #${idx + 1} must be a [longitude, latitude] tuple.`);
    }
    const [lng, lat] = pt;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new Error(
        `Rejected invalid or Null-Island corridor vertex #${idx + 1} [${String(lng)}, ${String(lat)}].`,
      );
    }
    return [lng, lat];
  });
}

function emitOpenLwPolyline(layer: string, pts: readonly [number, number][], elevation = 0): string[] {
  const lines = [
    '0', 'LWPOLYLINE',
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbPolyline',
    '90', String(pts.length),
    '70', '0',
    '38', fmtCoord(elevation),
  ];
  for (const [x, y] of pts) {
    lines.push('10', fmtCoord(x), '20', fmtCoord(y));
  }
  return lines;
}

function emitCircle(layer: string, x: number, y: number, radius: number): string[] {
  return [
    '0', 'CIRCLE',
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbCircle',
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
 * Exports a linear trench corridor alignment to AutoCAD R2000 ASCII DXF with:
 * - 01_TRENCH_CENTERLINE: open LWPOLYLINE (70=0)
 * - 02_CORRIDOR_RESERVE: closed dashed LWPOLYLINE buffer boundary (70=1)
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
    throw new Error('Corridor halfWidthMeters must be a positive finite number up to 5000m.');
  }

  const mode: DxfCoordinateMode = input.coordinateMode ?? 'local_metric';
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();
  const corridorName = (input.corridorName ?? '').trim() || 'Proposed Trench Corridor';

  const lineFeature = turfLineString(lineCoords);
  const trenchLengthKmRaw = turfLength(lineFeature, { units: 'kilometers' });
  const trenchLengthMeters = Number((trenchLengthKmRaw * 1000).toFixed(2));
  const trenchLengthKm = Number(trenchLengthKmRaw.toFixed(4));
  if (!Number.isFinite(trenchLengthMeters) || trenchLengthMeters <= 0) {
    throw new Error('Corridor trench polyline must have a positive geodesic length.');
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
    throw new Error('Unable to compute corridor reserve polygon for DXF export.');
  }

  const validConflictMarkers: Array<{
    layer: string;
    label: string;
    coordinates: [number, number];
    distanceMeters: number | null;
  }> = [];
  for (const marker of input.conflicts ?? []) {
    if (!Array.isArray(marker.coordinates) || marker.coordinates.length < 2) {
      throw new Error('Each conflict marker must provide a [longitude, latitude] tuple.');
    }
    const [lng, lat] = marker.coordinates;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new Error(
        `Rejected invalid or Null-Island conflict marker coordinate [${String(lng)}, ${String(lat)}].`,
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
  entities.push(...emitOpenLwPolyline(DXF_LAYER_TRENCH_CENTERLINE, projectedLine, 0));
  for (const reserveRing of projectedReserves) {
    entities.push(...emitClosedLwPolyline(DXF_LAYER_CORRIDOR_RESERVE, reserveRing, 0));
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
        ? 'EPSG:2048 (Lo19 Cape Town, m)'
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
    ...buildDxfHeader(6, minX, labelY - textHeight * 5.0, maxX, maxY),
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
      insunits: 6,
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
