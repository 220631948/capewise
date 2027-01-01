/**
 * ============================================================
 * FILE: src/components/map/workspace/tableMapSync.ts
 * PURPOSE:
 *   Ownership-safe table-to-map selection sync for the CapeWise attribute
 *   table. Resolves table checkbox ids through the single vector ingestion
 *   seam (collectAllVectorFeatures) using the stable id/OBJECTID/ERF_NO
 *   index, so map highlights follow table selection with real geometry.
 *
 * RESPONSIBILITIES:
 *   - Build a stable lookup index over seam-collected vector features
 *   - Resolve table id sets to GeoJSON features for replaceWithMany
 *   - Synthesize fallback point/polygon features from table parcel rows
 *     only when the seam has no live geometry (EPSG:4326 guarded)
 *
 * ARCHITECTURE ROLE:
 *   Pure helper consumed by MapPage's CadastreDataTableModal
 *   onSelectionChange wiring. Selection state itself stays owned by
 *   useSpatialSelection; this module only resolves ids to features.
 *
 * KEY ELEMENTS:
 *   - TableParcelRow interface (minimal parcel shape for fallback)
 *   - buildVectorFeatureIndex / resolveTableIdsToFeatures
 *   - TABLE_SYNC_INDEX_KEYS (documented key priority)
 *
 * DEPENDENCIES:
 *   - @/services/spatialAnalysisBus (collectAllVectorFeatures)
 *
 * DATA FLOW:
 *   Input:
 *     Table id set (string[] | Set<string>), seam opts (importedLayers,
 *     drawings), optional fallback parcel rows with center/coordinates
 *   Output:
 *     GeoJSON.Feature[] ready for spatialSelection.replaceWithMany;
 *     empty array signals the caller to clear the map selection
 *
 * CHANGE NOTES:
 *   - Index key priority mirrors useSpatialSelection.deriveFeatureId:
 *     feature.id, then properties OBJECTID/id/ERF_NO/erfNumber, then
 *     TAG_VALUE as a table-visible alias. All keys are stringified.
 *   - Fallback synthesis reuses parcel center/coordinates and never
 *     invents coordinates; rows without usable geometry are skipped.
 *   - Null-Island [0,0] and out-of-range fallback centers are skipped
 *     with no throw so one bad row cannot break bulk checkbox sync.
 *
 * AI AGENT NOTES:
 *   - All coordinates are EPSG:4326 [longitude, latitude] (AGENTS.md S2);
 *     MapLibre reprojects to EPSG:3857 at render time.
 *   - Real spatial ops only: prefer seam geometry; fallback features
 *     carry layerId wcgp-cadastre-vector and category cadastre.
 *   - Keep this module free of React/hooks so it stays unit-testable.
 * ============================================================
 */

import { loadSpatialAnalysisBus } from '@/services/spatialAnalysisBusLoader';

/** Minimal parcel row shape needed for fallback feature synthesis. */
export interface TableParcelRow {
  id: string;
  erfNumber?: string;
  suburb?: string;
  zoningCode?: string | null;
  zoningDescription?: string | null;
  valuationZar?: number | null;
  center?: { lng: number; lat: number } | { lat: number; lng: number } | null;
  coordinates?: unknown;
}

/** Documented index-key priority (highest first). */
export const TABLE_SYNC_INDEX_KEYS = [
  'feature.id',
  'properties.OBJECTID',
  'properties.id',
  'properties.ERF_NO',
  'properties.erfNumber',
  'properties.TAG_VALUE',
] as const;

function indexKeysFor(feature: GeoJSON.Feature): string[] {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const candidates: unknown[] = [
    feature.id,
    props.OBJECTID,
    props.id,
    props.ERF_NO,
    props.erfNumber,
    props.TAG_VALUE,
  ];
  const keys: string[] = [];
  for (const candidate of candidates) {
    if (candidate === undefined || candidate === null || candidate === '') continue;
    const key = String(candidate);
    if (!keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Builds a stable id index over seam-collected features. Multiple keys may
 * point at the same feature (id + OBJECTID + ERF_NO aliases).
 */
export function buildVectorFeatureIndex(features: GeoJSON.Feature[]): Map<string, GeoJSON.Feature> {
  const index = new Map<string, GeoJSON.Feature>();
  for (const feature of features) {
    if (!feature?.geometry) continue;
    for (const key of indexKeysFor(feature)) {
      if (!index.has(key)) index.set(key, feature);
    }
  }
  return index;
}

function isUsableLngLat(lng: number, lat: number): boolean {
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

function centerOfRow(row: TableParcelRow): { lng: number; lat: number } | null {
  const center = row.center as { lng?: number; lat?: number } | null | undefined;
  if (!center) return null;
  const lng = Number(center.lng);
  const lat = Number(center.lat);
  if (!isUsableLngLat(lng, lat)) return null;
  return { lng, lat };
}

/**
 * Synthesizes a real-geometry fallback feature from a table parcel row.
 * Returns null when the row carries no usable EPSG:4326 geometry.
 */
export function fallbackFeatureForRow(row: TableParcelRow): GeoJSON.Feature | null {
  const center = centerOfRow(row);
  const coordinates = row.coordinates as { type?: string; coordinates?: unknown } | unknown[][][] | undefined;
  let geometry: GeoJSON.Geometry | null = null;
  if (Array.isArray(coordinates) && coordinates.length > 0) {
    geometry = { type: 'Polygon', coordinates } as unknown as GeoJSON.Geometry;
  } else if (
    coordinates &&
    typeof coordinates === 'object' &&
    (coordinates as { type?: string }).type === 'Polygon'
  ) {
    geometry = coordinates as unknown as GeoJSON.Geometry;
  } else if (center) {
    geometry = { type: 'Point', coordinates: [center.lng, center.lat] } as unknown as GeoJSON.Geometry;
  }
  if (!geometry || !center) return null;
  return {
    type: 'Feature',
    id: row.id,
    geometry,
    properties: {
      ERF_NO: row.erfNumber ?? row.id,
      SUBURB: row.suburb ?? 'Cape Town',
      ZONING: row.zoningDescription ?? row.zoningCode ?? null,
      ZONING_CODE: row.zoningCode ?? null,
      VALUATION: row.valuationZar ?? null,
      layerId: 'wcgp-cadastre-vector',
      category: 'cadastre',
    },
  };
}

export interface ResolveTableSyncOpts {
  importedLayers?: Array<{
    id: string;
    geojson?: GeoJSON.FeatureCollection;
    features?: GeoJSON.Feature[];
  }>;
  drawings?: Array<{ id: string; geometry?: GeoJSON.Geometry; title?: string }>;
  fallbackRows?: TableParcelRow[];
}

/**
 * Resolves table checkbox ids to seam features. Falls back to parcel-row
 * synthesis only for ids missing from the live seam index.
 */
export async function resolveTableIdsToFeatures(
  ids: Set<string> | string[],
  opts: ResolveTableSyncOpts = {}
): Promise<GeoJSON.Feature[]> {
  const idList = Array.isArray(ids) ? ids.map(String) : Array.from(ids, String);
  if (idList.length === 0) return [];
  const { collectAllVectorFeatures } = await loadSpatialAnalysisBus();
  const seam = collectAllVectorFeatures({
    importedLayers: opts.importedLayers,
    drawings: opts.drawings,
  } as unknown as Parameters<typeof collectAllVectorFeatures>[0]);
  const index = buildVectorFeatureIndex(seam as GeoJSON.Feature[]);
  const fallbackById = new Map<string, TableParcelRow>();
  for (const row of opts.fallbackRows ?? []) {
    if (row?.id !== undefined) fallbackById.set(String(row.id), row);
  }
  const resolved: GeoJSON.Feature[] = [];
  const seen = new Set<string>();
  for (const id of idList) {
    const live = index.get(id);
    if (live) {
      const liveId = String((live as GeoJSON.Feature).id ?? id);
      if (!seen.has(liveId)) {
        seen.add(liveId);
        resolved.push(live);
      }
      continue;
    }
    const row = fallbackById.get(id);
    if (!row || seen.has(id)) continue;
    const fallback = fallbackFeatureForRow(row);
    if (fallback) {
      seen.add(id);
      resolved.push(fallback);
    }
  }
  return resolved;
}
