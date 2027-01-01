/**
 * ============================================================
 * FILE: src/hooks/useImportedGeoJsonLayers.ts
 * PURPOSE:
 *   Lazily subscribes to tenant-scoped imported GeoJSON layer documents in
 *   Firestore when the imported layer toggle is active, incrementally
 *   reconciles added/modified/removed layers, caches loaded feature lists in
 *   session memory, and reconstructs each layer's FeatureCollection from its
 *   `features` subcollection.
 *
 * RESPONSIBILITIES:
 *   - Defer Firestore subscription and feature reads until `enabled` is true
 *   - Apply an explicit query limit on tenant `imported_geojson` layers
 *   - Reconcile `onSnapshot` updates incrementally via `snapshot.docChanges()`
 *   - Reuse cached features across metadata-only updates and visibility toggles
 *   - Bound concurrent per-layer `features` subcollection fetches
 *   - Ignore stale async responses on tenant switch, disable, or unmount
 *   - Skip layers still marked as importing/unready until feature writes finish
 *
 * ARCHITECTURE ROLE:
 *   Feeds imported GeoJSON layers into the map rendering, spatial selection,
 *   and table-to-map sync pipeline with minimal Firestore read cost.
 *
 * KEY ELEMENTS:
 *   - ImportedGeoJsonFeature, UseImportedGeoJsonLayersOptions interfaces
 *   - MAX_IMPORTED_LAYERS, MAX_CONCURRENT_FEATURE_FETCHES constants
 *   - isLayerReadyForFeatureFetch, getLayerFeatureVersionKey,
 *     reconstructGeoJsonFeature, mapWithConcurrency helpers
 *   - useImportedGeoJsonLayers(tenantId?, options?)
 *   - returned { importedLayers, layersLoading }
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, limit, onSnapshot)
 *   - @/lib/safeFirestore (getDocs)
 *   - ../lib/firebase (db)
 *
 * DATA FLOW:
 *   Input:
 *     tenantId, { enabled, maxLayers, maxConcurrentFetches, firestoreAdapter }
 *   Output:
 *     importedLayers with reconstructed FeatureCollection GeoJSON, layersLoading
 *
 * CHANGE NOTES:
 *   - Refactored from eager full-snapshot refetching to lazy incremental
 *     loading with per-tenant session caching, bounded concurrency, and
 *     cancellation guards.
 *   - Subscription errors are handled gracefully without crashing the map.
 *   - 2026-12-26: Normalized untagged imported features with deterministic
 *     layer-scoped ingestion IDs (`ingest:<layerId>:<index>`) via
 *     `assignLayerIngestionIds` without mutating raw payloads. Note: layer-scoped
 *     ingestion IDs do not deduplicate identical untagged geometries across two
 *     different layers.
 *
 * AI AGENT NOTES:
 *   - Layer features live in a subcollection, not inline on the layer doc.
 *   - Preserve the returned layer shape ({ id, ...layerData, geojson }) for
 *     MapPage rendering, collectAllVectorFeatures, and tableMapSync.
 * ============================================================
 */
import { getDocs } from '@/lib/safeFirestore';
import { getFirestoreTimestampCacheKey } from '@/lib/firestoreUtils';
import {
  assignLayerIngestionIds,
  buildDeterministicIngestionFeatureId,
  getExplicitFeatureId,
} from '@/utils/featureId';
import { useState, useEffect, useRef } from 'react';
import { db } from '../lib/firebase';
import { collection, query, where, limit, onSnapshot } from 'firebase/firestore';

export const MAX_IMPORTED_LAYERS = 50;
export const MAX_CONCURRENT_FEATURE_FETCHES = 4;

export interface ImportedGeoJsonFeature {
  id: string;
  geojson: any; // FeatureCollection or Feature
  name?: string;
  features?: any[];
}

export interface ImportedLayerDocSnapshot {
  id: string;
  data: () => Record<string, any>;
}

export interface ImportedLayerDocChange {
  type: 'added' | 'modified' | 'removed';
  doc: ImportedLayerDocSnapshot;
}

export interface ImportedLayerQuerySnapshot {
  docs: ImportedLayerDocSnapshot[];
  docChanges: () => ImportedLayerDocChange[];
}

export interface ImportedGeoJsonFirestoreAdapter {
  subscribeLayers: (
    tenantId: string,
    maxLayers: number,
    onNext: (snapshot: ImportedLayerQuerySnapshot) => void,
    onError: (error: unknown) => void,
  ) => () => void;
  fetchLayerFeatures: (layerId: string, featuresVersion?: number) => Promise<any[]>;
}

export interface UseImportedGeoJsonLayersOptions {
  /** When false, no Firestore subscription or feature reads occur and [] is returned. */
  enabled?: boolean;
  /** Explicit upper limit on the tenant imported_geojson query. */
  maxLayers?: number;
  /** Maximum number of concurrent per-layer features subcollection reads. */
  maxConcurrentFetches?: number;
  /** Optional adapter override for deterministic unit/integration testing. */
  firestoreAdapter?: ImportedGeoJsonFirestoreAdapter;
}

interface CachedLayerEntry {
  versionKey: string;
  features: any[];
  layerData: Record<string, any>;
}

/**
 * Determines whether a parent `imported_geojson` document has finished its
 * subcollection feature writes and is safe to read.
 * Legacy documents without `status` or `featuresReady` are treated as ready.
 */
export function isLayerReadyForFeatureFetch(layerData: Record<string, any> | null | undefined): boolean {
  if (!layerData) return false;
  if (layerData.featuresReady === false) return false;
  const status = typeof layerData.status === 'string' ? layerData.status.toLowerCase() : '';
  if (status === 'importing' || status === 'pending' || status === 'failed') {
    return false;
  }
  return true;
}

/**
 * Derives a feature-version cache key from feature-specific markers only.
 * Intentionally excludes general metadata fields (name, styleRules, updatedAt)
 * so metadata-only edits never trigger a `features` subcollection refetch.
 */
export function getLayerFeatureVersionKey(layerData: Record<string, any> | null | undefined): string {
  if (!layerData) return 'v:0';
  const parts: string[] = [];

  const explicitVersion = layerData.featuresVersion ?? layerData.featureVersion;
  if (explicitVersion !== undefined && explicitVersion !== null) {
    parts.push(`fv:${String(explicitVersion)}`);
  }

  const featuresUpdatedAt = getFirestoreTimestampCacheKey(layerData.featuresUpdatedAt);
  if (featuresUpdatedAt !== null) {
    parts.push(`fua:${featuresUpdatedAt}`);
  }

  if (typeof layerData.featureCount === 'number' && Number.isFinite(layerData.featureCount)) {
    parts.push(`fc:${layerData.featureCount}`);
  }

  return parts.length > 0 ? parts.join('|') : 'legacy';
}

/**
 * Reconstructs a GeoJSON Feature from either a direct feature document
 * (client GeoJSON import) or a wrapped `{ feature }` document (server CSV import).
 * Preserves explicit `docId` or feature IDs (`id`, `properties.OBJECTID`,
 * `properties.ERF_NO`), and falls back to the deterministic layer-scoped
 * ingestion ID when `docId` is absent and `layerId`/`index` are provided.
 * Layer-scoped ingestion IDs do not deduplicate identical untagged geometries
 * across two different layers.
 */
export function reconstructGeoJsonFeature(
  docId: string,
  rawData: Record<string, any>,
  layerId?: string,
  index?: number,
) {
  const source =
    rawData && typeof rawData.feature === 'object' && rawData.feature !== null
      ? rawData.feature
      : rawData;

  const feature: Record<string, any> = {
    type: source?.type || 'Feature',
    geometry: source?.geometry,
    properties: source?.properties || {},
  };

  if (docId !== undefined && docId !== null && String(docId).length > 0) {
    feature.id = docId;
  } else if (source?.id !== undefined && source?.id !== null && String(source.id).length > 0) {
    feature.id = source.id;
  } else if (getExplicitFeatureId(feature) === null && layerId !== undefined && index !== undefined) {
    feature.id = buildDeterministicIngestionFeatureId(layerId, index);
  }

  return feature;
}

/**
 * Runs an async worker across items with a strict concurrency cap,
 * stopping early if `isCancelled()` becomes true.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
  isCancelled?: () => boolean,
): Promise<Array<R | undefined>> {
  if (items.length === 0) return [];
  const limitCount = Math.max(1, Math.min(concurrency, items.length));
  const results = new Array<R | undefined>(items.length);
  let nextIndex = 0;

  const runWorker = async () => {
    while (nextIndex < items.length) {
      if (isCancelled?.()) return;
      const current = nextIndex++;
      results[current] = await worker(items[current], current);
    }
  };

  await Promise.all(Array.from({ length: limitCount }, () => runWorker()));
  return results;
}

function buildLayerObject(id: string, layerData: Record<string, any>, features: any[]) {
  return {
    id,
    ...layerData,
    geojson: {
      type: 'FeatureCollection',
      features,
    },
  };
}

export function getPositiveFeaturesVersion(
  layerData: Record<string, any> | null | undefined,
): number | undefined {
  if (!layerData) return undefined;
  const rawVersion = layerData.featuresVersion ?? layerData.featureVersion;
  if (typeof rawVersion === 'number' && Number.isFinite(rawVersion) && rawVersion > 0) {
    return rawVersion;
  }
  return undefined;
}

export function buildLayerFeaturesQuery(
  layerId: string,
  featuresVersion?: number,
) {
  const featuresCol = collection(db, 'imported_geojson', layerId, 'features');
  if (
    typeof featuresVersion === 'number' &&
    Number.isFinite(featuresVersion) &&
    featuresVersion > 0
  ) {
    return query(featuresCol, where('featuresVersion', '==', featuresVersion));
  }
  return featuresCol;
}

const defaultFirestoreAdapter: ImportedGeoJsonFirestoreAdapter = {
  subscribeLayers(tenantId, maxLayers, onNext, onError) {
    const q = query(
      collection(db, 'imported_geojson'),
      where('tenantId', '==', tenantId),
      limit(maxLayers),
    );
    return onSnapshot(
      q,
      (snapshot) => {
        onNext({
          docs: snapshot.docs,
          docChanges: () => snapshot.docChanges(),
        });
      },
      onError,
    );
  },
  async fetchLayerFeatures(layerId, featuresVersion) {
    const featuresSnapshot = await getDocs(buildLayerFeaturesQuery(layerId, featuresVersion));
    return featuresSnapshot.docs.map((fDoc, index) =>
      reconstructGeoJsonFeature(fDoc.id, fDoc.data(), layerId, index),
    );
  },
};

export function useImportedGeoJsonLayers(
  tenantId?: string,
  options: UseImportedGeoJsonLayersOptions = {},
) {
  const {
    enabled = true,
    maxLayers = MAX_IMPORTED_LAYERS,
    maxConcurrentFetches = MAX_CONCURRENT_FEATURE_FETCHES,
    firestoreAdapter = defaultFirestoreAdapter,
  } = options;

  const [importedLayers, setImportedLayers] = useState<any[]>([]);
  const [layersLoading, setLayersLoading] = useState(false);

  // Per-tenant session cache so toggling visibility off/on avoids duplicate feature reads.
  const cacheTenantRef = useRef<string | undefined>(undefined);
  const layerCacheRef = useRef<Map<string, CachedLayerEntry>>(new Map());
  const generationRef = useRef(0);

  useEffect(() => {
    const effectGen = ++generationRef.current;

    // Clear stale session cache immediately when switching tenants or signing out.
    if (cacheTenantRef.current !== tenantId) {
      cacheTenantRef.current = tenantId;
      layerCacheRef.current = new Map();
    }

    if (!tenantId || !enabled) {
      setImportedLayers([]);
      setLayersLoading(false);
      return;
    }

    let cancelled = false;
    let snapshotSeq = 0;

    // If we already have cached layers from earlier in this session, restore them
    // immediately while the snapshot listener reconciles any changes.
    if (layerCacheRef.current.size > 0) {
      const cachedLayers = Array.from(layerCacheRef.current.entries()).map(([id, entry]) =>
        buildLayerObject(id, entry.layerData, entry.features),
      );
      setImportedLayers(cachedLayers);
      setLayersLoading(false);
    } else {
      setLayersLoading(true);
    }

    const isStale = (seq?: number) =>
      cancelled ||
      generationRef.current !== effectGen ||
      (seq !== undefined && seq !== snapshotSeq);

    const unsubscribe = firestoreAdapter.subscribeLayers(
      tenantId,
      maxLayers,
      async (snapshot) => {
        if (isStale()) return;
        const currentSeq = ++snapshotSeq;
        const cache = layerCacheRef.current;

        // 1. Handle explicit removals from docChanges immediately.
        const changes = snapshot.docChanges();
        for (const change of changes) {
          if (change.type === 'removed') {
            cache.delete(change.doc.id);
          }
        }

        // 2. Prune any cached layers that are no longer present in the snapshot
        //    (e.g., deleted while the toggle was off).
        const presentIds = new Set(snapshot.docs.map((doc) => doc.id));
        for (const cachedId of Array.from(cache.keys())) {
          if (!presentIds.has(cachedId)) {
            cache.delete(cachedId);
          }
        }

        // 3. Classify ready docs into cache hits (metadata-only or unchanged) vs
        //    layers requiring a features subcollection fetch.
        const readyDocs: Array<{ id: string; layerData: Record<string, any>; versionKey: string }> = [];
        const docsToFetch: Array<{ id: string; layerData: Record<string, any>; versionKey: string }> = [];

        for (const doc of snapshot.docs) {
          const layerData = doc.data();
          if (!isLayerReadyForFeatureFetch(layerData)) {
            cache.delete(doc.id);
            continue;
          }

          const versionKey = getLayerFeatureVersionKey(layerData);
          const entry = { id: doc.id, layerData, versionKey };
          readyDocs.push(entry);

          const cached = cache.get(doc.id);
          if (cached && cached.versionKey === versionKey) {
            // Reuse cached features and apply metadata updates in place.
            cache.set(doc.id, {
              versionKey,
              features: cached.features,
              layerData,
            });
          } else {
            docsToFetch.push(entry);
          }
        }

        // 4. Fetch features only for added/version-changed layers with bounded concurrency.
        const fallbackFeaturesById = new Map<string, any[]>();
        if (docsToFetch.length > 0) {
          setLayersLoading(true);
          await mapWithConcurrency(
            docsToFetch,
            maxConcurrentFetches,
            async (item) => {
              try {
                const featuresVersion = getPositiveFeaturesVersion(item.layerData);
                const rawFeatures = await firestoreAdapter.fetchLayerFeatures(
                  item.id,
                  featuresVersion,
                );
                const features = assignLayerIngestionIds(item.id, rawFeatures);
                if (!cancelled && generationRef.current === effectGen) {
                  cache.set(item.id, {
                    versionKey: item.versionKey,
                    features,
                    layerData: item.layerData,
                  });
                }
              } catch (e) {
                console.error('Error fetching features for layer', item.id, e);
                fallbackFeaturesById.set(item.id, []);
              }
            },
            () => isStale(currentSeq),
          );
        }

        if (isStale(currentSeq)) return;

        // 5. Assemble final layer list preserving snapshot order and exact object shape.
        const assembledLayers = readyDocs.map((item) => {
          const cached = cache.get(item.id);
          const features = cached ? cached.features : (fallbackFeaturesById.get(item.id) ?? []);
          return buildLayerObject(item.id, item.layerData, features);
        });

        setImportedLayers(assembledLayers);
        setLayersLoading(false);
      },
      (_error) => {
        if (isStale()) return;
        setImportedLayers([]);
        setLayersLoading(false);
      },
    );

    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [tenantId, enabled, maxLayers, maxConcurrentFetches, firestoreAdapter]);

  // Clear cache on unmount to prevent stale references if the hook instance is destroyed.
  useEffect(() => {
    const cacheRef = layerCacheRef;
    const genRef = generationRef;
    return () => {
      genRef.current += 1;
      cacheRef.current = new Map();
    };
  }, []);

  return { importedLayers, layersLoading };
}

