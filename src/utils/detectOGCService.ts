/**
 * ============================================================
 * FILE: src/utils/detectOGCService.ts
 * PURPOSE:
 *   Detects external map service URLs (WMS, WMTS, XYZ raster tile, vector tile,
 *   and GeoJSON / ArcGIS FeatureServer) and returns complete MapSourceContract
 *   objects ready for SourceManager and LayerPanel.
 *
 * RESPONSIBILITIES:
 *   - Validate http:/https: URL schemes before probing external endpoints
 *   - Heuristically classify XYZ raster/vector tile URL templates
 *   - Probe WMS and WMTS GetCapabilities endpoints with AbortSignal.timeout
 *   - Parse WMS and WMTS capabilities XML via browser-native DOMParser
 *   - Normalize bare ArcGIS /FeatureServer URLs into GeoJSON query URLs
 *   - Build complete MapSourceContract objects with unique IDs and layers
 *
 * ARCHITECTURE ROLE:
 *   Service adapter converting external OGC and open-data URLs into canonical
 *   MapSourceContract definitions consumed by SourceManager and LayerPanel.
 *
 * KEY ELEMENTS:
 *   - OGCServiceInfo interface (extends MapSourceContract)
 *   - validateHttpUrl(), normalizeFeatureServerUrl()
 *   - detectOGCService(), buildOGCSourceContract(), buildGeoJsonSourceContract()
 *   - registerCustomSource() (safe ID assignment + deduplication helper)
 *
 * DEPENDENCIES:
 *   - fetch / AbortSignal.timeout / DOMParser (browser native)
 *   - ../contracts/MapSourceContract (MapSourceContract)
 *
 * DATA FLOW:
 *   Input:
 *     External service URL string
 *   Output:
 *     Complete OGCServiceInfo (MapSourceContract) or null; throws on invalid URL,
 *     unsupported service, or timeout.
 *
 * CHANGE NOTES:
 *   - Replaced regex WMS <Name> parsing with namespace-aware DOMParser traversal.
 *   - Added AbortSignal.timeout to both WMS and WMTS probes and triggered WMTS
 *     fallback on HTTP 200 non-WMS XML as well as non-OK HTTP responses.
 *   - Populated full MapSourceContract fields (id, label, isRenderable, status,
 *     health, mapLibreSource, mapLibreLayers) for all detected protocols.
 *
 * AI AGENT NOTES:
 *   - Vector tiles are detected by '.pbf'/'.mvt' in URLs containing {z}/{x}/{y}.
 *   - Keep this module browser-native without adding npm dependencies.
 * ============================================================
 */
import type { MapSourceContract } from '../contracts/MapSourceContract';

export interface WMSLayerMetadata {
  name: string;
  title: string;
  style: string;
}

export interface WMTSLayerMetadata {
  name: string;
  title: string;
  style: string;
  tileMatrixSet: string;
  format: string;
}

export interface OGCServiceInfo extends MapSourceContract {
  type: 'WMS' | 'WMTS' | 'VectorTile' | 'RasterTile' | 'geojson';
  serviceUrl: string;
  url?: string;
  name?: string;
  layers?: string[];
  selectedLayer?: string;
  wmsVersion?: string;
  wmsLayerMetadata?: Record<string, WMSLayerMetadata>;
  wmtsVersion?: string;
  wmtsLayerMetadata?: Record<string, WMTSLayerMetadata>;
}

const CAPABILITIES_TIMEOUT_MS = 10_000;
const DEFAULT_VECTOR_COLOR = '#0e98d9';
let sourceIdSequence = 0;

export function generateCustomSourceId(prefix = 'custom'): string {
  sourceIdSequence += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now()}-${sourceIdSequence}-${rand}`;
}

export function validateHttpUrl(rawUrl: string): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('Please enter a valid http:// or https:// URL.');
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Invalid URL format. Only http:// and https:// URLs are supported.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`Unsupported URL scheme "${parsed.protocol}". Only http:// and https:// URLs are supported.`);
  }
  return parsed;
}

export function normalizeFeatureServerUrl(rawUrl: string): string {
  const parsed = validateHttpUrl(rawUrl);
  if (!/\/featureserver/i.test(parsed.pathname)) {
    return parsed.toString();
  }
  if (/\/query\/?$/i.test(parsed.pathname) || /\/query\//i.test(parsed.pathname)) {
    return parsed.toString();
  }
  const cleanPathname = parsed.pathname.replace(/\/+$/, '');
  parsed.pathname = `${cleanPathname}/query`;
  if (!parsed.searchParams.has('where')) {
    parsed.searchParams.set('where', '1=1');
  }
  if (!parsed.searchParams.has('outFields')) {
    parsed.searchParams.set('outFields', '*');
  }
  if (!parsed.searchParams.has('f')) {
    parsed.searchParams.set('f', 'geojson');
  }
  return parsed.toString();
}

function getLocalName(node: Element): string {
  return node.localName || node.tagName.replace(/^[^:]+:/, '');
}

function getDirectChildrenByLocalName(parent: Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const result: Element[] = [];
  for (let i = 0; i < parent.children.length; i += 1) {
    const child = parent.children[i];
    if (getLocalName(child).toLowerCase() === target) {
      result.push(child);
    }
  }
  return result;
}

function getDirectChildText(parent: Element, localName: string): string | null {
  const children = getDirectChildrenByLocalName(parent, localName);
  if (children.length === 0) return null;
  const text = children[0].textContent?.trim();
  return text ? text : null;
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const target = localName.toLowerCase();
  const all = root.getElementsByTagName('*');
  const result: Element[] = [];
  for (let i = 0; i < all.length; i += 1) {
    const el = all[i];
    if (getLocalName(el).toLowerCase() === target) {
      result.push(el);
    }
  }
  return result;
}

function parseXmlDocument(xmlText: string): Document | null {
  if (!xmlText || !xmlText.trim().startsWith('<')) return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (!doc || !doc.documentElement) return null;
  if (getElementsByLocalName(doc, 'parsererror').length > 0) return null;
  return doc;
}

function buildBaseServiceUrl(rawUrl: string): string {
  const parsed = validateHttpUrl(rawUrl);
  const keysToDelete: string[] = [];
  parsed.searchParams.forEach((_val, key) => {
    const lower = key.toLowerCase();
    if (lower === 'service' || lower === 'request' || lower === 'version') {
      keysToDelete.push(key);
    }
  });
  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
  }
  return parsed.toString();
}

function buildCapabilitiesUrl(rawUrl: string, service: 'WMS' | 'WMTS', forceService = false): string {
  const parsed = validateHttpUrl(rawUrl);
  let hasRequest = false;
  let hasService = false;
  const keysToDelete: string[] = [];

  parsed.searchParams.forEach((val, key) => {
    const lower = key.toLowerCase();
    if (lower === 'request' && val.toLowerCase() === 'getcapabilities') {
      hasRequest = true;
    }
    if (lower === 'service') {
      hasService = true;
      if (forceService) {
        keysToDelete.push(key);
      }
    }
  });

  for (const key of keysToDelete) {
    parsed.searchParams.delete(key);
    hasService = false;
  }

  if (!hasService) {
    parsed.searchParams.set('service', service);
  }
  if (!hasRequest) {
    parsed.searchParams.set('request', 'GetCapabilities');
  }
  return parsed.toString();
}

function buildWmsGetMapTemplate(
  baseServiceUrl: string,
  version: string,
  layerName: string,
  styleName: string,
): string {
  const separator = baseServiceUrl.includes('?') ? '&' : '?';
  const crsParam = version.startsWith('1.3') ? 'crs' : 'srs';
  return (
    `${baseServiceUrl}${separator}` +
    `service=WMS&request=GetMap&version=${encodeURIComponent(version)}` +
    `&layers=${encodeURIComponent(layerName)}` +
    `&styles=${encodeURIComponent(styleName)}` +
    `&format=image/png&transparent=true&width=256&height=256` +
    `&${crsParam}=EPSG:3857&bbox={bbox-epsg-3857}`
  );
}

function buildWmtsGetTileTemplate(
  baseServiceUrl: string,
  version: string,
  meta: WMTSLayerMetadata,
): string {
  const separator = baseServiceUrl.includes('?') ? '&' : '?';
  return (
    `${baseServiceUrl}${separator}` +
    `service=WMTS&request=GetTile&version=${encodeURIComponent(version)}` +
    `&layer=${encodeURIComponent(meta.name)}` +
    `&style=${encodeURIComponent(meta.style)}` +
    `&tilematrixset=${encodeURIComponent(meta.tileMatrixSet)}` +
    `&tilematrix={z}&tilerow={y}&tilecol={x}` +
    `&format=${encodeURIComponent(meta.format)}`
  );
}

function buildRasterLayers(sourceId: string): Record<string, unknown>[] {
  return [
    {
      id: `${sourceId}-raster`,
      type: 'raster',
      source: sourceId,
      paint: { 'raster-opacity': 1 },
    },
  ];
}

function inferVectorSourceLayer(url: string): string {
  try {
    const parsed = new URL(url);
    const decodedPath = decodeURIComponent(parsed.pathname);
    const segments = decodedPath
      .split('/')
      .filter((seg) => seg.length > 0 && !seg.includes('{') && !/\.(pbf|mvt)$/i.test(seg));
    const candidate = segments[segments.length - 1];
    if (candidate && candidate !== 'tiles' && candidate !== 'v1' && candidate !== 'v2') {
      return candidate;
    }
  } catch {
    // Fallback below
  }
  return 'default';
}

function buildVectorTileLayers(sourceId: string, sourceLayer: string): Record<string, unknown>[] {
  return [
    {
      id: `${sourceId}-fill`,
      type: 'fill',
      source: sourceId,
      'source-layer': sourceLayer,
      filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': DEFAULT_VECTOR_COLOR, 'fill-opacity': 0.3 },
    },
    {
      id: `${sourceId}-line`,
      type: 'line',
      source: sourceId,
      'source-layer': sourceLayer,
      filter: ['any', ['==', '$type', 'Polygon'], ['==', '$type', 'LineString']],
      paint: { 'line-color': DEFAULT_VECTOR_COLOR, 'line-width': 2, 'line-opacity': 0.9 },
    },
    {
      id: `${sourceId}-circle`,
      type: 'circle',
      source: sourceId,
      'source-layer': sourceLayer,
      filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': DEFAULT_VECTOR_COLOR, 'circle-opacity': 0.9 },
    },
  ];
}

function buildGeoJsonLayers(sourceId: string): Record<string, unknown>[] {
  return [
    {
      id: `${sourceId}-fill`,
      type: 'fill',
      source: sourceId,
      filter: ['==', '$type', 'Polygon'],
      paint: { 'fill-color': DEFAULT_VECTOR_COLOR, 'fill-opacity': 0.3 },
    },
    {
      id: `${sourceId}-line`,
      type: 'line',
      source: sourceId,
      filter: ['any', ['==', '$type', 'Polygon'], ['==', '$type', 'LineString']],
      paint: { 'line-color': DEFAULT_VECTOR_COLOR, 'line-width': 2, 'line-opacity': 0.9 },
    },
    {
      id: `${sourceId}-circle`,
      type: 'circle',
      source: sourceId,
      filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': DEFAULT_VECTOR_COLOR, 'circle-opacity': 0.9 },
    },
  ];
}

function getAttributionHost(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname || 'External Service';
  } catch {
    return 'External Service';
  }
}

function parseWmsCapabilities(doc: Document, rawUrl: string): OGCServiceInfo | null {
  const rootName = getLocalName(doc.documentElement);
  if (rootName !== 'WMS_Capabilities' && rootName !== 'WMT_MS_Capabilities') {
    return null;
  }

  const version = doc.documentElement.getAttribute('version')?.trim() || '1.1.1';
  const capabilityEls = getElementsByLocalName(doc, 'Capability');
  const searchRoot = capabilityEls[0] ?? doc.documentElement;
  const layerEls = getElementsByLocalName(searchRoot, 'Layer');

  const wmsLayerMetadata: Record<string, WMSLayerMetadata> = {};
  const orderedNames: string[] = [];

  for (const layerEl of layerEls) {
    const childLayers = getDirectChildrenByLocalName(layerEl, 'Layer');
    const name = getDirectChildText(layerEl, 'Name');
    // Skip container-only wrapper layers if they wrap named child layers
    if (!name) continue;
    if (childLayers.length > 0 && childLayers.some((child) => Boolean(getDirectChildText(child, 'Name')))) {
      continue;
    }
    if (wmsLayerMetadata[name]) continue;

    const title = getDirectChildText(layerEl, 'Title') || name;
    const styleEls = getDirectChildrenByLocalName(layerEl, 'Style');
    const firstStyleName = styleEls.length > 0 ? (getDirectChildText(styleEls[0], 'Name') ?? '') : '';

    wmsLayerMetadata[name] = { name, title, style: firstStyleName };
    orderedNames.push(name);
  }

  // Fallback if all layers were nested wrappers with names
  if (orderedNames.length === 0) {
    for (const layerEl of layerEls) {
      const name = getDirectChildText(layerEl, 'Name');
      if (!name || wmsLayerMetadata[name]) continue;
      const title = getDirectChildText(layerEl, 'Title') || name;
      const styleEls = getDirectChildrenByLocalName(layerEl, 'Style');
      const firstStyleName = styleEls.length > 0 ? (getDirectChildText(styleEls[0], 'Name') ?? '') : '';
      wmsLayerMetadata[name] = { name, title, style: firstStyleName };
      orderedNames.push(name);
    }
  }

  const selectedLayer = orderedNames[0] ?? '';
  const selectedMeta = selectedLayer ? wmsLayerMetadata[selectedLayer] : undefined;
  const baseServiceUrl = buildBaseServiceUrl(rawUrl);
  const id = generateCustomSourceId('ogc-wms');
  const label = selectedMeta?.title || selectedLayer || `WMS (${getAttributionHost(rawUrl)})`;
  const tileUrl = buildWmsGetMapTemplate(baseServiceUrl, version, selectedLayer, selectedMeta?.style ?? '');

  return {
    id,
    label,
    name: label,
    category: 'open-contextual',
    status: 'live',
    health: 'healthy',
    type: 'WMS',
    serviceUrl: baseServiceUrl,
    layers: orderedNames,
    selectedLayer,
    wmsVersion: version,
    wmsLayerMetadata,
    mapLibreSource: {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
    },
    mapLibreLayers: buildRasterLayers(id),
    license: 'External OGC WMS',
    attribution: getAttributionHost(rawUrl),
    coverage: 'External',
    isRenderable: true,
    isQueryable: false,
    userMessages: [],
  };
}

function selectPreferredTileMatrixSet(candidates: string[]): string {
  if (candidates.length === 0) return 'EPSG:3857';
  const webMercatorMatch = candidates.find((tms) =>
    /3857|900913|webmercator|googlemapscompatible/i.test(tms),
  );
  return webMercatorMatch ?? candidates[0];
}

function selectPreferredImageFormat(formats: string[]): string {
  if (formats.length === 0) return 'image/png';
  const pngMatch = formats.find((fmt) => /^image\/png/i.test(fmt));
  if (pngMatch) return pngMatch;
  const jpegMatch = formats.find((fmt) => /^image\/jpe?g/i.test(fmt));
  return jpegMatch ?? formats[0];
}

function parseWmtsCapabilities(doc: Document, rawUrl: string): OGCServiceInfo | null {
  const rootName = getLocalName(doc.documentElement);
  const hasTileMatrixSet = getElementsByLocalName(doc, 'TileMatrixSet').length > 0;
  if (rootName !== 'Capabilities' && !hasTileMatrixSet) {
    return null;
  }
  if (!hasTileMatrixSet) {
    return null;
  }

  const version = doc.documentElement.getAttribute('version')?.trim() || '1.0.0';
  const contentsEls = getElementsByLocalName(doc, 'Contents');
  const searchRoot = contentsEls[0] ?? doc.documentElement;

  const docTileMatrixSets = getDirectChildrenByLocalName(searchRoot, 'TileMatrixSet')
    .map((tmsEl) => getDirectChildText(tmsEl, 'Identifier'))
    .filter((val): val is string => Boolean(val));

  const layerEls = getDirectChildrenByLocalName(searchRoot, 'Layer');
  const wmtsLayerMetadata: Record<string, WMTSLayerMetadata> = {};
  const orderedNames: string[] = [];

  for (const layerEl of layerEls) {
    const identifier = getDirectChildText(layerEl, 'Identifier');
    if (!identifier || wmtsLayerMetadata[identifier]) continue;

    const title = getDirectChildText(layerEl, 'Title') || identifier;

    const styleEls = getDirectChildrenByLocalName(layerEl, 'Style');
    const defaultStyleEl = styleEls.find((el) => el.getAttribute('isDefault') === 'true') ?? styleEls[0];
    const style = (defaultStyleEl ? getDirectChildText(defaultStyleEl, 'Identifier') : null) || 'default';

    const tmsLinkEls = getDirectChildrenByLocalName(layerEl, 'TileMatrixSetLink');
    const linkedTms = tmsLinkEls
      .map((linkEl) => getDirectChildText(linkEl, 'TileMatrixSet'))
      .filter((val): val is string => Boolean(val));
    const tileMatrixSet = selectPreferredTileMatrixSet(linkedTms.length > 0 ? linkedTms : docTileMatrixSets);

    const formats = getDirectChildrenByLocalName(layerEl, 'Format')
      .map((el) => el.textContent?.trim() ?? '')
      .filter(Boolean);
    const format = selectPreferredImageFormat(formats);

    wmtsLayerMetadata[identifier] = { name: identifier, title, style, tileMatrixSet, format };
    orderedNames.push(identifier);
  }

  const fallbackMeta: WMTSLayerMetadata = {
    name: 'default',
    title: `WMTS (${getAttributionHost(rawUrl)})`,
    style: 'default',
    tileMatrixSet: selectPreferredTileMatrixSet(docTileMatrixSets),
    format: 'image/png',
  };

  const selectedLayer = orderedNames[0] ?? fallbackMeta.name;
  const selectedMeta = wmtsLayerMetadata[selectedLayer] ?? fallbackMeta;
  const baseServiceUrl = buildBaseServiceUrl(rawUrl);
  const id = generateCustomSourceId('ogc-wmts');
  const label = selectedMeta.title || selectedLayer;
  const tileUrl = buildWmtsGetTileTemplate(baseServiceUrl, version, selectedMeta);

  return {
    id,
    label,
    name: label,
    category: 'open-contextual',
    status: 'live',
    health: 'healthy',
    type: 'WMTS',
    serviceUrl: baseServiceUrl,
    layers: orderedNames,
    selectedLayer,
    wmtsVersion: version,
    wmtsLayerMetadata,
    mapLibreSource: {
      type: 'raster',
      tiles: [tileUrl],
      tileSize: 256,
    },
    mapLibreLayers: buildRasterLayers(id),
    license: 'External OGC WMTS',
    attribution: getAttributionHost(rawUrl),
    coverage: 'External',
    isRenderable: true,
    isQueryable: false,
    userMessages: [],
  };
}

export function buildGeoJsonSourceContract(
  rawUrl: string,
  options?: { id?: string | null; label?: string | null },
): OGCServiceInfo {
  const normalizedUrl = normalizeFeatureServerUrl(rawUrl);
  const id = options?.id?.trim() || generateCustomSourceId('custom-geojson');
  const defaultName = /\/featureserver/i.test(normalizedUrl)
    ? `FeatureServer (${getAttributionHost(normalizedUrl)})`
    : normalizedUrl.split('/').pop()?.split('?')[0] || 'Custom GeoJSON Layer';
  const label = options?.label?.trim() || defaultName;

  return {
    id,
    label,
    name: label,
    category: 'open-contextual',
    status: 'live',
    health: 'healthy',
    type: 'geojson',
    serviceUrl: normalizedUrl,
    url: normalizedUrl,
    mapLibreSource: {
      type: 'geojson',
      data: normalizedUrl,
    },
    mapLibreLayers: buildGeoJsonLayers(id),
    license: 'External GeoJSON / FeatureServer',
    attribution: getAttributionHost(normalizedUrl),
    coverage: 'External',
    isRenderable: true,
    isQueryable: true,
    userMessages: [],
  };
}

export function buildOGCSourceContract(
  info: OGCServiceInfo,
  options?: { id?: string | null; label?: string | null; selectedLayer?: string | null },
): OGCServiceInfo {
  const id = options?.id?.trim() || info.id || generateCustomSourceId(`ogc-${info.type.toLowerCase()}`);
  const selectedLayer = options?.selectedLayer?.trim() || info.selectedLayer || info.layers?.[0] || '';

  if (info.type === 'WMS') {
    const version = info.wmsVersion || '1.1.1';
    const meta = selectedLayer ? info.wmsLayerMetadata?.[selectedLayer] : undefined;
    const style = meta?.style ?? '';
    const tileUrl = buildWmsGetMapTemplate(info.serviceUrl, version, selectedLayer, style);
    const label = options?.label?.trim() || meta?.title || selectedLayer || info.label;
    return {
      ...info,
      id,
      label,
      name: label,
      selectedLayer,
      status: 'live',
      health: 'healthy',
      isRenderable: true,
      mapLibreSource: {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
      },
      mapLibreLayers: buildRasterLayers(id),
    };
  }

  if (info.type === 'WMTS') {
    const version = info.wmtsVersion || '1.0.0';
    const meta: WMTSLayerMetadata =
      (selectedLayer ? info.wmtsLayerMetadata?.[selectedLayer] : undefined) ?? {
        name: selectedLayer || 'default',
        title: selectedLayer || info.label,
        style: 'default',
        tileMatrixSet: 'EPSG:3857',
        format: 'image/png',
      };
    const tileUrl = buildWmtsGetTileTemplate(info.serviceUrl, version, meta);
    const label = options?.label?.trim() || meta.title || meta.name || info.label;
    return {
      ...info,
      id,
      label,
      name: label,
      selectedLayer: meta.name,
      status: 'live',
      health: 'healthy',
      isRenderable: true,
      mapLibreSource: {
        type: 'raster',
        tiles: [tileUrl],
        tileSize: 256,
      },
      mapLibreLayers: buildRasterLayers(id),
    };
  }

  if (info.type === 'VectorTile') {
    const label = options?.label?.trim() || info.label;
    const sourceLayer = inferVectorSourceLayer(info.serviceUrl);
    return {
      ...info,
      id,
      label,
      name: label,
      status: 'live',
      health: 'healthy',
      isRenderable: true,
      mapLibreSource: {
        type: 'vector',
        tiles: [info.serviceUrl],
      },
      mapLibreLayers: buildVectorTileLayers(id, sourceLayer),
    };
  }

  if (info.type === 'geojson') {
    return buildGeoJsonSourceContract(info.serviceUrl, { id, label: options?.label ?? info.label });
  }

  // RasterTile
  const label = options?.label?.trim() || info.label;
  return {
    ...info,
    id,
    label,
    name: label,
    status: 'live',
    health: 'healthy',
    isRenderable: true,
    mapLibreSource: {
      type: 'raster',
      tiles: [info.serviceUrl],
      tileSize: 256,
    },
    mapLibreLayers: buildRasterLayers(id),
  };
}

export function registerCustomSource<T extends { id?: string | null }>(
  existingSources: T[],
  rawSource: T | null | undefined,
): { sources: T[]; addedId: string | null } {
  if (!rawSource || typeof rawSource !== 'object') {
    return { sources: existingSources, addedId: null };
  }
  const normalizedId =
    typeof rawSource.id === 'string' && rawSource.id.trim().length > 0
      ? rawSource.id.trim()
      : generateCustomSourceId('custom');
  const sourceWithId = rawSource.id === normalizedId ? rawSource : { ...rawSource, id: normalizedId };

  if (existingSources.some((s) => s.id === normalizedId)) {
    return { sources: existingSources, addedId: normalizedId };
  }

  return {
    sources: [...existingSources, sourceWithId],
    addedId: normalizedId,
  };
}

export async function detectOGCService(rawUrl: string): Promise<OGCServiceInfo | null> {
  const parsed = validateHttpUrl(rawUrl);
  const url = parsed.toString();
  const decodedUrl = decodeURIComponent(url);

  // Check for common XYZ / vector / raster tile templates
  if (decodedUrl.includes('{z}') && decodedUrl.includes('{x}') && decodedUrl.includes('{y}')) {
    const isVector = /\.pbf(\?|$)/i.test(decodedUrl) || /\.mvt(\?|$)/i.test(decodedUrl) || decodedUrl.toLowerCase().includes('.pbf') || decodedUrl.toLowerCase().includes('.mvt');
    if (isVector) {
      const id = generateCustomSourceId('ogc-vector');
      const sourceLayer = inferVectorSourceLayer(decodedUrl);
      const label = `Vector Tiles (${getAttributionHost(url)})`;
      return {
        id,
        label,
        name: label,
        category: 'open-contextual',
        status: 'live',
        health: 'healthy',
        type: 'VectorTile',
        serviceUrl: decodedUrl,
        mapLibreSource: {
          type: 'vector',
          tiles: [decodedUrl],
        },
        mapLibreLayers: buildVectorTileLayers(id, sourceLayer),
        license: 'External Vector Tile Service',
        attribution: getAttributionHost(url),
        coverage: 'External',
        isRenderable: true,
        isQueryable: true,
        userMessages: [],
      };
    }

    const id = generateCustomSourceId('ogc-raster');
    const label = `Raster Tiles (${getAttributionHost(url)})`;
    return {
      id,
      label,
      name: label,
      category: 'open-contextual',
      status: 'live',
      health: 'healthy',
      type: 'RasterTile',
      serviceUrl: decodedUrl,
      mapLibreSource: {
        type: 'raster',
        tiles: [decodedUrl],
        tileSize: 256,
      },
      mapLibreLayers: buildRasterLayers(id),
      license: 'External Raster Tile Service',
      attribution: getAttributionHost(url),
      coverage: 'External',
      isRenderable: true,
      isQueryable: false,
      userMessages: [],
    };
  }

  // Probe WMS GetCapabilities first, falling back to WMTS on non-OK or non-WMS HTTP 200 XML
  const wmsUrl = buildCapabilitiesUrl(url, 'WMS', false);
  const tryWmtsFallback = async (): Promise<OGCServiceInfo | null> => {
    const wmtsUrl = buildCapabilitiesUrl(url, 'WMTS', true);
    const wmtsRes = await fetch(wmtsUrl, { signal: AbortSignal.timeout(CAPABILITIES_TIMEOUT_MS) });
    if (!wmtsRes.ok) {
      throw new Error('Unsupported service');
    }
    const wmtsText = await wmtsRes.text();
    const wmtsDoc = parseXmlDocument(wmtsText);
    if (!wmtsDoc) {
      throw new Error('Unsupported service');
    }
    const parsedWmts = parseWmtsCapabilities(wmtsDoc, url);
    if (parsedWmts) {
      return parsedWmts;
    }
    throw new Error('Unsupported service');
  };

  try {
    const response = await fetch(wmsUrl, { signal: AbortSignal.timeout(CAPABILITIES_TIMEOUT_MS) });

    if (!response.ok) {
      return await tryWmtsFallback();
    }

    const text = await response.text();
    const doc = parseXmlDocument(text);

    if (doc) {
      const parsedWms = parseWmsCapabilities(doc, url);
      if (parsedWms) {
        return parsedWms;
      }

      // Handle case where user pasted a WMTS GetCapabilities URL directly
      const parsedDirectWmts = parseWmtsCapabilities(doc, url);
      if (parsedDirectWmts) {
        return parsedDirectWmts;
      }
    }

    // HTTP 200 non-WMS response (e.g., ServiceExceptionReport or non-WMS XML) -> fallback to WMTS
    return await tryWmtsFallback();
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error('Service detection failed or timed out: ' + message, { cause: err });
  }
}
