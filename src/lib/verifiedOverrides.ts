/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ============================================================
 * FILE: src/lib/verifiedOverrides.ts
 * PURPOSE:
 *   Pure, framework-free helpers for indexing analyst-verified coordinate
 *   overrides in O(O) time, merging overrides onto GeoJSON feature batches in
 *   O(F) time, and preparing immutable GeoJSON exports without deep JSON cloning.
 *
 * RESPONSIBILITIES:
 *   - Index VerifiedLocation records into a Map keyed by override.id per layer
 *   - Merge verified overrides onto raw feature batches with a single hoisted timestamp
 *   - Prepare flattened, override-applied GeoJSON exports without mutating cached layer data
 *
 * ARCHITECTURE ROLE:
 *   Shared spatial data helper consumed by useVectorLayer (live rendering)
 *   and LayerPanel (GeoJSON export).
 *
 * KEY ELEMENTS:
 *   - indexVerifiedOverrides (exported function)
 *   - mergeVerifiedOverridesBatch (exported function)
 *   - applyVerifiedOverridesWithIndex (exported function)
 *   - prepareLayerExportGeoJSON (exported function)
 *
 * DEPENDENCIES:
 *   - VerifiedLocation type from ../hooks/useVerifiedLocations
 *
 * DATA FLOW:
 *   Input:
 *     GeoJSON features / FeatureCollection, VerifiedLocation[], layer metadata
 *   Output:
 *     Merged features + helper features (line-*, ghost-*) or clean export FeatureCollection
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Match overrides by explicit `featureId` first with fallback to
 *     legacy `${layerId}_${featureId}` document IDs for tenant-prefixed doc keys.
 *   - 2026-12-24: Created to replace O(F * O) linear override scans and
 *     JSON.parse(JSON.stringify(...)) deep clones during vector layer streaming and export.
 *
 * AI AGENT NOTES:
 *   - Keep framework-free (no React, MapLibre, or Firebase runtime imports) so
 *     Node unit tests under tsx --test execute cleanly without DOM/SDK mocks.
 * ============================================================
 */

import type { VerifiedLocation } from '../hooks/useVerifiedLocations';
import { toFirestoreDate } from './firestoreUtils';

export interface OverrideLayerMetadata {
  id: string;
  name: string;
  url: string;
}

export interface MergedOverrideBatchResult {
  mergedFeatures: any[];
  extraFeatures: any[];
}

/**
 * Index verified location overrides for a single layer in O(O) time.
 * Keys by `override.featureId` when present, falling back to `override.id`
 * for legacy `${layerId}_${featureId}` records. Preserves first-match semantics.
 */
export function indexVerifiedOverrides(
  overrides: readonly VerifiedLocation[] | null | undefined,
  layerId: string
): Map<string, VerifiedLocation> {
  const index = new Map<string, VerifiedLocation>();
  if (!overrides || overrides.length === 0) return index;

  for (let i = 0; i < overrides.length; i++) {
    const override = overrides[i];
    if (!override || override.layerId !== layerId) continue;
    const key = override.featureId ? String(override.featureId) : override.id;
    if (key && !index.has(key)) {
      index.set(key, override);
    }
  }

  return index;
}

/**
 * Resolve a verified override for a feature by explicit `featureId` first,
 * falling back to the legacy `${layerId}_${featureId}` document ID key.
 */
function lookupVerifiedOverride(
  overrideMap: ReadonlyMap<string, VerifiedLocation>,
  layerId: string,
  featureId: string | undefined
): VerifiedLocation | undefined {
  if (!featureId) return undefined;
  return overrideMap.get(featureId) ?? overrideMap.get(`${layerId}_${featureId}`);
}

/**
 * Merge a single batch of raw GeoJSON features against a pre-indexed override Map
 * in O(F) time with one hoisted ISO timestamp per merge pass.
 */
export function mergeVerifiedOverridesBatch(
  features: readonly any[],
  overrideMap: ReadonlyMap<string, VerifiedLocation>,
  layerConfig: OverrideLayerMetadata,
  timestamp?: string
): MergedOverrideBatchResult {
  const mergeTimestamp = timestamp ?? new Date().toISOString();
  const mergedFeatures = new Array<any>(features.length);
  const extraFeatures: any[] = [];

  for (let i = 0; i < features.length; i++) {
    const f = features[i];
    const fId = f.properties?.OBJECTID?.toString() || f.properties?.id?.toString();
    const override = lookupVerifiedOverride(overrideMap, layerConfig.id, fId);

    const geometryType = f.geometry?.type || 'Unknown';
    const isDerivedDisplayPoint = geometryType === 'Polygon' || geometryType === 'MultiPolygon';

    const osint = {
      sourceId: layerConfig.id,
      sourceName: layerConfig.name,
      sourceType: 'authoritative public',
      sourceUrl: layerConfig.url,
      fetchedAt: mergeTimestamp,
      verifiedAt: override ? mergeTimestamp : null,
      recordId: fId,
      geometryType,
      displayMode: isDerivedDisplayPoint ? 'derived-display-point' : 'source-geometry',
      verificationStatus: isDerivedDisplayPoint
        ? 'derived-from-verified-geometry'
        : 'verified-source-record',
      verificationNotes: isDerivedDisplayPoint
        ? 'Display point derived from verified parcel geometry for public map performance.'
        : 'Fetched directly from a verified City of Cape Town / WCGP source.',
    };

    if (override && geometryType === 'Point') {
      extraFeatures.push({
        type: 'Feature',
        id: `line-${fId}`,
        geometry: {
          type: 'LineString',
          coordinates: [override.originalCoords, override.newCoords],
        },
        properties: { isOverrideLine: true },
      });
      extraFeatures.push({
        type: 'Feature',
        id: `ghost-${fId}`,
        geometry: {
          type: 'Point',
          coordinates: override.originalCoords,
        },
        properties: { isGhostPoint: true },
      });

      mergedFeatures[i] = {
        ...f,
        geometry: {
          ...f.geometry,
          coordinates: override.newCoords,
        },
        properties: {
          ...f.properties,
          isVerified: true,
          verifiedReason: override.reason,
          verifiedBy: override.verifiedBy,
          _osint: JSON.stringify({
            ...osint,
            verificationNotes: `Coordinate override by analyst: ${override.reason}`,
          }),
        },
      };
      continue;
    }

    mergedFeatures[i] = {
      ...f,
      properties: {
        ...f.properties,
        _osint: JSON.stringify(osint),
      },
    };
  }

  return { mergedFeatures, extraFeatures };
}

/**
 * Full-collection override merge in O(F + O) time using Map indexing and a
 * single hoisted ISO timestamp.
 */
export function applyVerifiedOverridesWithIndex(
  featureCollection: any,
  overrides: readonly VerifiedLocation[] | null | undefined,
  layerConfig: OverrideLayerMetadata,
  timestamp?: string
) {
  if (!featureCollection || !featureCollection.features) return featureCollection;
  const overrideMap = indexVerifiedOverrides(overrides, layerConfig.id);
  const { mergedFeatures, extraFeatures } = mergeVerifiedOverridesBatch(
    featureCollection.features,
    overrideMap,
    layerConfig,
    timestamp
  );

  return {
    ...featureCollection,
    features: [...mergedFeatures, ...extraFeatures],
  };
}

/**
 * Prepare a GeoJSON FeatureCollection for export in a single linear pass:
 * - Indexes verified overrides in O(O) time
 * - Filters out transient helper features (isOverrideLine, isGhostPoint) before cloning
 * - Shallow-clones retained features, properties, and modified point geometries
 *   so cached layerData / window.vectorActiveLayersData is never mutated.
 */
export function prepareLayerExportGeoJSON(
  layerData: any,
  layerId: string,
  overrides: readonly VerifiedLocation[] | null | undefined,
  fallbackTimestamp?: string
) {
  if (!layerData || !Array.isArray(layerData.features)) {
    return layerData ? { ...layerData } : layerData;
  }

  const overrideMap = indexVerifiedOverrides(overrides, layerId);
  const defaultVerifiedAt = fallbackTimestamp ?? new Date().toISOString();
  const isImportedGeoJson = layerId === 'imported_geojson' || layerId.includes('imported_geojson');
  const exportedFeatures: any[] = [];

  for (let i = 0; i < layerData.features.length; i++) {
    const f = layerData.features[i];
    if (!f || !f.properties) continue;
    if (f.properties.isOverrideLine || f.properties.isGhostPoint) {
      continue;
    }

    const fId = f.properties.OBJECTID?.toString() || f.properties.id?.toString();
    const override = lookupVerifiedOverride(overrideMap, layerId, fId);

    const properties: Record<string, any> = { ...f.properties };

    // Parse and expand OSINT metadata to flat, queryable attributes for QGIS or ArcGIS Desktop
    if (properties._osint) {
      try {
        const parsedOsint =
          typeof properties._osint === 'string'
            ? JSON.parse(properties._osint)
            : properties._osint;

        if (parsedOsint && typeof parsedOsint === 'object') {
          Object.entries(parsedOsint).forEach(([key, value]) => {
            if (typeof value === 'object' && value !== null) {
              properties[`osint_${key}`] = JSON.stringify(value);
            } else {
              properties[`osint_${key}`] = value;
            }
          });
        }
      } catch (err) {
        console.warn('Failed to parse OSINT prefix for serialization:', err);
      }
    }

    if (isImportedGeoJson) {
      // Flatten OSINT properties specifically for imported_geojson layer
      const osintKeys = ['osint', '_osint', 'provenance'];
      osintKeys.forEach((ok) => {
        if (properties[ok]) {
          try {
            const val =
              typeof properties[ok] === 'string'
                ? JSON.parse(properties[ok])
                : properties[ok];
            if (val && typeof val === 'object') {
              Object.entries(val).forEach(([k, v]) => {
                if (v !== undefined && v !== null) {
                  properties[k] = typeof v === 'object' ? JSON.stringify(v) : v;
                }
              });
            }
          } catch (e) {
            console.warn(`Error flattening ${ok}:`, e);
          }
        }
      });

      // Explicitly ensure verificationStatus and verifiedBy are populated nicely
      if (!properties.verificationStatus && properties.isVerified) {
        properties.verificationStatus = 'verified-source-record';
      }
      if (!properties.verificationStatus) {
        properties.verificationStatus = 'live-open-context-layer';
      }
      if (!properties.verifiedBy) {
        properties.verifiedBy =
          properties.osint_verifiedBy || properties.verified_by || 'analyst-system';
      }
    }

    let geometry = f.geometry;
    if (override) {
      // Apply coordinates override correction on a shallow-cloned geometry
      if (f.geometry && f.geometry.type === 'Point') {
        geometry = {
          ...f.geometry,
          coordinates: [...override.newCoords],
        };
      }

      // Standardize verification status fields
      properties.isVerified = true;
      properties.verifiedReason = override.reason;
      properties.verifiedBy = override.verifiedBy;

      let verifiedAtStr = defaultVerifiedAt;
      if (override.verifiedAt) {
        const verifiedDate = toFirestoreDate(override.verifiedAt);
        verifiedAtStr = verifiedDate ? verifiedDate.toISOString() : String(override.verifiedAt);
      }
      properties.verifiedAt = verifiedAtStr;
      properties.coordinate_correction_applied = 'verified_analyst_override';
    }

    exportedFeatures.push({
      ...f,
      geometry,
      properties,
    });
  }

  return {
    ...layerData,
    features: exportedFeatures,
  };
}
