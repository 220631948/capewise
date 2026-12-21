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
 * ============================================================
 */

const ID_FIELDS = ['OBJECTID', 'id', 'ERF_NO', 'erfNumber'] as const;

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
    const prefix =
      JSON.stringify(coordinates)?.slice(0, 48) ?? Math.random().toString(36).slice(2, 10);
    return `feat-${prefix.replace(/[^a-zA-Z0-9]/g, '')}`;
  } catch {
    return `feat-${Math.random().toString(36).slice(2, 10)}`;
  }
}
