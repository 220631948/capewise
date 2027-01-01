/**
 * ============================================================
 * FILE: src/services/geospatialProviders/UsgsSeismicProvider.ts
 * PURPOSE:
 *   Seismic hazard and earthquake tremor context provider for CapeWise.
 *   Monitors regional seismic events and faults (Milnerton fault zone,
 *   Ceres-Tulbagh belt) across the Western Cape and Southern Africa.
 *   Adapted from God's Eye View USGS real-time feeds.
 *
 * RESPONSIBILITIES:
 *   - Ingest USGS real-time seismic GeoJSON feed
 *   - Filter events to Southern Africa spatial bounds [16.0, -35.5, 33.0, -22.0]
 *   - Calculate proximity, magnitude, and focal depth relative to selected property
 *   - Assess geotechnical seismic stability context for structural valuations
 *   - Enforce EPSG:4326 and Null-Island guardrails
 *
 * ARCHITECTURE ROLE:
 *   GeospatialDataProvider registered in GeospatialProviderRegistry,
 *   consumed by PropertySpatialContextService and MapPage risk overlays.
 *
 * KEY ELEMENTS:
 *   - SeismicEventRecord interface
 *   - PropertySeismicRiskSummary interface
 *   - UsgsSeismicProvider class implementing GeospatialDataProvider
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/DataGovernor (dataGovernor)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [longitude, latitude] of property parcel
 *   Output:
 *     PropertySeismicRiskSummary with nearest event, magnitude, and fault context
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Route browser USGS seismic GET requests through /api/proxy via
 *     resolveBrowserProxyUrl() while keeping Node/server fetches direct.
 *   - 2026-12-28: Propagate USGS HTTP/payload/network failures cleanly to DataGovernor
 *     with AbortSignal.timeout in fetchRegionalEvents() and checkHealth(), and fix
 *     0-km epicenter truthiness check so on-parcel M>=4.0 events classify as NOTABLE.
 *   - Adapted from GEV earthquakes.js
 *   - Added South African regional fault context (Milnerton fault zone, Ceres 1969)
 *   - Public domain feed with zero auth requirements
 *   - Enforces Number.isFinite coordinate bounds validation
 *   - 2026-12-29: Added AbortSignal.timeout to checkHealth and fetchRegionalEvents,
 *     removed silent error swallowing so DataGovernor serves STALE/UNAVAILABLE on
 *     USGS outages, and fixed 0 km proximity classification in getPropertySeismicRisk.
 *
 * AI AGENT NOTES:
 *   - Null-Island coordinates [0,0] must throw structured error
 *   - Coordinates must be EPSG:4326 [longitude, latitude]
 *   - USGS courtesy attribution must remain visible
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import { dataGovernor } from '@/services/DataGovernor';
import { resolveBrowserProxyUrl } from '@/utils/apiConfig';
import { haversineKilometers } from '@/utils/haversine';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';
import {
  GeotechnicalScreeningService,
  type SeismicAmplificationTier,
} from '@/services/permitwise/GeotechnicalScreeningService';

export interface SeismicEventRecord {
  id: string;
  title: string;
  magnitude: number;
  depthKm: number;
  coordinates: [number, number]; // [lon, lat]
  timestamp: string;
  distanceKmToParcel?: number;
}

export interface SeismicSiteAmplificationContext {
  status: 'MAPPED' | 'UNKNOWN_COVERAGE';
  geologicalUnitName: string | null;
  siteClass: string;
  amplificationFactor: SeismicAmplificationTier;
  liquefactionSusceptibility: 'LOW' | 'MODERATE' | 'HIGH' | 'UNVERIFIED';
}

export interface PropertySeismicRiskSummary {
  nearestEvent: SeismicEventRecord | null;
  regionalEventCount30d: number;
  nearestFaultZone: string;
  nearestFaultDistanceEstimateKm: number;
  baselineHazardTier: 'VERY_LOW' | 'LOW' | 'MODERATE' | 'NOTABLE';
  geotechnicalNote: string;
  siteAmplificationContext: SeismicSiteAmplificationContext;
  retrievedAt: string;
  attribution: string;
}

export class UsgsSeismicProvider implements GeospatialDataProvider {
  public readonly id = 'usgs-seismic-provider';
  public readonly name = 'USGS & Regional Seismic Monitoring';
  public readonly sourceType = 'usgs_seismic' as const;
  public readonly description = 'Earthquake history, magnitude tracking, and Western Cape fault line proximity.';
  public readonly defaultAttribution = 'Data courtesy of U.S. Geological Survey / Council for Geoscience';

  // Southern Africa BBox: [minLon, minLat, maxLon, maxLat]
  private readonly REGION_BBOX: [number, number, number, number] = [16.0, -35.5, 33.0, -22.0];
  private static readonly FETCH_TIMEOUT_MS = 10_000;
  private static readonly HEALTH_TIMEOUT_MS = 5_000;

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      const res = await fetch(
        resolveBrowserProxyUrl('https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_day.geojson'),
        {
          signal: AbortSignal.timeout(UsgsSeismicProvider.HEALTH_TIMEOUT_MS),
          headers: { Accept: 'application/json' }
        }
      );
      if (!res.ok) {
        return {
          status: 'degraded',
          message: `USGS feed returned HTTP ${res.status}`,
          lastChecked: new Date().toISOString(),
          latencyMs: Date.now() - start
        };
      }
      return {
        status: 'ready',
        message: 'USGS global earthquake feed is live and responsive',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - start
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: (err as Error)?.message || 'Failed to reach USGS feed',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - start
      };
    }
  }

  public async discoverLayers(): Promise<DiscoveredGeospatialLayer[]> {
    const meta: GeospatialLayerMetadata = {
      id: 'usgs-seismic-regional',
      title: 'Regional Seismic Events (30 Days)',
      description: 'Recent earthquake tremors and tectonic movements recorded across Southern Africa.',
      source: 'usgs_seismic',
      provenance: 'live_external_layer',
      attribution: this.defaultAttribution,
      license: 'US Gov Public Domain',
      crs: 'EPSG:4326',
      geometryKind: 'point',
      renderType: 'vector_geojson',
      spatialCoverage: 'Southern Africa & Western Cape',
      updateFrequency: '15 minutes',
      documentationUrl: 'https://earthquake.usgs.gov/earthquakes/feed/',
      tags: ['earthquake', 'seismic', 'geotechnical', 'fault-line', 'risk']
    };

    return [
      {
        id: 'usgs-seismic-regional',
        title: 'Regional Seismic Events (30 Days)',
        description: meta.description,
        providerId: this.id,
        source: 'usgs_seismic',
        provenance: 'live_external_layer',
        category: 'risk',
        geometryKind: 'point',
        renderType: 'vector_geojson',
        metadata: meta,
        isConfigured: true,
        featured: false
      }
    ];
  }

  public async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }

  /**
   * Evaluates seismic proximity and fault zone context for a given property coordinate.
   */
  public async getPropertySeismicRisk(
    lon: number,
    lat: number,
    options?: { forceFresh?: boolean }
  ) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}]. Longitude and latitude must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}].`);
    }

    const cacheKey = `seismic_${dataGovernor.roundCoordinateGrid(lon, lat, 0.05)}`;

    return dataGovernor.executeGovernedQuery<PropertySeismicRiskSummary>(
      cacheKey,
      async () => {
        const events = await this.fetchRegionalEvents();

        let nearest: SeismicEventRecord | null = null;
        let nearestDistKm: number | null = null;

        for (const evt of events) {
          const dist = haversineKilometers(lat, lon, evt.coordinates[1], evt.coordinates[0]);
          if (nearestDistKm === null || dist < nearestDistKm) {
            nearestDistKm = dist;
            nearest = {
              ...evt,
              distanceKmToParcel: Math.round(dist * 10) / 10
            };
          }
        }

        // Known geological fault proximity: Milnerton Fault passes through Table Bay (~18.47, -33.88)
        const milnertonFaultDist = haversineKilometers(lat, lon, -33.88, 18.47);
        // Ceres-Tulbagh zone (~19.31, -33.37)
        const ceresFaultDist = haversineKilometers(lat, lon, -33.37, 19.31);

        const nearestFaultName = milnertonFaultDist < ceresFaultDist
          ? 'Milnerton Fault Zone (Intraplate Strike-Slip)'
          : 'Ceres-Tulbagh Syntaxis Fault Belt';
        const nearestFaultKm = Math.round(Math.min(milnertonFaultDist, ceresFaultDist));

        let tier: 'VERY_LOW' | 'LOW' | 'MODERATE' | 'NOTABLE' = 'VERY_LOW';
        if (
          nearest &&
          nearest.distanceKmToParcel !== null &&
          nearest.distanceKmToParcel !== undefined &&
          nearest.distanceKmToParcel < 50
        ) {
          tier = nearest.magnitude >= 4.0 ? 'NOTABLE' : 'MODERATE';
        } else if (nearestFaultKm < 15) {
          tier = 'LOW';
        }

        const geotech = GeotechnicalScreeningService.screenParcel({
          coordinates: [lon, lat],
        });
        const siteAmplificationContext: SeismicSiteAmplificationContext = {
          status: geotech.status,
          geologicalUnitName: geotech.geologicalUnit?.name ?? null,
          siteClass: geotech.siteClass,
          amplificationFactor: geotech.seismicAmplification.tier,
          liquefactionSusceptibility: geotech.seismicAmplification.liquefactionSusceptibility,
        };
        const regionalBaseline =
          'Western Cape is characterized as an intraplate stable continental region (SCR) with moderate historical seismic risk associated with the 1969 Ceres M6.3 event.';
        const geotechnicalNote = `${regionalBaseline} ${geotech.seismicAmplification.advisory}`;

        return {
          nearestEvent: nearest,
          regionalEventCount30d: events.length,
          nearestFaultZone: nearestFaultName,
          nearestFaultDistanceEstimateKm: nearestFaultKm,
          baselineHazardTier: tier,
          geotechnicalNote,
          siteAmplificationContext,
          retrievedAt: new Date().toISOString(),
          attribution: this.defaultAttribution
        };
      },
      {
        ttlMs: 60 * 60 * 1000, // 1 hour TTL
        staleWhileRevalidateMs: 24 * 60 * 60 * 1000, // 24 hours stale grace
        sourceAttribution: this.defaultAttribution,
        forceFresh: options?.forceFresh
      }
    );
  }

  public async fetchRegionalEvents(): Promise<SeismicEventRecord[]> {
    const url = 'https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary/all_month.geojson';
    const res = await fetch(resolveBrowserProxyUrl(url), {
      signal: AbortSignal.timeout(UsgsSeismicProvider.FETCH_TIMEOUT_MS),
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) {
      throw new Error(`[UsgsSeismicProvider] USGS earthquake feed returned HTTP ${res.status}`);
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`[UsgsSeismicProvider] Invalid JSON payload from USGS feed: ${detail}`);
    }

    const features = (data as { features?: unknown } | null)?.features;
    if (!Array.isArray(features)) {
      throw new Error('[UsgsSeismicProvider] Malformed GeoJSON payload from USGS feed: missing features array');
    }

    const [minLon, minLat, maxLon, maxLat] = this.REGION_BBOX;

    interface RawSeismicFeature {
      id?: string;
      geometry?: { coordinates?: unknown[] };
      properties?: {
        title?: string;
        mag?: number;
        time?: number | string;
      };
    }

    const isValidRegionalSeismicFeature = (
      feature: unknown
    ): feature is RawSeismicFeature & { geometry: { coordinates: [number, number, ...unknown[]] } } => {
      const f = feature as RawSeismicFeature | null | undefined;
      const coords = f?.geometry?.coordinates;
      if (!Array.isArray(coords) || coords.length < 2) return false;
      const lon = coords[0];
      const lat = coords[1];
      return (
        typeof lon === 'number' &&
        typeof lat === 'number' &&
        Number.isFinite(lon) &&
        Number.isFinite(lat) &&
        lon >= minLon &&
        lon <= maxLon &&
        lat >= minLat &&
        lat <= maxLat
      );
    };

    return features
      .filter(isValidRegionalSeismicFeature)
      .map((f) => ({
        id: f.id ?? '',
        title: f.properties?.title || 'Seismic Event',
        magnitude: f.properties?.mag ?? 0,
        depthKm: typeof f.geometry.coordinates[2] === 'number' ? f.geometry.coordinates[2] : 10,
        coordinates: [f.geometry.coordinates[0], f.geometry.coordinates[1]] as [number, number],
        timestamp: new Date(f.properties?.time || Date.now()).toISOString()
      }));
  }
}
