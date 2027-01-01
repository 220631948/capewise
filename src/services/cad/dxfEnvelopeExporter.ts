/**
 * ============================================================
 * FILE: src/services/cad/dxfEnvelopeExporter.ts
 * PURPOSE:
 *   Pure-TypeScript 4-layer AutoCAD R2000 (AC1015) ASCII DXF exporter for
 *   single-erf boundary, DMS 2015 setback envelope, optional 3D massing
 *   extrusion with floor/roof caps, and canonical non-PLS statutory advisory
 *   disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [longitude, latitude] polygon rings and reject Null
 *     Island [0, 0] or non-finite/out-of-bounds vertices.
 *   - Validate codified DMS 2015 zoning codes strictly via
 *     resolveExactDmsZoningParams without silent SR1 coercion.
 *   - Project vertices to local right-handed metric metres ($INSUNITS=6),
 *     Hartebeesthoek94 Lo19 (EPSG:2048: South-Oriented +Y/+X or CAD North-Up
 *     -Y/-X) via coordinateTransformService.wgs84ToLo19, or WGS84 UTM 34S
 *     (EPSG:32734), with $MEASUREMENT=1 and explicit 999 CRS comments.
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
 *   - CadDxfInputError: typed 4xx input/geometry/zoning validation error
 *   - exportParcelDxfEnvelope(input): DxfExportResult
 *   - DxfCoordinateMode: 'local_metric' | 'georeferenced_lo19' | 'utm_34s'
 *   - buildPreviewSvgPaths(): normalized 2D SVG schematic paths
 *
 * DEPENDENCIES:
 *   - @turf/area, @turf/buffer, @turf/helpers (modular, never barrel)
 *   - ../ZoningEnvelopeMassingService (DMS_ZONING_DATABASE, resolveExactDmsZoningParams, calculateStatutoryBulk)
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
 *   - 2026-12-31: Upgraded to compliant AutoCAD R2000 (AC1015) with handles,
 *     owner handles, STYLE/BLOCK_RECORD/BLOCKS/OBJECTS sections, Lo19 delegation
 *     to coordinateTransformService with explicit axis orientation, closed 3D
 *     massing floor/roof caps, and fail-closed DMS 2015 zoning validation
 *     throwing typed CadDxfInputError.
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
import turfCircle from '@turf/circle';
import { lineString as turfLineString, polygon as turfPolygon } from '@turf/helpers';
import turfLength from '@turf/length';
import {
  calculateStatutoryBulk,
  DMS_ZONING_DATABASE,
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

export type Lo19AxisOrientation = 'south_oriented' | 'cad_right_handed';

export type DxfLngLat = readonly [number, number];

export interface DxfEnvelopeInput {
  ring: readonly DxfLngLat[];
  zoningCode: string;
  erfNumber?: string | null;
  sg26Code?: string | null;
  suburb?: string | null;
  coordinateMode?: DxfCoordinateMode;
  lo19AxisOrientation?: Lo19AxisOrientation;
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
  lo19AxisOrientation: Lo19AxisOrientation | null;
  crsConvention: string;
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

export const DXF_LAYER_CRANE_SWEEP = '01_CRANE_JIB_SWEEP';
export const DXF_LAYER_HOARDING_FOOTPRINT = '02_HOARDING_FOOTPRINT';
export const DXF_LAYER_LOGISTICS_CONFLICTS = '03_LOGISTICS_CONFLICTS';

export const DXF_STATUTORY_DISCLAIMER = CAD_DXF_STATUTORY_DISCLAIMER;

export const DXF_WAYLEAVE_DISCLAIMER =
  'ADVISORY WAYLEAVE SCREENING ONLY: Preliminary linear corridor alignment derived from City of Cape Town open datasets. Not an approved City of Cape Town Wayleave Management System permit or Professional Land Surveyor (PLS) certified plan.';

export const DXF_LOGISTICS_DISCLAIMER =
  'ADVISORY SITE LOGISTICS SCREENING ONLY: Preliminary crane jib oversail and sidewalk hoarding footprint derived from City of Cape Town open datasets. Not a City of Cape Town hoarding permit, temporary road closure Traffic Management Plan, adjoining owner oversail agreement, or Professional Land Surveyor (PLS) certified plan.';

export class DxfGeometryValidationError extends CadDxfInputError {
  declare public readonly code: 'CAD_GEOMETRY_ERROR';

  public constructor(message: string) {
    super(message, 'CAD_GEOMETRY_ERROR');
    this.name = 'DxfGeometryValidationError';
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function sanitizeDxfText(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').replace(/[^\x20-\x7E]/g, ' ').trim();
}

function fmtCoord(value: number): string {
  const cleaned = Object.is(value, -0) || Math.abs(value) < 1e-12 ? 0 : value;
  return cleaned.toFixed(4);
}

/**
 * Validates and resolves a DMS 2015 zoning code strictly against DMS_ZONING_DATABASE.
 * Throws if missing or unrecognized (never silently falls back to SR1).
 */
export function resolveStrictDmsZoningCode(rawZoningCode: string | null | undefined): string {
  if (typeof rawZoningCode !== 'string' || !rawZoningCode.trim()) {
    throw new CadDxfInputError(
      'Zoning code is required and cannot be empty.',
      'UNSUPPORTED_ZONING_CODE',
    );
  }
  const matched = resolveExactDmsZoningParams(rawZoningCode);
  if (!matched || !DMS_ZONING_DATABASE[matched.code]) {
    throw new CadDxfInputError(
      `Unrecognized DMS 2015 zoning code "${rawZoningCode.trim()}". Provide a valid DMS 2015 zone (e.g. SR1, GR2, GB1, MU1, GI1).`,
      'UNSUPPORTED_ZONING_CODE',
    );
  }
  return matched.code;
}

/**
 * Forward Transverse Mercator projection to Hartebeesthoek94 Lo19 (EPSG:2048) metric coordinates
 * via coordinateTransformService.wgs84ToLo19.
 * - 'south_oriented' (default): true South-Oriented EPSG:2048 [+Y Westing, +X Southing].
 * - 'cad_right_handed': right-handed CAD North-Up [-Y Westing (Easting), -X Southing (Northing)].
 */
export function wgs84ToLo19Metric(
  lng: number,
  lat: number,
  axisOrientation: Lo19AxisOrientation = 'south_oriented',
): [number, number] {
  if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
    throw new DxfGeometryValidationError(
      `Invalid WGS84 coordinates [${lng}, ${lat}] for Lo19 projection.`,
    );
  }
  if (Math.abs(lat) >= 89.5) {
    throw new DxfGeometryValidationError(
      `Latitude ${lat} outside Lo19 Transverse Mercator projection bounds.`,
    );
  }
  const lo = wgs84ToLo19(lng, lat);
  if (axisOrientation === 'cad_right_handed') {
    return [-lo.y, -lo.x];
  }
  return [lo.y, lo.x];
}

function normalizeClosedRing(rawRing: readonly DxfLngLat[]): [number, number][] {
  if (!Array.isArray(rawRing) || rawRing.length < 3) {
    throw new DxfGeometryValidationError('Parcel polygon ring must contain at least 3 vertices.');
  }
  const ring: [number, number][] = rawRing.map((pt) => {
    if (!Array.isArray(pt) || pt.length < 2) {
      throw new DxfGeometryValidationError('Each polygon vertex must be a [longitude, latitude] tuple.');
    }
    const [lng, lat] = pt;
    if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
      throw new DxfGeometryValidationError(
        `Rejected invalid or Null-Island vertex [${String(lng)}, ${String(lat)}].`,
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
    throw new DxfGeometryValidationError('Closed parcel polygon ring must contain at least 4 coordinates.');
  }
  return ring;
}

function projectRing(
  ring: readonly [number, number][],
  mode: DxfCoordinateMode,
  originWgs84: [number, number],
  lo19AxisOrientation: Lo19AxisOrientation,
): [number, number][] {
  if (mode === 'utm_34s') {
    return ring.map(([lng, lat]) => {
      if (lat < -80 || lat > 84) {
        throw new DxfGeometryValidationError(`Latitude ${lat} outside UTM 34S projection domain [-80, 84].`);
      }
      return wgs84ToUtm(lng, lat, 32734);
    });
  }
  if (mode === 'georeferenced_lo19') {
    return ring.map(([lng, lat]) => wgs84ToLo19Metric(lng, lat, lo19AxisOrientation));
  }
  const [originX, originY] = wgs84ToLo19Metric(
    originWgs84[0],
    originWgs84[1],
    'cad_right_handed',
  );
  return ring.map(([lng, lat]) => {
    const [x, y] = wgs84ToLo19Metric(lng, lat, 'cad_right_handed');
    return [x - originX, y - originY];
  });
}

function cross2D(a: readonly [number, number], b: readonly [number, number], c: readonly [number, number]): number {
  return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
}

function pointsClose(a: readonly [number, number], b: readonly [number, number]): boolean {
  return Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
}

function pointInTriangle2D(
  p: readonly [number, number],
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  strictInterior = false,
): boolean {
  const c1 = cross2D(a, b, p);
  const c2 = cross2D(b, c, p);
  const c3 = cross2D(c, a, p);
  if (strictInterior) {
    return c1 > 1e-12 && c2 > 1e-12 && c3 > 1e-12;
  }
  return c1 >= -1e-12 && c2 >= -1e-12 && c3 >= -1e-12;
}

/**
 * Pure-TypeScript ear-clipping triangulation for simple convex or concave 2D polygons.
 * Returns triangle vertex index triples oriented counter-clockwise.
 */
export function triangulateSimplePolygon(
  ring: readonly [number, number][],
): { vertices: [number, number][]; triangles: Array<[number, number, number]> } {
  const vertices: [number, number][] = [];
  for (const pt of ring) {
    if (vertices.length === 0 || !pointsClose(vertices[vertices.length - 1], pt)) {
      vertices.push([pt[0], pt[1]]);
    }
  }
  if (vertices.length > 1 && pointsClose(vertices[0], vertices[vertices.length - 1])) {
    vertices.pop();
  }
  if (vertices.length < 3) {
    return { vertices, triangles: [] };
  }

  let signedArea2 = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    signedArea2 += a[0] * b[1] - b[0] * a[1];
  }
  if (Math.abs(signedArea2) < 1e-12) {
    return { vertices, triangles: [] };
  }

  const indices = vertices.map((_, idx) => idx);
  if (signedArea2 < 0) {
    indices.reverse();
  }

  if (indices.length === 3) {
    return { vertices, triangles: [[indices[0], indices[1], indices[2]]] };
  }

  const triangles: Array<[number, number, number]> = [];
  let guard = indices.length * indices.length + 10;

  while (indices.length > 3 && guard > 0) {
    guard -= 1;
    let clipped = false;

    for (let pass = 0; pass < 2 && !clipped; pass += 1) {
      const relaxed = pass === 1;
      for (let i = 0; i < indices.length; i += 1) {
        const prevIdx = indices[(i - 1 + indices.length) % indices.length];
        const currIdx = indices[i];
        const nextIdx = indices[(i + 1) % indices.length];
        const a = vertices[prevIdx];
        const b = vertices[currIdx];
        const c = vertices[nextIdx];

        const area2 = cross2D(a, b, c);
        if (!relaxed ? area2 <= 1e-12 : area2 < -1e-12) {
          continue;
        }

        let containsOther = false;
        for (let j = 0; j < indices.length; j += 1) {
          const testIdx = indices[j];
          if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) {
            continue;
          }
          const p = vertices[testIdx];
          if (pointsClose(p, a) || pointsClose(p, b) || pointsClose(p, c)) {
            continue;
          }
          if (pointInTriangle2D(p, a, b, c, relaxed)) {
            containsOther = true;
            break;
          }
        }

        if (!containsOther) {
          if (Math.abs(area2) > 1e-12) {
            triangles.push([prevIdx, currIdx, nextIdx]);
          }
          indices.splice(i, 1);
          clipped = true;
          break;
        }
      }
    }

    if (!clipped) {
      break;
    }
  }

  if (indices.length === 3) {
    const [ia, ib, ic] = indices;
    if (Math.abs(cross2D(vertices[ia], vertices[ib], vertices[ic])) > 1e-12) {
      triangles.push([ia, ib, ic]);
    }
  }

  return { vertices, triangles };
}

interface DxfHandleAllocator {
  next: () => string;
  peekNext: () => string;
}

function createHandleAllocator(start = 1): DxfHandleAllocator {
  let counter = start;
  return {
    next: () => (counter++).toString(16).toUpperCase(),
    peekNext: () => counter.toString(16).toUpperCase(),
  };
}

function buildDxfComments(
  mode: DxfCoordinateMode,
  lo19AxisOrientation: Lo19AxisOrientation,
  retrievedAt: string,
): string[] {
  const crsComment =
    mode === 'utm_34s'
      ? 'CRS: EPSG:32734 WGS84 UTM Zone 34S (Metres) - Easting=+X, Northing=+Y'
      : mode === 'georeferenced_lo19'
        ? lo19AxisOrientation === 'cad_right_handed'
          ? 'CRS: EPSG:2048 Hartebeesthoek94 Lo19 (Metres) - CAD Easting=-Y(Westing), Northing=-X(Southing)'
          : 'CRS: EPSG:2048 Hartebeesthoek94 Lo19 South-Oriented (Metres) - Westing=+Y, Southing=+X'
        : 'CRS: Local Metric Origin [0, 0] (Metres) - Right-handed Easting=+X, Northing=+Y';

  return [
    '999',
    'CapeWise Urban Property Intelligence - AutoCAD R2000 DXF Parcel Envelope',
    '999',
    sanitizeDxfText(crsComment),
    '999',
    `ExportedAt: ${sanitizeDxfText(retrievedAt)}`,
  ];
}

function buildDxfHeader(
  insunits: number,
  minX: number,
  minY: number,
  maxX: number,
  maxY: number,
  maxZ: number,
  handseed: string,
): string[] {
  return [
    '0', 'SECTION',
    '2', 'HEADER',
    '9', '$ACADVER', '1', 'AC1015',
    '9', '$HANDSEED', '5', handseed,
    '9', '$INSUNITS', '70', String(insunits),
    '9', '$MEASUREMENT', '70', '1',
    '9', '$EXTMIN', '10', fmtCoord(minX), '20', fmtCoord(minY), '30', '0.0000',
    '9', '$EXTMAX', '10', fmtCoord(maxX), '20', fmtCoord(maxY), '30', fmtCoord(maxZ),
    '0', 'ENDSEC',
  ];
}

interface BuiltTablesResult {
  lines: string[];
  modelSpaceBlockRecordHandle: string;
  paperSpaceBlockRecordHandle: string;
}

function buildDxfTables(
  layers: ReadonlyArray<{ name: string; color: number; lineType?: string }>,
  handles: DxfHandleAllocator,
): BuiltTablesResult {
  const ltypeTableHandle = handles.next();
  const layerTableHandle = handles.next();
  const styleTableHandle = handles.next();
  const blockRecordTableHandle = handles.next();

  const ltypes: ReadonlyArray<{
    name: string;
    desc: string;
    elements: number[];
    patternLen: string;
  }> = [
    { name: 'BYBLOCK', desc: '', elements: [], patternLen: '0.0' },
    { name: 'BYLAYER', desc: '', elements: [], patternLen: '0.0' },
    { name: 'CONTINUOUS', desc: 'Solid line', elements: [], patternLen: '0.0' },
    { name: 'DASHED', desc: 'Dashed setback line', elements: [1.0, -0.5], patternLen: '1.5' },
  ];

  const allLayers = [
    { name: '0', color: 7, lineType: 'CONTINUOUS' },
    ...layers,
  ];

  const lines: string[] = [
    '0', 'SECTION',
    '2', 'TABLES',
    // LTYPE table
    '0', 'TABLE',
    '2', 'LTYPE',
    '5', ltypeTableHandle,
    '330', '0',
    '100', 'AcDbSymbolTable',
    '70', String(ltypes.length),
  ];

  for (const lt of ltypes) {
    lines.push(
      '0', 'LTYPE',
      '5', handles.next(),
      '330', ltypeTableHandle,
      '100', 'AcDbSymbolTableRecord',
      '100', 'AcDbLinetypeTableRecord',
      '2', lt.name,
      '70', '0',
      '3', lt.desc,
      '72', '65',
      '73', String(lt.elements.length),
      '40', lt.patternLen,
    );
    for (const el of lt.elements) {
      lines.push('49', String(el));
    }
  }
  lines.push('0', 'ENDTAB');

  // LAYER table
  lines.push(
    '0', 'TABLE',
    '2', 'LAYER',
    '5', layerTableHandle,
    '330', '0',
    '100', 'AcDbSymbolTable',
    '70', String(allLayers.length),
  );

  for (const layer of allLayers) {
    lines.push(
      '0', 'LAYER',
      '5', handles.next(),
      '330', layerTableHandle,
      '100', 'AcDbSymbolTableRecord',
      '100', 'AcDbLayerTableRecord',
      '2', layer.name,
      '70', '0',
      '62', String(layer.color),
      '6', layer.lineType ?? 'CONTINUOUS',
    );
  }
  lines.push('0', 'ENDTAB');

  // STYLE table
  lines.push(
    '0', 'TABLE',
    '2', 'STYLE',
    '5', styleTableHandle,
    '330', '0',
    '100', 'AcDbSymbolTable',
    '70', '1',
    '0', 'STYLE',
    '5', handles.next(),
    '330', styleTableHandle,
    '100', 'AcDbSymbolTableRecord',
    '100', 'AcDbTextStyleTableRecord',
    '2', 'STANDARD',
    '70', '0',
    '40', '0.0',
    '41', '1.0',
    '50', '0.0',
    '71', '0',
    '42', '1.5',
    '3', 'txt',
    '4', '',
    '0', 'ENDTAB',
  );

  // BLOCK_RECORD table
  const modelSpaceBlockRecordHandle = handles.next();
  const paperSpaceBlockRecordHandle = handles.next();

  lines.push(
    '0', 'TABLE',
    '2', 'BLOCK_RECORD',
    '5', blockRecordTableHandle,
    '330', '0',
    '100', 'AcDbSymbolTable',
    '70', '2',
    '0', 'BLOCK_RECORD',
    '5', modelSpaceBlockRecordHandle,
    '330', blockRecordTableHandle,
    '100', 'AcDbSymbolTableRecord',
    '100', 'AcDbBlockTableRecord',
    '2', '*Model_Space',
    '0', 'BLOCK_RECORD',
    '5', paperSpaceBlockRecordHandle,
    '330', blockRecordTableHandle,
    '100', 'AcDbSymbolTableRecord',
    '100', 'AcDbBlockTableRecord',
    '2', '*Paper_Space',
    '0', 'ENDTAB',
    '0', 'ENDSEC',
  );

  return {
    lines,
    modelSpaceBlockRecordHandle,
    paperSpaceBlockRecordHandle,
  };
}

function buildDxfBlocks(
  modelSpaceBlockRecordHandle: string,
  paperSpaceBlockRecordHandle: string,
  handles: DxfHandleAllocator,
): string[] {
  return [
    '0', 'SECTION',
    '2', 'BLOCKS',
    '0', 'BLOCK',
    '5', handles.next(),
    '330', modelSpaceBlockRecordHandle,
    '100', 'AcDbEntity',
    '8', '0',
    '100', 'AcDbBlockBegin',
    '2', '*Model_Space',
    '70', '0',
    '10', '0.0000',
    '20', '0.0000',
    '30', '0.0000',
    '3', '*Model_Space',
    '1', '',
    '0', 'ENDBLK',
    '5', handles.next(),
    '330', modelSpaceBlockRecordHandle,
    '100', 'AcDbEntity',
    '8', '0',
    '100', 'AcDbBlockEnd',
    '0', 'BLOCK',
    '5', handles.next(),
    '330', paperSpaceBlockRecordHandle,
    '100', 'AcDbEntity',
    '8', '0',
    '100', 'AcDbBlockBegin',
    '2', '*Paper_Space',
    '70', '0',
    '10', '0.0000',
    '20', '0.0000',
    '30', '0.0000',
    '3', '*Paper_Space',
    '1', '',
    '0', 'ENDBLK',
    '5', handles.next(),
    '330', paperSpaceBlockRecordHandle,
    '100', 'AcDbEntity',
    '8', '0',
    '100', 'AcDbBlockEnd',
    '0', 'ENDSEC',
  ];
}

function buildDxfObjects(handles: DxfHandleAllocator): string[] {
  const rootDictHandle = handles.next();
  const acadGroupDictHandle = handles.next();
  return [
    '0', 'SECTION',
    '2', 'OBJECTS',
    '0', 'DICTIONARY',
    '5', rootDictHandle,
    '330', '0',
    '100', 'AcDbDictionary',
    '281', '1',
    '3', 'ACAD_GROUP',
    '350', acadGroupDictHandle,
    '0', 'DICTIONARY',
    '5', acadGroupDictHandle,
    '330', rootDictHandle,
    '100', 'AcDbDictionary',
    '281', '1',
    '0', 'ENDSEC',
  ];
}

function emitClosedLwPolyline(
  layer: string,
  pts: readonly [number, number][],
  ownerHandle: string,
  handles: DxfHandleAllocator,
  elevation = 0,
): string[] {
  const open = pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]
    ? pts.slice(0, -1)
    : pts;
  const lines = [
    '0', 'LWPOLYLINE',
    '5', handles.next(),
    '330', ownerHandle,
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
  ownerHandle: string,
  handles: DxfHandleAllocator,
): string[] {
  return [
    '0', '3DFACE',
    '5', handles.next(),
    '330', ownerHandle,
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbFace',
    '10', fmtCoord(p1[0]), '20', fmtCoord(p1[1]), '30', fmtCoord(p1[2]),
    '11', fmtCoord(p2[0]), '21', fmtCoord(p2[1]), '31', fmtCoord(p2[2]),
    '12', fmtCoord(p3[0]), '22', fmtCoord(p3[1]), '32', fmtCoord(p3[2]),
    '13', fmtCoord(p4[0]), '23', fmtCoord(p4[1]), '33', fmtCoord(p4[2]),
  ];
}

function emitText(
  layer: string,
  x: number,
  y: number,
  height: number,
  text: string,
  ownerHandle: string,
  handles: DxfHandleAllocator,
): string[] {
  return [
    '0', 'TEXT',
    '5', handles.next(),
    '330', ownerHandle,
    '100', 'AcDbEntity',
    '8', layer,
    '100', 'AcDbText',
    '10', fmtCoord(x),
    '20', fmtCoord(y),
    '30', '0.0000',
    '40', fmtCoord(height),
    '1', sanitizeDxfText(text),
    '7', 'STANDARD',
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
  const lo19AxisOrientation: Lo19AxisOrientation =
    input.lo19AxisOrientation ?? 'south_oriented';
  const includeMassing = input.includeMassing === true;
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();

  const polyFeature = turfPolygon([closedRing]);
  const parcelAreaM2 = Number(turfArea(polyFeature).toFixed(2));
  if (!Number.isFinite(parcelAreaM2) || parcelAreaM2 <= 0) {
    throw new DxfGeometryValidationError('Parcel polygon must have a positive geodesic area.');
  }

  const zoningCode = resolveStrictDmsZoningCode(input.zoningCode);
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

  const projectedBoundary = projectRing(closedRing, mode, originWgs84, lo19AxisOrientation);
  const projectedSetbacks = setbackRingsWgs84.map((r) =>
    projectRing(r, mode, originWgs84, lo19AxisOrientation),
  );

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

  const handles = createHandleAllocator(1);
  const tables = buildDxfTables(layerDefs, handles);
  const blocks = buildDxfBlocks(
    tables.modelSpaceBlockRecordHandle,
    tables.paperSpaceBlockRecordHandle,
    handles,
  );
  const ownerHandle = tables.modelSpaceBlockRecordHandle;

  const entities: string[] = [];
  entities.push(
    ...emitClosedLwPolyline(DXF_LAYER_BOUNDARY, projectedBoundary, ownerHandle, handles, 0),
  );

  for (const setbackRing of projectedSetbacks) {
    entities.push(
      ...emitClosedLwPolyline(DXF_LAYER_SETBACKS, setbackRing, ownerHandle, handles, 0),
    );
    if (includeMassing && setbackRing.length >= 4) {
      const ringPts = setbackRing.slice(0, -1);
      // Vertical perimeter walls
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
            ownerHandle,
            handles,
          ),
        );
      }

      // Closed floor (z = 0) and roof (z = maxHeightM) cap triangles
      const { vertices, triangles } = triangulateSimplePolygon(setbackRing);
      for (const [ia, ib, ic] of triangles) {
        const va = vertices[ia];
        const vb = vertices[ib];
        const vc = vertices[ic];
        // Floor cap (z = 0, downward normal)
        entities.push(
          ...emit3DFaceQuad(
            DXF_LAYER_MASSING,
            [va[0], va[1], 0],
            [vc[0], vc[1], 0],
            [vb[0], vb[1], 0],
            [vb[0], vb[1], 0],
            ownerHandle,
            handles,
          ),
        );
        // Roof cap (z = maxHeightM, upward normal)
        entities.push(
          ...emit3DFaceQuad(
            DXF_LAYER_MASSING,
            [va[0], va[1], maxHeightM],
            [vb[0], vb[1], maxHeightM],
            [vc[0], vc[1], maxHeightM],
            [vc[0], vc[1], maxHeightM],
            ownerHandle,
            handles,
          ),
        );
      }

      entities.push(
        ...emitClosedLwPolyline(DXF_LAYER_MASSING, setbackRing, ownerHandle, handles, maxHeightM),
      );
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
        ? lo19AxisOrientation === 'cad_right_handed'
          ? 'Lo19 CAD North-Up (EPSG:2048 negated -Y/-X, m)'
          : 'EPSG:2048 (Lo19 South-Oriented +Y Westing/+X Southing, m)'
        : 'Local Metric (m, centroid origin)';
  const crsConvention =
    mode === 'utm_34s'
      ? 'EPSG:32734 (WGS84 UTM Zone 34S, Easting +X / Northing +Y, m)'
      : mode === 'georeferenced_lo19'
        ? lo19AxisOrientation === 'cad_right_handed'
          ? 'Lo19 CAD North-Up (derived from EPSG:2048: Easting=-Y Westing, Northing=-X Southing, m)'
          : 'EPSG:2048 (Hartebeesthoek94 Lo19 South-Oriented, +Y Westing / +X Southing, m)'
        : 'Local Metric (m, right-handed Easting/Northing centroid origin)';

  entities.push(
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY,
      textHeight,
      `${erfLabel}${sgLabel}${suburbLabel} | ${zoningCode} | Max H ${maxHeightM.toFixed(1)}m | Area ${parcelAreaM2.toFixed(1)}m2`,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 1.6,
      textHeight * 0.85,
      `CRS: ${crsLabel} | Generated: ${retrievedAt.slice(0, 10)}`,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 3.1,
      textHeight * 0.72,
      setbackLimitation,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 4.5,
      textHeight * 0.78,
      DXF_STATUTORY_DISCLAIMER,
      ownerHandle,
      handles,
    ),
  );

  const objects = buildDxfObjects(handles);
  const handseed = handles.peekNext();
  const extMaxZ = includeMassing ? maxHeightM : 0;

  const dxfLines = [
    ...buildDxfComments(mode, lo19AxisOrientation, retrievedAt),
    ...buildDxfHeader(6, minX, labelY - textHeight * 6.0, maxX, maxY, extMaxZ, handseed),
    ...tables.lines,
    ...blocks,
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    ...objects,
    '0', 'EOF',
  ];

  // Build normalized 240x160 SVG preview paths in upright right-handed metres
  // so schematic previews remain north-up even when DXF output uses south-oriented EPSG:2048.
  const svgBoundaryPts =
    mode === 'local_metric'
      ? projectedBoundary
      : projectRing(closedRing, 'local_metric', originWgs84, lo19AxisOrientation);
  const svgSetbackPts =
    mode === 'local_metric'
      ? projectedSetbacks
      : setbackRingsWgs84.map((r) => projectRing(r, 'local_metric', originWgs84, lo19AxisOrientation));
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
      lo19AxisOrientation: mode === 'georeferenced_lo19' ? lo19AxisOrientation : null,
      crsConvention,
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
  lo19AxisOrientation?: Lo19AxisOrientation;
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
  dxfVersion: 'AC1015';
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

function emitOpenLwPolyline(
  layer: string,
  pts: readonly [number, number][],
  ownerHandle: string,
  handles: DxfHandleAllocator,
  elevation = 0,
): string[] {
  const lines = [
    '0', 'LWPOLYLINE',
    '5', handles.next(),
    '330', ownerHandle,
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

function emitCircle(
  layer: string,
  x: number,
  y: number,
  radius: number,
  ownerHandle: string,
  handles: DxfHandleAllocator,
): string[] {
  return [
    '0', 'CIRCLE',
    '5', handles.next(),
    '330', ownerHandle,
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
 * Exports a linear trench corridor alignment to AutoCAD R2000 (AC1015) ASCII DXF with:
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
    throw new CadDxfInputError(
      'Corridor halfWidthMeters must be a positive finite number up to 5000m.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const mode: DxfCoordinateMode = input.coordinateMode ?? 'local_metric';
  const lo19AxisOrientation: Lo19AxisOrientation =
    input.lo19AxisOrientation ?? 'south_oriented';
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

  const projectedLine = projectRing(lineCoords, mode, originWgs84, lo19AxisOrientation);
  const projectedReserves = reserveRingsWgs84.map((r) =>
    projectRing(r, mode, originWgs84, lo19AxisOrientation),
  );
  const projectedMarkers = validConflictMarkers.map((m) => {
    const [projected] = projectRing([m.coordinates], mode, originWgs84, lo19AxisOrientation);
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

  const handles = createHandleAllocator();
  const tables = buildDxfTables(layerDefs, handles);
  const blocks = buildDxfBlocks(
    tables.modelSpaceBlockRecordHandle,
    tables.paperSpaceBlockRecordHandle,
    handles,
  );
  const ownerHandle = tables.modelSpaceBlockRecordHandle;

  const entities: string[] = [];
  entities.push(
    ...emitOpenLwPolyline(DXF_LAYER_TRENCH_CENTERLINE, projectedLine, ownerHandle, handles, 0),
  );
  for (const reserveRing of projectedReserves) {
    entities.push(
      ...emitClosedLwPolyline(DXF_LAYER_CORRIDOR_RESERVE, reserveRing, ownerHandle, handles, 0),
    );
  }

  const textHeight = Math.max(0.8, span * 0.025);
  const markerRadius = Math.max(1.5, Math.min(input.halfWidthMeters * 0.35, span * 0.015));
  for (const marker of projectedMarkers) {
    const [mx, my] = marker.projected;
    const distTag =
      marker.distanceMeters !== null ? ` (${Math.round(marker.distanceMeters)}m)` : '';
    entities.push(
      ...emitCircle(DXF_LAYER_CONFLICT_MARKERS, mx, my, markerRadius, ownerHandle, handles),
      ...emitText(
        DXF_LAYER_CONFLICT_MARKERS,
        mx + markerRadius * 1.4,
        my + markerRadius * 0.5,
        textHeight * 0.72,
        `CONFLICT [${marker.layer}]: ${marker.label}${distTag}`,
        ownerHandle,
        handles,
      ),
    );
  }

  const labelY = minY - textHeight * 2.4;
  const crsLabel =
    mode === 'utm_34s'
      ? 'EPSG:32734 (UTM 34S, m)'
      : mode === 'georeferenced_lo19'
        ? lo19AxisOrientation === 'cad_right_handed'
          ? 'EPSG:2048 (Lo19 CAD Right-Handed: -Y Easting, -X Northing, m)'
          : 'EPSG:2048 (Lo19 South-Oriented: +Y Westing, +X Southing, m)'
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
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 1.6,
      textHeight * 0.82,
      `CRS: ${crsLabel} | Conflicts Flagged: ${projectedMarkers.length} | Generated: ${retrievedAt.slice(0, 10)}`,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 3.2,
      textHeight * 0.75,
      DXF_WAYLEAVE_DISCLAIMER,
      ownerHandle,
      handles,
    ),
  );

  const objects = buildDxfObjects(handles);
  const handseed = handles.peekNext();

  const dxfLines = [
    ...buildDxfComments(mode, lo19AxisOrientation, retrievedAt),
    ...buildDxfHeader(6, minX, labelY - textHeight * 5.0, maxX, maxY, 0, handseed),
    ...tables.lines,
    ...blocks,
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    ...objects,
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
      dxfVersion: 'AC1015',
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

export interface DxfLogisticsInput {
  craneMast: DxfLngLat;
  jibRadiusMeters: number;
  hoardingOffsetMeters: number;
  parcelRing?: readonly DxfLngLat[] | null;
  siteName?: string | null;
  coordinateMode?: DxfCoordinateMode;
  lo19AxisOrientation?: Lo19AxisOrientation;
  oversailingNeighborCount?: number | null;
  conflicts?: readonly DxfCorridorConflictMarkerInput[];
  retrievedAt?: string;
}

export interface DxfLogisticsSummary {
  siteName: string;
  coordinateMode: DxfCoordinateMode;
  epsg: number | null;
  units: 'meters';
  dxfVersion: 'AC1015';
  measurement: 1;
  jibRadiusMeters: number;
  jibSweepAreaSqm: number;
  hoardingOffsetMeters: number;
  hoardingAreaSqm: number;
  oversailingNeighborCount: number | null;
  conflictMarkerCount: number;
  layers: string[];
  disclaimer: string;
  retrievedAt: string;
}

export interface DxfLogisticsExportResult {
  dxf: string;
  summary: DxfLogisticsSummary;
  previewSvgPaths: {
    jibSweep: string;
    hoardingFootprint: string;
    viewBox: string;
  };
}

/**
 * Exports a 2D construction logistics overlay (crane jib sweep + sidewalk hoarding footprint)
 * to AutoCAD R2000 (AC1015) ASCII DXF with:
 * - 01_CRANE_JIB_SWEEP: closed circular jib sweep LWPOLYLINE + mast marker CIRCLE
 * - 02_HOARDING_FOOTPRINT: closed dashed LWPOLYLINE hoarding perimeter
 * - 03_LOGISTICS_CONFLICTS: conflict marker circles + TEXT callouts
 * - 04_CONSTRAINTS_DISCLAIMER: non-PLS & non-permit advisory disclaimer
 */
export function exportLogisticsDxfOverlay(input: DxfLogisticsInput): DxfLogisticsExportResult {
  if (!Array.isArray(input.craneMast) || input.craneMast.length < 2) {
    throw new CadDxfInputError(
      'Crane mast must be a [longitude, latitude] tuple.',
      'CAD_GEOMETRY_ERROR',
    );
  }
  const [mastLng, mastLat] = input.craneMast;
  if (!isValidLngLat(mastLng, mastLat, NULL_ISLAND_EPSILON_1E4)) {
    throw new CadDxfInputError(
      `Rejected invalid or Null-Island crane mast coordinate [${String(mastLng)}, ${String(mastLat)}].`,
      'CAD_GEOMETRY_ERROR',
    );
  }
  const craneMast: [number, number] = [mastLng, mastLat];

  if (
    typeof input.jibRadiusMeters !== 'number' ||
    !Number.isFinite(input.jibRadiusMeters) ||
    input.jibRadiusMeters <= 0 ||
    input.jibRadiusMeters > 200
  ) {
    throw new CadDxfInputError(
      'Crane jibRadiusMeters must be a positive finite number up to 200m.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  if (
    typeof input.hoardingOffsetMeters !== 'number' ||
    !Number.isFinite(input.hoardingOffsetMeters) ||
    input.hoardingOffsetMeters < 0 ||
    input.hoardingOffsetMeters > 50
  ) {
    throw new CadDxfInputError(
      'Hoarding offset must be a non-negative finite number up to 50m.',
      'CAD_GEOMETRY_ERROR',
    );
  }

  const mode: DxfCoordinateMode = input.coordinateMode ?? 'local_metric';
  const lo19AxisOrientation: Lo19AxisOrientation =
    input.lo19AxisOrientation ?? 'south_oriented';
  const retrievedAt = input.retrievedAt ?? new Date().toISOString();
  const siteName = (input.siteName ?? '').trim() || 'Construction Site Logistics';

  const jibCircle = turfCircle(craneMast, input.jibRadiusMeters, {
    steps: 64,
    units: 'meters',
  });
  const jibRingWgs84: [number, number][] = jibCircle.geometry.coordinates[0].map((c) => [
    c[0],
    c[1],
  ]);
  const jibSweepAreaSqm = Number(turfArea(jibCircle).toFixed(2));

  const hoardingRingsWgs84: [number, number][][] = [];
  let hoardingAreaSqm = 0;

  if (input.parcelRing && input.parcelRing.length >= 3) {
    const validatedParcel: [number, number][] = input.parcelRing.map((pt, idx) => {
      if (!Array.isArray(pt) || pt.length < 2) {
        throw new CadDxfInputError(
          `Parcel vertex #${idx + 1} must be a [longitude, latitude] tuple.`,
          'CAD_GEOMETRY_ERROR',
        );
      }
      const [lng, lat] = pt;
      if (!isValidLngLat(lng, lat, NULL_ISLAND_EPSILON_1E4)) {
        throw new CadDxfInputError(
          `Rejected invalid or Null-Island parcel vertex #${idx + 1} [${String(lng)}, ${String(lat)}].`,
          'CAD_GEOMETRY_ERROR',
        );
      }
      return [lng, lat];
    });
    const first = validatedParcel[0];
    const last = validatedParcel[validatedParcel.length - 1];
    if (first[0] !== last[0] || first[1] !== last[1]) {
      validatedParcel.push([first[0], first[1]]);
    }
    const parcelPoly = turfPolygon([validatedParcel]);
    const hoardingPoly =
      input.hoardingOffsetMeters > 0
        ? turfBuffer(parcelPoly, input.hoardingOffsetMeters, { units: 'meters' })
        : parcelPoly;
    const hGeom = hoardingPoly?.geometry;
    if (hGeom?.type === 'Polygon' && hGeom.coordinates[0]?.length >= 4) {
      hoardingRingsWgs84.push(hGeom.coordinates[0].map((c) => [c[0], c[1]]));
      hoardingAreaSqm = Number(turfArea(hoardingPoly).toFixed(2));
    } else if (hGeom?.type === 'MultiPolygon') {
      for (const polyCoords of hGeom.coordinates) {
        if (polyCoords[0]?.length >= 4) {
          hoardingRingsWgs84.push(polyCoords[0].map((c) => [c[0], c[1]]));
        }
      }
      hoardingAreaSqm = Number(turfArea(hoardingPoly).toFixed(2));
    }
  } else {
    const fallbackRadius = Math.max(input.hoardingOffsetMeters, 5);
    const hoardingCircle = turfCircle(craneMast, fallbackRadius, {
      steps: 64,
      units: 'meters',
    });
    hoardingRingsWgs84.push(hoardingCircle.geometry.coordinates[0].map((c) => [c[0], c[1]]));
    hoardingAreaSqm = Number(turfArea(hoardingCircle).toFixed(2));
  }

  if (hoardingRingsWgs84.length === 0) {
    throw new CadDxfInputError(
      'Unable to compute hoarding footprint polygon for DXF export.',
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

  const projectedMast = projectRing([craneMast], mode, craneMast, lo19AxisOrientation)[0];
  const projectedJib = projectRing(jibRingWgs84, mode, craneMast, lo19AxisOrientation);
  const projectedHoardings = hoardingRingsWgs84.map((r) =>
    projectRing(r, mode, craneMast, lo19AxisOrientation),
  );
  const projectedMarkers = validConflictMarkers.map((m) => {
    const [projected] = projectRing([m.coordinates], mode, craneMast, lo19AxisOrientation);
    return { ...m, projected };
  });

  const allPts: [number, number][] = [
    projectedMast,
    ...projectedJib,
    ...projectedHoardings.flat(),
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
    { name: DXF_LAYER_CRANE_SWEEP, color: 5, lineType: 'DASHED' }, // Blue dashed crane sweep
    { name: DXF_LAYER_HOARDING_FOOTPRINT, color: 2 }, // Yellow solid hoarding perimeter
    { name: DXF_LAYER_LOGISTICS_CONFLICTS, color: 1 }, // Red conflict callouts
    { name: DXF_LAYER_DISCLAIMER, color: 7 }, // Advisory disclaimer text
  ];

  const handles = createHandleAllocator();
  const tables = buildDxfTables(layerDefs, handles);
  const blocks = buildDxfBlocks(
    tables.modelSpaceBlockRecordHandle,
    tables.paperSpaceBlockRecordHandle,
    handles,
  );
  const ownerHandle = tables.modelSpaceBlockRecordHandle;

  const entities: string[] = [];
  entities.push(
    ...emitClosedLwPolyline(DXF_LAYER_CRANE_SWEEP, projectedJib, ownerHandle, handles, 0),
    ...emitCircle(
      DXF_LAYER_CRANE_SWEEP,
      projectedMast[0],
      projectedMast[1],
      Math.max(1.0, span * 0.015),
      ownerHandle,
      handles,
    ),
  );
  for (const hoardingRing of projectedHoardings) {
    entities.push(
      ...emitClosedLwPolyline(DXF_LAYER_HOARDING_FOOTPRINT, hoardingRing, ownerHandle, handles, 0),
    );
  }

  const textHeight = Math.max(0.8, span * 0.025);
  const markerRadius = Math.max(1.2, Math.min(input.jibRadiusMeters * 0.05, span * 0.015));
  for (const marker of projectedMarkers) {
    const [mx, my] = marker.projected;
    const distTag =
      marker.distanceMeters !== null ? ` (${Math.round(marker.distanceMeters)}m)` : '';
    entities.push(
      ...emitCircle(DXF_LAYER_LOGISTICS_CONFLICTS, mx, my, markerRadius, ownerHandle, handles),
      ...emitText(
        DXF_LAYER_LOGISTICS_CONFLICTS,
        mx + markerRadius * 1.4,
        my + markerRadius * 0.5,
        textHeight * 0.72,
        `CONFLICT [${marker.layer}]: ${marker.label}${distTag}`,
        ownerHandle,
        handles,
      ),
    );
  }

  const labelY = minY - textHeight * 2.4;
  const crsLabel =
    mode === 'utm_34s'
      ? 'EPSG:32734 (UTM 34S, m)'
      : mode === 'georeferenced_lo19'
        ? lo19AxisOrientation === 'cad_right_handed'
          ? 'EPSG:2048 (Lo19 CAD Right-Handed: -Y Easting, -X Northing, m)'
          : 'EPSG:2048 (Lo19 South-Oriented: +Y Westing, +X Southing, m)'
        : 'Local Metric (m, crane mast origin)';
  const neighborLabel =
    typeof input.oversailingNeighborCount === 'number' &&
    Number.isFinite(input.oversailingNeighborCount)
      ? ` | Oversailing Neighbours: ${input.oversailingNeighborCount}`
      : '';

  entities.push(
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY,
      textHeight,
      `SITE LOGISTICS: ${siteName} | Crane Jib R=${input.jibRadiusMeters.toFixed(1)}m (${jibSweepAreaSqm.toFixed(0)} m2) | Hoarding Offset=${input.hoardingOffsetMeters.toFixed(1)}m${neighborLabel}`,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 1.6,
      textHeight * 0.82,
      `CRS: ${crsLabel} | Conflicts Flagged: ${projectedMarkers.length} | Generated: ${retrievedAt.slice(0, 10)}`,
      ownerHandle,
      handles,
    ),
    ...emitText(
      DXF_LAYER_DISCLAIMER,
      minX,
      labelY - textHeight * 3.2,
      textHeight * 0.75,
      DXF_LOGISTICS_DISCLAIMER,
      ownerHandle,
      handles,
    ),
  );

  const objects = buildDxfObjects(handles);
  const handseed = handles.peekNext();

  const dxfLines = [
    ...buildDxfComments(mode, lo19AxisOrientation, retrievedAt),
    ...buildDxfHeader(6, minX, labelY - textHeight * 5.0, maxX, maxY, 0, handseed),
    ...tables.lines,
    ...blocks,
    '0', 'SECTION',
    '2', 'ENTITIES',
    ...entities,
    '0', 'ENDSEC',
    ...objects,
    '0', 'EOF',
  ];

  const width = 240;
  const height = 160;
  const pad = 16;
  const dx = Math.max(maxX - minX, 0.01);
  const dy = Math.max(maxY - minY, 0.01);
  const scale = Math.min((width - pad * 2) / dx, (height - pad * 2) / dy);
  const offsetX = pad + (width - pad * 2 - dx * scale) / 2;
  const offsetY = pad + (height - pad * 2 - dy * scale) / 2;

  const jibSweepSvg = toSvgPath(projectedJib, minX, maxY, scale, 0).replace(
    /([ML])(-?[\d.]+),(-?[\d.]+)/g,
    (_m, cmd: string, sx: string, sy: string) =>
      `${cmd}${(Number(sx) + offsetX).toFixed(1)},${(Number(sy) + offsetY).toFixed(1)}`,
  );
  const hoardingSvg = projectedHoardings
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
      siteName,
      coordinateMode: mode,
      epsg: mode === 'utm_34s' ? 32734 : mode === 'georeferenced_lo19' ? 2048 : null,
      units: 'meters',
      dxfVersion: 'AC1015',
      measurement: 1,
      jibRadiusMeters: input.jibRadiusMeters,
      jibSweepAreaSqm,
      hoardingOffsetMeters: input.hoardingOffsetMeters,
      hoardingAreaSqm,
      oversailingNeighborCount: input.oversailingNeighborCount ?? null,
      conflictMarkerCount: projectedMarkers.length,
      layers: layerDefs.map((l) => l.name),
      disclaimer: DXF_LOGISTICS_DISCLAIMER,
      retrievedAt,
    },
    previewSvgPaths: {
      jibSweep: jibSweepSvg,
      hoardingFootprint: hoardingSvg,
      viewBox: `0 0 ${width} ${height}`,
    },
  };
}
