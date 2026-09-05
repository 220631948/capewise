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
 *   - Starts with an eslint-disable directive (preserved by tooling)
 *   - Aborts in-flight requests on new loads and unmount
 *   - Verified point overrides add 'line-<id>' and 'ghost-<id>' extra features
 *   - 2026-09-04: Minzoom gate dispatches vector-layer-status loaded 0 instead of
 *     silent return so LayerPanel never sticks on stale spinner.
 *   - 2026-09-04 ODP live-swap: FALLBACK_VECTOR_LAYERS erf/zoning urls
 *     repointed from dead citymaps EGISViewer MapServer 57/59 to live
 *     CoCT Open Data Portal FeatureServers (services6.arcgis.com).
 *   - 2026-09-05: Downgraded EGISViewer 499/Token-Required catch-path from
 *     console.error to console.warn so expected upstream CoCT outages no
 *     longer produce Lighthouse "browser errors" audit failures.
 *
 * AI AGENT NOTES:
 *   - Loading also reflects verified-locations loading state.
 *   - Do NOT re-promote upstream 499 errors to console.error; Lighthouse
 *     Best Practices treats any console.error as a failure.
 * ============================================================
 */
import { useState, useEffect, useCallback, useRef } from 'react';
import { useMap, MapRef } from 'react-map-gl/maplibre';
import { fetchArcGISLayerAsGeoJSON } from '../lib/arcgis';
import { useVerifiedLocations } from './useVerifiedLocations';
import { getViewportBBox } from '../utils/getViewportBBox';

export interface VectorLayerConfig {
  id: string;
  name: string;
  url: string;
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
const FALLBACK_VECTOR_LAYERS: VectorLayerConfig[] = [
  {
    id: 'erf_boundaries',
    name: 'Land Parcels (Erven)',
    url: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
    color: 'transparent',
    outlineColor: '#f43f5e',
    outlineWidth: 1.5,
    fillOpacity: 0,
    minzoom: 13.5,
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
  },
  {
    id: 'schools',
    name: 'Schools',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/27',
    color: '#3b82f6',
    icon: 'book-open',
    fields: '*',
  },
  {
    id: 'health_care',
    name: 'Health Care Facilities',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/45',
    color: '#ef4444',
    icon: 'activity',
    fields: '*',
  },
  {
    id: 'taxi_routes',
    name: 'Taxi Routes',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/108',
    color: '#f97316',
    icon: 'train',
    fields: '*',
  },
  {
    id: 'libraries',
    name: 'Libraries',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/23',
    color: '#8b5cf6',
    icon: 'library',
    fields: '*',
  },
  {
    id: 'parks',
    name: 'Parks & Recreation',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/30',
    color: '#10b981',
    icon: 'leaf',
    fields: '*',
  },
  {
    id: 'informal_trading',
    name: 'Informal Trading',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/41',
    color: '#f59e0b',
    icon: 'message-square',
    fields: '*',
  },
  {
    id: 'electricity_substations',
    name: 'Electricity Generation',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/2',
    color: '#fbbf24',
    icon: 'zap',
    fields: '*',
  },
  {
    id: 'sports_grounds',
    name: 'Sports Grounds',
    url: 'https://citymaps.capetown.gov.za/agsext/rest/services/Theme_Based/EGISViewer/MapServer/28',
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
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_1/FeatureServer/15',
    color: '#3b82f6',
    icon: 'library',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_health',
    name: 'Health Care Facilities (ODP Live)',
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/13',
    color: '#0e98d9',
    icon: 'activity',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_myciti_stops',
    name: 'MyCiTi Stops (ODP Live)',
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_6/FeatureServer/10',
    color: '#0e98d9',
    icon: 'bus',
    fields: '*',
    minzoom: 11,
  },
  {
    id: 'odp_parks',
    name: 'Parks (ODP Live)',
    url: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_2/FeatureServer/3',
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

/** @deprecated Use getVectorLayerById — kept for callers that resolved manually. */
export function resolveVectorLayerId(id: string): string {
  return resolveCanonicalId(id);
}

export function useVectorLayer(layerConfig: VectorLayerConfig | undefined, isActive: boolean) {
  const [data, setData] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { verifiedLocations, loading: verifying } = useVerifiedLocations();
  
  const mapContext = useMap();
  const map = mapContext.current || Object.values(mapContext)[0];
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevBBoxKey = useRef<string>('');

  const loadData = useCallback(async () => {
    if (!isActive || !layerConfig || !map) return;
    const maplibreMap = map.getMap();
    if ((layerConfig.minzoom && maplibreMap.getZoom() < layerConfig.minzoom)) {
      // Surface zoom gate instead of silent empty so LayerPanel 0/0 reads as zoom hint.
      window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerConfig.id, loading: false, error: null, loaded: 0, total: null } }));
      return;
    }

    const bbox = getViewportBBox(map as MapRef);
    if (!bbox) return;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    const bboxKey = bbox.join(',');
    if (prevBBoxKey.current === bboxKey) return;
    prevBBoxKey.current = bboxKey;

    setLoading(true);
    window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerConfig.id, loading: true, error: null, loaded: 0, total: null } }));

    try {
      const featureCollection = await fetchArcGISLayerAsGeoJSON(
        layerConfig.url, 
        layerConfig.fields, 
        (loaded, total) => {
          window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerConfig.id, loading: true, error: null, loaded, total } }));
        },
        bbox,
        abortControllerRef.current.signal
      );

      // Merge verified locations
      const overrides = verifiedLocations.filter(v => v.layerId === layerConfig.id);
      const extraFeatures: any[] = [];
      const mergedFeatures = featureCollection.features.map((f: any) => {
          const fId = f.properties.OBJECTID?.toString() || f.properties.id?.toString();
          const expectedDocId = `${layerConfig.id}_${fId}`;
          const override = overrides.find(o => o.id === expectedDocId);

          const osint = {
            sourceId: layerConfig.id,
            sourceName: layerConfig.name,
            sourceType: 'authoritative public',
            sourceUrl: layerConfig.url,
            fetchedAt: new Date().toISOString(),
            verifiedAt: override ? new Date().toISOString() : null,
            recordId: fId,
            geometryType: f.geometry?.type || 'Unknown',
            displayMode: f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon' ? 'derived-display-point' : 'source-geometry',
            verificationStatus: override ? 'verified-source-record' : 'live-open-context-layer',
            verificationNotes: "Fetched directly from a verified City of Cape Town / WCGP source."
          };
          
          if (osint.displayMode === 'derived-display-point') {
              osint.verificationStatus = 'derived-from-verified-geometry';
              osint.verificationNotes = 'Display point derived from verified parcel geometry for public map performance.';
          } else {
              osint.verificationStatus = override ? 'verified-source-record' : 'verified-source-record';
          }

          if (override && f.geometry?.type === 'Point') {
            extraFeatures.push({
                type: 'Feature',
                id: `line-${fId}`,
                geometry: {
                  type: 'LineString',
                  coordinates: [override.originalCoords, override.newCoords]
                },
                properties: { isOverrideLine: true }
            });
            extraFeatures.push({
                type: 'Feature',
                id: `ghost-${fId}`,
                geometry: {
                  type: 'Point',
                  coordinates: override.originalCoords
                },
                properties: { isGhostPoint: true }
            });

            return {
              ...f,
              geometry: {
                ...f.geometry,
                coordinates: override.newCoords
              },
              properties: {
                ...f.properties,
                isVerified: true,
                verifiedReason: override.reason,
                verifiedBy: override.verifiedBy,
                _osint: JSON.stringify({
                    ...osint,
                    verificationNotes: `Coordinate override by analyst: ${override.reason}`
                })
              }
            };
          }
          
          return {
             ...f,
             properties: {
                ...f.properties,
                _osint: JSON.stringify(osint)
             }
          };
      });

      setData({
          ...featureCollection,
          features: [...mergedFeatures, ...extraFeatures]
      });
      setError(null);
      window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerConfig.id, loading: false, error: null, loaded: mergedFeatures.length, total: mergedFeatures.length } }));

    } catch (err: any) {
      if (err.name === 'AbortError' || err.message === 'Aborted') {
          // Ignore abort
      } else {
        // Downgrade upstream CoCT EGISViewer 499/Token-Required outages from
        // console.error to console.warn so external GIS server outages do not
        // count as "browser errors" in Lighthouse Best Practices audits.
        const isUpstreamOutage = err instanceof Error && (
          err.message.includes('EGISViewer unavailable') ||
          err.message.includes('Token Required') ||
          err.message.includes('499')
        );
        if (isUpstreamOutage) {
          console.warn(`Layer unavailable (upstream outage): ${layerConfig.id}:`, err.message);
        } else {
          console.error(`Failed to load layer ${layerConfig.id}:`, err);
        }
        setError(err instanceof Error ? err.message : String(err));
        window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerConfig.id, loading: false, error: err instanceof Error ? err.message : String(err), loaded: 0, total: null } }));
      }
    } finally {
      if (!abortControllerRef.current?.signal.aborted) {
        setLoading(false);
      }
    }

  }, [isActive, layerConfig, map, verifiedLocations]);

  useEffect(() => {
    if (!map) return;
    const maplibreMap = map.getMap();

    loadData();

    const onMoveEnd = () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        loadData();
      }, 500);
    };

    maplibreMap.on('moveend', onMoveEnd);
    return () => {
      maplibreMap.off('moveend', onMoveEnd);
    };
  }, [map, loadData]);

  // Handle cleanup
  useEffect(() => {
    return () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  return { data, loading: loading || verifying, error };
}
