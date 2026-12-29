/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OpenMeteoWeatherProvider.ts
 * PURPOSE:
 *   Live hyper-local weather and atmospheric observation provider for CapeWise.
 *   Supplies real-time temperature, wind velocity, precipitation rates, and
 *   flood-risk indicators for any Cape Town property parcel or viewport coordinate.
 *   Routed through Open-Meteo Commercial API (DATA-031) on the server and
 *   /api/context/weather in browser environments.
 *
 * RESPONSIBILITIES:
 *   - Fetch current atmospheric observations from Open-Meteo API
 *   - Apply Null-Island [0,0] guardrails and EPSG:4326 coordinate boundary validation
 *   - Route through DataGovernor with 5-minute cache TTL and spatial grid snapping
 *   - Provide WMO weather code translation to human-readable condition summaries
 *   - Supply mandatory legal attribution for in-app credit display
 *
 * ARCHITECTURE ROLE:
 *   GeospatialDataProvider implementation registered in GeospatialProviderRegistry,
 *   consumed by PropertySpatialContextService and MapPage environmental overlays.
 *
 * KEY ELEMENTS:
 *   - OpenMeteoWeatherObservation interface
 *   - OpenMeteoWeatherProvider class implementing GeospatialDataProvider
 *   - getObservation(lon, lat): Main parcel observation query
 *   - translateWmoCode(code): WMO weather code mapper
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/DataGovernor (dataGovernor, GovernedResponse)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [longitude, latitude] coordinates for selected ERF parcel
 *   Output:
 *     GovernedResponse<OpenMeteoWeatherObservation> with temperature, wind, and rain
 *
 * CHANGE NOTES:
 *   - Adapted from GEV regionalBrief.js and weatherEffectsMath.js
 *   - Stripped synthetic shader dependencies; focused on property risk analytics
 *   - Commercial Open-Meteo routing enforced via src/server/compliance/openMeteoConfig.ts (DATA-031)
 *   - Enforces Number.isFinite coordinate validation preventing NaN bypass
 *
 * AI AGENT NOTES:
 *   - Null-Island coordinates [0,0] must throw an Error immediately
 *   - Attribution link to Open-Meteo.com is legally mandatory per terms
 *   - Longitude conforms to [-180, 180] and Latitude to [-90, 90]
 * ============================================================
 */

import type {
  GeospatialDataProvider,
  DiscoveredGeospatialLayer,
  GeospatialLayerMetadata,
  ProviderHealthStatus
} from '@/types/geospatialProvider';
import { dataGovernor } from '@/services/DataGovernor';
import { resolveApiUrl } from '@/utils/apiConfig';
import {
  OPEN_METEO_COMMERCIAL_LICENCE_LABEL,
  OPEN_METEO_COMMERCIAL_WEATHER_ATTRIBUTION,
  buildOpenMeteoWeatherUrl,
} from '@/server/compliance/openMeteoConfig';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';

export interface OpenMeteoWeatherObservation {
  temperatureC: number;
  apparentTemperatureC: number;
  relativeHumidityPercent: number;
  precipitationMm: number;
  windSpeedKmh: number;
  windDirectionDegrees: number;
  windGustsKmh: number;
  weatherCode: number;
  conditionDescription: string;
  isDay: boolean;
  timestamp: string;
  stationCoordinates: [number, number]; // [lon, lat]
}

export class OpenMeteoWeatherProvider implements GeospatialDataProvider {
  public readonly id = 'open-meteo-weather-provider';
  public readonly name = 'Open-Meteo Weather Intelligence';
  public readonly sourceType = 'open_meteo' as const;
  public readonly description = 'Real-time hyper-local atmospheric conditions and flood-risk precipitation indicators.';
  public readonly defaultAttribution = OPEN_METEO_COMMERCIAL_WEATHER_ATTRIBUTION;

  private resolveWeatherRequestUrl(lat: number, lon: number, currentFields: string): { ok: true; url: string } | { ok: false; message: string } {
    if (typeof window !== 'undefined') {
      const proxyPath = `/api/context/weather?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}`;
      return { ok: true, url: resolveApiUrl(proxyPath) };
    }
    const resolved = buildOpenMeteoWeatherUrl({
      lat,
      lon,
      current: currentFields,
      timezone: 'Africa/Johannesburg',
    });
    if ('reason' in resolved) {
      return { ok: false, message: resolved.message };
    }
    return { ok: true, url: resolved.url };
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      // Probe with Cape Town City Bowl coordinates [18.4241, -33.9249]
      const target = this.resolveWeatherRequestUrl(-33.9249, 18.4241, 'temperature_2m');
      if ('message' in target) {
        return {
          status: 'offline',
          message: target.message,
          lastChecked: new Date().toISOString(),
          latencyMs: Date.now() - start
        };
      }
      const response = await fetch(target.url);
      if (!response.ok) {
        return {
          status: 'degraded',
          message: `Open-Meteo returned HTTP ${response.status}`,
          lastChecked: new Date().toISOString(),
          latencyMs: Date.now() - start
        };
      }
      return {
        status: 'ready',
        message: 'Open-Meteo API is responsive and healthy',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - start
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: (err as Error)?.message || 'Network failure reaching Open-Meteo API',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - start
      };
    }
  }

  public async discoverLayers(): Promise<DiscoveredGeospatialLayer[]> {
    const meta: GeospatialLayerMetadata = {
      id: 'open-meteo-current-weather',
      title: 'Current Weather & Precipitation',
      description: 'Real-time ambient temperature, precipitation, and wind vectors for Cape Town.',
      source: 'open_meteo',
      provenance: 'live_external_layer',
      attribution: this.defaultAttribution,
      license: OPEN_METEO_COMMERCIAL_LICENCE_LABEL,
      crs: 'EPSG:4326',
      geometryKind: 'point',
      renderType: 'vector_geojson',
      spatialCoverage: 'City of Cape Town & Western Cape',
      updateFrequency: '15 minutes',
      documentationUrl: 'https://open-meteo.com/en/docs',
      tags: ['weather', 'temperature', 'precipitation', 'flood-risk', 'wind']
    };

    return [
      {
        id: 'open-meteo-current-weather',
        title: 'Current Weather & Precipitation',
        description: meta.description,
        providerId: this.id,
        source: 'open_meteo',
        provenance: 'live_external_layer',
        category: 'environment',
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
   * Retrieves live or cached atmospheric observations for a given WGS84 coordinate.
   */
  public async getObservation(lon: number, lat: number) {
    // Null-Island and spatial boundary guardrails
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}]. Longitude and latitude must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}]. Longitude must be in [-180, 180], Latitude in [-90, 90].`);
    }

    const gridKey = `weather_${dataGovernor.roundCoordinateGrid(lon, lat, 0.01)}`;

    return dataGovernor.executeGovernedQuery<OpenMeteoWeatherObservation>(
      gridKey,
      async () => {
        const target = this.resolveWeatherRequestUrl(
          lat,
          lon,
          'temperature_2m,relative_humidity_2m,apparent_temperature,is_day,precipitation,weather_code,wind_speed_10m,wind_direction_10m,wind_gusts_10m',
        );
        if ('message' in target) {
          throw new Error(target.message);
        }

        const res = await fetch(target.url);
        if (!res.ok) {
          throw new Error(`Open-Meteo HTTP ${res.status}: ${res.statusText}`);
        }

        const json = await res.json();
        const current = json.current;
        if (!current) {
          throw new Error('Invalid Open-Meteo response: missing current observation block');
        }

        const weatherCode = current.weather_code ?? 0;

        return {
          temperatureC: current.temperature_2m ?? 0,
          apparentTemperatureC: current.apparent_temperature ?? current.temperature_2m ?? 0,
          relativeHumidityPercent: current.relative_humidity_2m ?? 0,
          precipitationMm: current.precipitation ?? 0,
          windSpeedKmh: current.wind_speed_10m ?? 0,
          windDirectionDegrees: current.wind_direction_10m ?? 0,
          windGustsKmh: current.wind_gusts_10m ?? 0,
          weatherCode,
          conditionDescription: this.translateWmoCode(weatherCode),
          isDay: Boolean(current.is_day),
          timestamp: current.time ?? new Date().toISOString(),
          stationCoordinates: [lon, lat]
        };
      },
      {
        ttlMs: 5 * 60 * 1000, // 5 minutes fresh
        staleWhileRevalidateMs: 30 * 60 * 1000, // 30 minutes stale grace
        sourceAttribution: this.defaultAttribution
      }
    );
  }

  public translateWmoCode(code: number): string {
    switch (code) {
      case 0: return 'Clear sky';
      case 1: return 'Mainly clear';
      case 2: return 'Partly cloudy';
      case 3: return 'Overcast';
      case 45: return 'Fog';
      case 48: return 'Depositing rime fog';
      case 51: return 'Light drizzle';
      case 53: return 'Moderate drizzle';
      case 55: return 'Dense drizzle';
      case 61: return 'Slight rain';
      case 63: return 'Moderate rain';
      case 65: return 'Heavy rain';
      case 71: return 'Slight snow';
      case 77: return 'Snow grains';
      case 80: return 'Slight rain showers';
      case 81: return 'Moderate rain showers';
      case 82: return 'Violent rain showers';
      case 95: return 'Thunderstorm';
      case 96: return 'Thunderstorm with slight hail';
      case 99: return 'Thunderstorm with heavy hail';
      default: return 'Variable conditions';
    }
  }
}
