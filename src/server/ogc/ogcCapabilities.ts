/**
 * ============================================================
 * FILE: src/server/ogc/ogcCapabilities.ts
 * PURPOSE:
 *   Parses OGC GetCapabilities XML documents (WMS 1.1.1/1.3.0, WMTS 1.0.0,
 *   WFS 1.1.0/2.0.0) using fast-xml-parser, plus ArcGIS FeatureServer JSON
 *   metadata and XYZ / VectorTile / GeoJSON URL classification.
 *
 * RESPONSIBILITIES:
 *   - Safely parse OGC XML with entity expansion disabled (XXE-safe)
 *   - Extract sub-layers, titles, abstracts, styles, CRS/SRS, and tile matrix sets
 *   - Parse ArcGIS FeatureServer metadata and normalize bare /FeatureServer URLs
 *   - Classify tile template URLs ({z}/{x}/{y}) and direct GeoJSON endpoints
 *
 * ARCHITECTURE ROLE:
 *   Pure parsing and metadata extraction module consumed by POST /api/ogc/inspect.
 *
 * KEY ELEMENTS:
 *   - OgcServiceType, OgcDiscoveredLayer, OgcInspectResult
 *   - parseWmsCapabilitiesXml, parseWmtsCapabilitiesXml, parseWfsCapabilitiesXml
 *   - parseFeatureServerMetadata, normalizeFeatureServerQueryUrl
 *   - classifyDirectTileOrGeoJsonUrl
 *
 * DEPENDENCIES:
 *   - fast-xml-parser (XMLParser)
 * ============================================================
 */

import { XMLParser } from 'fast-xml-parser';

export type OgcServiceType =
  | 'WMS'
  | 'WMTS'
  | 'WFS'
  | 'RasterTile'
  | 'VectorTile'
  | 'FeatureServer'
  | 'GeoJSON';

export interface OgcDiscoveredLayer {
  id: string;
  name: string;
  title: string;
  abstract: string | null;
  styles: string[];
  crs: string[];
  tileMatrixSets: string[];
  formats: string[];
  queryUrl: string | null;
}

export interface OgcInspectResult {
  serviceType: OgcServiceType;
  url: string;
  title: string;
  version: string | null;
  layers: OgcDiscoveredLayer[];
  requiresProxy: boolean;
}

function createSafeXmlParser(): XMLParser {
  return new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    removeNSPrefix: true,
    processEntities: false,
    trimValues: true,
    parseTagValue: false,
  });
}

function toArray<T>(value: T | T[] | undefined | null): T[] {
  if (value === undefined || value === null) return [];
  return Array.isArray(value) ? value : [value];
}

function extractText(value: unknown): string {
  if (typeof value === 'string') return value.trim();
  if (typeof value === 'number') return String(value);
  if (value && typeof value === 'object' && '#text' in value) {
    return extractText((value as Record<string, unknown>)['#text']);
  }
  return '';
}

function dedupeStrings(values: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed && !seen.has(trimmed)) {
      seen.add(trimmed);
      out.push(trimmed);
    }
  }
  return out;
}

function collectWmsLayers(
  layerNode: Record<string, unknown>,
  inheritedCrs: string[],
  formats: string[],
  acc: OgcDiscoveredLayer[],
): void {
  const ownCrs = dedupeStrings([
    ...inheritedCrs,
    ...toArray(layerNode.CRS).map(extractText),
    ...toArray(layerNode.SRS).map(extractText),
  ]);

  const name = extractText(layerNode.Name);
  const title = extractText(layerNode.Title) || name;
  const abstractText = extractText(layerNode.Abstract) || null;
  const styles = dedupeStrings(
    toArray(layerNode.Style).map((s) =>
      s && typeof s === 'object'
        ? extractText((s as Record<string, unknown>).Name)
        : extractText(s),
    ),
  );

  if (name) {
    acc.push({
      id: name,
      name,
      title: title || name,
      abstract: abstractText,
      styles,
      crs: ownCrs,
      tileMatrixSets: [],
      formats,
      queryUrl: null,
    });
  }

  for (const child of toArray(layerNode.Layer)) {
    if (child && typeof child === 'object') {
      collectWmsLayers(child as Record<string, unknown>, ownCrs, formats, acc);
    }
  }
}

export function parseWmsCapabilitiesXml(
  xml: string,
  baseUrl: string,
  requiresProxy: boolean,
): OgcInspectResult | null {
  const parser = createSafeXmlParser();
  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return null;
  }

  const root = (parsed.WMS_Capabilities ?? parsed.WMT_MS_Capabilities) as
    | Record<string, unknown>
    | undefined;
  if (!root || typeof root !== 'object') return null;

  const version = extractText(root['@_version']) || (parsed.WMS_Capabilities ? '1.3.0' : '1.1.1');
  const service = (root.Service ?? {}) as Record<string, unknown>;
  const serviceTitle = extractText(service.Title) || 'WMS Service';
  const capability = (root.Capability ?? {}) as Record<string, unknown>;

  const request = (capability.Request ?? {}) as Record<string, unknown>;
  const getMap = (request.GetMap ?? {}) as Record<string, unknown>;
  const formats = dedupeStrings(toArray(getMap.Format).map(extractText));

  const layers: OgcDiscoveredLayer[] = [];
  for (const topLayer of toArray(capability.Layer)) {
    if (topLayer && typeof topLayer === 'object') {
      collectWmsLayers(topLayer as Record<string, unknown>, [], formats, layers);
    }
  }

  return {
    serviceType: 'WMS',
    url: baseUrl.split('?')[0],
    title: serviceTitle,
    version,
    layers,
    requiresProxy,
  };
}

export function parseWmtsCapabilitiesXml(
  xml: string,
  baseUrl: string,
  requiresProxy: boolean,
): OgcInspectResult | null {
  const parser = createSafeXmlParser();
  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return null;
  }

  const root = parsed.Capabilities as Record<string, unknown> | undefined;
  if (!root || typeof root !== 'object') return null;
  const contents = root.Contents as Record<string, unknown> | undefined;
  if (!contents || typeof contents !== 'object') return null;

  const version = extractText(root['@_version']) || '1.0.0';
  const serviceId = (root.ServiceIdentification ?? {}) as Record<string, unknown>;
  const serviceTitle = extractText(serviceId.Title) || 'WMTS Service';

  const matrixCrsMap = new Map<string, string>();
  for (const tms of toArray(contents.TileMatrixSet)) {
    if (tms && typeof tms === 'object') {
      const tmsObj = tms as Record<string, unknown>;
      const id = extractText(tmsObj.Identifier);
      const supportedCrs = extractText(tmsObj.SupportedCRS);
      if (id) matrixCrsMap.set(id, supportedCrs);
    }
  }

  const layers: OgcDiscoveredLayer[] = [];
  for (const layerRaw of toArray(contents.Layer)) {
    if (!layerRaw || typeof layerRaw !== 'object') continue;
    const layer = layerRaw as Record<string, unknown>;
    const id = extractText(layer.Identifier);
    if (!id) continue;
    const title = extractText(layer.Title) || id;
    const abstractText = extractText(layer.Abstract) || null;
    const styles = dedupeStrings(
      toArray(layer.Style).map((s) =>
        s && typeof s === 'object'
          ? extractText((s as Record<string, unknown>).Identifier)
          : extractText(s),
      ),
    );
    const tileMatrixSets = dedupeStrings(
      toArray(layer.TileMatrixSetLink).map((link) =>
        link && typeof link === 'object'
          ? extractText((link as Record<string, unknown>).TileMatrixSet)
          : extractText(link),
      ),
    );
    const crs = dedupeStrings(
      tileMatrixSets.map((tms) => matrixCrsMap.get(tms) || '').filter(Boolean),
    );
    const formats = dedupeStrings(toArray(layer.Format).map(extractText));

    layers.push({
      id,
      name: id,
      title,
      abstract: abstractText,
      styles: styles.length > 0 ? styles : ['default'],
      crs,
      tileMatrixSets,
      formats: formats.length > 0 ? formats : ['image/png'],
      queryUrl: null,
    });
  }

  if (layers.length === 0 && matrixCrsMap.size === 0) return null;

  return {
    serviceType: 'WMTS',
    url: baseUrl.split('?')[0],
    title: serviceTitle,
    version,
    layers,
    requiresProxy,
  };
}

export function parseWfsCapabilitiesXml(
  xml: string,
  baseUrl: string,
  requiresProxy: boolean,
): OgcInspectResult | null {
  const parser = createSafeXmlParser();
  let parsed: Record<string, unknown>;
  try {
    parsed = parser.parse(xml) as Record<string, unknown>;
  } catch {
    return null;
  }

  const root = parsed.WFS_Capabilities as Record<string, unknown> | undefined;
  if (!root || typeof root !== 'object') return null;

  const version = extractText(root['@_version']) || '2.0.0';
  const serviceId = (root.ServiceIdentification ?? root.Service ?? {}) as Record<string, unknown>;
  const serviceTitle = extractText(serviceId.Title) || 'WFS Service';

  const featureTypeList = (root.FeatureTypeList ?? {}) as Record<string, unknown>;
  const layers: OgcDiscoveredLayer[] = [];

  for (const ftRaw of toArray(featureTypeList.FeatureType)) {
    if (!ftRaw || typeof ftRaw !== 'object') continue;
    const ft = ftRaw as Record<string, unknown>;
    const name = extractText(ft.Name);
    if (!name) continue;
    const title = extractText(ft.Title) || name;
    const abstractText = extractText(ft.Abstract) || null;
    const crs = dedupeStrings([
      extractText(ft.DefaultCRS),
      extractText(ft.DefaultSRS),
      ...toArray(ft.OtherCRS).map(extractText),
      ...toArray(ft.OtherSRS).map(extractText),
    ]);
    const outputFormats = (ft.OutputFormats ?? {}) as Record<string, unknown>;
    const formats = dedupeStrings(toArray(outputFormats.Format).map(extractText));

    layers.push({
      id: name,
      name,
      title,
      abstract: abstractText,
      styles: [],
      crs,
      tileMatrixSets: [],
      formats,
      queryUrl: null,
    });
  }

  return {
    serviceType: 'WFS',
    url: baseUrl.split('?')[0],
    title: serviceTitle,
    version,
    layers,
    requiresProxy,
  };
}

export function normalizeFeatureServerQueryUrl(rawUrl: string, layerId = '0'): string {
  const parsed = new URL(rawUrl);
  const cleanPath = parsed.pathname.replace(/\/+$/, '');

  // Already a /query URL: ensure GeoJSON output parameters are present
  if (/\/FeatureServer\/\d+\/query$/i.test(cleanPath) || /\/FeatureServer\/query$/i.test(cleanPath)) {
    if (!parsed.searchParams.has('where')) parsed.searchParams.set('where', '1=1');
    if (!parsed.searchParams.has('outFields')) parsed.searchParams.set('outFields', '*');
    parsed.searchParams.set('f', 'geojson');
    return parsed.toString();
  }

  // Layer-specific URL: .../FeatureServer/0 -> .../FeatureServer/0/query?where=1=1&outFields=*&f=geojson
  if (/\/FeatureServer\/\d+$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/query`;
    parsed.search = '?where=1=1&outFields=*&f=geojson';
    return parsed.toString();
  }

  // Bare .../FeatureServer -> .../FeatureServer/<layerId>/query?where=1=1&outFields=*&f=geojson
  if (/\/FeatureServer$/i.test(cleanPath)) {
    parsed.pathname = `${cleanPath}/${encodeURIComponent(layerId)}/query`;
    parsed.search = '?where=1=1&outFields=*&f=geojson';
    return parsed.toString();
  }

  return rawUrl;
}

export function parseFeatureServerMetadata(
  json: unknown,
  rawUrl: string,
  requiresProxy: boolean,
): OgcInspectResult | null {
  if (!json || typeof json !== 'object') return null;
  const meta = json as Record<string, unknown>;

  // Case 1: Service-level /FeatureServer?f=json with layers[] array
  if (Array.isArray(meta.layers)) {
    const title =
      extractText(meta.serviceDescription) ||
      extractText(meta.description) ||
      'ArcGIS FeatureServer';
    const layers: OgcDiscoveredLayer[] = [];
    for (const entry of meta.layers) {
      if (!entry || typeof entry !== 'object') continue;
      const layerObj = entry as Record<string, unknown>;
      const id = layerObj.id !== undefined ? String(layerObj.id) : '';
      const name = extractText(layerObj.name) || `Layer ${id}`;
      if (!id) continue;
      layers.push({
        id,
        name,
        title: name,
        abstract: null,
        styles: [],
        crs: ['EPSG:4326'],
        tileMatrixSets: [],
        formats: ['application/geo+json'],
        queryUrl: normalizeFeatureServerQueryUrl(rawUrl, id),
      });
    }
    return {
      serviceType: 'FeatureServer',
      url: rawUrl.split('?')[0],
      title,
      version: meta.currentVersion ? String(meta.currentVersion) : null,
      layers,
      requiresProxy,
    };
  }

  // Case 2: Layer-level /FeatureServer/<id>?f=json with id + name
  if (typeof meta.id === 'number' || typeof meta.name === 'string') {
    const id = meta.id !== undefined ? String(meta.id) : '0';
    const name = extractText(meta.name) || `Layer ${id}`;
    return {
      serviceType: 'FeatureServer',
      url: rawUrl.split('?')[0],
      title: name,
      version: meta.currentVersion ? String(meta.currentVersion) : null,
      layers: [
        {
          id,
          name,
          title: name,
          abstract: extractText(meta.description) || null,
          styles: [],
          crs: ['EPSG:4326'],
          tileMatrixSets: [],
          formats: ['application/geo+json'],
          queryUrl: normalizeFeatureServerQueryUrl(rawUrl, id),
        },
      ],
      requiresProxy,
    };
  }

  return null;
}

export function classifyDirectTileOrGeoJsonUrl(rawUrl: string): OgcInspectResult | null {
  const lower = rawUrl.toLowerCase();

  if (rawUrl.includes('{z}') && rawUrl.includes('{x}') && rawUrl.includes('{y}')) {
    const isVector = lower.includes('.pbf') || lower.includes('.mvt');
    return {
      serviceType: isVector ? 'VectorTile' : 'RasterTile',
      url: rawUrl,
      title: isVector ? 'Vector Tile Layer' : 'XYZ Raster Tile Layer',
      version: null,
      layers: [
        {
          id: 'default',
          name: 'default',
          title: isVector ? 'Vector Tiles' : 'XYZ Tiles',
          abstract: null,
          styles: [],
          crs: ['EPSG:3857'],
          tileMatrixSets: [],
          formats: [isVector ? 'application/vnd.mapbox-vector-tile' : 'image/png'],
          queryUrl: rawUrl,
        },
      ],
      requiresProxy: false,
    };
  }

  if (
    !lower.includes('/featureserver') &&
    (lower.endsWith('.geojson') || lower.endsWith('.json') || lower.includes('f=geojson'))
  ) {
    const nameFromPath = rawUrl.split('?')[0].split('/').pop() || 'GeoJSON Layer';
    return {
      serviceType: 'GeoJSON',
      url: rawUrl,
      title: nameFromPath,
      version: null,
      layers: [
        {
          id: 'geojson',
          name: nameFromPath,
          title: nameFromPath,
          abstract: null,
          styles: [],
          crs: ['EPSG:4326'],
          tileMatrixSets: [],
          formats: ['application/geo+json'],
          queryUrl: rawUrl,
        },
      ],
      requiresProxy: false,
    };
  }

  return null;
}
