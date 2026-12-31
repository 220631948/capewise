/**
 * ============================================================
 * FILE: src/services/cad/dxfEnvelopeExporter.ts
 * PURPOSE:
 *   Pure-TypeScript 4-layer AutoCAD R2000 ASCII DXF exporter for single-erf
 *   boundary, DMS 2015 setback envelope, optional 3D massing extrusion, and
 *   canonical non-PLS statutory advisory disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] polygon rings and reject Null
 *     Island [0, 0] or non-finite/out-of-bounds vertices.
 *   - Validate zoningCode strictly via findExactDmsZoningParams (fail closed).
 *   - Project vertices to local metric metres ($INSUNITS=6), south-oriented
 *     Hartebeesthoek94 Lo19 (EPSG:2048) via coordinateTransformService.wgs84ToLo19,
 *     or WGS84 UTM 34S (EPSG:32734).
 *   - Derive inward DMS 2015 setback footprint via modular @turf/buffer using
 *     area-resolved calculateStatutoryBulk setbacks (never redistributing
 *     restricted CoCT zoning_dms geometry).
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
 *   - ../ZoningEnvelopeMassingService (findExactDmsZoningParams, calculateStatutoryBulk)
 *   - ../coordinateTransformService (wgs84ToLo19)
 *   - ../dossierStatutoryConstants (CAD_DXF_STATUTORY_DISCLAIMER)
 *   - ../earthObservation/utmProjection (wgs84ToUtm)
 *   - ../../utils/coordinateGuards (isValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *
 * DATA FLOW:
 *   Input: validated EPSG:4326 polygon ring + zoningCode + options
 *   Output: ASCII DXF string + summary metrics + 2D SVG schematic paths
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Unified Lo19 EPSG:2048 projection on wgs84ToLo19 (+Westing Y,
 *     +Southing X), switched setbacks to area-resolved bulk.setbacks, enforced
 *     fail-closed findExactDmsZoningParams validation, and imported canonical
 *     CAD_DXF_STATUTORY_DISCLAIMER.
 *   - 2026-12-30: Initial authoring for Beyond Limits v4 Pillar 2A.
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
import { polygon as turfPolygon } from '@turf/helpers';
import {
  calculateStatutoryBulk,
  findExactDmsZoningParams,
} from '../ZoningEnvelopeMassingService.ts';
import { wgs84ToLo19 } from '../coordinateTransformService.ts';
import { CAD_DXF_STATUTORY_DISCLAIMER } from '../dossierStatutoryConstants.ts';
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

export const DXF_STATUTORY_DISCLAIMER = CAD_DXF_STATUTORY_DISCLAIMER;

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
  const [originWesting, originSouthing] = wgs84ToLo19Metric(originWgs84[0], originWgs84[1]);
  return ring.map(([lng, lat]) => {
    const [westing, southing] = wgs84ToLo19Metric(lng, lat);
    // Right-handed local metric metres centered on parcel centroid (+East, +North).
    return [originWesting - westing, originSouthing - southing];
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

  const rawZoning = typeof input.zoningCode === 'string' ? input.zoningCode.trim() : '';
  const dmsParams = rawZoning ? findExactDmsZoningParams(rawZoning) : null;
  if (!dmsParams) {
    throw new Error(
      rawZoning
        ? `Unrecognized DMS 2015 zoning code "${rawZoning}". Provide a valid City of Cape Town DMS zoning code (e.g. SR1, GR2, GB1, MU1).`
        : 'A recognized DMS 2015 zoningCode is required for CAD DXF export.',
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
