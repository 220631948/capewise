/**
 * ============================================================
 * FILE: src/utils/featureId.ts
 * PURPOSE:
 *   Single stable-id derivation for GeoJSON features, shared by map
 *   selection, table sync, and the attribute table. One id scheme prevents
 *   map↔table mismatches.
 *
 * CHANGE NOTES:
 *   - 2026-11-13: Extracted from useSpatialSelection during Phase 4.
 *   - 2026-12-26: Added deterministic layer-scoped ingestion ID helpers
 *     (getExplicitFeatureId, buildDeterministicIngestionFeatureId,
 *     assignLayerIngestionIds) and monotonic window.vectorActiveLayersData
 *     version tracking helpers (getVectorActiveLayersVersion,
 *     bumpVectorActiveLayersVersion, setActiveVectorLayerData,
 *     deleteActiveVectorLayerData). Layer-scoped ingestion IDs do not
 *     deduplicate identical untagged geometries across two different layers.
 * ============================================================
 */

const ID_FIELDS = ['OBJECTID', 'id', 'ERF_NO', 'erfNumber'] as const;

type VectorActiveLayersWindow = {
  vectorActiveLayersData?: Record<string, GeoJSON.FeatureCollection>;
  vectorActiveLayersVersion?: number;
};

let vectorActiveLayersVersion = 0;

function isPresentFeatureId(value: unknown): value is string | number {
  return value !== undefined && value !== null && String(value).length > 0;
}

/**
 * Returns the explicit identifier for a feature if `feature.id`,
 * `properties.OBJECTID`, or `properties.ERF_NO` is present (preserving numeric 0).
 * Returns null when none of those explicit identifiers exist.
 */
export function getExplicitFeatureId(
  feature: { id?: unknown; properties?: Record<string, unknown> | null } | null | undefined,
): string | null {
  if (!feature) return null;
  if (isPresentFeatureId(feature.id)) {
    return String(feature.id);
  }
  const props = feature.properties;
  if (props && typeof props === 'object') {
    if (isPresentFeatureId(props.OBJECTID)) {
      return String(props.OBJECTID);
    }
    if (isPresentFeatureId(props.ERF_NO)) {
      return String(props.ERF_NO);
    }
  }
  return null;
}

/**
 * Formats the deterministic layer-scoped ID assigned at ingestion when a feature
 * lacks `id`, `properties.OBJECTID`, and `properties.ERF_NO`.
 *
 * Note: Because these IDs are scoped to `layerId` and feature index, identical
 * untagged geometries appearing in two different layers receive distinct IDs
 * and are intentionally NOT deduplicated across layers.
 */
export function buildDeterministicIngestionFeatureId(layerId: string, index: number): string {
  return `ingest:${layerId}:${index}`;
}

/**
 * Normalizes a layer's feature array at ingestion so features lacking explicit
 * `id`, `properties.OBJECTID`, and `properties.ERF_NO` receive deterministic
 * layer-scoped IDs (`ingest:<layerId>:<index>`).
 *
 * Guardrails:
 * - Never mutates raw source feature objects; shallow-clones the feature wrapper
 *   only when attaching a synthetic ingestion ID.
 * - Preserves explicit `feature.id`, `properties.OBJECTID`, and `properties.ERF_NO`
 *   values untouched whenever present.
 * - Layer-scoped ingestion IDs do not deduplicate identical untagged geometries
 *   across two different layers.
 */
export function assignLayerIngestionIds<T extends { id?: unknown; properties?: Record<string, unknown> | null }>(
  layerId: string,
  features: T[],
): T[] {
  if (!Array.isArray(features) || features.length === 0) {
    return [];
  }
  return features.map((feature, index) => {
    if (!feature || typeof feature !== 'object') {
      return feature;
    }
    if (getExplicitFeatureId(feature) !== null) {
      return feature;
    }
    return {
      ...feature,
      id: buildDeterministicIngestionFeatureId(layerId, index),
    };
  });
}

/**
 * Returns the monotonic version counter for `window.vectorActiveLayersData`.
 * Incremented whenever ActiveVectorLayer writes or deletes a layer entry.
 */
export function getVectorActiveLayersVersion(): number {
  return vectorActiveLayersVersion;
}

/**
 * Increments and returns the monotonic version counter for live vector layers,
 * mirroring the value onto `window.vectorActiveLayersVersion` when available.
 */
export function bumpVectorActiveLayersVersion(): number {
  vectorActiveLayersVersion += 1;
  try {
    if (typeof window !== 'undefined') {
      (window as unknown as VectorActiveLayersWindow).vectorActiveLayersVersion = vectorActiveLayersVersion;
    }
  } catch {
    // ignore window access issues
  }
  return vectorActiveLayersVersion;
}

/**
 * Writes a layer's processed FeatureCollection into `window.vectorActiveLayersData`
 * and increments the monotonic live-layer version counter so snapshot caches
 * invalidate immediately.
 */
export function setActiveVectorLayerData(
  layerId: string,
  data: GeoJSON.FeatureCollection,
): number {
  try {
    if (typeof window !== 'undefined') {
      const w = window as unknown as VectorActiveLayersWindow;
      if (!w.vectorActiveLayersData) {
        w.vectorActiveLayersData = {};
      }
      w.vectorActiveLayersData[layerId] = data;
    }
  } catch {
    // ignore window access issues
  }
  return bumpVectorActiveLayersVersion();
}

/**
 * Deletes a layer's entry from `window.vectorActiveLayersData` and increments
 * the monotonic live-layer version counter so snapshot caches invalidate immediately.
 */
export function deleteActiveVectorLayerData(layerId: string): number {
  try {
    if (typeof window !== 'undefined') {
      const w = window as unknown as VectorActiveLayersWindow;
      if (w.vectorActiveLayersData) {
        delete w.vectorActiveLayersData[layerId];
      }
    }
  } catch {
    // ignore window access issues
  }
  return bumpVectorActiveLayersVersion();
}

export function deriveFeatureId(feature: GeoJSON.Feature & { layer?: { id: string } }): string {
  const props = (feature.properties ?? {}) as Record<string, unknown>;
  const explicitId = feature.id as string | number | undefined;
  if (explicitId !== undefined && explicitId !== null && String(explicitId).length > 0) {
    return String(explicitId);
  }
  for (const field of ID_FIELDS) {
    const value = props[field];
    if (value !== undefined && value !== null && String(value).length > 0) {
      return String(value);
    }
  }
  // Fallback: geometry prefix so the id stays stable across re-collection.
  try {
    const coordinates = (feature.geometry as unknown as { coordinates?: unknown })?.coordinates;
    const prefix = JSON.stringify(coordinates)?.slice(0, 48) ?? Math.random().toString(36).slice(2, 10);
    return `feat-${prefix.replace(/[^a-zA-Z0-9]/g, '')}`;
  } catch {
    return `feat-${Math.random().toString(36).slice(2, 10)}`;
  }
}
