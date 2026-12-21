/**
 * ============================================================
 * FILE: src/registry/layerCapabilityRegistry.ts
 * PURPOSE:
 *   Backward-compatible shim that re-exports capabilities from the
 *   canonical src/registry/mapLayerRegistry.ts. Delegates all lookups
 *   to the single source of truth so existing imports keep working
 *   while new code migrates to the canonical registry.
 *
 * RESPONSIBILITIES:
 *   - Re-export layerCapabilityRegistry derived from MAP_LAYER_REGISTRY
 *   - Provide getLayerCapabilities with alias-aware resolution
 *   - Preserve import path for legacy consumers during migration
 *
 * ARCHITECTURE ROLE:
 *   Thin compatibility layer over src/registry/mapLayerRegistry.ts;
 *   no longer owns data. Will be removed after all consumers migrate.
 *
 * KEY ELEMENTS:
 *   - layerCapabilityRegistry (derived, deprecated)
 *   - getLayerCapabilities(layerId) with canonical alias resolution
 *
 * DEPENDENCIES:
 *   - ../types/LayerCapabilities
 *   - ./mapLayerRegistry (MAP_LAYER_REGISTRY, helpers)
 *
 * DATA FLOW:
 *   Input:
 *     layerId (string, may be alias)
 *   Output:
 *     LayerCapabilities from canonical registry or undefined
 *
 * CHANGE NOTES:
 *   - Registry is no longer defined here; write new layers to
 *     mapLayerRegistry.ts only. This file is read-only shim.
 *   - Alias resolution (erf_boundaries <-> wcgp-cadastre-vector)
 *     is handled via resolveCanonicalId in the canonical registry.
 *
 * AI AGENT NOTES:
 *   - Do not add new entries here; edit mapLayerRegistry.ts
 *   - Prefer `import { getLayer } from '@/registry/mapLayerRegistry'`
 *     in new code; this shim will be deleted in a future release
 * ============================================================
 */
import type { LayerCapabilities } from '../types/LayerCapabilities';
import {
  MAP_LAYER_REGISTRY,
  getLayer as getCanonicalLayer,
  resolveCanonicalId,
  getLayerCapabilities as getCanonicalCapabilities,
} from './mapLayerRegistry';

/**
 * @deprecated Import from '@/registry/mapLayerRegistry' instead.
 * This shim re-exports the canonical registry's capabilities so
 * existing imports (`@/registry/layerCapabilityRegistry`) keep
 * working without a breaking change.
 */
export const layerCapabilityRegistry: LayerCapabilities[] = MAP_LAYER_REGISTRY.map(
  (l) => l.capabilities
);

export function getLayerCapabilities(layerId: string): LayerCapabilities | undefined {
  const canonical = resolveCanonicalId(layerId);
  // Prefer canonical capability map; fallback to direct scan for unknown legacy ids
  return (
    getCanonicalCapabilities(canonical) ??
    getCanonicalLayer(layerId)?.capabilities ??
    layerCapabilityRegistry.find((c) => c.layerId === layerId)
  );
}

// Re-export canonical helpers for incremental migration
export {
  MAP_LAYER_REGISTRY as canonicalRegistry,
  resolveCanonicalId as resolveLayerId,
} from './mapLayerRegistry';
