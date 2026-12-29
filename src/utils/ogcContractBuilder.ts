/**
 * ============================================================
 * FILE: src/utils/ogcContractBuilder.ts
 * PURPOSE:
 *   Pure builder that converts inspected external OGC / ArcGIS / XYZ /
 *   VectorTile / GeoJSON service metadata into complete MapSourceContract
 *   definitions ready for SourceManager rendering and tenant Firestore
 *   persistence.
 *
 * RESPONSIBILITIES:
 *   - Generate unique, stable external layer IDs
 *   - Normalize bare ArcGIS /FeatureServer URLs to /query?where=1=1&outFields=*&f=geojson
 *   - Build WMS GetMap, WMTS GetTile, WFS GetFeature, XYZ, and VectorTile URLs
 *   - Wrap upstream URLs through /api/ogc/proxy while preserving MapLibre
 *     template tokens ({bbox-epsg-3857}, {z}, {x}, {y}) unencoded
 *   - Populate complete MapSourceContract fields (isRenderable: true,
 *     mapLibreSource, mapLibreLayers)
 *
 * ARCHITECTURE ROLE:
 *   Shared contract factory used by AddLayerDialog, detectOGCService,
 *   and MapPage custom-source ingestion.
 *
 * KEY ELEMENTS:
 *   - ExternalLayerServiceType, BuildExternalLayerInput, ExternalMapSourceContract
 *   - buildOgcProxyUrl, normalizeClientFeatureServerUrl, buildExternalLayerContract
 *
 * DEPENDENCIES:
 *   - ../contracts/MapSourceContract (type imports only)
 * ============================================================
 */

import type { MapSourceContract } from '../contracts/MapSourceContract';

export type ExternalLayerServiceType =
  | 'WMS'
  | 'WMTS'
  | 'WFS'
  | 'RasterTile'
  | 'VectorTile'
  | 'FeatureServer'
  | 'GeoJSON';

export interface ExternalLayerOption {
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

export interface BuildExternalLayerInput {
  id?: string | null;
  label: string;
  serviceType: ExternalLayerServiceType;
  sourceUrl: string;
  version?: string | null;
  selectedLayer?: string | null;
  selectedStyle?: string | null;
  selectedCrs?: string | null;
  selectedTileMatrixSet?: string | null;
  selectedFormat?: string | null;
  useProxy: boolean;
  apiBasePath?: string;
}

export interface ExternalMapSourceContract extends MapSourceContract {
  serviceType: ExternalLayerServiceType;
  sourceUrl: string;
  selectedLayer: string | null;
  selectedStyle: string | null;
  selectedCrs: string | null;
  useProxy: boolean;
}

const MAPLIBRE_TEMPLATE_TOKENS = [
  '{bbox-epsg-3857}',
  '{z}',
  '{x}',
  '{y}',
  '{quadkey}',
];

export function slugifyLayerId(label: string): string {
  const cleaned = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'layer';
}

export function generateExternalLayerId(label: string): string {
  const slug = slugifyLayerId(label);
  const rand =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID().slice(0, 8)
      : Math.random().toString(36).slice(2, 10);
  return `ext-${slug}-${rand}`;
}

export function buildOgcProxyUrl(
  upstreamUrl: string,
  options: { layerId?: string | null; apiBasePath?: string } = {},
): string {
  const basePath = (options.apiBasePath ?? '').replace(/\/+$/, '');
  let encodedTarget = encodeURIComponent(upstreamUrl);
  // Restore MapLibre template placeholders so MapLibre substitutes them at tile-fetch time
  for (const token of MAPLIBRE_TEMPLATE_TOKENS) {
    encodedTarget = encodedTarget.split(encodeURIComponent(token)).join(token);
  }
  const layerParam = options.layerId
    ? `&layerId=${encodeURIComponent(options.layerId)}`
    : '';
  return `${basePath}/api/ogc/proxy?url=${encodedTarget}${layerParam}`;
}

export function normalizeClientFeatureServerUrl(rawUrl: string, layerId = '0'): string {
  try {
    const parsed = new URL(rawUrl);
    const cleanPath = parsed.pathname.replace(/\/+$/, '');

    if (/\/FeatureServer\/\d+\/query$/i.test(cleanPath) || /\/FeatureServer\/query$/i.test(cleanPath)) {
      if (!parsed.searchParams.has('where')) parsed.searchParams.set('where', '1=1');
      if (!parsed.searchParams.has('outFields')) parsed.searchParams.set('outFields', '*');
      parsed.searchParams.set('f', 'geojson');
      return parsed.toString();
    }

    if (/\/FeatureServer\/\d+$/i.test(cleanPath)) {
      parsed.pathname = `${cleanPath}/query`;
      parsed.search = '?where=1=1&outFields=*&f=geojson';
      return parsed.toString();
    }

    if (/\/FeatureServer$/i.test(cleanPath)) {
      parsed.pathname = `${cleanPath}/${encodeURIComponent(layerId || '0')}/query`;
      parsed.search = '?where=1=1&outFields=*&f=geojson';
      return parsed.toString();
    }
  } catch {
    // Return raw URL if unparseable
  }
  return rawUrl;
}

function buildWmsTileTemplate(input: BuildExternalLayerInput): string {
  const base = input.sourceUrl.split('?')[0];
  const version = input.version || '1.1.1';
  const is130 = version.startsWith('1.3');
  const crsParamKey = is130 ? 'crs' : 'srs';
  const layer = encodeURIComponent(input.selectedLayer || '');
  const style = encodeURIComponent(input.selectedStyle || '');
  const format = encodeURIComponent(input.selectedFormat || 'image/png');
  return `${base}?service=WMS&request=GetMap&version=${encodeURIComponent(version)}&layers=${layer}&styles=${style}&format=${format}&transparent=true&width=256&height=256&${crsParamKey}=EPSG:3857&bbox={bbox-epsg-3857}`;
}

function buildWmtsTileTemplate(input: BuildExternalLayerInput): string {
  const base = input.sourceUrl.split('?')[0];
  const layer = encodeURIComponent(input.selectedLayer || 'default');
  const style = encodeURIComponent(input.selectedStyle || 'default');
  const matrixSet = encodeURIComponent(input.selectedTileMatrixSet || 'EPSG:3857');
  const format = encodeURIComponent(input.selectedFormat || 'image/png');
  return `${base}?service=WMTS&request=GetTile&version=1.0.0&layer=${layer}&style=${style}&tilematrixset=${matrixSet}&tilematrix={z}&tilerow={y}&tilecol={x}&format=${format}`;
}

function buildWfsGeoJsonUrl(input: BuildExternalLayerInput): string {
  const base = input.sourceUrl.split('?')[0];
  const version = input.version || '2.0.0';
  const typeParam = version.startsWith('2.') ? 'typeNames' : 'typeName';
  const layer = encodeURIComponent(input.selectedLayer || '');
  return `${base}?service=WFS&request=GetFeature&version=${encodeURIComponent(version)}&${typeParam}=${layer}&outputFormat=application%2Fjson&srsName=EPSG:4326`;
}

function buildGeoJsonMapLibreLayers(sourceId: string): Record<string, unknown>[] {
  return [
    {
      id: `${sourceId}-fill`,
      type: 'fill',
      source: sourceId,
      filter: ['==', '$type', 'Polygon'],
      paint: {
        'fill-color': '#0e98d9',
        'fill-opacity': 0.28,
      },
    },
    {
      id: `${sourceId}-line`,
      type: 'line',
      source: sourceId,
      filter: ['any', ['==', '$type', 'Polygon'], ['==', '$type', 'LineString']],
      paint: {
        'line-color': '#0e98d9',
        'line-width': 2,
        'line-opacity': 0.9,
      },
    },
    {
      id: `${sourceId}-circle`,
      type: 'circle',
      source: sourceId,
      filter: ['==', '$type', 'Point'],
      paint: {
        'circle-radius': 5,
        'circle-color': '#0e98d9',
        'circle-stroke-width': 1.5,
        'circle-stroke-color': '#ffffff',
        'circle-opacity': 0.9,
      },
    },
  ];
}

export function buildExternalLayerContract(
  input: BuildExternalLayerInput,
): ExternalMapSourceContract {
  const label = input.label.trim() || input.selectedLayer || input.serviceType;
  const id = input.id && input.id.trim() ? input.id.trim() : generateExternalLayerId(label);
  const maybeProxy = (target: string) =>
    input.useProxy
      ? buildOgcProxyUrl(target, { layerId: id, apiBasePath: input.apiBasePath })
      : target;

  let mapLibreSource: Record<string, unknown>;
  let mapLibreLayers: Record<string, unknown>[];
  let isQueryable = false;

  switch (input.serviceType) {
    case 'WMS': {
      const tileTemplate = maybeProxy(buildWmsTileTemplate(input));
      mapLibreSource = {
        type: 'raster',
        tiles: [tileTemplate],
        tileSize: 256,
      };
      mapLibreLayers = [
        {
          id: `${id}-raster`,
          type: 'raster',
          source: id,
          paint: { 'raster-opacity': 1 },
        },
      ];
      break;
    }

    case 'WMTS': {
      const tileTemplate = maybeProxy(buildWmtsTileTemplate(input));
      mapLibreSource = {
        type: 'raster',
        tiles: [tileTemplate],
        tileSize: 256,
      };
      mapLibreLayers = [
        {
          id: `${id}-raster`,
          type: 'raster',
          source: id,
          paint: { 'raster-opacity': 1 },
        },
      ];
      break;
    }

    case 'RasterTile': {
      const tileTemplate = maybeProxy(input.sourceUrl);
      mapLibreSource = {
        type: 'raster',
        tiles: [tileTemplate],
        tileSize: 256,
      };
      mapLibreLayers = [
        {
          id: `${id}-raster`,
          type: 'raster',
          source: id,
          paint: { 'raster-opacity': 1 },
        },
      ];
      break;
    }

    case 'VectorTile': {
      const tileTemplate = maybeProxy(input.sourceUrl);
      const sourceLayer = input.selectedLayer || 'default';
      mapLibreSource = {
        type: 'vector',
        tiles: [tileTemplate],
      };
      mapLibreLayers = [
        {
          id: `${id}-fill`,
          type: 'fill',
          source: id,
          'source-layer': sourceLayer,
          paint: {
            'fill-color': '#0e98d9',
            'fill-opacity': 0.25,
          },
        },
        {
          id: `${id}-line`,
          type: 'line',
          source: id,
          'source-layer': sourceLayer,
          paint: {
            'line-color': '#0e98d9',
            'line-width': 1.5,
            'line-opacity': 0.9,
          },
        },
      ];
      break;
    }

    case 'WFS': {
      const dataUrl = maybeProxy(buildWfsGeoJsonUrl(input));
      isQueryable = true;
      mapLibreSource = {
        type: 'geojson',
        data: dataUrl,
      };
      mapLibreLayers = buildGeoJsonMapLibreLayers(id);
      break;
    }

    case 'FeatureServer': {
      const normalizedQueryUrl = normalizeClientFeatureServerUrl(
        input.sourceUrl,
        input.selectedLayer || '0',
      );
      const dataUrl = maybeProxy(normalizedQueryUrl);
      isQueryable = true;
      mapLibreSource = {
        type: 'geojson',
        data: dataUrl,
      };
      mapLibreLayers = buildGeoJsonMapLibreLayers(id);
      break;
    }

    case 'GeoJSON':
    default: {
      const dataUrl = maybeProxy(input.sourceUrl);
      isQueryable = true;
      mapLibreSource = {
        type: 'geojson',
        data: dataUrl,
      };
      mapLibreLayers = buildGeoJsonMapLibreLayers(id);
      break;
    }
  }

  return {
    id,
    label,
    category: 'open-contextual',
    status: 'live',
    health: 'healthy',
    mapLibreSource,
    mapLibreLayers,
    license: 'External OGC Service',
    attribution: `External ${input.serviceType}`,
    coverage: 'External',
    isRenderable: true,
    isQueryable,
    userMessages: [],
    serviceType: input.serviceType,
    sourceUrl: input.sourceUrl,
    selectedLayer: input.selectedLayer ?? null,
    selectedStyle: input.selectedStyle ?? null,
    selectedCrs: input.selectedCrs ?? null,
    useProxy: input.useProxy,
  };
}
