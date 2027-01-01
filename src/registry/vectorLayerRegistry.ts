/**
 * ============================================================
 * FILE: src/registry/vectorLayerRegistry.ts
 * PURPOSE:
 *   Shared canonical vector-layer registry consumed by both the
 *   Express vector-tile service (`server.ts`, `ImportedLayerTileService`)
 *   and frontend map renderers (`MapPage.tsx`, `ActiveVectorLayer.tsx`,
 *   `mapLayerRegistry.ts`).
 *
 * RESPONSIBILITIES:
 *   - Define a single source of truth for canonical vector `layerId`,
 *     accepted aliases, MVT `sourceLayer` name, backing provider,
 *     availability flag, and `/api/tiles/...` URL template
 *   - Eliminate frontend-to-backend MVT `source-layer` casing and naming
 *     drift (e.g. `contours` vs `Contours`, `wcg-provincial-cadastre` vs
 *     `cadastre`/`properties`)
 *   - Expose `contours` with explicit availability status so unprovisioned
 *     datasets fail cleanly instead of issuing dead tile requests
 *   - Provide deterministic resolution for dynamic tenant `imported_geojson`
 *     layers
 *
 * ARCHITECTURE ROLE:
 *   Isomorphic contract (zero browser-only or Node-only dependencies) shared
 *   across frontend map components and backend MVT PBF encoders.
 *
 * KEY ELEMENTS:
 *   - VectorLayerProvider
 *   - CanonicalVectorLayerDefinition
 *   - CANONICAL_VECTOR_LAYERS
 *   - getCanonicalVectorLayer
 *   - resolveVectorLayerOrImported
 *   - getTileCapableLayerIds
 *   - getCanonicalLayerInvalidationIds
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript)
 *
 * DATA FLOW:
 *   Input: layerId or alias string
 *   Output: CanonicalVectorLayerDefinition with consistent `sourceLayer`,
 *     `provider`, `available`, and `tileUrlTemplate`
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for spatial-bucketed tile service and
 *     canonical vector-layer contract.
 *
 * AI AGENT NOTES:
 *   - Keep this module strictly isomorphic (no DOM, Express, or Firebase
 *     Admin imports) so both Vite client bundles and Node server bundles
 *     can import it directly.
 * ============================================================
 */

export type VectorLayerProvider =
  | 'properties_tile_service'
  | 'provincial_cadastre'
  | 'coct_udz'
  | 'contours'
  | 'imported_geojson';

export interface CanonicalVectorLayerDefinition {
  /** Canonical layer identifier used in `/api/tiles/:layerId/:z/:x/:y.pbf`. */
  readonly layerId: string;
  /** Accepted legacy or UI aliases that resolve to this canonical layer. */
  readonly aliases: readonly string[];
  /** Exact case-sensitive MVT `source-layer` name emitted by vt-pbf and consumed by MapLibre. */
  readonly sourceLayer: string;
  /** Backing data provider on the tile server. */
  readonly provider: VectorLayerProvider;
  /** Whether a backing dataset is currently provisioned and ready to serve tiles. */
  readonly available: boolean;
  /** Optional human-readable explanation when `available` is false. */
  readonly unavailableReason?: string;
  /** Relative API tile URL template matching `layerId`. */
  readonly tileUrlTemplate: string;
  /** Recommended minimum zoom level for vector tile requests. */
  readonly minzoom?: number;
  /** Recommended maximum zoom level for vector tile requests. */
  readonly maxzoom?: number;
}

export const CANONICAL_VECTOR_LAYERS: readonly CanonicalVectorLayerDefinition[] = [
  {
    layerId: 'properties',
    aliases: ['erf_boundaries', 'cadastre', 'wcgp-cadastre-vector'],
    sourceLayer: 'properties',
    provider: 'properties_tile_service',
    available: true,
    tileUrlTemplate: '/api/tiles/properties/{z}/{x}/{y}.pbf',
    minzoom: 13,
    maxzoom: 22,
  },
  {
    layerId: 'wcg-provincial-cadastre',
    aliases: ['provincial_cadastre', 'wcg_cadastre'],
    sourceLayer: 'wcg-provincial-cadastre',
    provider: 'provincial_cadastre',
    available: true,
    tileUrlTemplate: '/api/tiles/wcg-provincial-cadastre/{z}/{x}/{y}.pbf',
    minzoom: 10,
    maxzoom: 20,
  },
  {
    layerId: 'cct-udz-boundary',
    aliases: ['udz'],
    sourceLayer: 'cct-udz-boundary',
    provider: 'coct_udz',
    available: true,
    tileUrlTemplate: '/api/tiles/cct-udz-boundary/{z}/{x}/{y}.pbf',
    minzoom: 8,
    maxzoom: 20,
  },
  {
    layerId: 'contours',
    aliases: ['Contours', 'topographic_contours'],
    sourceLayer: 'contours',
    provider: 'contours',
    available: false,
    unavailableReason: 'Topographic contour dataset is not yet provisioned.',
    tileUrlTemplate: '/api/tiles/contours/{z}/{x}/{y}.pbf',
    minzoom: 10,
    maxzoom: 20,
  },
] as const;

const VECTOR_LAYER_LOOKUP = new Map<string, CanonicalVectorLayerDefinition>();
const VECTOR_LAYER_LOOKUP_LOWER = new Map<string, CanonicalVectorLayerDefinition>();

for (const def of CANONICAL_VECTOR_LAYERS) {
  VECTOR_LAYER_LOOKUP.set(def.layerId, def);
  VECTOR_LAYER_LOOKUP_LOWER.set(def.layerId.toLowerCase(), def);
  for (const alias of def.aliases) {
    VECTOR_LAYER_LOOKUP.set(alias, def);
    VECTOR_LAYER_LOOKUP_LOWER.set(alias.toLowerCase(), def);
  }
}

/**
 * Look up a canonical vector-layer definition by its canonical `layerId` or
 * any registered alias (exact match first, then case-insensitive fallback).
 */
export function getCanonicalVectorLayer(
  layerIdOrAlias: string,
): CanonicalVectorLayerDefinition | null {
  if (!layerIdOrAlias) return null;
  return (
    VECTOR_LAYER_LOOKUP.get(layerIdOrAlias) ??
    VECTOR_LAYER_LOOKUP_LOWER.get(layerIdOrAlias.toLowerCase()) ??
    null
  );
}

/**
 * Resolve a layer identifier to its canonical vector-layer definition if
 * registered, or to a dynamic tenant `imported_geojson` vector-layer
 * descriptor whose `sourceLayer` matches `layerId`.
 */
export function resolveVectorLayerOrImported(
  layerId: string,
): CanonicalVectorLayerDefinition {
  const canonical = getCanonicalVectorLayer(layerId);
  if (canonical) return canonical;
  return {
    layerId,
    aliases: [],
    sourceLayer: layerId,
    provider: 'imported_geojson',
    available: true,
    tileUrlTemplate: `/api/tiles/${layerId}/{z}/{x}/{y}.pbf`,
    minzoom: 0,
    maxzoom: 20,
  };
}

/**
 * Return the set of all currently available tile-capable layer IDs and aliases
 * for frontend vector-tile streaming detection (`ActiveVectorLayer.tsx`).
 */
export function getTileCapableLayerIds(): Set<string> {
  const ids = new Set<string>();
  for (const def of CANONICAL_VECTOR_LAYERS) {
    if (!def.available) continue;
    ids.add(def.layerId);
    for (const alias of def.aliases) {
      ids.add(alias);
    }
  }
  return ids;
}

/**
 * Return all identifiers (canonical `layerId` + aliases) that should be
 * invalidated together when a layer's backing dataset is refreshed.
 */
export function getCanonicalLayerInvalidationIds(layerIdOrAlias: string): string[] {
  const canonical = getCanonicalVectorLayer(layerIdOrAlias);
  if (!canonical) return [layerIdOrAlias];
  return [canonical.layerId, ...canonical.aliases];
}
