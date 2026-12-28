/**
 * ============================================================
 * FILE: src/utils/geoExport3d.ts
 * PURPOSE:
 *   Pure client-side, zero-dependency 3D geometry extrusion, polygon
 *   triangulation, glTF 2.0 JSON serialization, and Wavefront OBJ
 *   serialization for CapeWise statutory massing envelopes and parcels.
 *
 * RESPONSIBILITIES:
 *   - Validate EPSG:4326 [lng, lat] coordinates and reject Null Island [0, 0]
 *     or out-of-bounds WGS84 values before calling wgs84ToLo19
 *   - Preserve right-handed Lo19 CAD mapping (Easting = -Y, Northing = -X)
 *     and default 3D mesh exports to local-origin [0, 0] meters to avoid
 *     single-precision Float32 jitter in 3D viewers
 *   - Triangulate simple polygons (including concave footprints and interior
 *     holes) using a deterministic ear-clipping algorithm
 *   - Extrude polygon footprints using height and baseHeight properties into
 *     outward-facing walls, roof caps, and base caps in Y-up meters
 *     (X = Easting, Y = Elevation, Z = -Northing)
 *   - Serialize valid glTF 2.0 JSON with embedded base64 POSITION, NORMAL,
 *     and INDICES buffers, named mesh nodes per erf, and statutory disclaimer
 *   - Serialize valid Wavefront OBJ text with header disclaimer, object
 *     groups, vertices, unit normals, and CCW faces
 *
 * ARCHITECTURE ROLE:
 *   Sibling helper re-exported by src/utils/geoExport.ts and consumed by
 *   3D DXF roof triangulation, Parcel3DMassingCard, SiteAssemblyStudio,
 *   and cadastreExportService.
 *
 * KEY ELEMENTS:
 *   - MeshCoordinateMode, MeshExportOptions, GltfDocument
 *   - triangulatePolygon2D()
 *   - convertGeoJsonToGltf()
 *   - convertGeoJsonToObj()
 *
 * DEPENDENCIES:
 *   - @/services/coordinateTransformService (wgs84ToLo19)
 *   - @/types/domain (isNullIsland, isValidLngLat)
 *   - @/services/ZoningEnvelopeMassingService (DMS_STATUTORY_DISCLAIMER)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON FeatureCollection or Feature with Polygon/MultiPolygon
 *     geometries and height/baseHeight properties
 *   Output:
 *     glTF 2.0 JSON string or Wavefront OBJ text string
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial zero-dependency implementation for 3D CAD/BIM
 *     exports (glTF 2.0 + Wavefront OBJ + shared ear-clipping triangulator).
 *
 * AI AGENT NOTES:
 *   - Do not import Three.js or heavy 3D runtimes so qa:lazy-chunks stays green.
 *   - Always validate coordinates before wgs84ToLo19 and embed
 *     DMS_STATUTORY_DISCLAIMER in glTF asset.extras and OBJ # comments.
 * ============================================================
 */

import { wgs84ToLo19 } from '@/services/coordinateTransformService';
import { isNullIsland, isValidLngLat } from '@/types/domain';
import { DMS_STATUTORY_DISCLAIMER } from '@/services/ZoningEnvelopeMassingService';

export type MeshCoordinateMode = 'local' | 'lo19';

export interface MeshExportOptions {
  /** Coordinate projection mode: local metric origin [0, 0] (default) or Hartebeesthoek94 Lo19 metres. */
  crs?: MeshCoordinateMode;
  /** Optional title written into glTF scene name / OBJ header comments. */
  title?: string;
  /** Fallback extrusion height in metres when a polygon feature has no height property (default 0). */
  defaultHeight?: number;
}

export interface Point2D {
  x: number;
  y: number;
}

export interface Triangle2D {
  a: Point2D;
  b: Point2D;
  c: Point2D;
}

export interface GltfDocument {
  asset: {
    version: '2.0';
    generator: string;
    extras: {
      statutoryDisclaimer: string;
      crs: MeshCoordinateMode;
      coordinateSystem: string;
      axisConvention: string;
      originLo19Meters: { easting: number; northing: number } | null;
      exportedAt: string;
    };
  };
  scene: number;
  scenes: Array<{ name: string; nodes: number[] }>;
  nodes: Array<{
    name: string;
    mesh: number;
    extras?: Record<string, unknown>;
  }>;
  meshes: Array<{
    name: string;
    primitives: Array<{
      attributes: {
        POSITION: number;
        NORMAL: number;
      };
      indices: number;
      mode: number;
      material: number;
    }>;
  }>;
  materials: Array<{
    name: string;
    doubleSided: boolean;
    pbrMetallicRoughness: {
      baseColorFactor: [number, number, number, number];
      metallicFactor: number;
      roughnessFactor: number;
    };
  }>;
  buffers: Array<{
    uri: string;
    byteLength: number;
  }>;
  bufferViews: Array<{
    buffer: number;
    byteOffset: number;
    byteLength: number;
    target: number;
  }>;
  accessors: Array<{
    bufferView: number;
    componentType: number;
    count: number;
    type: 'VEC3' | 'SCALAR';
    min?: number[];
    max?: number[];
  }>;
}

type RawPolygonGeometry =
  | { type: 'Polygon'; coordinates: number[][][] }
  | { type: 'MultiPolygon'; coordinates: number[][][][] };

interface ExtrudedFeatureMesh {
  name: string;
  positions: number[];
  normals: number[];
  indices: number[];
  extras: Record<string, unknown>;
}

const EPS = 1e-9;

// ---------------------------------------------------------------------------
// Coordinate validation & projection (shared invariant)
// ---------------------------------------------------------------------------

function validateAndProjectLo19Cad(coord: unknown, formatLabel: string): Point2D {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new Error(`Malformed coordinate tuple encountered during ${formatLabel} export.`);
  }
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(`Non-finite coordinate [${coord[0]}, ${coord[1]}] rejected for ${formatLabel} export.`);
  }
  if (isNullIsland([lng, lat])) {
    throw new Error(`Null Island [0, 0] coordinates rejected for ${formatLabel} export.`);
  }
  if (!isValidLngLat([lng, lat])) {
    throw new Error(`Coordinates [${lng}, ${lat}] exceed valid WGS84 bounds for ${formatLabel} export.`);
  }
  const lo = wgs84ToLo19(lng, lat);
  // Right-handed CAD mapping: Easting = -Y (Westing), Northing = -X (Southing)
  return { x: -lo.y, y: -lo.x };
}

function stripDuplicateRingVertices(ring: Point2D[]): Point2D[] {
  const cleaned: Point2D[] = [];
  for (const pt of ring) {
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.abs(prev.x - pt.x) > EPS || Math.abs(prev.y - pt.y) > EPS) {
      cleaned.push(pt);
    }
  }
  if (cleaned.length > 2) {
    const first = cleaned[0];
    const last = cleaned[cleaned.length - 1];
    if (Math.abs(first.x - last.x) <= EPS && Math.abs(first.y - last.y) <= EPS) {
      cleaned.pop();
    }
  }
  return cleaned;
}

/**
 * Computes signed area of a 2D ring. Positive = CCW, negative = CW.
 */
export function computeSignedArea2D(ring: readonly Point2D[]): number {
  let sum = 0;
  for (let i = 0; i < ring.length; i++) {
    const p0 = ring[i];
    const p1 = ring[(i + 1) % ring.length];
    sum += p0.x * p1.y - p1.x * p0.y;
  }
  return sum * 0.5;
}

function ensureWinding(ring: Point2D[], wantCcw: boolean): Point2D[] {
  const area = computeSignedArea2D(ring);
  if ((wantCcw && area < 0) || (!wantCcw && area > 0)) {
    return [...ring].reverse();
  }
  return ring;
}

// ---------------------------------------------------------------------------
// Deterministic ear-clipping triangulation (supports concave rings & holes)
// ---------------------------------------------------------------------------

function cross2D(a: Point2D, b: Point2D, c: Point2D): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function pointInTriangle2D(p: Point2D, a: Point2D, b: Point2D, c: Point2D): boolean {
  const d1 = cross2D(a, b, p);
  const d2 = cross2D(b, c, p);
  const d3 = cross2D(c, a, p);
  const hasNeg = d1 < -EPS || d2 < -EPS || d3 < -EPS;
  const hasPos = d1 > EPS || d2 > EPS || d3 > EPS;
  return !(hasNeg && hasPos);
}

function mergeHolesIntoOuter(outerCcw: Point2D[], holesCw: Point2D[][]): Point2D[] {
  let merged = [...outerCcw];
  // Sort holes by rightmost X descending so each bridge connects to a valid outer vertex
  const sortedHoles = [...holesCw]
    .filter((h) => h.length >= 3)
    .map((h) => {
      let maxIdx = 0;
      for (let i = 1; i < h.length; i++) {
        if (h[i].x > h[maxIdx].x) maxIdx = i;
      }
      return { ring: h, maxIdx, maxX: h[maxIdx].x };
    })
    .sort((a, b) => b.maxX - a.maxX);

  for (const holeInfo of sortedHoles) {
    const hole = holeInfo.ring;
    const hIdx = holeInfo.maxIdx;
    const hPt = hole[hIdx];

    // Find closest visible outer vertex to the right (or nearest vertex fallback)
    let bestOuterIdx = 0;
    let bestDistSq = Infinity;
    for (let i = 0; i < merged.length; i++) {
      const oPt = merged[i];
      const dx = oPt.x - hPt.x;
      const dy = oPt.y - hPt.y;
      const distSq = dx * dx + dy * dy;
      if (oPt.x >= hPt.x - EPS && distSq < bestDistSq) {
        bestDistSq = distSq;
        bestOuterIdx = i;
      }
    }
    if (!Number.isFinite(bestDistSq)) {
      for (let i = 0; i < merged.length; i++) {
        const oPt = merged[i];
        const dx = oPt.x - hPt.x;
        const dy = oPt.y - hPt.y;
        const distSq = dx * dx + dy * dy;
        if (distSq < bestDistSq) {
          bestDistSq = distSq;
          bestOuterIdx = i;
        }
      }
    }

    const rotatedHole = [...hole.slice(hIdx), ...hole.slice(0, hIdx)];
    merged = [
      ...merged.slice(0, bestOuterIdx + 1),
      ...rotatedHole,
      rotatedHole[0],
      merged[bestOuterIdx],
      ...merged.slice(bestOuterIdx + 1),
    ];
  }
  return merged;
}

/**
 * Triangulates a 2D polygon (outer ring + optional interior holes) into CCW triangles.
 */
export function triangulatePolygon2D(rings: readonly Point2D[][]): Triangle2D[] {
  if (rings.length === 0) return [];
  const cleanOuter = stripDuplicateRingVertices(rings[0]);
  if (cleanOuter.length < 3) return [];

  const outerCcw = ensureWinding(cleanOuter, true);
  const holesCw = rings
    .slice(1)
    .map((r) => stripDuplicateRingVertices(r))
    .filter((r) => r.length >= 3)
    .map((r) => ensureWinding(r, false));

  const poly = holesCw.length > 0 ? mergeHolesIntoOuter(outerCcw, holesCw) : outerCcw;
  const indices = poly.map((_, i) => i);
  const triangles: Triangle2D[] = [];

  let guard = indices.length * indices.length + 16;
  while (indices.length > 3 && guard > 0) {
    guard--;
    let earFound = false;
    const n = indices.length;

    for (let i = 0; i < n; i++) {
      const prevIdx = indices[(i - 1 + n) % n];
      const currIdx = indices[i];
      const nextIdx = indices[(i + 1) % n];
      const a = poly[prevIdx];
      const b = poly[currIdx];
      const c = poly[nextIdx];

      if (cross2D(a, b, c) <= EPS) continue;

      let containsOther = false;
      for (let j = 0; j < n; j++) {
        const testIdx = indices[j];
        if (testIdx === prevIdx || testIdx === currIdx || testIdx === nextIdx) continue;
        const p = poly[testIdx];
        if (
          (Math.abs(p.x - a.x) <= EPS && Math.abs(p.y - a.y) <= EPS) ||
          (Math.abs(p.x - b.x) <= EPS && Math.abs(p.y - b.y) <= EPS) ||
          (Math.abs(p.x - c.x) <= EPS && Math.abs(p.y - c.y) <= EPS)
        ) {
          continue;
        }
        if (pointInTriangle2D(p, a, b, c)) {
          containsOther = true;
          break;
        }
      }

      if (!containsOther) {
        triangles.push({ a, b, c });
        indices.splice(i, 1);
        earFound = true;
        break;
      }
    }

    if (!earFound) {
      // Degenerate or collinear vertex fallback: clip lowest-area convex corner
      let removed = false;
      for (let i = 0; i < indices.length; i++) {
        const prevIdx = indices[(i - 1 + indices.length) % indices.length];
        const currIdx = indices[i];
        const nextIdx = indices[(i + 1) % indices.length];
        const a = poly[prevIdx];
        const b = poly[currIdx];
        const c = poly[nextIdx];
        if (Math.abs(cross2D(a, b, c)) <= EPS) {
          indices.splice(i, 1);
          removed = true;
          break;
        }
      }
      if (!removed) {
        // Fan fallback for numerical edge cases
        const a = poly[indices[0]];
        for (let k = 1; k < indices.length - 1; k++) {
          const b = poly[indices[k]];
          const c = poly[indices[k + 1]];
          if (Math.abs(cross2D(a, b, c)) > EPS) {
            triangles.push({ a, b, c });
          }
        }
        break;
      }
    }
  }

  if (indices.length === 3) {
    const a = poly[indices[0]];
    const b = poly[indices[1]];
    const c = poly[indices[2]];
    if (Math.abs(cross2D(a, b, c)) > EPS) {
      triangles.push({ a, b, c });
    }
  }

  return triangles;
}

// ---------------------------------------------------------------------------
// Feature extraction & 3D extrusion in right-handed Y-up meters
//   X = Easting, Y = Elevation, Z = -Northing
// ---------------------------------------------------------------------------

function sanitizeNodeName(raw: string): string {
  const cleaned = raw.replace(/[^A-Za-z0-9_.-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'Parcel_Mesh';
}

function resolveFeatureName(props: Record<string, unknown>, id: unknown, index: number): string {
  const erf = props.erfNumber ?? props.ERF_NO ?? props.erfId;
  if (erf !== undefined && erf !== null && String(erf).trim() !== '') {
    return sanitizeNodeName(`ERF_${String(erf).trim()}`);
  }
  const title = props.title ?? props.name ?? props.assemblyName ?? id;
  if (title !== undefined && title !== null && String(title).trim() !== '') {
    return sanitizeNodeName(String(title).trim());
  }
  return `Feature_${index + 1}`;
}

function resolveNumericProp(props: Record<string, unknown>, keys: readonly string[], fallback: number): number {
  for (const key of keys) {
    const val = props[key];
    if (val !== undefined && val !== null && val !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

function pushTriangleYup(
  positions: number[],
  normals: number[],
  indices: number[],
  v0: [number, number, number],
  v1: [number, number, number],
  v2: [number, number, number],
): void {
  const ux = v1[0] - v0[0];
  const uy = v1[1] - v0[1];
  const uz = v1[2] - v0[2];
  const vx = v2[0] - v0[0];
  const vy = v2[1] - v0[1];
  const vz = v2[2] - v0[2];
  let nx = uy * vz - uz * vy;
  let ny = uz * vx - ux * vz;
  let nz = ux * vy - uy * vx;
  const len = Math.hypot(nx, ny, nz);
  if (len <= EPS) return;
  nx /= len;
  ny /= len;
  nz /= len;

  const baseIdx = positions.length / 3;
  positions.push(v0[0], v0[1], v0[2], v1[0], v1[1], v1[2], v2[0], v2[1], v2[2]);
  normals.push(nx, ny, nz, nx, ny, nz, nx, ny, nz);
  indices.push(baseIdx, baseIdx + 1, baseIdx + 2);
}

function extrudePolygonRings(
  rings: Point2D[][],
  baseZ: number,
  topZ: number,
  positions: number[],
  normals: number[],
  indices: number[],
): void {
  const cleanRings = rings
    .map((r) => stripDuplicateRingVertices(r))
    .filter((r) => r.length >= 3);
  if (cleanRings.length === 0) return;

  const orientedRings = cleanRings.map((ring, idx) => ensureWinding(ring, idx === 0));
  const triangles = triangulatePolygon2D(orientedRings);

  const isExtruded = topZ > baseZ + EPS;

  // Roof cap (or flat ground surface if not extruded): CCW in (E, N) -> +Y normal in (E, h, -N)
  const capZ = isExtruded ? topZ : baseZ;
  for (const tri of triangles) {
    pushTriangleYup(
      positions,
      normals,
      indices,
      [tri.a.x, capZ, -tri.a.y],
      [tri.b.x, capZ, -tri.b.y],
      [tri.c.x, capZ, -tri.c.y],
    );
  }

  if (!isExtruded) return;

  // Base cap: reversed winding -> -Y normal
  for (const tri of triangles) {
    pushTriangleYup(
      positions,
      normals,
      indices,
      [tri.a.x, baseZ, -tri.a.y],
      [tri.c.x, baseZ, -tri.c.y],
      [tri.b.x, baseZ, -tri.b.y],
    );
  }

  // Side walls along each oriented ring (outer CCW -> outward normals; holes CW -> inward into hole)
  for (const ring of orientedRings) {
    for (let i = 0; i < ring.length; i++) {
      const p0 = ring[i];
      const p1 = ring[(i + 1) % ring.length];
      if (Math.hypot(p1.x - p0.x, p1.y - p0.y) <= EPS) continue;
      const v0: [number, number, number] = [p0.x, baseZ, -p0.y];
      const v1: [number, number, number] = [p1.x, baseZ, -p1.y];
      const v2: [number, number, number] = [p1.x, topZ, -p1.y];
      const v3: [number, number, number] = [p0.x, topZ, -p0.y];
      pushTriangleYup(positions, normals, indices, v0, v1, v2);
      pushTriangleYup(positions, normals, indices, v0, v2, v3);
    }
  }
}

interface BuiltSceneMeshes {
  meshes: ExtrudedFeatureMesh[];
  crs: MeshCoordinateMode;
  originX: number;
  originY: number;
}

function buildExtrudedSceneMeshes(
  geojson: unknown,
  options: MeshExportOptions,
  formatLabel: string,
): BuiltSceneMeshes {
  const crs: MeshCoordinateMode = options.crs ?? 'local';
  const defaultHeight = options.defaultHeight ?? 0;

  const rawObj = geojson as {
    type?: string;
    features?: unknown[];
    geometry?: unknown;
    properties?: Record<string, unknown>;
    id?: unknown;
  } | null | undefined;

  const rawFeatures: Array<{
    id?: unknown;
    geometry?: RawPolygonGeometry | { type?: string; coordinates?: unknown } | null;
    properties?: Record<string, unknown> | null;
  }> =
    rawObj?.type === 'FeatureCollection' && Array.isArray(rawObj.features)
      ? (rawObj.features as Array<{ id?: unknown; geometry?: RawPolygonGeometry | null; properties?: Record<string, unknown> | null }>)
      : rawObj?.type === 'Feature'
        ? [rawObj as { id?: unknown; geometry?: RawPolygonGeometry | null; properties?: Record<string, unknown> | null }]
        : [];

  interface ProjectedPolyFeature {
    name: string;
    polygons: Point2D[][][];
    baseHeight: number;
    height: number;
    extras: Record<string, unknown>;
  }

  const projected: ProjectedPolyFeature[] = [];
  let minX = Infinity;
  let minY = Infinity;

  const trackOrigin = (pt: Point2D): void => {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
  };

  for (let idx = 0; idx < rawFeatures.length; idx++) {
    const feat = rawFeatures[idx];
    if (!feat || !feat.geometry) continue;
    const geom = feat.geometry;
    const props = (feat.properties ?? {}) as Record<string, unknown>;

    const polygons: Point2D[][][] = [];
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      const rings: Point2D[][] = [];
      for (const ring of geom.coordinates as number[][][]) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const projRing = ring.map((c) => {
          const pt = validateAndProjectLo19Cad(c, formatLabel);
          trackOrigin(pt);
          return pt;
        });
        const clean = stripDuplicateRingVertices(projRing);
        if (clean.length >= 3) rings.push(clean);
      }
      if (rings.length > 0) polygons.push(rings);
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      for (const poly of geom.coordinates as number[][][][]) {
        if (!Array.isArray(poly)) continue;
        const rings: Point2D[][] = [];
        for (const ring of poly) {
          if (!Array.isArray(ring) || ring.length < 3) continue;
          const projRing = ring.map((c) => {
            const pt = validateAndProjectLo19Cad(c, formatLabel);
            trackOrigin(pt);
            return pt;
          });
          const clean = stripDuplicateRingVertices(projRing);
          if (clean.length >= 3) rings.push(clean);
        }
        if (rings.length > 0) polygons.push(rings);
      }
    } else if (geom.type === 'Point' && Array.isArray(geom.coordinates)) {
      // Validate coordinate invariants even on non-extrudable points
      validateAndProjectLo19Cad(geom.coordinates, formatLabel);
      continue;
    } else if (geom.type === 'LineString' && Array.isArray(geom.coordinates)) {
      for (const c of geom.coordinates as number[][]) {
        validateAndProjectLo19Cad(c, formatLabel);
      }
      continue;
    } else {
      continue;
    }

    if (polygons.length === 0) continue;

    const baseHeight = resolveNumericProp(props, ['baseHeight', 'baseElevation', 'minHeight'], 0);
    const rawHeight = resolveNumericProp(
      props,
      ['height', 'maxHeightMeters', 'extrusionHeight', 'maxPermissibleHeightMeters'],
      defaultHeight,
    );
    const height = Math.max(baseHeight, rawHeight);

    projected.push({
      name: resolveFeatureName(props, feat.id, idx),
      polygons,
      baseHeight,
      height,
      extras: {
        erfNumber: props.erfNumber ?? props.ERF_NO ?? null,
        zoningCode: props.zoningCode ?? props.zoning ?? null,
        baseHeightMeters: baseHeight,
        heightMeters: height,
        layer: props.dxfLayer ?? 'MASSING_ENVELOPE_3D',
      },
    });
  }

  if (projected.length === 0 || !Number.isFinite(minX)) {
    throw new Error(`No valid polygon geometry available for ${formatLabel} export.`);
  }

  const originX = crs === 'local' ? minX : 0;
  const originY = crs === 'local' ? minY : 0;

  const meshes: ExtrudedFeatureMesh[] = [];
  for (const item of projected) {
    const positions: number[] = [];
    const normals: number[] = [];
    const indices: number[] = [];

    for (const rings of item.polygons) {
      const shiftedRings = rings.map((ring) =>
        ring.map((pt) => ({ x: pt.x - originX, y: pt.y - originY })),
      );
      extrudePolygonRings(shiftedRings, item.baseHeight, item.height, positions, normals, indices);
    }

    if (positions.length > 0 && indices.length > 0) {
      meshes.push({
        name: item.name,
        positions,
        normals,
        indices,
        extras: item.extras,
      });
    }
  }

  if (meshes.length === 0) {
    throw new Error(`Unable to triangulate valid 3D geometry for ${formatLabel} export.`);
  }

  return { meshes, crs, originX, originY };
}

// ---------------------------------------------------------------------------
// Base64 encoding (works in both browser and Node without dependencies)
// ---------------------------------------------------------------------------

function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
  }
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function align4(byteLength: number): number {
  return (byteLength + 3) & ~3;
}

// ---------------------------------------------------------------------------
// glTF 2.0 JSON Serializer
// ---------------------------------------------------------------------------

/**
 * Serializes a GeoJSON FeatureCollection or Feature into a valid glTF 2.0 JSON
 * string with embedded base64 POSITION and NORMAL buffers, named mesh nodes per
 * erf, and Y-up right-handed meters (X = Easting, Y = Elevation, Z = -Northing).
 */
export function convertGeoJsonToGltf(geojson: unknown, options: MeshExportOptions = {}): string {
  const { meshes, crs, originX, originY } = buildExtrudedSceneMeshes(geojson, options, 'glTF');

  const chunks: Uint8Array[] = [];
  let totalByteLength = 0;

  const bufferViews: GltfDocument['bufferViews'] = [];
  const accessors: GltfDocument['accessors'] = [];
  const gltfMeshes: GltfDocument['meshes'] = [];
  const nodes: GltfDocument['nodes'] = [];

  const appendTypedArray = (arr: Float32Array | Uint32Array, target: number): number => {
    const rawBytes = new Uint8Array(arr.buffer, arr.byteOffset, arr.byteLength);
    const byteOffset = totalByteLength;
    const paddedLength = align4(rawBytes.byteLength);
    if (paddedLength === rawBytes.byteLength) {
      chunks.push(rawBytes);
    } else {
      const padded = new Uint8Array(paddedLength);
      padded.set(rawBytes);
      chunks.push(padded);
    }
    totalByteLength += paddedLength;

    const viewIdx = bufferViews.length;
    bufferViews.push({
      buffer: 0,
      byteOffset,
      byteLength: rawBytes.byteLength,
      target,
    });
    return viewIdx;
  };

  for (let i = 0; i < meshes.length; i++) {
    const m = meshes[i];
    const posArr = new Float32Array(m.positions);
    const normArr = new Float32Array(m.normals);
    const idxArr = new Uint32Array(m.indices);

    let minX = Infinity;
    let minY = Infinity;
    let minZ = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let k = 0; k < posArr.length; k += 3) {
      const x = posArr[k];
      const y = posArr[k + 1];
      const z = posArr[k + 2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }

    const posView = appendTypedArray(posArr, 34962); // ARRAY_BUFFER
    const normView = appendTypedArray(normArr, 34962); // ARRAY_BUFFER
    const idxView = appendTypedArray(idxArr, 34963); // ELEMENT_ARRAY_BUFFER

    const posAccessor = accessors.length;
    accessors.push({
      bufferView: posView,
      componentType: 5126, // FLOAT
      count: posArr.length / 3,
      type: 'VEC3',
      min: [minX, minY, minZ],
      max: [maxX, maxY, maxZ],
    });

    const normAccessor = accessors.length;
    accessors.push({
      bufferView: normView,
      componentType: 5126, // FLOAT
      count: normArr.length / 3,
      type: 'VEC3',
    });

    const idxAccessor = accessors.length;
    accessors.push({
      bufferView: idxView,
      componentType: 5125, // UNSIGNED_INT
      count: idxArr.length,
      type: 'SCALAR',
    });

    const meshIdx = gltfMeshes.length;
    gltfMeshes.push({
      name: m.name,
      primitives: [
        {
          attributes: {
            POSITION: posAccessor,
            NORMAL: normAccessor,
          },
          indices: idxAccessor,
          mode: 4, // TRIANGLES
          material: 0,
        },
      ],
    });

    nodes.push({
      name: m.name,
      mesh: meshIdx,
      extras: m.extras,
    });
  }

  const combinedBuffer = new Uint8Array(totalByteLength);
  let cursor = 0;
  for (const chunk of chunks) {
    combinedBuffer.set(chunk, cursor);
    cursor += chunk.byteLength;
  }

  const base64Uri = `data:application/octet-stream;base64,${uint8ArrayToBase64(combinedBuffer)}`;

  const doc: GltfDocument = {
    asset: {
      version: '2.0',
      generator: 'CapeWise Urban Property Intelligence 3D Exporter',
      extras: {
        statutoryDisclaimer: DMS_STATUTORY_DISCLAIMER,
        crs,
        coordinateSystem:
          crs === 'local'
            ? 'Local Metric Origin [0, 0] shifted from EPSG:2048 Hartebeesthoek94 Lo19'
            : 'EPSG:2048 Hartebeesthoek94 Lo19 (Metres)',
        axisConvention: 'Y-up right-handed meters (X = Easting, Y = Elevation, Z = -Northing)',
        originLo19Meters: crs === 'local' ? { easting: Number(originX.toFixed(3)), northing: Number(originY.toFixed(3)) } : null,
        exportedAt: new Date().toISOString(),
      },
    },
    scene: 0,
    scenes: [
      {
        name: options.title ?? 'CapeWise 3D Site Massing',
        nodes: nodes.map((_, idx) => idx),
      },
    ],
    nodes,
    meshes: gltfMeshes,
    materials: [
      {
        name: 'CapeWise_Massing_Envelope',
        doubleSided: false,
        pbrMetallicRoughness: {
          baseColorFactor: [0.055, 0.596, 0.851, 0.85],
          metallicFactor: 0.05,
          roughnessFactor: 0.7,
        },
      },
    ],
    buffers: [
      {
        uri: base64Uri,
        byteLength: totalByteLength,
      },
    ],
    bufferViews,
    accessors,
  };

  return JSON.stringify(doc, null, 2);
}

// ---------------------------------------------------------------------------
// Wavefront OBJ Serializer
// ---------------------------------------------------------------------------

/**
 * Serializes a GeoJSON FeatureCollection or Feature into Wavefront OBJ text
 * with outward-facing CCW triangles, unit normals, named object groups per erf,
 * and right-handed Y-up meters (X = Easting, Y = Elevation, Z = -Northing).
 */
export function convertGeoJsonToObj(geojson: unknown, options: MeshExportOptions = {}): string {
  const { meshes, crs, originX, originY } = buildExtrudedSceneMeshes(geojson, options, 'OBJ');

  const lines: string[] = [];
  lines.push(`# ${options.title ?? 'CapeWise Urban Property Intelligence — 3D Massing OBJ Export'}`);
  if (crs === 'local') {
    lines.push(
      `# CRS: Local Metric Origin [0, 0] (Metres) shifted from EPSG:2048 Lo19 CAD Origin (${originX.toFixed(3)}, ${originY.toFixed(3)})`,
    );
  } else {
    lines.push('# CRS: EPSG:2048 Hartebeesthoek94 Lo19 (Metres) — CAD Easting=-Y(Westing), Northing=-X(Southing)');
  }
  lines.push('# Axes: Y-up right-handed meters (X = Easting, Y = Elevation, Z = -Northing)');
  lines.push(`# ExportedAt: ${new Date().toISOString()}`);
  lines.push(`# ${DMS_STATUTORY_DISCLAIMER}`);
  lines.push('');

  const fmt = (n: number): string => (Math.abs(n) < 1e-12 ? 0 : n).toFixed(4);

  let vertexOffset = 1;
  let normalOffset = 1;

  for (const m of meshes) {
    lines.push(`o ${m.name}`);
    const vertCount = m.positions.length / 3;

    for (let i = 0; i < m.positions.length; i += 3) {
      lines.push(`v ${fmt(m.positions[i])} ${fmt(m.positions[i + 1])} ${fmt(m.positions[i + 2])}`);
    }
    for (let i = 0; i < m.normals.length; i += 3) {
      lines.push(`vn ${fmt(m.normals[i])} ${fmt(m.normals[i + 1])} ${fmt(m.normals[i + 2])}`);
    }
    for (let i = 0; i < m.indices.length; i += 3) {
      const i0 = m.indices[i];
      const i1 = m.indices[i + 1];
      const i2 = m.indices[i + 2];
      const v0 = vertexOffset + i0;
      const v1 = vertexOffset + i1;
      const v2 = vertexOffset + i2;
      const n0 = normalOffset + i0;
      const n1 = normalOffset + i1;
      const n2 = normalOffset + i2;
      lines.push(`f ${v0}//${n0} ${v1}//${n1} ${v2}//${n2}`);
    }

    vertexOffset += vertCount;
    normalOffset += vertCount;
    lines.push('');
  }

  return `${lines.join('\n')}\n`;
}
