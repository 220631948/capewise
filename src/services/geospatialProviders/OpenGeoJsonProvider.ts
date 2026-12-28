/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OpenGeoJsonProvider.ts
 * PURPOSE:
 *   Geospatial Data Provider adapter for arbitrary external GeoJSON endpoints,
 *   OGC Web Feature Services (WFS), and uploaded spatial files.
 *   Provides rigorous validation against EPSG:4326 spatial invariants,
 *   rejects Null-Island [0,0] geometries, and normalizes feature payloads.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider interface for external/custom GeoJSON
 *   - Validate GeoJSON schemas (FeatureCollection, Feature, Geometry)
 *   - Enforce EPSG:4326 [longitude, latitude] coordinate bounds [-180..180, -90..90]
 *   - Reject Null-Island [0,0] coordinate centroids with structured feedback
 *   - Ingest user-provided URLs and convert to DiscoveredGeospatialLayer contracts
 *   - Tag layers with 'persisted_import' or 'live_external_layer' provenance
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry; consumed by OpenDataPortalExplorerModal
 *   (Custom URL tab), MapPage file uploaders, and spatial import pipelines.
 *
 * KEY ELEMENTS:
 *   - OpenGeoJsonProvider class (implements GeospatialDataProvider)
 *   - validateAndNormalizeGeoJson(): Geometry invariant validation engine
 *   - ingestFromUrl(): Fetches and validates a remote spatial GeoJSON feed
 *   - checkHealth(): Confirms client-side validator readiness
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - geojson (FeatureCollection, Feature, Geometry)
 *
 * DATA FLOW:
 *   Input:
 *     Raw remote GeoJSON URLs, imported JSON payloads
 *   Output:
 *     Validated EPSG:4326 FeatureCollections and DiscoveredGeospatialLayer instances
 *
 * CHANGE NOTES:
 *   - Built for CapeWise Extensible Geospatial Provider Architecture
 *   - Added strict Null-Island [0,0] rejection per AGENTS.md Section 2
 *   - Dynamic bounding box calculation
 *
 * AI AGENT NOTES:
 *   - Always reject [0,0] coordinates before passing features to MapLibre
 *   - Ensure right-hand polygon winding where possible
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import type { FeatureCollection, Feature, Geometry } from 'geojson';
import { filterDiscoveredLayers } from './providerLayerHelpers';

import { apiFetch } from '@/lib/apiClient';
export interface GeoJsonValidationResult {
  valid: boolean;
  error?: string;
  featureCount?: number;
  bbox?: [number, number, number, number];
  normalizedCollection?: FeatureCollection;
}

export class OpenGeoJsonProvider implements GeospatialDataProvider {
  readonly id = 'open-geojson-provider';
  readonly name = 'Open GeoJSON & OGC Feed Ingester';
  readonly sourceType = 'open_geojson' as const;
  readonly description =
    'Direct ingestion and live validation of custom GeoJSON endpoints and OGC feeds. Enforces EPSG:4326 standard coordinates and Null-Island [0,0] spatial rejection.';
  readonly defaultAttribution = 'Open Geospatial Feed / User Ingested Layer';

  private registeredLayers: Map<string, DiscoveredGeospatialLayer> = new Map();

  async checkHealth(): Promise<ProviderHealthStatus> {
    return {
      status: 'ready',
      message: 'Client-side GeoJSON validation engine ready',
      lastChecked: new Date().toISOString(),
      latencyMs: 0
    };
  }

  /**
   * Validates raw GeoJSON against EPSG:4326 invariants, rejecting Null-Island [0,0].
   */
  validateAndNormalizeGeoJson(rawInput: unknown): GeoJsonValidationResult {
    if (!rawInput || typeof rawInput !== 'object') {
      return { valid: false, error: 'Input must be a valid JSON object' };
    }

    const obj = rawInput as Record<string, unknown>;
    let collection: FeatureCollection;

    if (obj.type === 'FeatureCollection' && Array.isArray(obj.features)) {
      collection = obj as unknown as FeatureCollection;
    } else if (obj.type === 'Feature' && obj.geometry) {
      collection = {
        type: 'FeatureCollection',
        features: [obj as unknown as Feature]
      };
    } else {
      return {
        valid: false,
        error: "JSON is not a GeoJSON FeatureCollection or Feature (type must be 'FeatureCollection')"
      };
    }

    if (collection.features.length === 0) {
      return {
        valid: true,
        featureCount: 0,
        normalizedCollection: collection
      };
    }

    let minLng = Infinity;
    let minLat = Infinity;
    let maxLng = -Infinity;
    let maxLat = -Infinity;
    let nullIslandCount = 0;
    const sanitizedFeatures: Feature[] = [];

    const inspectFeatureCoordinates = (
      coords: unknown,
      state: {
        hasNullIsland: boolean;
        minLng: number;
        minLat: number;
        maxLng: number;
        maxLat: number;
      }
    ): void => {
      if (
        Array.isArray(coords) &&
        coords.length >= 2 &&
        typeof coords[0] === 'number' &&
        typeof coords[1] === 'number'
      ) {
        const lng = coords[0];
        const lat = coords[1];

        if (!Number.isFinite(lng) || !Number.isFinite(lat)) {
          throw new Error(`Coordinates must be finite numbers: [${lng}, ${lat}]`);
        }

        // Null-Island check: within 0.0001 of 0,0
        if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
          state.hasNullIsland = true;
          return;
        }

        // Coordinate range boundary check
        if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
          throw new Error(`Coordinates out of EPSG:4326 bounds: [${lng}, ${lat}]`);
        }

        if (lng < state.minLng) state.minLng = lng;
        if (lat < state.minLat) state.minLat = lat;
        if (lng > state.maxLng) state.maxLng = lng;
        if (lat > state.maxLat) state.maxLat = lat;
      } else if (Array.isArray(coords)) {
        for (const item of coords) {
          inspectFeatureCoordinates(item, state);
        }
      }
    };

    const inspectGeometry = (
      geometry: Geometry,
      state: {
        hasNullIsland: boolean;
        minLng: number;
        minLat: number;
        maxLng: number;
        maxLat: number;
      }
    ): void => {
      if (geometry.type === 'GeometryCollection') {
        for (const child of geometry.geometries) {
          inspectGeometry(child, state);
        }
        return;
      }
      inspectFeatureCoordinates((geometry as Geometry & { coordinates?: unknown }).coordinates, state);
    };

    for (const feature of collection.features) {
      if (!feature.geometry) continue;
      try {
        const featureState = {
          hasNullIsland: false,
          minLng: Infinity,
          minLat: Infinity,
          maxLng: -Infinity,
          maxLat: -Infinity
        };
        inspectGeometry(feature.geometry, featureState);
        if (featureState.hasNullIsland) {
          nullIslandCount++;
          continue;
        }
        if (featureState.minLng < minLng) minLng = featureState.minLng;
        if (featureState.minLat < minLat) minLat = featureState.minLat;
        if (featureState.maxLng > maxLng) maxLng = featureState.maxLng;
        if (featureState.maxLat > maxLat) maxLat = featureState.maxLat;
        sanitizedFeatures.push(feature);
      } catch (err: unknown) {
        return {
          valid: false,
          error: err instanceof Error ? err.message : 'Invalid coordinate structure in GeoJSON'
        };
      }
    }

    if (nullIslandCount > 0 && sanitizedFeatures.length === 0) {
      return {
        valid: false,
        error: 'Geospatial rejection: All features center on Null-Island [0,0]'
      };
    }

    const bbox: [number, number, number, number] =
      isFinite(minLng) && isFinite(minLat)
        ? [minLng, minLat, maxLng, maxLat]
        : [18.3, -34.4, 19.0, -33.5];

    return {
      valid: true,
      featureCount: sanitizedFeatures.length,
      bbox,
      normalizedCollection: {
        type: 'FeatureCollection',
        features: sanitizedFeatures
      }
    };
  }

  /**
   * Fetches and validates a remote GeoJSON URL via /api/proxy.
   */
  async ingestFromUrl(
    url: string,
    customTitle?: string,
    attribution?: string
  ): Promise<{ layer: DiscoveredGeospatialLayer; collection: FeatureCollection }> {
    const proxyUrl = `/api/proxy?url=${encodeURIComponent(url)}`;
    const res = await apiFetch(proxyUrl);
    if (!res.ok) {
      throw new Error(`Failed to fetch GeoJSON from ${url}: HTTP ${res.status}`);
    }

    const rawData = await res.json();
    const validation = this.validateAndNormalizeGeoJson(rawData);

    if (!validation.valid || !validation.normalizedCollection) {
      throw new Error(validation.error || 'Invalid GeoJSON feed');
    }

    const layerId = `custom-feed-${Date.now()}`;
    const title = customTitle || `External Feed (${new URL(url).hostname})`;
    const layerAttribution = attribution || `External Service (${new URL(url).hostname})`;

    const metadata: GeospatialLayerMetadata = {
      id: layerId,
      title,
      description: `User-ingested remote spatial feed from ${url}`,
      source: 'open_geojson',
      provenance: 'live_external_layer',
      attribution: layerAttribution,
      license: 'Open Access / Specified Upstream',
      crs: 'EPSG:4326',
      geometryKind: 'composite',
      renderType: 'vector_geojson',
      spatialCoverage: 'Specified in Ingested Extent',
      defaultColor: '#0e98d9',
      defaultOpacity: 0.85,
      tags: ['custom-feed', 'open-data', 'geojson']
    };

    const layer: DiscoveredGeospatialLayer = {
      id: layerId,
      title,
      description: `User-ingested remote spatial feed from ${url}`,
      providerId: this.id,
      source: 'open_geojson',
      provenance: 'live_external_layer',
      category: 'civic',
      geometryKind: 'composite',
      renderType: 'vector_geojson',
      metadata,
      serviceUrl: url,
      isConfigured: true,
      featureCountEstimate: validation.featureCount,
      featured: false
    };

    this.registeredLayers.set(layerId, layer);
    return { layer, collection: validation.normalizedCollection };
  }

  async discoverLayers(query?: string, category?: string): Promise<DiscoveredGeospatialLayer[]> {
    const layers = Array.from(this.registeredLayers.values());
    return filterDiscoveredLayers(layers, query, category, { matchTags: false });
  }

  async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    const layer = this.registeredLayers.get(layerId);
    return layer ? layer.metadata : null;
  }
}
