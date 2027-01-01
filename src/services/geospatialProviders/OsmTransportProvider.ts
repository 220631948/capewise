/**
 * ============================================================
 * FILE: src/services/geospatialProviders/OsmTransportProvider.ts
 * PURPOSE:
 *   Transport accessibility and pedestrian amenity context provider for CapeWise.
 *   Discovers nearby MyCiTi bus stops, rail stations, minibus taxi ranks, and
 *   arterial road networks around selected Cape Town properties.
 *   Adapted from God's Eye View Overpass multi-mirror architecture (ODbL 1.0).
 *
 * RESPONSIBILITIES:
 *   - Execute bounded spatial queries using Overpass QL with mirror rotation
 *   - Parse transit stops (bus, train, subway, taxi) within 500m-1000m radius
 *   - Calculate nearest transit amenity distance and multimodal accessibility score
 *   - Enforce ODbL 1.0 attribution and EPSG:4326 coordinate invariants
 *   - Route through DataGovernor with 15-minute caching and fail-soft fallback
 *
 * ARCHITECTURE ROLE:
 *   GeospatialDataProvider registered in GeospatialProviderRegistry,
 *   consumed by PropertySpatialContextService to evaluate property transit connectivity.
 *
 * KEY ELEMENTS:
 *   - TransitAmenityRecord interface
 *   - PropertyTransitSummary interface
 *   - OsmTransportProvider class implementing GeospatialDataProvider
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (GeospatialDataProvider, DiscoveredGeospatialLayer, etc.)
 *   - @/services/DataGovernor (dataGovernor)
 *
 * DATA FLOW:
 *   Input:
 *     WGS84 [longitude, latitude] of property parcel, search radius (m)
 *   Output:
 *     PropertyTransitSummary with nearest transit, amenity counts, and walkability
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Route browser Overpass POST probes and queries through /api/proxy
 *     via resolveBrowserProxyUrl() and omit forbidden User-Agent headers in browser contexts.
 *   - Adapted from GEV traffic.js and overpassProxy.test.mjs mirror rotation
 *   - Scoped specifically to South African transit types (MyCiTi, Metrorail, minibus taxi)
 *   - Strictly enforces ODbL attribution
 *   - Enforces Number.isFinite coordinate bounds validation
 *   - 2026-09-10: Added 6000ms AbortController timeout to Overpass mirror fetch requests to prevent hanging on stalled connections.
 *
 * AI AGENT NOTES:
 *   - Null-Island coordinates [0,0] must throw structured error
 *   - Coordinates must be EPSG:4326 [longitude, latitude]
 *   - Mandatory attribution: "© OpenStreetMap contributors (ODbL 1.0)"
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
import { haversineMeters } from '@/utils/haversine';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';
import {
  checkOverpassHealth,
  queryOverpass,
} from '../overpass/overpassGateway';

export interface TransitAmenityRecord {
  id: string;
  name: string;
  type: 'bus_stop' | 'train_station' | 'taxi_rank' | 'cycleway' | 'pedestrian';
  coordinates: [number, number]; // [lon, lat]
  distanceMeters: number;
}

export interface PropertyTransitSummary {
  transitScore: number; // 0-100 score
  nearestTransitStop: TransitAmenityRecord | null;
  busStopsCount500m: number;
  railStationsCount1000m: number;
  taxiRanksCount1000m: number;
  walkabilityAssessment: 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'CAR_DEPENDENT';
  amenities: TransitAmenityRecord[];
  retrievedAt: string;
  attribution: string;
}

export function classifyTransitOsmTags(
  tags?: Record<string, string | undefined>
): 'bus_stop' | 'train_station' | 'taxi_rank' | null {
  if (!tags) return null;
  if (tags.railway === 'station' || tags.railway === 'halt') {
    return 'train_station';
  }
  if (tags.amenity === 'taxi') {
    return 'taxi_rank';
  }
  if (
    tags.highway === 'bus_stop' ||
    tags.amenity === 'bus_station' ||
    tags.public_transport === 'platform'
  ) {
    return 'bus_stop';
  }
  return null;
}

export class OsmTransportProvider implements GeospatialDataProvider {
  public readonly id = 'osm-transport-provider';
  public readonly name = 'OpenStreetMap Transit & Walkability';
  public readonly sourceType = 'osm_overpass' as const;
  public readonly description = 'Multi-mirror Overpass transit stop, road infrastructure, and pedestrian accessibility analysis.';
  public readonly defaultAttribution = '© OpenStreetMap contributors (ODbL 1.0)';

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const startMs = Date.now();
    const isBrowser = typeof window !== 'undefined';

    if (isBrowser) {
      const url = resolveApiUrl('/api/context/transit/health');
      try {
        const res = await fetch(url, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(4000),
        });
        const latencyMs = Date.now() - startMs;
        if (!res.ok) {
          return {
            status: 'offline',
            message: `Transit health endpoint returned HTTP ${res.status}`,
            lastChecked: new Date().toISOString(),
            latencyMs,
          };
        }
        const payload = (await res.json()) as Partial<ProviderHealthStatus>;
        return {
          status:
            payload.status === 'ready' || payload.status === 'degraded' || payload.status === 'offline'
              ? payload.status
              : 'offline',
          message: payload.message || 'Overpass transit gateway health checked',
          lastChecked: payload.lastChecked || new Date().toISOString(),
          latencyMs: typeof payload.latencyMs === 'number' ? payload.latencyMs : latencyMs,
        };
      } catch (err: unknown) {
        const detail = err instanceof Error ? err.message : String(err);
        return {
          status: 'offline',
          message: `Transit health endpoint unreachable (${detail})`,
          lastChecked: new Date().toISOString(),
          latencyMs: Date.now() - startMs,
        };
      }
    }

    const health = await checkOverpassHealth({ timeoutMs: 4000 });
    return {
      status: health.status,
      message: health.message,
      lastChecked: health.lastChecked,
      latencyMs: health.latencyMs,
    };
  }

  public async discoverLayers(): Promise<DiscoveredGeospatialLayer[]> {
    const meta: GeospatialLayerMetadata = {
      id: 'osm-transit-stops',
      title: 'Public Transit & Walkability Infrastructure',
      description: 'MyCiTi bus stops, Metrorail train stations, amenities (schools, clinics, shops, parks) mapped across Cape Town.',
      source: 'osm_overpass',
      provenance: 'live_external_layer',
      attribution: this.defaultAttribution,
      license: 'ODbL 1.0',
      crs: 'EPSG:4326',
      geometryKind: 'point',
      renderType: 'vector_geojson',
      spatialCoverage: 'City of Cape Town Metro',
      updateFrequency: 'Continuous',
      documentationUrl: 'https://wiki.openstreetmap.org/wiki/Tag:public_transport',
      tags: ['transport', 'transit', 'myciti', 'metrorail', 'walkability', 'accessibility', 'amenities', 'schools', 'healthcare', 'services']
    };

    return [
      {
        id: 'osm-transit-stops',
        title: 'Public Transit & Walkability Infrastructure',
        description: meta.description,
        providerId: this.id,
        source: 'osm_overpass',
        provenance: 'live_external_layer',
        category: 'transport',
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
   * Evaluates transit connectivity and walking accessibility for a selected property.
   */
  public async getPropertyTransitSummary(lon: number, lat: number, radiusMeters: number = 800) {
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}]. Longitude and latitude must be finite numbers.`);
    }
    if (Math.abs(lon) < 0.001 && Math.abs(lat) < 0.001) {
      throw new Error('SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.');
    }
    if (lon < -180 || lon > 180 || lat < -90 || lat > 90) {
      throw new Error(`SpatialBoundaryFailure: Invalid coordinates [${lon}, ${lat}].`);
    }

    const cacheKey = `transit_${dataGovernor.roundCoordinateGrid(lon, lat, 0.005)}_${radiusMeters}`;

    return dataGovernor.executeGovernedQuery<PropertyTransitSummary>(
      cacheKey,
      async () => {
        if (typeof window !== 'undefined') {
          const params = new URLSearchParams({
            lon: String(lon),
            lat: String(lat),
            radiusMeters: String(radiusMeters),
          });
          const res = await fetch(resolveApiUrl(`/api/context/transit?${params.toString()}`), {
            method: 'GET',
            headers: { Accept: 'application/json' },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok) {
            throw new Error(`Overpass transit query failed: HTTP ${res.status}`);
          }
          const summary = (await res.json()) as PropertyTransitSummary;
          return {
            ...summary,
            attribution: summary.attribution || this.defaultAttribution,
          };
        }

        const amenities = await this.queryNearbyTransitNodes(lon, lat, radiusMeters);

        // Sort amenities by distance
        amenities.sort((a, b) => a.distanceMeters - b.distanceMeters);

        // PERF OPTIMIZATION (⚡ Bolt): Single-pass accumulation of transit counts and distance thresholds.
        // Replaces 4 separate filter passes and intermediate array allocations with an O(N) loop and O(1) space.
        let busStopsCount = 0;
        let busStopsCount500m = 0;
        let railStationsCount = 0;
        let taxiRanksCount = 0;

        for (let i = 0; i < amenities.length; i++) {
          const amenity = amenities[i];
          if (amenity.type === 'bus_stop') {
            busStopsCount++;
            if (amenity.distanceMeters <= 500) {
              busStopsCount500m++;
            }
          } else if (amenity.type === 'train_station') {
            railStationsCount++;
          } else if (amenity.type === 'taxi_rank') {
            taxiRanksCount++;
          }
        }

        const nearest = amenities.length > 0 ? amenities[0] : null;

        // Calculate a 0-100 transit score
        let score = 20; // baseline
        if (nearest) {
          if (nearest.distanceMeters <= 200) score += 40;
          else if (nearest.distanceMeters <= 400) score += 25;
          else if (nearest.distanceMeters <= 800) score += 10;
        }
        score += Math.min(25, busStopsCount * 5);
        score += Math.min(25, railStationsCount * 15);
        score += Math.min(10, taxiRanksCount * 5);
        score = Math.min(100, score);

        let walkability: 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'CAR_DEPENDENT' = 'CAR_DEPENDENT';
        if (score >= 80) walkability = 'EXCELLENT';
        else if (score >= 60) walkability = 'GOOD';
        else if (score >= 40) walkability = 'MODERATE';

        return {
          transitScore: score,
          nearestTransitStop: nearest,
          busStopsCount500m,
          railStationsCount1000m: railStationsCount,
          taxiRanksCount1000m: taxiRanksCount,
          walkabilityAssessment: walkability,
          amenities: amenities.slice(0, 10), // return top 10 closest
          retrievedAt: new Date().toISOString(),
          attribution: this.defaultAttribution
        };
      },
      {
        ttlMs: 15 * 60 * 1000, // 15 minutes TTL
        staleWhileRevalidateMs: 2 * 60 * 60 * 1000,
        sourceAttribution: this.defaultAttribution
      }
    );
  }

  private async queryNearbyTransitNodes(lon: number, lat: number, radiusMeters: number): Promise<TransitAmenityRecord[]> {
    const qlQuery = `
      [out:json][timeout:20];
      (
        node["highway"="bus_stop"](around:${radiusMeters},${lat},${lon});
        node["railway"="station"](around:${radiusMeters},${lat},${lon});
        node["railway"="halt"](around:${radiusMeters},${lat},${lon});
        node["amenity"="bus_station"](around:${radiusMeters},${lat},${lon});
        node["amenity"="taxi"](around:${radiusMeters},${lat},${lon});
        node["public_transport"="platform"](around:${radiusMeters},${lat},${lon});
      );
      out body 40;
    `.trim();

    let gatewayResult;
    try {
      gatewayResult = await queryOverpass<{
        elements?: Array<{
          id?: number | string;
          lon?: number;
          lat?: number;
          tags?: Record<string, string | undefined>;
        }>;
      }>({
        query: qlQuery,
        timeoutMs: 6000,
      });
    } catch (err: unknown) {
      const detail = err instanceof Error ? err.message : String(err);
      throw new Error(`Overpass transit query failed (${detail})`);
    }

    const data = gatewayResult.data;
    if (!Array.isArray(data?.elements)) {
      throw new Error(
        `Overpass transit query failed (${gatewayResult.endpointUsed}: malformed Overpass response)`,
      );
    }

    const records: TransitAmenityRecord[] = [];
    for (const el of data.elements) {
      const kind = classifyTransitOsmTags(el?.tags);
      if (!kind) continue;

      const elLon = el.lon;
      const elLat = el.lat;
      if (!Number.isFinite(elLon) || !Number.isFinite(elLat)) continue;

      const dist = Math.round(haversineMeters(lat, lon, elLat as number, elLon as number));
      const defaultName =
        kind === 'bus_stop'
          ? 'Bus Stop'
          : kind === 'train_station'
            ? 'Train Station'
            : 'Taxi Rank';
      const name = el.tags?.name || defaultName;

      records.push({
        id: `osm_${el.id}`,
        name,
        type: kind,
        coordinates: [elLon as number, elLat as number] as [number, number],
        distanceMeters: dist,
      });
    }
    return records;
  }
}
