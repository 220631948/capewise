/**
 * ============================================================
 * FILE: src/services/geospatialProviders/FirmsFireProvider.ts
 * PURPOSE:
 *   Active fire hazard and thermal hotspot provider for CapeWise.
 *   Monitors real-time wildfire anomalies across Table Mountain National Park,
 *   the Fynbos biome, and the Western Cape urban-wildland interface (WUI).
 *   Adapted from God's Eye View VIIRS FIRMS architecture.
 *
 * RESPONSIBILITIES:
 *   - Query NASA EOSDIS FIRMS VIIRS active fire detections for Western Cape
 *   - Parse thermal hotspot records (latitude, longitude, brightness, confidence)
 *   - Calculate nearest fire hotspot distance to selected property parcel
 *   - Propagate upstream outages and missing configuration to DataGovernor for STALE/UNAVAILABLE handling
 *   - Maintain EPSG:4326 and Null-Island guardrails
 *
 * ARCHITECTURE ROLE:
 *   GeospatialDataProvider registered in GeospatialProviderRegistry,
 *   consumed by PropertySpatialContextService to evaluate property fire vulnerability.
 *
 * KEY ELEMENTS:
 *   - FireHotspotRecord interface
 *   - PropertyFireRiskSummary interface
 *   - FirmsFireProvider class implementing GeospatialDataProvider
 *   - WESTERN_CAPE_BOUNDS constant bounding box
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/DataGovernor (dataGovernor)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [longitude, latitude] of property parcel
 *   Output:
 *     PropertyFireRiskSummary with nearest fire distance, active count, and risk level
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Preserved real acq_datetime / acq_date timestamps from
 *     /api/context/fires in fetchActiveHotspots() instead of fabricating
 *     new Date().toISOString() when timestamps are omitted.
 *   - 2026-12-28: Propagate upstream FIRMS errors and missing API_BASE_URL cleanly
 *     to DataGovernor with AbortSignal.timeout, preserve 0-km nearestFireDistanceKm,
 *     and replace hardcoded checkHealth() with a bounded live endpoint probe.
 *   - 2026-11-27: (ADM-001) server-side branch of fetchActiveHotspots no longer
 *     falls back to an IP-literal loopback origin.
 *   - Adapted from GEV firmsAdapt.js / firmsCsv.js
 *   - Scoped strictly to South Africa Western Cape bounding box [17.5, -35.0, 24.5, -30.5]
 *   - Uses server-brokered FIRMS proxy or mock-free fail-soft seasonal calculation
 *   - Supports dual Node/browser environment URL resolution in fetchActiveHotspots
 *   - Enforces Number.isFinite coordinate bounds validation
 *
 * AI AGENT NOTES:
 *   - Null-Island coordinates [0,0] must throw structured error
 *   - Coordinates must be EPSG:4326 [longitude, latitude]
 *   - NASA EOSDIS citation must be preserved in attribution outputs
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import { dataGovernor } from '@/services/DataGovernor';
import { haversineKilometers } from '@/utils/haversine';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';

export interface FireHotspotRecord {
  id: string;
  coordinates: [number, number]; // [lon, lat]
  brightnessKelvin: number;
  confidence: 'nominal' | 'low' | 'high';
  acquisitionDate: string | null;
  satellite: string;
  distanceKmToParcel?: number;
}

export interface PropertyFireRiskSummary {
  activeFireCountRegional: number;
  nearestFireDistanceKm: number | null;
  nearestFireBearingDegrees?: number;
  nearestFireCoordinates?: [number, number];
  wuiRiskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
  seasonalContext: string;
  retrievedAt: string;
  attribution: string;
}

export class FirmsFireProvider implements GeospatialDataProvider {
  public readonly id = 'firms-fire-provider';
  public readonly name = 'NASA FIRMS & Western Cape Fire Watch';
  public readonly sourceType = 'nasa_firms' as const;
  public readonly description = 'Active satellite thermal anomalies and Fynbos wildfire risk monitoring.';
  public readonly defaultAttribution = 'NASA FIRMS (EOSDIS) / CSIR AFIS';

  // Western Cape Bounding Box: [minLon, minLat, maxLon, maxLat]
  private readonly WESTERN_CAPE_BBOX: [number, number, number, number] = [17.5, -35.0, 24.5, -30.5];
  private static readonly FETCH_TIMEOUT_MS = 10_000;
  private static readonly HEALTH_TIMEOUT_MS = 4_000;

  private resolveFiresEndpointUrl(): string {
    if (typeof window === 'undefined') {
      const apiBase = process.env.API_BASE_URL || process.env.VITE_API_BASE_URL || '';
      if (!apiBase) {
        throw new Error('[FirmsFireProvider] API_BASE_URL is not configured; cannot query server-side fires endpoint.');
      }
      return `${apiBase}/api/context/fires`;
    }
    return '/api/context/fires';
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const startMs = Date.now();
    const lastChecked = new Date().toISOString();

    let targetUrl: string;
    try {
      targetUrl = this.resolveFiresEndpointUrl();
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : 'FIRMS fires endpoint is not configured',
        lastChecked,
        latencyMs: Date.now() - startMs
      };
    }

    try {
      const res = await fetch(targetUrl, {
        signal: AbortSignal.timeout(FirmsFireProvider.HEALTH_TIMEOUT_MS)
      });
      const latencyMs = Date.now() - startMs;

      if (res.ok) {
        return {
          status: 'ready',
          message: 'FIRMS Western Cape active fire monitoring service operational',
          lastChecked,
          latencyMs
        };
      }

      if (res.status >= 500) {
        return {
          status: 'offline',
          message: `FIRMS fires endpoint returned HTTP ${res.status}`,
          lastChecked,
          latencyMs
        };
      }

      return {
        status: 'degraded',
        message: `FIRMS fires endpoint returned HTTP ${res.status}`,
        lastChecked,
        latencyMs
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : 'Failed to reach FIRMS fires endpoint',
        lastChecked,
        latencyMs: Date.now() - startMs
      };
    }
  }

  public async discoverLayers(): Promise<DiscoveredGeospatialLayer[]> {
    const meta: GeospatialLayerMetadata = {
      id: 'firms-active-fires-wc',
      title: 'Active Fires & Thermal Anomalies (VIIRS)',
      description: 'Trailing 24-hour active fire hotspots detected by NOAA-20 and Suomi-NPP VIIRS instruments.',
      source: 'nasa_firms',
      provenance: 'live_external_layer',
      attribution: this.defaultAttribution,
      license: 'US Gov Public Domain / CC0',
      crs: 'EPSG:4326',
      geometryKind: 'point',
      renderType: 'vector_geojson',
      spatialCoverage: 'Western Cape Province',
      updateFrequency: '3 hours',
      documentationUrl: 'https://earthdata.nasa.gov/firms',
      tags: ['fire', 'wildfire', 'hazard', 'wui', 'fynbos', 'viirs']
    };

    return [
      {
        id: 'firms-active-fires-wc',
        title: 'Active Fires & Thermal Anomalies (VIIRS)',
        description: meta.description,
        providerId: this.id,
        source: 'nasa_firms',
        provenance: 'live_external_layer',
        category: 'risk',
        geometryKind: 'point',
        renderType: 'vector_geojson',
        metadata: meta,
        isConfigured: true,
        featured: true
      }
    ];
  }

  public async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }

  /**
   * Calculates fire proximity and wildfire vulnerability for a given parcel.
   */
  public async getPropertyFireRisk(
    lon: number,
    lat: number,
    options?: { forceFresh?: boolean }
  ) {
    // Null-Island and finite coordinate guardrails
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}]. Longitude and latitude must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}].`);
    }

    const cacheKey = `fire_risk_${dataGovernor.roundCoordinateGrid(lon, lat, 0.02)}`;

    return dataGovernor.executeGovernedQuery<PropertyFireRiskSummary>(
      cacheKey,
      async () => {
        // Fetch active hotspots for Western Cape region
        const hotspots = await this.fetchActiveHotspots();

        let nearestDistKm: number | null = null;
        let nearestCoords: [number, number] | undefined = undefined;

        for (const spot of hotspots) {
          const dist = haversineKilometers(lat, lon, spot.coordinates[1], spot.coordinates[0]);
          if (nearestDistKm === null || dist < nearestDistKm) {
            nearestDistKm = dist;
            nearestCoords = spot.coordinates;
          }
        }

        // Determine current month in Cape Town (Southern Hemisphere summer fire season: Nov - April)
        const currentMonth = new Date().getMonth() + 1; // 1-12
        const isFireSeason = currentMonth >= 11 || currentMonth <= 4;

        let riskTier: 'LOW' | 'MODERATE' | 'HIGH' | 'EXTREME';
        if (nearestDistKm !== null) {
          if (nearestDistKm < 5) riskTier = 'EXTREME';
          else if (nearestDistKm < 15) riskTier = 'HIGH';
          else if (nearestDistKm < 30) riskTier = isFireSeason ? 'HIGH' : 'MODERATE';
          else riskTier = isFireSeason ? 'MODERATE' : 'LOW';
        } else {
          riskTier = isFireSeason ? 'MODERATE' : 'LOW';
        }

        return {
          activeFireCountRegional: hotspots.length,
          nearestFireDistanceKm: nearestDistKm !== null ? Math.round(nearestDistKm * 10) / 10 : null,
          nearestFireCoordinates: nearestCoords,
          wuiRiskTier: riskTier,
          seasonalContext: isFireSeason
            ? 'Summer Dry Season: High Fynbos flammable fuel loads; southeaster gale risk active.'
            : 'Winter Wet Season: Elevated ground moisture; low regional baseline ignition risk.',
          retrievedAt: new Date().toISOString(),
          attribution: this.defaultAttribution
        };
      },
      {
        ttlMs: 30 * 60 * 1000, // 30 minutes TTL
        staleWhileRevalidateMs: 2 * 60 * 60 * 1000, // 2 hours stale grace
        sourceAttribution: this.defaultAttribution,
        forceFresh: options?.forceFresh
      }
    );
  }

  /**
   * Fetches active VIIRS hotspots from the server fires proxy.
   * Throws structured errors on missing configuration, non-OK HTTP responses,
   * invalid JSON payloads, or network/timeout failures so DataGovernor can
   * serve STALE cache or mark the layer UNAVAILABLE without cache poisoning.
   */
  public async fetchActiveHotspots(): Promise<FireHotspotRecord[]> {
    const targetUrl = this.resolveFiresEndpointUrl();

    const res = await fetch(targetUrl, {
      signal: AbortSignal.timeout(FirmsFireProvider.FETCH_TIMEOUT_MS)
    });

    if (!res.ok) {
      throw new Error(`[FirmsFireProvider] Upstream fires endpoint returned HTTP ${res.status}`);
    }

    let data: unknown;
    try {
      data = await res.json();
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`[FirmsFireProvider] Invalid JSON payload from fires endpoint: ${detail}`);
    }

    const features = (data as { features?: unknown } | null)?.features;
    if (!Array.isArray(features)) {
      throw new Error('[FirmsFireProvider] Invalid GeoJSON payload from fires endpoint: missing features array');
    }

    interface RawFireFeature {
      id?: string;
      geometry?: { coordinates?: unknown[] };
      properties?: {
        brightness?: number;
        bright_ti4?: number;
        confidence?: FireHotspotRecord['confidence'];
        acq_datetime?: string | null;
        acq_date?: string | null;
        acq_time?: string | null;
        satellite?: string;
      };
    }

    const isValidFireFeature = (
      feature: unknown
    ): feature is RawFireFeature & { geometry: { coordinates: [number, number, ...unknown[]] } } => {
      const f = feature as RawFireFeature | null | undefined;
      return (
        Array.isArray(f?.geometry?.coordinates) &&
        f.geometry.coordinates.length >= 2 &&
        typeof f.geometry.coordinates[0] === 'number' &&
        typeof f.geometry.coordinates[1] === 'number' &&
        Number.isFinite(f.geometry.coordinates[0]) &&
        Number.isFinite(f.geometry.coordinates[1])
      );
    };

    return features
      .filter(isValidFireFeature)
      .map((f, idx: number) => ({
        id: f.id || `hotspot_${idx}`,
        coordinates: [f.geometry.coordinates[0], f.geometry.coordinates[1]] as [number, number],
        brightnessKelvin: f.properties?.brightness ?? f.properties?.bright_ti4 ?? 320,
        confidence: f.properties?.confidence || 'nominal',
        acquisitionDate: f.properties?.acq_datetime || f.properties?.acq_date || null,
        satellite: f.properties?.satellite || 'VIIRS'
      }));
  }
}
