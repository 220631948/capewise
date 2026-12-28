/**
 * ============================================================
 * FILE: src/utils/geoExport.ts
 * PURPOSE:
 *   Converts nested GeoJSON features into tabular CSV, KML, and AutoCAD R2000
 *   ASCII DXF export strings for use in industrial CAD/GIS software or
 *   spreadsheet editors like Excel.
 *
 * RESPONSIBILITIES:
 *   - Flatten GeoJSON FeatureCollections into CSV with computed lat/lng and property columns
 *   - Serialize points, lines, polygons, and multipolygons into KML Placemarks
 *   - Serialize points, lines, polygons, and multipolygons into AutoCAD R2000 ASCII DXF
 *     with Hartebeesthoek94 Lo19 (EPSG:2048), local metric origin [0,0], or WGS84 coordinates
 *   - Organize DXF entities into named CAD layers and emit TEXT annotations
 *
 * ARCHITECTURE ROLE:
 *   Client-side export utility for property boundaries, drawings, annotations, and overlays.
 *
 * KEY ELEMENTS:
 *   - convertGeoJsonToCsv()
 *   - convertGeoJsonToKml()
 *   - convertGeoJsonToDxf()
 *   - mapRegistryCategoryToDxfLayer()
 *   - DxfCoordinateMode, DxfLayerName, DxfExportOptions
 *
 * DEPENDENCIES:
 *   - @/services/coordinateTransformService (wgs84ToLo19)
 *   - @/types/domain (isNullIsland, isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON object (FeatureCollection or single Feature) and optional DxfExportOptions
 *   Output:
 *     CSV string, KML XML string, or AutoCAD R2000 ASCII DXF string
 *
 * CHANGE NOTES:
 *   - CSV lat/lng for polygons use the first ring's first coordinate (approximate).
 *   - CSV string values are double-quoted with escaped quotes.
 *   - DXF maps South African Lo19 Westing/Southing (y, x) to right-handed CAD
 *     Easting/Northing (-y, -x) so parcels are not mirrored in AutoCAD/LibreCAD/QGIS.
 *   - DXF rejects Null Island [0, 0] coordinates and skips geometry-less features.
 *
 * AI AGENT NOTES:
 *   - KML feature naming prefers properties.title / erfNumber / name, then feature id.
 *   - DXF layer routing honours explicit properties.dxfLayer, then infers from properties.
 * ============================================================
 */
import { wgs84ToLo19 } from '@/services/coordinateTransformService';
import { isNullIsland, isValidLngLat } from '@/types/domain';
import { DMS_STATUTORY_DISCLAIMER } from '@/services/ZoningEnvelopeMassingService';
import { triangulatePolygon2D } from './geoExport3d';

export {
  convertGeoJsonToGltf,
  convertGeoJsonToObj,
  triangulatePolygon2D,
  type MeshCoordinateMode,
  type MeshExportOptions,
  type GltfDocument,
} from './geoExport3d';

export type DxfCoordinateMode = 'lo19' | 'local' | 'wgs84';
export type DxfDimensionMode = '2d' | '3d';

export type DxfLayerName =
  | 'ERF_BOUNDARY'
  | 'DRAWINGS'
  | 'ANNOTATIONS'
  | 'LABELS'
  | 'ZONING_OVERLAY'
  | 'INFRASTRUCTURE'
  | 'ENVIRONMENT'
  | 'RISK_HAZARD'
  | 'LAND_USE'
  | 'TRANSPORT'
  | 'SETBACK_LINE'
  | 'BUILDABLE_FOOTPRINT'
  | 'MASSING_ENVELOPE_3D'
  | 'CONTOURS';

export interface DxfExportOptions {
  /** Coordinate projection mode: Hartebeesthoek94 Lo19 metres (default), local metric [0,0], or WGS84 degrees. */
  crs?: DxfCoordinateMode;
  /** Output dimensionality: flat 2D LWPOLYLINE (default '2d') or 3D POLYLINE + 3DFACE extrusion ('3d'). */
  mode?: DxfDimensionMode;
  /** Default layer when feature properties do not indicate a specific layer. */
  defaultLayer?: DxfLayerName;
  /** Emit TEXT labels for erfNumber, SG26 code, area, and annotations on LABELS layer (default true). */
  includeLabels?: boolean;
  /** Optional title written into the DXF 999 comment header. */
  title?: string;
}

export const DXF_LAYERS: ReadonlyArray<{ name: DxfLayerName; color: number }> = [
  { name: 'ERF_BOUNDARY', color: 1 },        // Red
  { name: 'DRAWINGS', color: 5 },            // Blue
  { name: 'ANNOTATIONS', color: 6 },         // Magenta
  { name: 'LABELS', color: 7 },              // White / Black
  { name: 'ZONING_OVERLAY', color: 3 },      // Green
  { name: 'INFRASTRUCTURE', color: 4 },      // Cyan
  { name: 'ENVIRONMENT', color: 82 },        // Forest Green
  { name: 'RISK_HAZARD', color: 30 },        // Orange
  { name: 'LAND_USE', color: 2 },            // Yellow
  { name: 'TRANSPORT', color: 140 },         // Steel Blue
  { name: 'SETBACK_LINE', color: 40 },       // Amber
  { name: 'BUILDABLE_FOOTPRINT', color: 92 }, // Emerald Green
  { name: 'MASSING_ENVELOPE_3D', color: 150 }, // Ocean Blue
  { name: 'CONTOURS', color: 252 },          // Mid Grey
];

/**
 * Maps a canonical mapLayerRegistry category to its dedicated AutoCAD DXF layer.
 */
export function mapRegistryCategoryToDxfLayer(category: string | undefined | null): DxfLayerName {
  switch (String(category ?? '').trim().toLowerCase()) {
    case 'cadastre':
      return 'ERF_BOUNDARY';
    case 'zoning':
      return 'ZONING_OVERLAY';
    case 'infrastructure':
      return 'INFRASTRUCTURE';
    case 'environment':
      return 'ENVIRONMENT';
    case 'risk':
      return 'RISK_HAZARD';
    case 'landuse':
    case 'land_use':
    case 'land use':
      return 'LAND_USE';
    case 'transport':
      return 'TRANSPORT';
    default:
      return 'ZONING_OVERLAY';
  }
}
export function convertGeoJsonToCsv(geojson: any): string {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return 'id,latitude,longitude,properties\n';
  }
  
  const features = geojson.features;
  
  // Collect all unique property keys
  const propKeysSet = new Set<string>();
  features.forEach((f: any) => {
    if (f.properties) {
      Object.keys(f.properties).forEach(k => propKeysSet.add(k));
    }
  });
  const propKeys = Array.from(propKeysSet);
  
  // Headers: id, latitude, longitude, and then the property keys
  const headers = ['id', 'latitude', 'longitude', ...propKeys];
  
  const rows = features.map((f: any) => {
    let lat = '';
    let lng = '';
    
    if (f.geometry) {
      if (f.geometry.type === 'Point') {
        lng = String(f.geometry.coordinates[0]);
        lat = String(f.geometry.coordinates[1]);
      } else if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
        // Compute approximate centroid from first ring coord boundary for CSV plotting
        try {
          const coords = f.geometry.type === 'Polygon' 
            ? f.geometry.coordinates[0][0]
            : f.geometry.coordinates[0][0][0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore centroid fallback
        }
      } else if (f.geometry.type === 'LineString' || f.geometry.type === 'MultiPoint') {
        try {
          const coords = f.geometry.coordinates[0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore
        }
      } else if (f.geometry.type === 'MultiLineString') {
        try {
          const coords = f.geometry.coordinates[0]?.[0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore
        }
      }
    }
    
    const rowValues = [
      f.id || f.properties?.id || f.properties?.OBJECTID || '',
      lat,
      lng,
      ...propKeys.map(k => {
        const val = f.properties?.[k];
        if (val === undefined || val === null) return '';
        if (typeof val === 'object') return `"${JSON.stringify(val).replace(/"/g, '""')}"`;
        return `"${String(val).replace(/"/g, '""')}"`;
      })
    ];
    
    return rowValues.join(',');
  });
  
  return [headers.join(','), ...rows].join('\n');
}

export function convertGeoJsonToKml(geojson: any): string {
  let kml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  kml += `<kml xmlns="http://www.opengis.net/kml/2.2">\n`;
  kml += `  <Document>\n`;
  kml += `    <name>CapeWise Exported Property Boundaries</name>\n`;
  kml += `    <description>Exported boundaries and drawings from CapeWise Urban Property Intelligence GIS</description>\n`;

  const features = geojson?.features || (geojson ? [geojson] : []);

  features.forEach((f: any, idx: number) => {
    const name = f.properties?.title || f.properties?.erfNumber || f.properties?.name || f.id || `Feature_${idx + 1}`;
    const desc = Object.entries(f.properties || {})
      .map(([k, v]) => `<b>${k}:</b> ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join('<br/>');

    kml += `    <Placemark>\n`;
    kml += `      <name>${name}</name>\n`;
    kml += `      <description><![CDATA[${desc}]]></description>\n`;

    if (f.geometry) {
      const type = f.geometry.type;
      const coords = f.geometry.coordinates;

      if (type === 'Point') {
        kml += `      <Point>\n`;
        kml += `        <coordinates>${coords[0]},${coords[1]},0</coordinates>\n`;
        kml += `      </Point>\n`;
      } else if (type === 'LineString') {
        kml += `      <LineString>\n`;
        kml += `        <tessellate>1</tessellate>\n`;
        kml += `        <coordinates>\n`;
        coords.forEach((coord: number[]) => {
          kml += `          ${coord[0]},${coord[1]},0\n`;
        });
        kml += `        </coordinates>\n`;
        kml += `      </LineString>\n`;
      } else if (type === 'Polygon') {
        kml += `      <Polygon>\n`;
        kml += `        <outerBoundaryIs>\n`;
        kml += `          <LinearRing>\n`;
        kml += `            <coordinates>\n`;
        coords[0].forEach((coord: number[]) => {
          kml += `              ${coord[0]},${coord[1]},0\n`;
        });
        kml += `            </coordinates>\n`;
        kml += `          </LinearRing>\n`;
        kml += `        </outerBoundaryIs>\n`;
        kml += `      </Polygon>\n`;
      } else if (type === 'MultiPoint') {
        kml += `      <MultiGeometry>\n`;
        coords.forEach((coord: number[]) => {
          kml += `        <Point>\n`;
          kml += `          <coordinates>${coord[0]},${coord[1]},0</coordinates>\n`;
          kml += `        </Point>\n`;
        });
        kml += `      </MultiGeometry>\n`;
      } else if (type === 'MultiLineString') {
        kml += `      <MultiGeometry>\n`;
        coords.forEach((lineCoords: number[][]) => {
          kml += `        <LineString>\n`;
          kml += `          <tessellate>1</tessellate>\n`;
          kml += `          <coordinates>\n`;
          lineCoords.forEach((coord: number[]) => {
            kml += `            ${coord[0]},${coord[1]},0\n`;
          });
          kml += `          </coordinates>\n`;
          kml += `        </LineString>\n`;
        });
        kml += `      </MultiGeometry>\n`;
      } else if (type === 'MultiPolygon') {
        kml += `      <MultiGeometry>\n`;
        coords.forEach((polygonCoords: any) => {
          kml += `        <Polygon>\n`;
          kml += `          <outerBoundaryIs>\n`;
          kml += `            <LinearRing>\n`;
          kml += `              <coordinates>\n`;
          polygonCoords[0].forEach((coord: number[]) => {
            kml += `                ${coord[0]},${coord[1]},0\n`;
          });
          kml += `              </coordinates>\n`;
          kml += `            </LinearRing>\n`;
          kml += `          </outerBoundaryIs>\n`;
          kml += `        </Polygon>\n`;
        });
        kml += `      </MultiGeometry>\n`;
      }
    }
    kml += `    </Placemark>\n`;
  });

  kml += `  </Document>\n`;
  kml += `</kml>\n`;
  return kml;
}

// ---------------------------------------------------------------------------
// AutoCAD R2000 (AC1015) ASCII DXF serializer
// ---------------------------------------------------------------------------

interface CadPoint2D {
  x: number;
  y: number;
  z?: number;
}

type RawCoord = [number, number] | [number, number, number];

type RawGeometry =
  | { type: 'Point'; coordinates: RawCoord }
  | { type: 'MultiPoint'; coordinates: RawCoord[] }
  | { type: 'LineString'; coordinates: RawCoord[] }
  | { type: 'MultiLineString'; coordinates: RawCoord[][] }
  | { type: 'Polygon'; coordinates: RawCoord[][] }
  | { type: 'MultiPolygon'; coordinates: RawCoord[][][] };

interface ProjectedEntity {
  layer: DxfLayerName;
  geometry:
    | { type: 'Point'; point: CadPoint2D }
    | { type: 'MultiPoint'; points: CadPoint2D[] }
    | { type: 'LineString'; points: CadPoint2D[] }
    | { type: 'MultiLineString'; lines: CadPoint2D[][] }
    | { type: 'Polygon'; rings: CadPoint2D[][] }
    | { type: 'MultiPolygon'; polygons: CadPoint2D[][][] };
  properties: Record<string, unknown>;
}

const VALID_DXF_LAYERS = new Set<string>(DXF_LAYERS.map((l) => l.name));

function sanitizeDxfText(value: string): string {
  return value.replace(/[\r\n\t]+/g, ' ').trim();
}

export function resolveDxfLayer(
  properties: Record<string, unknown> | null | undefined,
  defaultLayer: DxfLayerName,
): DxfLayerName {
  if (!properties) return defaultLayer;
  const explicit = properties.dxfLayer;
  if (typeof explicit === 'string' && VALID_DXF_LAYERS.has(explicit)) {
    return explicit as DxfLayerName;
  }
  const category = String(properties.layerCategory ?? properties.dxfCategory ?? '').trim().toLowerCase();
  if (category === 'cadastre') return 'ERF_BOUNDARY';
  if (category === 'zoning') return 'ZONING_OVERLAY';
  if (category === 'infrastructure') return 'INFRASTRUCTURE';
  if (category === 'environment') return 'ENVIRONMENT';
  if (category === 'risk') return 'RISK_HAZARD';
  if (category === 'landuse' || category === 'land_use' || category === 'land use') return 'LAND_USE';
  if (category === 'transport') return 'TRANSPORT';
  if (category === 'setback' || category === 'setback_line') return 'SETBACK_LINE';
  if (category === 'buildable' || category === 'buildable_footprint') return 'BUILDABLE_FOOTPRINT';
  if (category === 'massing' || category === 'massing_envelope_3d') return 'MASSING_ENVELOPE_3D';
  if (category === 'contour' || category === 'contours') return 'CONTOURS';
  if (category === 'annotation') return 'ANNOTATIONS';
  if (category === 'drawing') return 'DRAWINGS';

  const layerStr = String(properties.layer ?? properties.layerName ?? '').toLowerCase();
  if (layerStr.includes('setback')) {
    return 'SETBACK_LINE';
  }
  if (layerStr.includes('buildable') || layerStr.includes('footprint')) {
    return 'BUILDABLE_FOOTPRINT';
  }
  if (layerStr.includes('massing') || layerStr.includes('envelope')) {
    return 'MASSING_ENVELOPE_3D';
  }
  if (layerStr.includes('contour')) {
    return 'CONTOURS';
  }
  if (layerStr.includes('infrastructure') || layerStr.includes('substation') || layerStr.includes('utility')) {
    return 'INFRASTRUCTURE';
  }
  if (layerStr.includes('environment') || layerStr.includes('heritage') || layerStr.includes('park') || layerStr.includes('biodiversity')) {
    return 'ENVIRONMENT';
  }
  if (layerStr.includes('flood') || layerStr.includes('risk') || layerStr.includes('hazard') || layerStr.includes('wildfire')) {
    return 'RISK_HAZARD';
  }
  if (layerStr.includes('transport') || layerStr.includes('transit') || layerStr.includes('rail') || layerStr.includes('myciti') || layerStr.includes('taxi')) {
    return 'TRANSPORT';
  }
  if (layerStr.includes('land use') || layerStr.includes('landuse')) {
    return 'LAND_USE';
  }
  if (layerStr.includes('zoning') || Boolean(properties.zoningOverlay)) {
    return 'ZONING_OVERLAY';
  }
  if (
    properties.type === 'annotation' ||
    (properties.text !== undefined && !properties.erfNumber && !properties.ERF_NO)
  ) {
    return 'ANNOTATIONS';
  }
  if (
    Boolean(properties.geometryType) ||
    (Boolean(properties.title) && !properties.erfNumber && !properties.ERF_NO && !properties.layer && !properties.layerName)
  ) {
    return 'DRAWINGS';
  }
  if (
    properties.erfNumber !== undefined ||
    properties.ERF_NO !== undefined ||
    properties.erfId !== undefined ||
    properties.sg26Code !== undefined ||
    properties.SG26_CODE !== undefined
  ) {
    return 'ERF_BOUNDARY';
  }
  return defaultLayer;
}

function validateAndProjectCoord(coord: unknown, crs: DxfCoordinateMode): CadPoint2D {
  if (!Array.isArray(coord) || coord.length < 2) {
    throw new Error('Malformed coordinate tuple encountered during DXF export.');
  }
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
    throw new Error(`Non-finite coordinate [${coord[0]}, ${coord[1]}] rejected for DXF export.`);
  }
  if (isNullIsland([lng, lat])) {
    throw new Error('Null Island [0, 0] coordinates rejected for DXF export.');
  }
  if (!isValidLngLat([lng, lat])) {
    throw new Error(`Coordinates [${lng}, ${lat}] exceed valid WGS84 bounds for DXF export.`);
  }
  const rawZ = coord.length >= 3 && coord[2] !== undefined && coord[2] !== null ? Number(coord[2]) : undefined;
  const z = rawZ !== undefined && Number.isFinite(rawZ) ? rawZ : undefined;
  if (crs === 'wgs84') {
    return z !== undefined ? { x: lng, y: lat, z } : { x: lng, y: lat };
  }
  // Map South African Lo19 Westing (Y) and Southing (X) to right-handed CAD
  // Easting (-Y) and Northing (-X) so parcels are never mirrored in AutoCAD.
  const lo = wgs84ToLo19(lng, lat);
  return z !== undefined ? { x: -lo.y, y: -lo.x, z } : { x: -lo.y, y: -lo.x };
}

function resolveFeatureNumber(props: Record<string, unknown>, keys: readonly string[], fallback: number): number {
  for (const key of keys) {
    const val = props[key];
    if (val !== undefined && val !== null && val !== '') {
      const n = Number(val);
      if (Number.isFinite(n)) return n;
    }
  }
  return fallback;
}

function stripClosingDuplicate(ring: CadPoint2D[]): CadPoint2D[] {
  if (ring.length > 2) {
    const first = ring[0];
    const last = ring[ring.length - 1];
    if (Math.abs(first.x - last.x) < 1e-9 && Math.abs(first.y - last.y) < 1e-9) {
      return ring.slice(0, -1);
    }
  }
  return ring;
}

function computeRingCentroid(ring: CadPoint2D[]): CadPoint2D {
  const pts = stripClosingDuplicate(ring);
  if (pts.length === 0) return { x: 0, y: 0 };
  let sumX = 0;
  let sumY = 0;
  for (const p of pts) {
    sumX += p.x;
    sumY += p.y;
  }
  return { x: sumX / pts.length, y: sumY / pts.length };
}

function computeRingSpan(ring: CadPoint2D[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const p of ring) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }
  if (!Number.isFinite(minX)) return 0;
  return Math.min(maxX - minX, maxY - minY);
}

function buildFeatureLabelLines(properties: Record<string, unknown>, layer: DxfLayerName): string[] {
  const lines: string[] = [];
  const erf = properties.erfNumber ?? properties.ERF_NO ?? properties.erfId;
  if (erf !== undefined && erf !== null && String(erf).trim() !== '') {
    lines.push(`ERF ${sanitizeDxfText(String(erf))}`);
  }
  const sg26 = properties.sg26Code ?? properties.SG26_CODE;
  if (typeof sg26 === 'string' && sg26.trim() !== '') {
    lines.push(`SG: ${sanitizeDxfText(sg26)}`);
  }
  const areaVal = properties.areaSqm ?? properties.extentM2 ?? properties.extent;
  if (typeof areaVal === 'number' && Number.isFinite(areaVal) && areaVal > 0) {
    lines.push(`${Math.round(areaVal)} m2`);
  }
  if (lines.length === 0) {
    const title = properties.title ?? properties.name ?? properties.class;
    if (typeof title === 'string' && title.trim() !== '') {
      lines.push(sanitizeDxfText(title));
    }
    const text = properties.text;
    if (layer === 'ANNOTATIONS' && typeof text === 'string' && text.trim() !== '') {
      lines.push(sanitizeDxfText(text));
    }
  }
  return lines;
}

/**
 * Serializes a GeoJSON FeatureCollection or Feature into an AutoCAD R2000 (AC1015)
 * ASCII DXF string with named CAD layers, closed LWPOLYLINE rings, and TEXT labels.
 */
export function convertGeoJsonToDxf(geojson: unknown, options: DxfExportOptions = {}): string {
  const crs: DxfCoordinateMode = options.crs ?? 'lo19';
  const mode: DxfDimensionMode = options.mode ?? '2d';
  const is3d = mode === '3d';
  const defaultLayer: DxfLayerName = options.defaultLayer ?? 'ERF_BOUNDARY';
  const includeLabels = options.includeLabels ?? true;

  const rawObj = geojson as { type?: string; features?: unknown[]; geometry?: unknown; properties?: Record<string, unknown> } | null | undefined;
  const rawFeatures: Array<{ geometry?: RawGeometry | null; properties?: Record<string, unknown> | null }> =
    rawObj?.type === 'FeatureCollection' && Array.isArray(rawObj.features)
      ? (rawObj.features as Array<{ geometry?: RawGeometry | null; properties?: Record<string, unknown> | null }>)
      : rawObj?.type === 'Feature'
        ? [rawObj as { geometry?: RawGeometry | null; properties?: Record<string, unknown> | null }]
        : [];

  const projected: ProjectedEntity[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  const trackBounds = (pt: CadPoint2D): void => {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.y > maxY) maxY = pt.y;
  };

  for (const feat of rawFeatures) {
    if (!feat || !feat.geometry) {
      // Skip geometry-less records safely
      continue;
    }
    const geom = feat.geometry;
    const props = (feat.properties ?? {}) as Record<string, unknown>;
    const layer = resolveDxfLayer(props, defaultLayer);

    if (geom.type === 'Point') {
      const point = validateAndProjectCoord(geom.coordinates, crs);
      trackBounds(point);
      projected.push({ layer, geometry: { type: 'Point', point }, properties: props });
    } else if (geom.type === 'MultiPoint') {
      if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) continue;
      const points = geom.coordinates.map((c) => {
        const pt = validateAndProjectCoord(c, crs);
        trackBounds(pt);
        return pt;
      });
      projected.push({ layer, geometry: { type: 'MultiPoint', points }, properties: props });
    } else if (geom.type === 'LineString') {
      if (!Array.isArray(geom.coordinates) || geom.coordinates.length < 2) continue;
      const points = geom.coordinates.map((c) => {
        const pt = validateAndProjectCoord(c, crs);
        trackBounds(pt);
        return pt;
      });
      projected.push({ layer, geometry: { type: 'LineString', points }, properties: props });
    } else if (geom.type === 'MultiLineString') {
      if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) continue;
      const lines: CadPoint2D[][] = [];
      for (const line of geom.coordinates) {
        if (!Array.isArray(line) || line.length < 2) continue;
        const projLine = line.map((c) => {
          const pt = validateAndProjectCoord(c, crs);
          trackBounds(pt);
          return pt;
        });
        lines.push(projLine);
      }
      if (lines.length > 0) {
        projected.push({ layer, geometry: { type: 'MultiLineString', lines }, properties: props });
      }
    } else if (geom.type === 'Polygon') {
      if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) continue;
      const rings: CadPoint2D[][] = [];
      for (const ring of geom.coordinates) {
        if (!Array.isArray(ring) || ring.length < 3) continue;
        const projRing = ring.map((c) => {
          const pt = validateAndProjectCoord(c, crs);
          trackBounds(pt);
          return pt;
        });
        const cleanRing = stripClosingDuplicate(projRing);
        if (cleanRing.length >= 3) rings.push(cleanRing);
      }
      if (rings.length > 0) {
        projected.push({ layer, geometry: { type: 'Polygon', rings }, properties: props });
      }
    } else if (geom.type === 'MultiPolygon') {
      if (!Array.isArray(geom.coordinates) || geom.coordinates.length === 0) continue;
      const polygons: CadPoint2D[][][] = [];
      for (const poly of geom.coordinates) {
        if (!Array.isArray(poly) || poly.length === 0) continue;
        const rings: CadPoint2D[][] = [];
        for (const ring of poly) {
          if (!Array.isArray(ring) || ring.length < 3) continue;
          const projRing = ring.map((c) => {
            const pt = validateAndProjectCoord(c, crs);
            trackBounds(pt);
            return pt;
          });
          const cleanRing = stripClosingDuplicate(projRing);
          if (cleanRing.length >= 3) rings.push(cleanRing);
        }
        if (rings.length > 0) polygons.push(rings);
      }
      if (polygons.length > 0) {
        projected.push({ layer, geometry: { type: 'MultiPolygon', polygons }, properties: props });
      }
    }
  }

  if (projected.length === 0 || !Number.isFinite(minX)) {
    throw new Error('No valid spatial geometry available for DXF export.');
  }

  // Local metric origin shift to [0, 0]
  const originX = crs === 'local' ? minX : 0;
  const originY = crs === 'local' ? minY : 0;
  const shiftPt = (p: CadPoint2D): CadPoint2D => ({
    x: p.x - originX,
    y: p.y - originY,
    ...(p.z !== undefined ? { z: p.z } : {}),
  });

  // Compute true Z extents in 3D mode (2D mode stays at z = 0 for backward compatibility)
  let minZ = is3d ? Infinity : 0;
  let maxZ = is3d ? -Infinity : 0;

  const trackZ = (z: number): void => {
    if (!is3d || !Number.isFinite(z)) return;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  };

  const resolveEntityElevation = (props: Record<string, unknown>, fallbackVertexZ?: number): { baseZ: number; topZ: number } => {
    if (!is3d) return { baseZ: 0, topZ: 0 };
    const defaultBase = fallbackVertexZ !== undefined && Number.isFinite(fallbackVertexZ) ? fallbackVertexZ : 0;
    const baseZ = resolveFeatureNumber(props, ['baseHeight', 'baseElevation', 'minHeight', 'elevation'], defaultBase);
    const heightVal = resolveFeatureNumber(
      props,
      ['height', 'maxHeightMeters', 'extrusionHeight', 'maxPermissibleHeightMeters'],
      baseZ,
    );
    const topZ = Math.max(baseZ, heightVal);
    return { baseZ, topZ };
  };

  if (is3d) {
    for (const entity of projected) {
      const g = entity.geometry;
      const sampleZ =
        g.type === 'Point'
          ? g.point.z
          : g.type === 'MultiPoint'
            ? g.points[0]?.z
            : g.type === 'LineString'
              ? g.points[0]?.z
              : g.type === 'MultiLineString'
                ? g.lines[0]?.[0]?.z
                : g.type === 'Polygon'
                  ? g.rings[0]?.[0]?.z
                  : g.polygons[0]?.[0]?.[0]?.z;
      const { baseZ, topZ } = resolveEntityElevation(entity.properties, sampleZ);
      trackZ(baseZ);
      trackZ(topZ);
      if (g.type === 'LineString') {
        g.points.forEach((p) => { if (p.z !== undefined) trackZ(p.z); });
      } else if (g.type === 'MultiLineString') {
        g.lines.forEach((l) => l.forEach((p) => { if (p.z !== undefined) trackZ(p.z); }));
      } else if (g.type === 'MultiPoint') {
        g.points.forEach((p) => { if (p.z !== undefined) trackZ(p.z); });
      } else if (g.type === 'Polygon') {
        g.rings.forEach((r) => r.forEach((p) => { if (p.z !== undefined) trackZ(p.z); }));
      } else if (g.type === 'MultiPolygon') {
        g.polygons.forEach((poly) => poly.forEach((r) => r.forEach((p) => { if (p.z !== undefined) trackZ(p.z); })));
      }
    }
    if (!Number.isFinite(minZ)) minZ = 0;
    if (!Number.isFinite(maxZ)) maxZ = 0;
  }

  const extMinX = minX - originX;
  const extMinY = minY - originY;
  const extMaxX = maxX - originX;
  const extMaxY = maxY - originY;

  const decimals = crs === 'wgs84' ? 6 : 3;
  const fmt = (n: number): string => {
    const val = Math.abs(n) < 1e-12 ? 0 : n;
    return val.toFixed(decimals);
  };

  const out: string[] = [];
  const push = (code: number, value: string | number): void => {
    out.push(String(code), String(value));
  };

  let handleCounter = 0x100;
  const nextHandle = (): string => (handleCounter++).toString(16).toUpperCase();

  // ── 999 Comment Header with CRS Metadata & Statutory Disclaimer
  push(999, sanitizeDxfText(options.title ?? 'CapeWise Urban Property Intelligence — CAD DXF Export'));
  if (crs === 'lo19') {
    push(999, 'CRS: EPSG:2048 Hartebeesthoek94 Lo19 (Metres) — CAD Easting=-Y(Westing), Northing=-X(Southing)');
  } else if (crs === 'local') {
    push(
      999,
      `CRS: Local Metric Origin [0, 0] (Metres) shifted from EPSG:2048 Lo19 CAD Origin (${originX.toFixed(3)}, ${originY.toFixed(3)})`,
    );
  } else {
    push(999, 'CRS: EPSG:4326 WGS84 (Decimal Degrees) — X=Longitude, Y=Latitude');
  }
  push(999, `Mode: ${is3d ? '3D (POLYLINE + 3DFACE)' : '2D (LWPOLYLINE)'}`);
  push(999, `ExportedAt: ${new Date().toISOString()}`);
  push(999, sanitizeDxfText(DMS_STATUTORY_DISCLAIMER));

  // ── HEADER SECTION
  push(0, 'SECTION');
  push(2, 'HEADER');
  push(9, '$ACADVER');
  push(1, 'AC1015');
  push(9, '$INSUNITS');
  push(70, crs === 'wgs84' ? 0 : 6); // 6 = Meters, 0 = Unitless
  push(9, '$MEASUREMENT');
  push(70, 1); // 1 = Metric
  push(9, '$EXTMIN');
  push(10, fmt(extMinX));
  push(20, fmt(extMinY));
  push(30, fmt(minZ));
  push(9, '$EXTMAX');
  push(10, fmt(extMaxX));
  push(20, fmt(extMaxY));
  push(30, fmt(maxZ));
  push(0, 'ENDSEC');

  // ── TABLES SECTION
  push(0, 'SECTION');
  push(2, 'TABLES');

  // LTYPE table
  push(0, 'TABLE');
  push(2, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 1);
  push(0, 'LTYPE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbLinetypeTableRecord');
  push(2, 'CONTINUOUS');
  push(70, 0);
  push(3, 'Solid line');
  push(72, 65);
  push(73, 0);
  push(40, '0.0');
  push(0, 'ENDTAB');

  // LAYER table
  push(0, 'TABLE');
  push(2, 'LAYER');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, DXF_LAYERS.length);
  for (const layerDef of DXF_LAYERS) {
    push(0, 'LAYER');
    push(5, nextHandle());
    push(100, 'AcDbSymbolTableRecord');
    push(100, 'AcDbLayerTableRecord');
    push(2, layerDef.name);
    push(70, 0);
    push(62, layerDef.color);
    push(6, 'CONTINUOUS');
  }
  push(0, 'ENDTAB');

  // STYLE table
  push(0, 'TABLE');
  push(2, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTable');
  push(70, 1);
  push(0, 'STYLE');
  push(5, nextHandle());
  push(100, 'AcDbSymbolTableRecord');
  push(100, 'AcDbTextStyleTableRecord');
  push(2, 'STANDARD');
  push(70, 0);
  push(40, '0.0');
  push(41, '1.0');
  push(50, '0.0');
  push(71, 0);
  push(42, '1.5');
  push(3, 'txt');
  push(4, '');
  push(0, 'ENDTAB');

  push(0, 'ENDSEC');

  // ── ENTITIES SECTION
  push(0, 'SECTION');
  push(2, 'ENTITIES');

  const emitPoint = (layer: DxfLayerName, pt: CadPoint2D, zOverride = 0): void => {
    const p = shiftPt(pt);
    const zVal = is3d ? (p.z ?? zOverride) : 0;
    push(0, 'POINT');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbPoint');
    push(10, fmt(p.x));
    push(20, fmt(p.y));
    push(30, fmt(zVal));
  };

  const emitLwPolyline = (layer: DxfLayerName, pts: CadPoint2D[], closed: boolean): void => {
    push(0, 'LWPOLYLINE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbPolyline');
    push(90, pts.length);
    push(70, closed ? 1 : 0);
    for (const rawPt of pts) {
      const p = shiftPt(rawPt);
      push(10, fmt(p.x));
      push(20, fmt(p.y));
    }
  };

  const emit3dPolyline = (
    layer: DxfLayerName,
    pts: CadPoint2D[],
    closed: boolean,
    zOverride: number,
  ): void => {
    push(0, 'POLYLINE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDb3dPolyline');
    push(66, 1);
    push(10, fmt(0));
    push(20, fmt(0));
    push(30, fmt(0));
    push(70, closed ? 9 : 8); // 8 = 3D polyline, 1 = closed

    for (const rawPt of pts) {
      const p = shiftPt(rawPt);
      const zVal = rawPt.z !== undefined ? rawPt.z : zOverride;
      push(0, 'VERTEX');
      push(5, nextHandle());
      push(100, 'AcDbEntity');
      push(8, layer);
      push(100, 'AcDbVertex');
      push(100, 'AcDb3dPolylineVertex');
      push(10, fmt(p.x));
      push(20, fmt(p.y));
      push(30, fmt(zVal));
      push(70, 32); // 3D polyline vertex flag
    }

    push(0, 'SEQEND');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
  };

  const emit3dFace = (
    layer: DxfLayerName,
    c1: [number, number, number],
    c2: [number, number, number],
    c3: [number, number, number],
    c4: [number, number, number],
  ): void => {
    push(0, '3DFACE');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbFace');
    push(10, fmt(c1[0]));
    push(20, fmt(c1[1]));
    push(30, fmt(c1[2]));
    push(11, fmt(c2[0]));
    push(21, fmt(c2[1]));
    push(31, fmt(c2[2]));
    push(12, fmt(c3[0]));
    push(22, fmt(c3[1]));
    push(32, fmt(c3[2]));
    push(13, fmt(c4[0]));
    push(23, fmt(c4[1]));
    push(33, fmt(c4[2]));
    push(70, 0);
  };

  const emitExtrudedPolygon3d = (
    layer: DxfLayerName,
    rings: CadPoint2D[][],
    baseZ: number,
    topZ: number,
  ): void => {
    // Emit base rings on the feature's resolved layer
    for (const ring of rings) {
      emit3dPolyline(layer, ring, true, baseZ);
    }

    if (topZ <= baseZ + 1e-6) {
      return;
    }

    // Emit elevated roof rings on MASSING_ENVELOPE_3D
    const shiftedRings = rings.map((r) => r.map((pt) => shiftPt(pt)));
    for (const ring of rings) {
      emit3dPolyline('MASSING_ENVELOPE_3D', ring, true, topZ);
    }

    // Emit vertical wall quads as 3DFACE entities on MASSING_ENVELOPE_3D
    for (const ring of shiftedRings) {
      for (let i = 0; i < ring.length; i++) {
        const p0 = ring[i];
        const p1 = ring[(i + 1) % ring.length];
        emit3dFace(
          'MASSING_ENVELOPE_3D',
          [p0.x, p0.y, baseZ],
          [p1.x, p1.y, baseZ],
          [p1.x, p1.y, topZ],
          [p0.x, p0.y, topZ],
        );
      }
    }

    // Triangulate footprint and emit roof cap 3DFACE triangles on MASSING_ENVELOPE_3D
    const roofTriangles = triangulatePolygon2D(shiftedRings);
    for (const tri of roofTriangles) {
      emit3dFace(
        'MASSING_ENVELOPE_3D',
        [tri.a.x, tri.a.y, topZ],
        [tri.b.x, tri.b.y, topZ],
        [tri.c.x, tri.c.y, topZ],
        [tri.c.x, tri.c.y, topZ],
      );
    }
  };

  const emitTextLines = (anchor: CadPoint2D, lines: string[], spanHint: number, zOverride = 0): void => {
    if (!includeLabels || lines.length === 0) return;
    const p = shiftPt(anchor);
    const zVal = is3d ? zOverride : 0;
    const textHeight =
      crs === 'wgs84'
        ? 0.000015
        : spanHint > 0
          ? Math.max(0.8, Math.min(4.0, spanHint * 0.08))
          : 1.5;
    const lineSpacing = textHeight * 1.4;
    const startY = p.y + ((lines.length - 1) * lineSpacing) / 2;

    lines.forEach((line, idx) => {
      const yPos = startY - idx * lineSpacing;
      push(0, 'TEXT');
      push(5, nextHandle());
      push(100, 'AcDbEntity');
      push(8, 'LABELS');
      push(100, 'AcDbText');
      push(10, fmt(p.x));
      push(20, fmt(yPos));
      push(30, fmt(zVal));
      push(40, fmt(textHeight));
      push(1, line);
      push(7, 'STANDARD');
      push(100, 'AcDbText');
    });
  };

  for (const entity of projected) {
    const labelLines = buildFeatureLabelLines(entity.properties, entity.layer);
    const g = entity.geometry;
    const { baseZ, topZ } = resolveEntityElevation(entity.properties);
    const labelZ = topZ > baseZ ? topZ : baseZ;

    if (g.type === 'Point') {
      emitPoint(entity.layer, g.point, baseZ);
      emitTextLines(g.point, labelLines, 0, g.point.z ?? labelZ);
    } else if (g.type === 'MultiPoint') {
      for (const pt of g.points) {
        emitPoint(entity.layer, pt, baseZ);
      }
      if (g.points.length > 0) {
        emitTextLines(g.points[0], labelLines, 0, g.points[0].z ?? labelZ);
      }
    } else if (g.type === 'LineString') {
      if (is3d) {
        emit3dPolyline(entity.layer, g.points, false, baseZ);
      } else {
        emitLwPolyline(entity.layer, g.points, false);
      }
      const mid = g.points[Math.floor(g.points.length / 2)];
      emitTextLines(mid, labelLines, 0, mid.z ?? labelZ);
    } else if (g.type === 'MultiLineString') {
      for (const line of g.lines) {
        if (is3d) {
          emit3dPolyline(entity.layer, line, false, baseZ);
        } else {
          emitLwPolyline(entity.layer, line, false);
        }
      }
      const firstLine = g.lines[0];
      if (firstLine && firstLine.length > 0) {
        const mid = firstLine[Math.floor(firstLine.length / 2)];
        emitTextLines(mid, labelLines, 0, mid.z ?? labelZ);
      }
    } else if (g.type === 'Polygon') {
      if (is3d) {
        emitExtrudedPolygon3d(entity.layer, g.rings, baseZ, topZ);
      } else {
        for (const ring of g.rings) {
          emitLwPolyline(entity.layer, ring, true);
        }
      }
      const outer = g.rings[0];
      emitTextLines(computeRingCentroid(outer), labelLines, computeRingSpan(outer), labelZ);
    } else if (g.type === 'MultiPolygon') {
      if (is3d) {
        for (const poly of g.polygons) {
          emitExtrudedPolygon3d(entity.layer, poly, baseZ, topZ);
        }
      } else {
        for (const poly of g.polygons) {
          for (const ring of poly) {
            emitLwPolyline(entity.layer, ring, true);
          }
        }
      }
      const firstOuter = g.polygons[0][0];
      emitTextLines(computeRingCentroid(firstOuter), labelLines, computeRingSpan(firstOuter), labelZ);
    }
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');

  return `${out.join('\n')}\n`;
}


