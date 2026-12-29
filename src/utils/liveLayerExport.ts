/**
 * ============================================================
 * FILE: src/utils/liveLayerExport.ts
 * PURPOSE:
 *   Pure client-side extraction, validation, deduplication, and packaging of
 *   live rendered MapLibre vector layer features and multi-parcel spatial
 *   selections for GeoJSON, KML, CSV, and AutoCAD DXF export.
 *
 * RESPONSIBILITIES:
 *   - Resolve active layer IDs through mapLayerRegistry.ts and map them to
 *     ActiveVectorLayer MapLibre layer IDs
 *   - Query rendered features from a read-only MapLibre map handle with zero
 *     network requests
 *   - Exclude internal MapLibre helper features (cluster summaries, ghost
 *     points, override lines)
 *   - Deduplicate features across vector tiles and fill/line layer pairs
 *   - Reject missing, non-finite, out-of-range, or Null Island [0, 0]
 *     coordinates before serialization
 *   - Enforce fail-closed layerDataRights === 'approved' across active layers and
 *     parcel selections (blocking restricted and unverified layers)
 *   - Build multi-parcel export FeatureCollections from spatialSelection with
 *     explicit cadastral property allowlisting and fallback to single selectedErf
 *
 * ARCHITECTURE ROLE:
 *   Data preparation layer between MapPage/MapLibre viewport state and
 *   ExportDataModal / geoExport serializers.
 *
 * KEY ELEMENTS:
 *   - extractRenderedLayerSnapshots()
 *   - buildActiveLayersExportCollection()
 *   - buildParcelExportCollection()
 *   - buildDrawingsExportCollection()
 *   - hasValidExportGeometry()
 *   - isInternalHelperFeature()
 *
 * DEPENDENCIES:
 *   - @/registry/mapLayerRegistry (getLayer, resolveCanonicalId, layerDataRights)
 *   - @/utils/geoExport (mapRegistryCategoryToDxfLayer, DxfLayerName)
 *   - @/types/domain (isNullIsland, isValidLngLat)
 *
 * DATA FLOW:
 *   Input:
 *     Read-only MapLibre map handle, activeLayerIds, spatialSelection features,
 *     selectedErf, drawings, and annotations.
 *   Output:
 *     Per-layer snapshots and validated EPSG:4326 GeoJSON FeatureCollections.
 *
 * CHANGE NOTES:
 *   - 2026-12-24: Created to replace hardcoded active-layer export stubs with
 *     live rendered viewport extraction and multi-parcel export.
 * ============================================================
 */

import {
  getLayer,
  layerDataRights,
  resolveCanonicalId,
  type LayerDataRights,
  type RegistryLayerCategory,
  type RegistrySourceType,
} from '@/registry/mapLayerRegistry';
import { mapRegistryCategoryToDxfLayer, type DxfLayerName } from '@/utils/geoExport';
import { isNullIsland, isValidLngLat } from '@/types/domain';
import type { SelectedFeature } from '@/hooks/useSpatialSelection';
import type { Drawing } from '@/hooks/useDrawings';
import type { Annotation } from '@/hooks/useAnnotations';

export interface QueryableMapFeature {
  type?: string;
  id?: string | number;
  geometry?: GeoJSON.Geometry | null;
  properties?: Record<string, unknown> | null;
  layer?: { id?: string } | null;
  toJSON?: () => GeoJSON.Feature;
}

export interface QueryableMapLike {
  getLayer?: (id: string) => unknown;
  getStyle?: () => { layers?: Array<{ id: string }> } | undefined;
  queryRenderedFeatures: (options?: { layers?: string[] }) => QueryableMapFeature[];
  getZoom?: () => number;
}

export interface RenderedLayerSnapshot {
  /** Canonical layer ID from mapLayerRegistry. */
  id: string;
  /** Original ID supplied in activeLayers. */
  rawId: string;
  name: string;
  category: RegistryLayerCategory;
  dxfLayer: DxfLayerName;
  sourceType: RegistrySourceType;
  attribution?: string;
  license?: string;
  rights: LayerDataRights;
  isRestricted: boolean;
  isRasterOnly: boolean;
  isVectorTileLayer: boolean;
  minZoom?: number;
  currentZoom?: number;
  isBelowMinZoom: boolean;
  features: GeoJSON.Feature[];
  featureCount: number;
  skippedInvalidCount: number;
}

export interface ExtractRenderedLayersOptions {
  activeLayerIds: string[];
  currentZoom?: number;
}

export interface ActiveLayersExportBuildResult {
  featureCollection: GeoJSON.FeatureCollection;
  exportedLayerCount: number;
  totalFeatureCount: number;
  skippedRestrictedLayers: RenderedLayerSnapshot[];
}

export interface ParcelExportBuildResult {
  featureCollection: GeoJSON.FeatureCollection;
  parcelCount: number;
  skippedInvalidCount: number;
  skippedRestrictedCount?: number;
  source: 'multi-selection' | 'single-erf' | 'none';
  suggestedFilename: string;
}

export interface DrawingsExportBuildResult {
  featureCollection: GeoJSON.FeatureCollection;
  featureCount: number;
  skippedInvalidCount: number;
}

const KNOWN_VECTOR_TILE_LAYER_IDS = new Set<string>([
  'erf_boundaries',
  'wcg-provincial-cadastre',
  'cct-udz-boundary',
]);

const STABLE_ID_FIELDS = [
  'OBJECTID',
  'SG26_CODE',
  'sg26Code',
  'ERF_NO',
  'erfNumber',
  'id',
  'gid',
  'fid',
] as const;

/**
 * Validates that a single coordinate tuple is finite, within WGS84 bounds,
 * and not Null Island [0, 0].
 */
function isValidExportCoord(coord: unknown): boolean {
  if (!Array.isArray(coord) || coord.length < 2) return false;
  const lng = Number(coord[0]);
  const lat = Number(coord[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (isNullIsland([lng, lat])) return false;
  return isValidLngLat([lng, lat]);
}

/**
 * Recursively validates a GeoJSON geometry for export. Rejects missing
 * geometries, empty coordinate lists, non-finite numbers, out-of-range
 * coordinates, and Null Island [0, 0].
 */
export function hasValidExportGeometry(geometry: GeoJSON.Geometry | null | undefined): geometry is GeoJSON.Geometry {
  if (!geometry || typeof geometry !== 'object') return false;

  switch (geometry.type) {
    case 'Point':
      return isValidExportCoord(geometry.coordinates);
    case 'MultiPoint':
      return (
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(isValidExportCoord)
      );
    case 'LineString':
      return (
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length >= 2 &&
        geometry.coordinates.every(isValidExportCoord)
      );
    case 'MultiLineString':
      return (
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(
          (line) => Array.isArray(line) && line.length >= 2 && line.every(isValidExportCoord),
        )
      );
    case 'Polygon':
      return (
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(
          (ring) => Array.isArray(ring) && ring.length >= 3 && ring.every(isValidExportCoord),
        )
      );
    case 'MultiPolygon':
      return (
        Array.isArray(geometry.coordinates) &&
        geometry.coordinates.length > 0 &&
        geometry.coordinates.every(
          (poly) =>
            Array.isArray(poly) &&
            poly.length > 0 &&
            poly.every((ring) => Array.isArray(ring) && ring.length >= 3 && ring.every(isValidExportCoord)),
        )
      );
    case 'GeometryCollection':
      return (
        Array.isArray(geometry.geometries) &&
        geometry.geometries.length > 0 &&
        geometry.geometries.every((g) => hasValidExportGeometry(g))
      );
    default:
      return false;
  }
}

/**
 * Returns true for internal MapLibre rendering helper features (cluster
 * summaries, ghost points, override connector lines) that must never be
 * exported as user GIS features.
 */
export function isInternalHelperFeature(feature: QueryableMapFeature): boolean {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  if (props.cluster === true || props.point_count !== undefined || props.point_count_abbreviated !== undefined) {
    return true;
  }
  if (props.isGhostPoint === true || props.isOverrideLine === true) {
    return true;
  }
  const mapLayerId = feature.layer?.id ?? '';
  if (
    mapLayerId.endsWith('-clusters') ||
    mapLayerId.endsWith('-cluster-count') ||
    mapLayerId.endsWith('-lines')
  ) {
    return true;
  }
  return false;
}

/**
 * Returns the candidate ActiveVectorLayer MapLibre layer IDs for a canonical
 * layer ID (and optional raw alias ID), ordered so fill/polygon layers precede
 * outline/line layers for deduplication preference.
 */
export function getCandidateMapLayerIds(canonicalId: string, rawId?: string): string[] {
  const ids = new Set<string>();
  const addForId = (id: string) => {
    ids.add(`layer-${id}-fill`);
    ids.add(`layer-${id}-line`);
    ids.add(`layer-${id}`);
    ids.add(`layer-${id}-unclustered-point`);
    ids.add(`layer-${id}-tenant-overlay-fill`);
    ids.add(`layer-${id}-tenant-overlay-line`);
    ids.add(`layer-${id}-tenant-overlay-point`);
  };
  addForId(canonicalId);
  if (rawId && rawId !== canonicalId) {
    addForId(rawId);
  }
  return Array.from(ids);
}

function getGeometryRank(geometry: GeoJSON.Geometry): number {
  switch (geometry.type) {
    case 'MultiPolygon':
    case 'Polygon':
      return 3;
    case 'MultiLineString':
    case 'LineString':
      return 2;
    case 'MultiPoint':
    case 'Point':
      return 1;
    default:
      return 0;
  }
}

function normalizeGeometryKey(geometry: GeoJSON.Geometry): string {
  const roundCoord = (c: number[]): string => `${c[0].toFixed(6)},${c[1].toFixed(6)}`;
  switch (geometry.type) {
    case 'Point':
      return `Point:${roundCoord(geometry.coordinates)}`;
    case 'MultiPoint':
      return `MultiPoint:${geometry.coordinates.map(roundCoord).join('|')}`;
    case 'LineString':
      return `LineString:${geometry.coordinates.length}:${roundCoord(geometry.coordinates[0])}:${roundCoord(geometry.coordinates[geometry.coordinates.length - 1])}`;
    case 'MultiLineString': {
      const first = geometry.coordinates[0];
      return `MultiLineString:${geometry.coordinates.length}:${first ? roundCoord(first[0]) : ''}`;
    }
    case 'Polygon': {
      const outer = geometry.coordinates[0];
      return `Polygon:${outer.length}:${roundCoord(outer[0])}:${roundCoord(outer[Math.floor(outer.length / 2)])}`;
    }
    case 'MultiPolygon': {
      const outer = geometry.coordinates[0]?.[0];
      return `MultiPolygon:${geometry.coordinates.length}:${outer ? roundCoord(outer[0]) : ''}`;
    }
    default:
      return `${geometry.type}:${JSON.stringify(geometry).slice(0, 80)}`;
  }
}

function deriveDeduplicationKey(feature: QueryableMapFeature, geometry: GeoJSON.Geometry): string {
  if (feature.id !== undefined && feature.id !== null && String(feature.id).trim() !== '') {
    return `id:${String(feature.id)}`;
  }
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  for (const field of STABLE_ID_FIELDS) {
    const val = props[field];
    if (val !== undefined && val !== null && String(val).trim() !== '') {
      return `prop:${field}:${String(val)}`;
    }
  }
  return `geom:${normalizeGeometryKey(geometry)}`;
}

function toPlainProperties(raw: Record<string, unknown> | null | undefined): Record<string, unknown> {
  if (!raw || typeof raw !== 'object') return {};
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(raw)) {
    if (value === undefined) continue;
    if (key === 'isGhostPoint' || key === 'isOverrideLine' || key === 'cluster' || key === 'cluster_id') {
      continue;
    }
    result[key] = value;
  }
  return result;
}

function resolveExistingMapLayers(map: QueryableMapLike, candidates: string[]): string[] {
  if (typeof map.getLayer === 'function') {
    return candidates.filter((id) => Boolean(map.getLayer?.(id)));
  }
  const styleLayers = map.getStyle?.()?.layers;
  if (Array.isArray(styleLayers)) {
    const existingSet = new Set(styleLayers.map((l) => l.id));
    return candidates.filter((id) => existingSet.has(id));
  }
  return candidates;
}

/**
 * Extracts rendered vector features for each active layer from the MapLibre
 * viewport without issuing any network requests.
 */
export function extractRenderedLayerSnapshots(
  map: QueryableMapLike | null | undefined,
  options: ExtractRenderedLayersOptions,
): RenderedLayerSnapshot[] {
  const seenCanonical = new Set<string>();
  const currentZoom =
    typeof options.currentZoom === 'number' && Number.isFinite(options.currentZoom)
      ? options.currentZoom
      : typeof map?.getZoom === 'function'
        ? map.getZoom()
        : undefined;

  const snapshots: RenderedLayerSnapshot[] = [];

  for (const rawId of options.activeLayerIds) {
    if (!rawId || typeof rawId !== 'string') continue;
    const canonicalId = resolveCanonicalId(rawId);
    if (seenCanonical.has(canonicalId)) continue;
    seenCanonical.add(canonicalId);

    const layerDef = getLayer(canonicalId);
    const category: RegistryLayerCategory = layerDef?.category ?? 'zoning';
    const sourceType: RegistrySourceType = layerDef?.sourceType ?? 'vector';
    const dxfLayer = mapRegistryCategoryToDxfLayer(category);
    const rights = layerDataRights(canonicalId);
    const isRestricted = rights !== 'approved';
    const isRasterOnly = sourceType === 'raster';
    const isVectorTileLayer =
      sourceType === 'tiles' ||
      Boolean(layerDef?.tileUrl) ||
      KNOWN_VECTOR_TILE_LAYER_IDS.has(canonicalId);
    const minZoom = layerDef?.minZoom;
    const isBelowMinZoom =
      typeof minZoom === 'number' &&
      typeof currentZoom === 'number' &&
      currentZoom < minZoom;

    if (isRasterOnly || !map || typeof map.queryRenderedFeatures !== 'function') {
      snapshots.push({
        id: canonicalId,
        rawId,
        name: layerDef?.name ?? rawId,
        category,
        dxfLayer,
        sourceType,
        attribution: layerDef?.attribution,
        license: layerDef?.license,
        rights,
        isRestricted,
        isRasterOnly,
        isVectorTileLayer,
        minZoom,
        currentZoom,
        isBelowMinZoom,
        features: [],
        featureCount: 0,
        skippedInvalidCount: 0,
      });
      continue;
    }

    const candidates = getCandidateMapLayerIds(canonicalId, rawId);
    const existingLayers = resolveExistingMapLayers(map, candidates);
    const rawFeatures =
      existingLayers.length > 0 ? map.queryRenderedFeatures({ layers: existingLayers }) : [];

    const dedupMap = new Map<string, { feature: GeoJSON.Feature; rank: number }>();
    let skippedInvalidCount = 0;

    for (const rawFeat of rawFeatures) {
      if (!rawFeat) continue;
      if (isInternalHelperFeature(rawFeat)) continue;

      const plainFeat = typeof rawFeat.toJSON === 'function' ? rawFeat.toJSON() : rawFeat;
      const geometry = plainFeat.geometry;
      if (!hasValidExportGeometry(geometry)) {
        skippedInvalidCount += 1;
        continue;
      }

      const key = deriveDeduplicationKey(rawFeat, geometry);
      const rank = getGeometryRank(geometry);
      const existing = dedupMap.get(key);
      if (existing && existing.rank >= rank) {
        continue;
      }

      const cleanProps = toPlainProperties(plainFeat.properties as Record<string, unknown> | undefined);
      const normalizedFeature: GeoJSON.Feature = {
        type: 'Feature',
        ...(plainFeat.id !== undefined && plainFeat.id !== null ? { id: plainFeat.id } : {}),
        properties: {
          ...cleanProps,
          dxfLayer,
          layerId: canonicalId,
          layerName: layerDef?.name ?? rawId,
          layerCategory: category,
          ...(layerDef?.attribution ? { attribution: layerDef.attribution } : {}),
          ...(layerDef?.license ? { license: layerDef.license } : {}),
        },
        geometry,
      };

      dedupMap.set(key, { feature: normalizedFeature, rank });
    }

    const features = Array.from(dedupMap.values()).map((entry) => entry.feature);

    snapshots.push({
      id: canonicalId,
      rawId,
      name: layerDef?.name ?? rawId,
      category,
      dxfLayer,
      sourceType,
      attribution: layerDef?.attribution,
      license: layerDef?.license,
      rights,
      isRestricted,
      isRasterOnly,
      isVectorTileLayer,
      minZoom,
      currentZoom,
      isBelowMinZoom,
      features,
      featureCount: features.length,
      skippedInvalidCount,
    });
  }

  return snapshots;
}

/**
 * Builds the combined GeoJSON FeatureCollection for selected active layers,
 * failing closed by blocking any layer without `rights: 'approved'`.
 */
export function buildActiveLayersExportCollection(
  snapshots: RenderedLayerSnapshot[],
  selectedLayerIds: string[],
): ActiveLayersExportBuildResult {
  const selectedSet = new Set(selectedLayerIds.map((id) => resolveCanonicalId(id)));
  const features: GeoJSON.Feature[] = [];
  const skippedRestrictedLayers: RenderedLayerSnapshot[] = [];
  let exportedLayerCount = 0;

  for (const snap of snapshots) {
    if (!selectedSet.has(snap.id)) continue;
    if (snap.isRasterOnly) continue;
    if (snap.isRestricted || snap.rights !== 'approved') {
      skippedRestrictedLayers.push(snap);
      continue;
    }
    if (snap.features.length === 0) continue;
    exportedLayerCount += 1;
    features.push(...snap.features);
  }

  return {
    featureCollection: {
      type: 'FeatureCollection',
      features,
    },
    exportedLayerCount,
    totalFeatureCount: features.length,
    skippedRestrictedLayers,
  };
}

function resolveSingleErfGeometry(selectedErf: Record<string, unknown>): GeoJSON.Geometry | null {
  if (selectedErf.geometry && typeof selectedErf.geometry === 'object') {
    return selectedErf.geometry as GeoJSON.Geometry;
  }
  const coords = selectedErf.coordinates;
  if (Array.isArray(coords) && coords.length > 0) {
    if (typeof coords[0] === 'number') {
      return { type: 'Point', coordinates: coords as [number, number] };
    }
    return { type: 'Polygon', coordinates: coords as [number, number][][] };
  }
  const center = selectedErf.center as { lng?: unknown; lat?: unknown } | undefined;
  if (center && typeof center.lng === 'number' && typeof center.lat === 'number') {
    return { type: 'Point', coordinates: [center.lng, center.lat] };
  }
  return null;
}

function resolveParcelSourceLayerId(sourceId: unknown): string {
  if (typeof sourceId !== 'string' || sourceId.trim() === '') {
    return 'erf_boundaries';
  }
  const stripped = sourceId
    .trim()
    .replace(/^layer-/, '')
    .replace(/-(?:tenant-overlay-(?:fill|line|point)|unclustered-point|fill|line)$/, '');
  return resolveCanonicalId(stripped || 'erf_boundaries');
}

function toFinitePositiveNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
}

/**
 * Builds a validated GeoJSON FeatureCollection for the parcel export scope.
 * Enforces fail-closed `layerDataRights` checks on the parcel source layer
 * and serializes only an explicit allowlist of cadastral fields (never raw
 * unallowlisted properties). Uses `spatialSelection.selectedFeatures` when
 * present, falling back to the single `selectedErf` when no spatial selection
 * is active.
 */
export function buildParcelExportCollection(
  selectedFeatures: SelectedFeature[] | undefined,
  selectedErf: Record<string, unknown> | null | undefined,
): ParcelExportBuildResult {
  const hasMultiSelection = Array.isArray(selectedFeatures) && selectedFeatures.length > 0;

  if (hasMultiSelection) {
    const dedupMap = new Map<string, GeoJSON.Feature>();
    let skippedInvalidCount = 0;
    let skippedRestrictedCount = 0;

    for (const sel of selectedFeatures) {
      const sourceLayerId = resolveParcelSourceLayerId(sel.sourceId);
      if (layerDataRights(sourceLayerId) !== 'approved') {
        skippedRestrictedCount += 1;
        continue;
      }

      const geometry = sel.geometry ?? sel.feature?.geometry ?? null;
      if (!hasValidExportGeometry(geometry)) {
        skippedInvalidCount += 1;
        continue;
      }

      const rawProps = {
        ...((sel.feature?.properties ?? {}) as Record<string, unknown>),
        ...(sel.properties ?? {}),
      };
      const layerDef = getLayer(sourceLayerId);
      const erfNumber = String(rawProps.erfNumber ?? rawProps.ERF_NO ?? sel.id ?? '');
      const sg26Code = String(rawProps.sg26Code ?? rawProps.SG26_CODE ?? '');
      const suburb = String(rawProps.suburb ?? rawProps.SUBURB ?? rawProps.allotmentArea ?? '');
      const municipality = String(rawProps.municipality ?? rawProps.MUNICIPALITY ?? '');
      const allotmentArea = String(rawProps.allotmentArea ?? rawProps.ALLOTMENT_AREA ?? '');
      const zoningCode = String(rawProps.zoningCode ?? rawProps.ZONING_CODE ?? rawProps.ZONING ?? rawProps.zoning ?? '');
      const zoningDescription = String(rawProps.zoningDescription ?? rawProps.ZONING_DESC ?? '');
      const areaSqm = toFinitePositiveNumber(
        rawProps.areaSqm ?? rawProps.extentM2 ?? rawProps.extentSqm ?? rawProps.EXTENT ?? rawProps.extent,
      );
      const municipalValuation = toFinitePositiveNumber(
        rawProps.municipalValuation ?? rawProps.valuationZar ?? rawProps.VALUATION_ZAR,
      );
      const ratesEstimateMonthly = toFinitePositiveNumber(
        rawProps.ratesEstimateMonthly ?? rawProps.monthlyRatesZar,
      );
      const marketValuation = toFinitePositiveNumber(rawProps.marketValuation);

      const feature: GeoJSON.Feature = {
        type: 'Feature',
        id: sel.id,
        properties: {
          dxfLayer: 'ERF_BOUNDARY',
          layerId: sourceLayerId,
          erfNumber,
          sg26Code,
          ...(suburb ? { suburb } : {}),
          ...(municipality ? { municipality } : {}),
          ...(allotmentArea ? { allotmentArea } : {}),
          ...(zoningCode ? { zoningCode } : {}),
          ...(zoningDescription ? { zoningDescription } : {}),
          ...(areaSqm !== null ? { areaSqm } : {}),
          ...(municipalValuation !== null ? { municipalValuation } : {}),
          ...(ratesEstimateMonthly !== null ? { ratesEstimateMonthly } : {}),
          ...(marketValuation !== null ? { marketValuation } : {}),
          ...(layerDef?.attribution ? { attribution: layerDef.attribution } : {}),
          ...(layerDef?.license ? { license: layerDef.license } : {}),
        },
        geometry,
      };

      const key = sel.id ? `id:${sel.id}` : `geom:${normalizeGeometryKey(geometry)}`;
      if (!dedupMap.has(key)) {
        dedupMap.set(key, feature);
      }
    }

    const features = Array.from(dedupMap.values());
    const singleErfId =
      features.length === 1
        ? String((features[0].properties as Record<string, unknown>)?.erfNumber || features[0].id || 'parcel')
        : null;

    return {
      featureCollection: {
        type: 'FeatureCollection',
        features,
      },
      parcelCount: features.length,
      skippedInvalidCount,
      skippedRestrictedCount,
      source: 'multi-selection',
      suggestedFilename:
        features.length === 1 && singleErfId
          ? `erf_${singleErfId}`
          : `selected_parcels_${features.length}`,
    };
  }

  if (selectedErf) {
    const sourceLayerId = resolveParcelSourceLayerId(selectedErf.sourceId ?? selectedErf.layerId);
    if (layerDataRights(sourceLayerId) !== 'approved') {
      return {
        featureCollection: { type: 'FeatureCollection', features: [] },
        parcelCount: 0,
        skippedInvalidCount: 0,
        skippedRestrictedCount: 1,
        source: 'single-erf',
        suggestedFilename: `erf_${String(selectedErf.erfNumber || selectedErf.id || 'parcel')}`,
      };
    }

    const resolvedGeometry = resolveSingleErfGeometry(selectedErf);
    if (!hasValidExportGeometry(resolvedGeometry)) {
      return {
        featureCollection: { type: 'FeatureCollection', features: [] },
        parcelCount: 0,
        skippedInvalidCount: 1,
        skippedRestrictedCount: 0,
        source: 'single-erf',
        suggestedFilename: `erf_${String(selectedErf.erfNumber || selectedErf.id || 'parcel')}`,
      };
    }

    const layerDef = getLayer(sourceLayerId);
    const nestedProps = (selectedErf.properties ?? {}) as Record<string, unknown>;
    const feature: GeoJSON.Feature = {
      type: 'Feature',
      ...(selectedErf.id !== undefined && selectedErf.id !== null ? { id: selectedErf.id as string | number } : {}),
      properties: {
        dxfLayer: 'ERF_BOUNDARY',
        layerId: sourceLayerId,
        erfNumber: String(selectedErf.erfNumber || ''),
        sg26Code: String(selectedErf.sg26Code || selectedErf.SG26_CODE || nestedProps.SG26_CODE || ''),
        areaSqm: Number(selectedErf.areaSqm || selectedErf.extent || selectedErf.extentM2 || 0),
        suburb: String(selectedErf.suburb || selectedErf.allotmentArea || 'Cape Town Suburb'),
        zoningCode: String(selectedErf.zoningCode || selectedErf.zoning || 'Single Residential 1'),
        municipalValuation: Number(selectedErf.valuationZar || selectedErf.municipalValuation || 0),
        ratesEstimateMonthly: Number(selectedErf.ratesEstimateMonthly || 0),
        marketValuation: Number(selectedErf.marketValuation || 0),
        ...(layerDef?.attribution ? { attribution: layerDef.attribution } : {}),
        ...(layerDef?.license ? { license: layerDef.license } : {}),
      },
      geometry: resolvedGeometry,
    };

    return {
      featureCollection: {
        type: 'FeatureCollection',
        features: [feature],
      },
      parcelCount: 1,
      skippedInvalidCount: 0,
      skippedRestrictedCount: 0,
      source: 'single-erf',
      suggestedFilename: `erf_${String(selectedErf.erfNumber || selectedErf.id || 'parcel')}`,
    };
  }

  return {
    featureCollection: { type: 'FeatureCollection', features: [] },
    parcelCount: 0,
    skippedInvalidCount: 0,
    skippedRestrictedCount: 0,
    source: 'none',
    suggestedFilename: 'selected_parcels',
  };
}

/**
 * Builds a validated GeoJSON FeatureCollection for user drawings and
 * annotations, skipping records with missing or invalid/Null-Island geometry.
 */
export function buildDrawingsExportCollection(
  drawings: Drawing[],
  annotations: Annotation[],
): DrawingsExportBuildResult {
  const features: GeoJSON.Feature[] = [];
  let skippedInvalidCount = 0;

  for (const d of drawings) {
    if (!d.geometry) {
      skippedInvalidCount += 1;
      continue;
    }
    let parsedGeom: GeoJSON.Geometry | null = null;
    try {
      parsedGeom = (typeof d.geometry === 'string' ? JSON.parse(d.geometry) : d.geometry) as GeoJSON.Geometry;
    } catch {
      skippedInvalidCount += 1;
      continue;
    }
    if (!hasValidExportGeometry(parsedGeom)) {
      skippedInvalidCount += 1;
      continue;
    }
    features.push({
      type: 'Feature',
      id: d.id,
      properties: {
        dxfLayer: 'DRAWINGS',
        title: d.title || 'Untitled Drawing',
        type: d.geometryType,
        color: d.style?.fillColor || d.style?.strokeColor || '#3b82f6',
        attribution: 'CapeWise User Drawings & Annotations',
        license: 'Tenant-owned workspace content — internal use',
        exportedAt: new Date().toISOString(),
      },
      geometry: parsedGeom,
    });
  }

  for (const a of annotations) {
    if (!a.geometry || !hasValidExportGeometry(a.geometry as GeoJSON.Geometry)) {
      skippedInvalidCount += 1;
      continue;
    }
    features.push({
      type: 'Feature',
      id: a.id,
      properties: {
        dxfLayer: 'ANNOTATIONS',
        title: a.title || 'Annotation Marker',
        text: a.body || '',
        color: '#ec4899',
        attribution: 'CapeWise User Drawings & Annotations',
        license: 'Tenant-owned workspace content — internal use',
      },
      geometry: a.geometry as GeoJSON.Geometry,
    });
  }

  return {
    featureCollection: {
      type: 'FeatureCollection',
      features,
    },
    featureCount: features.length,
    skippedInvalidCount,
  };
}
