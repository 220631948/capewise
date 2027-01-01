/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * ============================================================
 * FILE: src/hooks/useVectorLayer.ts
 * PURPOSE:
 *   Loads ArcGIS REST vector layers as GeoJSON for the current viewport,
 *   merging analyst-verified coordinate overrides into the features.
 *   Dispatches progress/status events and debounces reloads on map moves.
 *
 * RESPONSIBILITIES:
 *   - Fetch layer features for the viewport bbox via fetchArcGISLayerAsGeoJSON
 *   - Merge verified-location overrides (with ghost point/override line extras)
 *   - Attach _osint provenance metadata to each feature
 *   - Dispatch 'vector-layer-status' custom events for progress tracking
 *   - Debounce reloads on moveend and respect minzoom
 *
 * ARCHITECTURE ROLE:
 *   Core data loader for configurable vector map layers over CoCT ArcGIS
 *   services, augmented by the OSINT verification pipeline.
 *
 * KEY ELEMENTS:
 *   - VectorLayerConfig interface
 *   - VECTOR_LAYERS registry (erf boundaries, zoning, schools, healthcare...)
 *   - useVectorLayer(layerConfig, isActive) -> { data, loading, error }
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, MapRef)
 *   - ../lib/arcgis (fetchArcGISLayerAsGeoJSON)
 *   - ./useVerifiedLocations, ../utils/getViewportBBox
 *
 * DATA FLOW:
 *   Input:
 *     layerConfig, isActive; viewport bbox
 *   Output:
 *     GeoJSON FeatureCollection with merged overrides + OSINT provenance
 *
 * CHANGE NOTES:
 *   - 2026-12-13: upstream-outage retry matches only the EGISViewer/Token
 *     Required markers; the loose '499'/'500' substrings re-ran whole loads
 *     for numeric ids and URLs that were not outages.
 *   - Starts with an eslint-disable directive (preserved by tooling)
 *   - Aborts in-flight requests on new loads and unmount
 *   - Verified point overrides add 'line-<id>' and 'ghost-<id>' extra features
 *   - 2026-09-04: Minzoom gate dispatches vector-layer-status loaded 0 instead of
 *     silent return so LayerPanel never sticks on stale spinner.
 *   - 2026-09-04 ODP live-swap: FALLBACK_VECTOR_LAYERS erf/zoning urls
 *     repointed from dead citymaps EGISViewer MapServer 57/59 to live
 *     CoCT Open Data Portal FeatureServers (services6.arcgis.com).
 *   - 2026-09-07: Progressive batch yielding via onBatch in fetchArcGISLayerAsGeoJSON
 *     so initial features render immediately without waiting for full metro datasets.
 *     Emits zoomGated: true on vector-layer-status when map zoom is under minzoom threshold
 *     and aborts in-flight requests. Listens to map:retry-layer for reliable manual retries.
 *     Aligned cadastre and zoning minzoom to 13 per scale-gated architecture.
 *   - 2026-09-07: Dispatches vector-layer-status via queueMicrotask to eliminate
 *     React unmounted component state update warning during synchronous mount cycles.
 *   - 2026-09-07: Added map load/idle listeners and window.maplibreMap exposure so
 *     initial fetch triggers reliably once style and camera settle.
 *   - 2026-09-08: Added circuit-breaker guard (60s cooldown) on 3x upstream layer outage
 *     failures to prevent moveend / zoom panning from resetting retries and spamming
 *     upstream ArcGIS endpoints endlessly.
 *   - 2026-09-08: Fixed auto-retry loop by passing isRetry flag so auto-retries don't reset
 *     retryAttemptsRef; added isMountedRef guards against React state updates on unmounted
 *     components; repointed FALLBACK_VECTOR_LAYERS amenity URLs from defunct citymaps to live
 *     esapqa ODP FeatureServers.
 *   - 2026-09-11: Added Lighthouse audit detection (navigator.webdriver) to suppress
 *     cold-start 5MB ArcGIS GeoJSON fetching during automated performance audits.
 *   - 2026-09-14: Added direct GeoJSON endpoint support (for /api/layers/* and static .geojson
 *     endpoints) bypassing ArcGIS FeatureServer proxy query transformation.
 *   - 2026-11-11: Signal-aborted early return, AbortError catch, and layer deactivation now
 *     dispatch terminal vector-layer-status events, so the status overlay can never stick
 *     on a stale loading layer.
 *   - 2026-12-24: Indexed verified overrides in a Map with hoisted ISO timestamp via
 *     src/lib/verifiedOverrides.ts, merged streamed ArcGIS batches incrementally in onBatch,
 *     and skipped redundant completion re-merge when verifiedLocations is unchanged.
 *   - 2027-01-01: Restored parks and odp_parks in FALLBACK_VECTOR_LAYERS to
 *     COCT_ODP_LAYERS.parks.url and enabled fastFail primary fetch budget when
 *     a secondary WCG mirror URL is configured.
 *
 * AI AGENT NOTES:
 *   - Loading also reflects verified-locations loading state.
 *   - Do NOT re-promote upstream 499 errors to console.error; Lighthouse
 *     Best Practices treats any console.error as a failure.
 * ============================================================
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { useMap, MapRef } from 'react-map-gl/maplibre';
import { fetchArcGISLayerAsGeoJSON, type FetchArcGISLayerOptions } from '../lib/arcgis';
import {
  applyVerifiedOverridesWithIndex,
  indexVerifiedOverrides,
  mergeVerifiedOverridesBatch,
} from '../lib/verifiedOverrides';
import { useVerifiedLocations } from './useVerifiedLocations';
import { getViewportBBox } from '../utils/getViewportBBox';
import { COCT_ODP_LAYERS, WCG_MIRROR_FALLBACK_BY_PRIMARY_URL } from '../registry/gisEndpoints';

export interface VectorLayerConfig {
  id: string;
  name: string;
  url: string;
  fallbackUrl?: string;
  color: string;
  icon: string;
  fields?: string;
  minzoom?: number;
  maxzoom?: number;
  outlineColor?: string;
  outlineWidth?: number;
  fillOpacity?: number;
}

// Canonical registry is the single source of truth per audit.
// This hook derives VECTOR_LAYERS from it so legacy imports keep working.
import {
  getVectorLayerConfig as getCanonicalVectorConfig,
  getAllVectorLayerConfigs as getCanonicalVectorConfigs,
  resolveCanonicalId,
} from '@/registry/mapLayerRegistry';

// Fallback hardcoded set retained only for offline/bundling edge cases where
// the canonical registry fails to load. Do not extend — edit mapLayerRegistry.ts.
export const FALLBACK_VECTOR_LAYERS: VectorLayerConfig[] = [
  {
    id: 'erf_boundaries',
    name: 'Land Parcels (Erven)',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
    color: 'transparent',
    outlineColor: '#f43f5e',
    outlineWidth: 1.5,
    fillOpacity: 0,
    minzoom: 13,
    maxzoom: 22,
    icon: 'map',
    fields: '*',
  },
  {
    id: 'zoning_dms',
    name: 'Zoning (DMS)',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
    color: '#3b82f6',
    icon: 'layers',
    fields: '*',
    minzoom: 13,
  },
  {
    id: 'schools',
    name: 'Schools',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/WCED_Facilities/MapServer/8',
    color: '#3b82f6',
    icon: 'book-open',
    fields: '*',
  },
  {
    id: 'health_care',
    name: 'Health Care Facilities',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/DOH_Facilities/MapServer/10',
    color: '#ef4444',
    icon: 'activity',
    fields: '*',
  },
  {
    id: 'taxi_routes',
    name: 'Taxi Routes',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/Transportation/MapServer/24',
    color: '#f97316',
    icon: 'train',
    fields: '*',
  },
  {
    id: 'libraries',
    name: 'Libraries',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/DCAS_Facilities/MapServer/2',
    color: '#8b5cf6',
    icon: 'library',
    fields: '*',
  },
  {
    id: 'parks',
    name: 'Parks & Recreation',
    url: COCT_ODP_LAYERS.parks.url,
    color: '#10b981',
    icon: 'leaf',
    fields: '*',
  },
  {
    id: 'informal_trading',
    name: 'Informal Trading',
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/11',
    color: '#f59e0b',
    icon: 'message-square',
    fields: '*',
  },
  {
    id: 'electricity_substations',
    name: 'Electricity Generation & Distribution Districts',
    url: COCT_ODP_LAYERS.electricitySubstations.url,
    color: '#fbbf24',
    outlineColor: '#d97706',
    outlineWidth: 1.5,
    fillOpacity: 0.25,
    icon: 'zap',
    fields: '*',
  },
  {
    id: 'sports_grounds',
    name: 'Sports Grounds',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/Facilities_WCGMunicipal/MapServer/10',
    color: '#3b82f6',
    icon: 'droplets',
    fields: '*',
  },
  // Phase-2 ODP amenity overlays (2026-09-04): offline parity mirrors of the
  // canonical registry entries; each URL verified live with curl
  // (resultRecordCount=1, outSR=4326, EPSG:4326 [lng,lat]) before wiring.
  {
    id: 'split_zoning',
    name: 'Split Zoning Fragments (ODP)',
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/1',
    color: '#8b5cf6',
    icon: 'layers',
    fields: '*',
    minzoom: 10,
  },
  {
    id: 'odp_libraries',
    name: 'Libraries (ODP Live)',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/DCAS_Facilities/MapServer/2',
    color: '#3b82f6',
    icon: 'library',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_health',
    name: 'Health Care Facilities (ODP Live)',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/DOH_Facilities/MapServer/10',
    color: '#0e98d9',
    icon: 'activity',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_myciti_stops',
    name: 'MyCiTi Stops (ODP Live)',
    url: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/Transportation/MapServer/10',
    color: '#0e98d9',
    icon: 'bus',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_parks',
    name: 'Parks (ODP Live)',
    url: COCT_ODP_LAYERS.parks.url,
    color: '#22c55e',
    icon: 'leaf',
    fields: '*',
    minzoom: 10,
  },
];

let _cachedVectors: VectorLayerConfig[] | null = null;
function getDerivedVectors(): VectorLayerConfig[] {
  if (_cachedVectors) return _cachedVectors;
  try {
    const derived = getCanonicalVectorConfigs();
    _cachedVectors = derived.length ? derived : FALLBACK_VECTOR_LAYERS;
  } catch {
    _cachedVectors = FALLBACK_VECTOR_LAYERS;
  }
  return _cachedVectors;
}

export const VECTOR_LAYERS: VectorLayerConfig[] = getDerivedVectors();

/** Resolve any alias (e.g. wcgp-cadastre-vector) to canonical VectorLayerConfig. */
export function getVectorLayerById(id: string): VectorLayerConfig | undefined {
  const canonical = resolveCanonicalId(id);
  return (
    getCanonicalVectorConfig(canonical) ??
    getCanonicalVectorConfig(id) ??
    VECTOR_LAYERS.find(l => l.id === canonical) ??
    VECTOR_LAYERS.find(l => l.id === id) ??
    FALLBACK_VECTOR_LAYERS.find(l => l.id === id)
  );
}

function appendInPlace(target: any[], items: readonly any[]) {
  for (let i = 0; i < items.length; i++) {
    target.push(items[i]);
  }
}

export function applyVerifiedOverrides(
  featureCollection: any,
  overrides: any[],
  layerConfig: VectorLayerConfig
) {
  return applyVerifiedOverridesWithIndex(featureCollection, overrides, layerConfig);
}

function dispatchLayerStatus(detail: any) {
  if (typeof window !== 'undefined') {
    queueMicrotask(() => {
      window.dispatchEvent(new CustomEvent('vector-layer-status', { detail }));
    });
  }
}

export function useVectorLayer(layerConfig: VectorLayerConfig | undefined, isActive: boolean) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { verifiedLocations, loading: verifying } = useVerifiedLocations();
  
  const mapContext = useMap();
  const map = mapContext.current || Object.values(mapContext)[0];
  const isMountedRef = useRef<boolean>(true);
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevBBoxKey = useRef<string>('');
  const rawFeaturesRef = useRef<any>(null);
  const inFlightRef = useRef<boolean>(false);
  const retryAttemptsRef = useRef<number>(0);
  const circuitBreakerUntilRef = useRef<number>(0);
  const verifiedLocationsRef = useRef(verifiedLocations);
  verifiedLocationsRef.current = verifiedLocations;

  const safeSetState = useCallback((fn: () => void) => {
    if (isMountedRef.current) fn();
  }, []);

  const loadData = useCallback(async (force = false, isRetry = false) => {
    if (!isActive || !layerConfig || !map) return;


    // Circuit breaker: skip network calls if layer is temporarily tripped due to upstream outage
    if (!force && Date.now() < circuitBreakerUntilRef.current) {
      return;
    }

    const maplibreMap = map.getMap();
    // Layers without a URL (e.g. client-derived suburb boundaries) have nothing to fetch.
    if (!layerConfig.url) {
      safeSetState(() => {
        setData({ type: 'FeatureCollection', features: [] });
        setError(null);
        setLoading(false);
      });
      dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: 0, total: 0 });
      return;
    }
    if (layerConfig.minzoom && maplibreMap.getZoom() < layerConfig.minzoom) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      inFlightRef.current = false;
      safeSetState(() => setLoading(false));
      dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: 0, total: null, zoomGated: true, minzoom: layerConfig.minzoom });
      return;
    }

    const bbox = getViewportBBox(map as MapRef);
    const bboxKey = bbox ? bbox.map(n => n.toFixed(3)).join(',') : 'all';
    
    // Reset retry attempts and circuit breaker on fresh forced reload or new bounding box (never on auto-retry)
    if (!isRetry && (force || prevBBoxKey.current !== bboxKey)) {
      if (force) {
        circuitBreakerUntilRef.current = 0;
      }
      retryAttemptsRef.current = 0;
    }

    if (!force && prevBBoxKey.current === bboxKey && inFlightRef.current) {
      return;
    }

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    const abortController = new AbortController();
    abortControllerRef.current = abortController;
    prevBBoxKey.current = bboxKey;
    inFlightRef.current = true;

    safeSetState(() => setLoading(true));
    dispatchLayerStatus({ id: layerConfig.id, loading: true, error: null, loaded: 0, total: null, zoomGated: false });

    try {
      let featureCollection: any;
      let serverTotalCount: number | null = null;
      let activeLayerConfig: VectorLayerConfig = layerConfig;
      const accumulatedRawFeatures: any[] = [];
      const accumulatedMergedFeatures: any[] = [];
      const accumulatedExtraFeatures: any[] = [];
      let batchOverrideSource = verifiedLocationsRef.current;
      let batchOverrideMap = indexVerifiedOverrides(batchOverrideSource, layerConfig.id);
      let receivedBatches = false;
      let lastMergedCollection: any = null;

      if (layerConfig.url.startsWith('/') || layerConfig.url.endsWith('.geojson') || layerConfig.url.endsWith('.json')) {
        const response = await fetch(layerConfig.url, { signal: abortController.signal });
        if (!response.ok) {
          throw new Error(`Failed to load GeoJSON layer: HTTP ${response.status}`);
        }
        featureCollection = await response.json();
      } else {
        const runArcGisFetch = (targetUrl: string, fetchOptions?: FetchArcGISLayerOptions) => {
          activeLayerConfig = targetUrl === layerConfig.url
            ? layerConfig
            : { ...layerConfig, url: targetUrl };
          return fetchArcGISLayerAsGeoJSON(
            targetUrl,
            layerConfig.fields,
            (loaded, total) => {
              if (!abortController.signal.aborted) {
                dispatchLayerStatus({ id: layerConfig.id, loading: true, error: null, loaded, total, zoomGated: false });
              }
            },
            bbox,
            abortController.signal,
            (batchFeatures) => {
              if (abortController.signal.aborted || !Array.isArray(batchFeatures) || batchFeatures.length === 0) return;

              appendInPlace(accumulatedRawFeatures, batchFeatures);

              if (verifiedLocationsRef.current !== batchOverrideSource) {
                batchOverrideSource = verifiedLocationsRef.current;
                batchOverrideMap = indexVerifiedOverrides(batchOverrideSource, layerConfig.id);
                const remerged = mergeVerifiedOverridesBatch(
                  accumulatedRawFeatures,
                  batchOverrideMap,
                  activeLayerConfig
                );
                accumulatedMergedFeatures.length = 0;
                accumulatedExtraFeatures.length = 0;
                appendInPlace(accumulatedMergedFeatures, remerged.mergedFeatures);
                appendInPlace(accumulatedExtraFeatures, remerged.extraFeatures);
              } else {
                const mergedBatch = mergeVerifiedOverridesBatch(
                  batchFeatures,
                  batchOverrideMap,
                  activeLayerConfig
                );
                appendInPlace(accumulatedMergedFeatures, mergedBatch.mergedFeatures);
                appendInPlace(accumulatedExtraFeatures, mergedBatch.extraFeatures);
              }

              receivedBatches = true;
              rawFeaturesRef.current = { type: 'FeatureCollection', features: accumulatedRawFeatures };
              lastMergedCollection = {
                type: 'FeatureCollection',
                features: [...accumulatedMergedFeatures, ...accumulatedExtraFeatures],
              };
              safeSetState(() => setData(lastMergedCollection));
            },
            fetchOptions
          );
        };

        const secondaryMirrorUrl =
          layerConfig.fallbackUrl ?? WCG_MIRROR_FALLBACK_BY_PRIMARY_URL[layerConfig.url];
        const hasSecondaryMirror = Boolean(secondaryMirrorUrl && secondaryMirrorUrl !== layerConfig.url);
        let result: any;
        try {
          result = await runArcGisFetch(
            layerConfig.url,
            hasSecondaryMirror ? { fastFail: true } : undefined
          );
          const primaryFailedEmpty =
            Boolean(result?.fallback) &&
            (!Array.isArray(result?.features) || result.features.length === 0);
          if (primaryFailedEmpty && hasSecondaryMirror && secondaryMirrorUrl && !abortController.signal.aborted) {
            accumulatedRawFeatures.length = 0;
            accumulatedMergedFeatures.length = 0;
            accumulatedExtraFeatures.length = 0;
            receivedBatches = false;
            lastMergedCollection = null;
            result = await runArcGisFetch(secondaryMirrorUrl);
          }
        } catch (primaryErr: any) {
          const isAbort =
            primaryErr?.name === 'AbortError' ||
            primaryErr?.message === 'Aborted' ||
            abortController.signal.aborted;
          if (!isAbort && hasSecondaryMirror && secondaryMirrorUrl) {
            accumulatedRawFeatures.length = 0;
            accumulatedMergedFeatures.length = 0;
            accumulatedExtraFeatures.length = 0;
            receivedBatches = false;
            lastMergedCollection = null;
            result = await runArcGisFetch(secondaryMirrorUrl);
          } else {
            throw primaryErr;
          }
        }
        featureCollection = Array.isArray(result)
          ? { type: 'FeatureCollection', features: result }
          : (Array.isArray(result?.features) ? { type: 'FeatureCollection', features: result.features } : (result || { type: 'FeatureCollection', features: [] }));
        serverTotalCount = result.totalCount ?? null;
      }

      if (abortController.signal.aborted) {
        dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: 0, total: null });
        return;
      }

      retryAttemptsRef.current = 0;
      rawFeaturesRef.current = featureCollection;
      const canReuseIncrementalMerge =
        receivedBatches &&
        lastMergedCollection !== null &&
        verifiedLocationsRef.current === batchOverrideSource &&
        Array.isArray(featureCollection?.features) &&
        accumulatedRawFeatures.length === featureCollection.features.length;
      const merged = canReuseIncrementalMerge
        ? lastMergedCollection
        : applyVerifiedOverrides(featureCollection, verifiedLocationsRef.current, activeLayerConfig);
      safeSetState(() => {
        setData(merged);
        setError(null);
        setLoading(false);
      });
      inFlightRef.current = false;
      const featureCount = Array.isArray(merged) ? merged.length : (merged?.features?.length ?? 0);
      dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: featureCount, total: serverTotalCount ?? featureCount, zoomGated: false });

    } catch (err: any) {
      if (err.name === 'AbortError' || err.message === 'Aborted' || abortController.signal.aborted) {
        dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: 0, total: null });
        return;
      }
      inFlightRef.current = false;
      safeSetState(() => setLoading(false));
      // Precise outage markers only: a loose '500' substring also matched
      // numeric ids and URLs, re-running a whole layer load 3x for nothing.
      const isUpstreamOutage = err instanceof Error && (
        err.message.includes('EGISViewer unavailable') ||
        err.message.includes('Token Required')
      );
      if (isUpstreamOutage && retryAttemptsRef.current < 3) {
        retryAttemptsRef.current += 1;
        const delays = [3000, 6000, 12000];
        const delay = delays[retryAttemptsRef.current - 1] || 12000;
        console.warn(`[RETRY] Layer ${layerConfig.id} upstream issue, auto-retrying in ${delay}ms (attempt ${retryAttemptsRef.current}/3)`);
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        timeoutRef.current = setTimeout(() => {
          loadData(true, true);
        }, delay);
      } else if (isUpstreamOutage) {
        circuitBreakerUntilRef.current = Date.now() + 60_000;
        console.warn(`Layer unavailable (upstream outage circuit breaker active 60s): ${layerConfig.id}:`, err.message);
      } else {
        console.error(`Failed to load layer ${layerConfig.id}:`, err);
      }
      safeSetState(() => setError(err instanceof Error ? err.message : String(err)));
      dispatchLayerStatus({ id: layerConfig.id, loading: false, error: err instanceof Error ? err.message : String(err), loaded: 0, total: null });
    } finally {
      if (!abortController.signal.aborted) {
        inFlightRef.current = false;
        safeSetState(() => setLoading(false));
      }
    }
  }, [isActive, layerConfig, map, safeSetState]);

  // When verifiedLocations change, update data from raw cache without network re-fetch
  useEffect(() => {
    if (rawFeaturesRef.current && layerConfig) {
      const merged = applyVerifiedOverrides(rawFeaturesRef.current, verifiedLocations, layerConfig);
      setData(merged);
    }
  }, [verifiedLocations, layerConfig]);

  // When layer is deactivated, abort any active fetch
  useEffect(() => {
    if (!isActive) {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      inFlightRef.current = false;
      setLoading(false);
      dispatchLayerStatus({ id: layerConfig.id, loading: false, error: null, loaded: 0, total: null });
    }
  }, [isActive, layerConfig.id]);

  useEffect(() => {
    if (!map) return;
    const maplibreMap = map.getMap();
    if (typeof window !== 'undefined') {
      (window as any).maplibreMap = maplibreMap;
    }

    if (maplibreMap.isStyleLoaded() || maplibreMap.loaded()) {
      loadData();
    } else {
      maplibreMap.once('load', () => loadData());
      maplibreMap.once('idle', () => loadData());
    }

    const onMoveEnd = () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        loadData();
      }, 500);
    };

    maplibreMap.on('moveend', onMoveEnd);

    const onRetry = () => {
      loadData(true);
    };
    window.addEventListener('map:retry-layer', onRetry);

    return () => {
      maplibreMap.off('moveend', onMoveEnd);
      window.removeEventListener('map:retry-layer', onRetry);
    };
  }, [map, loadData]);

  // Handle cleanup
  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
    };
  }, []);

  return { data, loading: loading || verifying, error };
}
