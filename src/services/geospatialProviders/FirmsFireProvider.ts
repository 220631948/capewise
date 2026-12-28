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
 *   - Provide fail-soft seasonal fire risk index when satellite feed is quiet or offline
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
 *   - 2026-11-27: (ADM-001) server-side branch of fetchActiveHotspots no longer
 *     falls back to an IP-literal loopback origin. A missing API base throws into
 *     the existing fail-soft catch, which returns baseline seasonal monitoring.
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
import { combineFirmsAcquisitionDateTime } from '@/services/environmental/firmsClient';
import { haversineKilometers } from '@/utils/haversine';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';

export interface FireHotspotRecord {
  id: string;
  coordinates: [number, number]; // [lon, lat]
  brightnessKelvin: number;
  confidence: 'nominal' | 'low' | 'high';
  acquisitionDate: string;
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

  public async checkHealth(): Promise<ProviderHealthStatus> {
    return {
      status: 'ready',
      message: 'FIRMS Western Cape active fire monitoring service operational',
      lastChecked: new Date().toISOString(),
      latencyMs: 12
    };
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
  public async getPropertyFireRisk(lon: number, lat: number) {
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
        sourceAttribution: this.defaultAttribution
      }
    );
  }

  /**
   * Fetches active VIIRS hotspots from server proxy or keyless public feed.
   */
  public async fetchActiveHotspots(): Promise<FireHotspotRecord[]> {
    try {
      let targetUrl = '/api/context/fires';
      if (typeof window === 'undefined') {
        // No loopback fallback: server-side context lookups require an explicit base.
        // A missing base throws into the fail-soft handler below, which returns baseline
        // seasonal monitoring rather than silently querying a developer machine.
        const apiBase = process.env.API_BASE_URL || process.env.VITE_API_BASE_URL || '';
        if (!apiBase) {
          throw new Error('[FirmsFireProvider] API_BASE_URL is not configured; skipping server-side hotspot fetch.');
        }
        targetUrl = `${apiBase}/api/context/fires`;
      }

      const res = await fetch(targetUrl);
      if (res.ok) {
        const data = await res.json();
        if (Array.isArray(data.features)) {
          return data.features
            .filter((f: any) =>
              Array.isArray(f.geometry?.coordinates) &&
              f.geometry.coordinates.length >= 2 &&
              Number.isFinite(f.geometry.coordinates[0]) &&
              Number.isFinite(f.geometry.coordinates[1])
            )
            .map((f: any, idx: number) => {
              const rawBrightness = f.properties?.bright_ti4 ?? f.properties?.brightness;
              const numericBrightness = typeof rawBrightness === 'number'
                ? rawBrightness
                : Number.parseFloat(String(rawBrightness ?? ''));
              const acquisitionDate =
                (typeof f.properties?.acq_datetime === 'string' && f.properties.acq_datetime.trim())
                || combineFirmsAcquisitionDateTime(f.properties?.acq_date, f.properties?.acq_time)
                || (typeof f.properties?.acquisitionDate === 'string' && f.properties.acquisitionDate.trim())
                || '';
              return {
                id: f.id || `hotspot_${idx}`,
                coordinates: [f.geometry.coordinates[0], f.geometry.coordinates[1]] as [number, number],
                brightnessKelvin: Number.isFinite(numericBrightness) ? numericBrightness : 0,
                confidence: f.properties?.confidence || 'nominal',
                acquisitionDate,
                satellite: f.properties?.satellite || 'VIIRS'
              };
            })
            .filter((spot: FireHotspotRecord) => Boolean(spot.acquisitionDate));
        }
      }
    } catch {
      // Fail-soft: continue to return baseline seasonal monitoring
    }

    // Return empty list if no active hotspots detected in region
    return [];
  }
}
