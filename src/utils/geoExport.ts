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
 *   - 2026-12-29: Updated convertGeoJsonToKml() to emit <innerBoundaryIs> holes for Polygon/MultiPolygon,
 *     serialize GeometryCollection recursively as <MultiGeometry>, XML-escape <name>, and escape ]]> in CDATA.
 *   - 2026-12-29: Replaced explicit `any` types in CSV and KML export helpers with structural GeoJSON types.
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

export type DxfCoordinateMode = 'lo19' | 'local' | 'wgs84';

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
  | 'TRANSPORT';

export interface DxfExportOptions {
  /** Coordinate projection mode: Hartebeesthoek94 Lo19 metres (default), local metric [0,0], or WGS84 degrees. */
  crs?: DxfCoordinateMode;
  /** Default layer when feature properties do not indicate a specific layer. */
  defaultLayer?: DxfLayerName;
  /** Emit TEXT labels for erfNumber, SG26 code, area, and annotations on LABELS layer (default true). */
  includeLabels?: boolean;
  /** Optional title written into the DXF 999 comment header. */
  title?: string;
}

export const DXF_LAYERS: ReadonlyArray<{ name: DxfLayerName; color: number }> = [
  { name: 'ERF_BOUNDARY', color: 1 },    // Red
  { name: 'DRAWINGS', color: 5 },        // Blue
  { name: 'ANNOTATIONS', color: 6 },     // Magenta
  { name: 'LABELS', color: 7 },          // White / Black
  { name: 'ZONING_OVERLAY', color: 3 },  // Green
  { name: 'INFRASTRUCTURE', color: 4 },  // Cyan
  { name: 'ENVIRONMENT', color: 82 },    // Forest Green
  { name: 'RISK_HAZARD', color: 30 },    // Orange
  { name: 'LAND_USE', color: 2 },        // Yellow
  { name: 'TRANSPORT', color: 140 },     // Steel Blue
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
const DEFAULT_EXPORT_ATTRIBUTION = 'CapeWise Urban Property Intelligence';
const DEFAULT_EXPORT_LICENSE = 'Subject to applicable City of Cape Town Open Data Terms of Use and CapeWise workspace terms';

function collectDatasetMetadata(geojson: unknown): { attributions: string[]; licenses: string[] } {
  const attributionSet = new Set<string>();
  const licenseSet = new Set<string>();

  const raw = geojson as {
    properties?: Record<string, unknown>;
    features?: Array<{ properties?: Record<string, unknown> | null }>;
  } | null | undefined;

  const inspectProps = (props: Record<string, unknown> | null | undefined): void => {
    if (!props || typeof props !== 'object') return;
    if (typeof props.attribution === 'string' && props.attribution.trim()) {
      attributionSet.add(props.attribution.trim());
    }
    if (typeof props.license === 'string' && props.license.trim()) {
      licenseSet.add(props.license.trim());
    }
  };

  inspectProps(raw?.properties);
  const features = Array.isArray(raw?.features) ? raw.features : [];
  for (const f of features) {
    inspectProps(f?.properties);
  }

  return {
    attributions: attributionSet.size > 0 ? Array.from(attributionSet) : [DEFAULT_EXPORT_ATTRIBUTION],
    licenses: licenseSet.size > 0 ? Array.from(licenseSet) : [DEFAULT_EXPORT_LICENSE],
  };
}

interface GeoExportGeometryLike {
  type?: string;
  coordinates?: unknown;
  geometries?: unknown[];
}

interface GeoExportFeatureLike {
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: GeoExportGeometryLike | null;
}

interface GeoExportInputLike {
  features?: GeoExportFeatureLike[];
  id?: string | number;
  properties?: Record<string, unknown> | null;
  geometry?: GeoExportGeometryLike | null;
}

export function convertGeoJsonToCsv(geojson: GeoExportInputLike | null | undefined): string {
  if (!geojson || !geojson.features || geojson.features.length === 0) {
    return 'id,latitude,longitude,attribution,license\n';
  }
  
  const features = geojson.features;
  const { attributions, licenses } = collectDatasetMetadata(geojson);
  const fallbackAttribution = attributions.join('; ');
  const fallbackLicense = licenses.join('; ');
  
  // Collect all unique property keys and guarantee attribution/license columns
  const propKeysSet = new Set<string>();
  features.forEach((f: GeoExportFeatureLike) => {
    if (f.properties) {
      Object.keys(f.properties).forEach(k => propKeysSet.add(k));
    }
  });
  propKeysSet.add('attribution');
  propKeysSet.add('license');
  const propKeys = Array.from(propKeysSet);
  
  // Headers: id, latitude, longitude, and then the property keys
  const headers = ['id', 'latitude', 'longitude', ...propKeys];
  
  const rows = features.map((f: GeoExportFeatureLike) => {
    let lat = '';
    let lng = '';
    
    if (f.geometry) {
      if (f.geometry.type === 'Point') {
        const pt = f.geometry.coordinates as number[];
        lng = String(pt[0]);
        lat = String(pt[1]);
      } else if (f.geometry.type === 'Polygon' || f.geometry.type === 'MultiPolygon') {
        // Compute approximate centroid from first ring coord boundary for CSV plotting
        try {
          const coords = f.geometry.type === 'Polygon' 
            ? (f.geometry.coordinates as number[][][])[0][0]
            : (f.geometry.coordinates as number[][][][])[0][0][0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore centroid fallback
        }
      } else if (f.geometry.type === 'LineString' || f.geometry.type === 'MultiPoint') {
        try {
          const coords = (f.geometry.coordinates as number[][])[0];
          if (coords) {
            lng = String(coords[0]);
            lat = String(coords[1]);
          }
        } catch (e) {
          // ignore
        }
      } else if (f.geometry.type === 'MultiLineString') {
        try {
          const coords = (f.geometry.coordinates as number[][][])[0]?.[0];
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
        const rawVal = f.properties?.[k];
        const val =
          rawVal !== undefined && rawVal !== null
            ? rawVal
            : k === 'attribution'
              ? fallbackAttribution
              : k === 'license'
                ? fallbackLicense
                : undefined;
        if (val === undefined || val === null) return '';
        if (typeof val === 'object') return `"${JSON.stringify(val).replace(/"/g, '""')}"`;
        return `"${String(val).replace(/"/g, '""')}"`;
      })
    ];
    
    return rowValues.join(',');
  });
  
  return [headers.join(','), ...rows].join('\n');
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function escapeCdata(value: string): string {
  return value.replace(/\]\]>/g, ']]]]><![CDATA[>');
}

function formatKmlCoord(coord: number[]): string {
  const alt = coord.length >= 3 && typeof coord[2] === 'number' && Number.isFinite(coord[2]) ? coord[2] : 0;
  return `${coord[0]},${coord[1]},${alt}`;
}

function serializeKmlLinearRing(ring: number[][], indent: string): string {
  let xml = `${indent}<LinearRing>\n`;
  xml += `${indent}  <coordinates>\n`;
  ring.forEach((coord: number[]) => {
    xml += `${indent}    ${formatKmlCoord(coord)}\n`;
  });
  xml += `${indent}  </coordinates>\n`;
  xml += `${indent}</LinearRing>\n`;
  return xml;
}

function serializeKmlPolygon(rings: number[][][], indent: string): string {
  if (!Array.isArray(rings) || rings.length === 0 || !Array.isArray(rings[0]) || rings[0].length === 0) {
    return '';
  }
  let xml = `${indent}<Polygon>\n`;
  xml += `${indent}  <outerBoundaryIs>\n`;
  xml += serializeKmlLinearRing(rings[0], `${indent}    `);
  xml += `${indent}  </outerBoundaryIs>\n`;
  for (let i = 1; i < rings.length; i++) {
    const innerRing = rings[i];
    if (!Array.isArray(innerRing) || innerRing.length === 0) continue;
    xml += `${indent}  <innerBoundaryIs>\n`;
    xml += serializeKmlLinearRing(innerRing, `${indent}    `);
    xml += `${indent}  </innerBoundaryIs>\n`;
  }
  xml += `${indent}</Polygon>\n`;
  return xml;
}

function serializeKmlGeometry(geometry: unknown, indent: string): string {
  if (!geometry || typeof geometry !== 'object') return '';
  const geomObj = geometry as Record<string, unknown>;
  const type = geomObj.type;
  const coords = geomObj.coordinates;

  if (type === 'Point' && Array.isArray(coords) && coords.length >= 2) {
    return `${indent}<Point>\n${indent}  <coordinates>${formatKmlCoord(coords as number[])}</coordinates>\n${indent}</Point>\n`;
  }

  if (type === 'LineString' && Array.isArray(coords)) {
    let xml = `${indent}<LineString>\n`;
    xml += `${indent}  <tessellate>1</tessellate>\n`;
    xml += `${indent}  <coordinates>\n`;
    (coords as number[][]).forEach((coord: number[]) => {
      xml += `${indent}    ${formatKmlCoord(coord)}\n`;
    });
    xml += `${indent}  </coordinates>\n`;
    xml += `${indent}</LineString>\n`;
    return xml;
  }

  if (type === 'Polygon' && Array.isArray(coords)) {
    return serializeKmlPolygon(coords as number[][][], indent);
  }

  if (type === 'MultiPoint' && Array.isArray(coords)) {
    let xml = `${indent}<MultiGeometry>\n`;
    (coords as number[][]).forEach((coord: number[]) => {
      xml += `${indent}  <Point>\n`;
      xml += `${indent}    <coordinates>${formatKmlCoord(coord)}</coordinates>\n`;
      xml += `${indent}  </Point>\n`;
    });
    xml += `${indent}</MultiGeometry>\n`;
    return xml;
  }

  if (type === 'MultiLineString' && Array.isArray(coords)) {
    let xml = `${indent}<MultiGeometry>\n`;
    (coords as number[][][]).forEach((lineCoords: number[][]) => {
      xml += `${indent}  <LineString>\n`;
      xml += `${indent}    <tessellate>1</tessellate>\n`;
      xml += `${indent}    <coordinates>\n`;
      lineCoords.forEach((coord: number[]) => {
        xml += `${indent}      ${formatKmlCoord(coord)}\n`;
      });
      xml += `${indent}    </coordinates>\n`;
      xml += `${indent}  </LineString>\n`;
    });
    xml += `${indent}</MultiGeometry>\n`;
    return xml;
  }

  if (type === 'MultiPolygon' && Array.isArray(coords)) {
    let xml = `${indent}<MultiGeometry>\n`;
    (coords as number[][][][]).forEach((polygonCoords: number[][][]) => {
      xml += serializeKmlPolygon(polygonCoords, `${indent}  `);
    });
    xml += `${indent}</MultiGeometry>\n`;
    return xml;
  }

  if (type === 'GeometryCollection' && Array.isArray(geomObj.geometries)) {
    let xml = `${indent}<MultiGeometry>\n`;
    geomObj.geometries.forEach((childGeom: unknown) => {
      xml += serializeKmlGeometry(childGeom, `${indent}  `);
    });
    xml += `${indent}</MultiGeometry>\n`;
    return xml;
  }

  return '';
}

export function convertGeoJsonToKml(geojson: GeoExportInputLike | null | undefined): string {
  const { attributions, licenses } = collectDatasetMetadata(geojson);
  const docDescription = [
    'Exported boundaries and drawings from CapeWise Urban Property Intelligence GIS',
    `Attribution: ${attributions.join('; ')}`,
    `License: ${licenses.join('; ')}`,
  ].join(' | ');

  let kml = `<?xml version="1.0" encoding="UTF-8"?>\n`;
  kml += `<kml xmlns="http://www.opengis.net/kml/2.2">\n`;
  kml += `  <Document>\n`;
  kml += `    <name>CapeWise Exported Property Boundaries</name>\n`;
  kml += `    <description>${escapeXml(docDescription)}</description>\n`;

  const features = geojson?.features || (geojson ? [geojson] : []);

  features.forEach((f: GeoExportFeatureLike, idx: number) => {
    const rawName = f.properties?.title || f.properties?.erfNumber || f.properties?.name || f.id || `Feature_${idx + 1}`;
    const name = escapeXml(String(rawName));
    const desc = Object.entries(f.properties || {})
      .map(([k, v]) => `<b>${k}:</b> ${typeof v === 'object' ? JSON.stringify(v) : v}`)
      .join('<br/>');

    kml += `    <Placemark>\n`;
    kml += `      <name>${name}</name>\n`;
    kml += `      <description><![CDATA[${escapeCdata(desc)}]]></description>\n`;

    if (f.geometry) {
      kml += serializeKmlGeometry(f.geometry, '      ');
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
}

type RawGeometry =
  | { type: 'Point'; coordinates: [number, number] }
  | { type: 'MultiPoint'; coordinates: [number, number][] }
  | { type: 'LineString'; coordinates: [number, number][] }
  | { type: 'MultiLineString'; coordinates: [number, number][][] }
  | { type: 'Polygon'; coordinates: [number, number][][] }
  | { type: 'MultiPolygon'; coordinates: [number, number][][][] };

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
  if (category === 'annotation') return 'ANNOTATIONS';
  if (category === 'drawing') return 'DRAWINGS';

  const layerStr = String(properties.layer ?? properties.layerName ?? '').toLowerCase();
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
  if (crs === 'wgs84') {
    return { x: lng, y: lat };
  }
  // Map South African Lo19 Westing (Y) and Southing (X) to right-handed CAD
  // Easting (-Y) and Northing (-X) so parcels are never mirrored in AutoCAD.
  const lo = wgs84ToLo19(lng, lat);
  return { x: -lo.y, y: -lo.x };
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
  });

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

  // ── 999 Comment Header with CRS, Attribution, and License Metadata
  const { attributions, licenses } = collectDatasetMetadata(geojson);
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
  for (const attr of attributions) {
    push(999, `Attribution: ${sanitizeDxfText(attr)}`);
  }
  for (const lic of licenses) {
    push(999, `License: ${sanitizeDxfText(lic)}`);
  }
  push(999, `ExportedAt: ${new Date().toISOString()}`);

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
  push(30, fmt(0));
  push(9, '$EXTMAX');
  push(10, fmt(extMaxX));
  push(20, fmt(extMaxY));
  push(30, fmt(0));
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

  const emitPoint = (layer: DxfLayerName, pt: CadPoint2D): void => {
    const p = shiftPt(pt);
    push(0, 'POINT');
    push(5, nextHandle());
    push(100, 'AcDbEntity');
    push(8, layer);
    push(100, 'AcDbPoint');
    push(10, fmt(p.x));
    push(20, fmt(p.y));
    push(30, fmt(0));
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

  const emitTextLines = (anchor: CadPoint2D, lines: string[], spanHint: number): void => {
    if (!includeLabels || lines.length === 0) return;
    const p = shiftPt(anchor);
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
      push(30, fmt(0));
      push(40, fmt(textHeight));
      push(1, line);
      push(7, 'STANDARD');
      push(100, 'AcDbText');
    });
  };

  for (const entity of projected) {
    const labelLines = buildFeatureLabelLines(entity.properties, entity.layer);
    const g = entity.geometry;

    if (g.type === 'Point') {
      emitPoint(entity.layer, g.point);
      emitTextLines(g.point, labelLines, 0);
    } else if (g.type === 'MultiPoint') {
      for (const pt of g.points) {
        emitPoint(entity.layer, pt);
      }
      if (g.points.length > 0) {
        emitTextLines(g.points[0], labelLines, 0);
      }
    } else if (g.type === 'LineString') {
      emitLwPolyline(entity.layer, g.points, false);
      const mid = g.points[Math.floor(g.points.length / 2)];
      emitTextLines(mid, labelLines, 0);
    } else if (g.type === 'MultiLineString') {
      for (const line of g.lines) {
        emitLwPolyline(entity.layer, line, false);
      }
      const firstLine = g.lines[0];
      if (firstLine && firstLine.length > 0) {
        const mid = firstLine[Math.floor(firstLine.length / 2)];
        emitTextLines(mid, labelLines, 0);
      }
    } else if (g.type === 'Polygon') {
      for (const ring of g.rings) {
        emitLwPolyline(entity.layer, ring, true);
      }
      const outer = g.rings[0];
      emitTextLines(computeRingCentroid(outer), labelLines, computeRingSpan(outer));
    } else if (g.type === 'MultiPolygon') {
      for (const poly of g.polygons) {
        for (const ring of poly) {
          emitLwPolyline(entity.layer, ring, true);
        }
      }
      const firstOuter = g.polygons[0][0];
      emitTextLines(computeRingCentroid(firstOuter), labelLines, computeRingSpan(firstOuter));
    }
  }

  push(0, 'ENDSEC');
  push(0, 'EOF');

  return `${out.join('\n')}\n`;
}


