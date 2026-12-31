/**
 * ============================================================
 * FILE: src/services/geospatialProviders/NearestFireStationProvider.ts
 * PURPOSE:
 *   GeospatialProviderRegistry adapter for City of Cape Town Fire Station
 *   proximity lookups (ODP_SPLIT_5/7) with esapqa <-> citymaps failover.
 *
 * RESPONSIBILITIES:
 *   - Implement GeospatialDataProvider contract for CoCT Fire Stations
 *   - Expose getNearestFireStation(lon, lat, deps?) for PropertySpatialContextService
 *   - Remain free of server-only binary/geotiff imports
 *
 * ARCHITECTURE ROLE:
 *   Registered in GeospatialProviderRegistry on server and MCP runtimes via
 *   registerServerGeospatialProviders() so every dossier caller receives fire
 *   station proximity without manual enrichment hooks.
 * ============================================================
 */

import type {
  DiscoveredGeospatialLayer,
  GeospatialDataProvider,
  GeospatialLayerMetadata,
  ProviderHealthStatus,
} from '@/types/geospatialProvider';
import { COCT_ODP_LAYERS } from '@/registry/gisEndpoints';
import {
  findNearestFireStation,
  type NearestFireStationSummary,
} from '@/services/infrastructure/nearestFireStationService';
import {
  filterDiscoveredLayers,
  findDiscoveredLayerMetadata,
} from './providerLayerHelpers';

export const NEAREST_FIRE_STATION_PROVIDER_ID = 'coct-fire-station-provider';

export interface NearestFireStationDeps {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  attemptTimeoutMs?: number;
  signal?: AbortSignal;
}

export class NearestFireStationProvider implements GeospatialDataProvider {
  public readonly id = NEAREST_FIRE_STATION_PROVIDER_ID;
  public readonly name = 'City of Cape Town Fire Stations';
  public readonly sourceType = 'cct_arcgis_hub' as const;
  public readonly description =
    'City of Cape Town Open Data Portal municipal fire station network (ODP_SPLIT_5/7) with esapqa <-> citymaps failover.';
  public readonly defaultAttribution = 'City of Cape Town Open Data Portal (OGL-CCT)';

  private readonly defaultDeps: NearestFireStationDeps;

  constructor(defaultDeps: NearestFireStationDeps = {}) {
    this.defaultDeps = defaultDeps;
  }

  public async getNearestFireStation(
    lon: number,
    lat: number,
    deps?: NearestFireStationDeps,
  ): Promise<NearestFireStationSummary> {
    return findNearestFireStation([lon, lat], {
      ...this.defaultDeps,
      ...deps,
    });
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const start = Date.now();
    try {
      const sample = await this.getNearestFireStation(18.4241, -33.9249);
      const latencyMs = Date.now() - start;
      if (sample.status === 'available') {
        return {
          status: 'ready',
          message: `CoCT Fire Stations ready (nearest CBD probe: ${sample.name ?? 'station'})`,
          lastChecked: new Date().toISOString(),
          latencyMs,
        };
      }
      return {
        status: 'degraded',
        message: `CoCT Fire Stations unavailable (${sample.unavailableReason ?? 'unknown'})`,
        lastChecked: new Date().toISOString(),
        latencyMs,
      };
    } catch (err: unknown) {
      return {
        status: 'offline',
        message: err instanceof Error ? err.message : 'CoCT Fire Stations health probe failed',
        lastChecked: new Date().toISOString(),
        latencyMs: Date.now() - start,
      };
    }
  }

  public async discoverLayers(
    query?: string,
    category?: string,
  ): Promise<DiscoveredGeospatialLayer[]> {
    const layers: DiscoveredGeospatialLayer[] = [
      {
        id: 'coct-fire-stations-proximity',
        title: 'CoCT Municipal Fire Stations (ODP_SPLIT_5/7)',
        description:
          'Authoritative City of Cape Town fire station locations used for geodesic emergency response proximity.',
        providerId: this.id,
        source: this.sourceType,
        provenance: 'live_external_layer',
        category: 'Emergency & Safety',
        geometryKind: 'point',
        renderType: 'vector_geojson',
        serviceUrl: COCT_ODP_LAYERS.fireStations.url,
        isConfigured: true,
        metadata: {
          id: 'coct-fire-stations-proximity',
          title: 'CoCT Municipal Fire Stations (ODP_SPLIT_5/7)',
          description:
            'Authoritative City of Cape Town fire station locations used for geodesic emergency response proximity.',
          source: this.sourceType,
          provenance: 'live_external_layer',
          attribution: this.defaultAttribution,
          license: 'OGL-CCT Open Government Licence',
          crs: 'EPSG:4326',
          geometryKind: 'point',
          renderType: 'vector_geojson',
          spatialCoverage: 'City of Cape Town',
          tags: ['fire', 'emergency', 'infrastructure', 'coct'],
        },
      },
    ];
    return filterDiscoveredLayers(layers, query, category);
  }

  public async getLayerMetadata(layerId: string): Promise<GeospatialLayerMetadata | null> {
    return findDiscoveredLayerMetadata(this, layerId);
  }
}
