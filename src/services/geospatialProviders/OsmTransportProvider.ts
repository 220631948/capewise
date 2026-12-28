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
import { dataGovernor, type GovernedResponse } from '@/services/DataGovernor';
import { haversineMeters } from '@/utils/haversine';
import { findDiscoveredLayerMetadata } from './providerLayerHelpers';
import {
  assertValidLngLat,
  NULL_ISLAND_EPSILON_1E3,
} from '@/utils/coordinateGuards';
import {
  envelopeFromGovernedResponse,
  fetchWithOsintTimeout,
  OsintUpstreamError,
  probeUpstreamHealth,
  type OsintReliabilityEnvelope,
  type OsintStatus,
} from '@/lib/osint/reliabilityEnvelope';
import { classifyOsmElement } from '@/lib/osint/poiTaxonomy';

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
  status: OsintStatus;
  retrievedAt: string;
  attribution: string;
}

export type GovernedTransitSummaryResponse = GovernedResponse<PropertyTransitSummary> & {
  reliability: OsintReliabilityEnvelope<PropertyTransitSummary>;
};

export function classifyTransitOsmTags(
  tags?: Record<string, string | undefined>
): 'bus_stop' | 'train_station' | 'taxi_rank' | null {
  const kind = classifyOsmElement(tags).transitKind;
  if (kind === 'bus_stop' || kind === 'train_station' || kind === 'taxi_rank') {
    return kind;
  }
  return null;
}

export class OsmTransportProvider implements GeospatialDataProvider {
  public readonly id = 'osm-transport-provider';
  public readonly name = 'OpenStreetMap Transit & Walkability';
  public readonly sourceType = 'osm_overpass' as const;
  public readonly description = 'Multi-mirror Overpass transit stop, road infrastructure, and pedestrian accessibility analysis.';
  public readonly defaultAttribution = '© OpenStreetMap contributors (ODbL 1.0)';

  private readonly OVERPASS_MIRRORS = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter'
  ];

  private readonly fetchImpl?: typeof fetch;

  public constructor(options?: { fetchImpl?: typeof fetch }) {
    this.fetchImpl = options?.fetchImpl;
  }

  public async checkHealth(): Promise<ProviderHealthStatus> {
    const statusEndpoints = this.OVERPASS_MIRRORS.map((mirror) =>
      mirror.replace(/\/api\/interpreter$/, '/api/status')
    );

    return probeUpstreamHealth(statusEndpoints, {
      providerId: this.id,
      providerName: 'Overpass transit query service',
      timeoutMs: 5000,
      fetchImpl: this.fetchImpl,
      probeAll: true,
      headers: {
        Accept: 'text/plain, application/json;q=0.9',
        'User-Agent': 'CapeWise-GIS/2.0',
      },
      okMessage: 'Overpass transit query service operational with rotated mirrors',
    });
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
  public async getPropertyTransitSummary(
    lon: number,
    lat: number,
    radiusMeters: number = 800,
    options?: { forceFresh?: boolean; fetchImpl?: typeof fetch; timeoutMs?: number }
  ): Promise<GovernedTransitSummaryResponse> {
    assertValidLngLat([lon, lat], {
      tolerance: NULL_ISLAND_EPSILON_1E3,
      messages: {
        nonFinite: (x, y) =>
          `SpatialBoundaryFailure: Invalid coordinates [${x}, ${y}]. Longitude and latitude must be finite numbers.`,
        outOfBounds: (x, y) => `SpatialBoundaryFailure: Invalid coordinates [${x}, ${y}].`,
        nullIsland: () =>
          'SpatialThresholdFailure: Null-Island coordinates [0,0] strictly rejected.',
      },
    });

    const cacheKey = `transit_${dataGovernor.roundCoordinateGrid(lon, lat, 0.005)}_${radiusMeters}`;

    const governed = await dataGovernor.executeGovernedQuery<PropertyTransitSummary>(
      cacheKey,
      async () => {
        const amenities = await this.queryNearbyTransitNodes(
          lon,
          lat,
          radiusMeters,
          options?.fetchImpl ?? this.fetchImpl,
          options?.timeoutMs
        );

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
          status: amenities.length > 0 ? 'ok' : 'empty',
          retrievedAt: new Date().toISOString(),
          attribution: this.defaultAttribution
        };
      },
      {
        ttlMs: 15 * 60 * 1000, // 15 minutes TTL
        staleWhileRevalidateMs: 2 * 60 * 60 * 1000,
        sourceAttribution: this.defaultAttribution,
        forceFresh: options?.forceFresh,
      }
    );

    const reliability = envelopeFromGovernedResponse(governed, {
      providerId: this.id,
      source: this.name,
      sourceUrl: this.OVERPASS_MIRRORS[0],
      attribution: this.defaultAttribution,
      license: 'ODbL 1.0',
      isEmpty: (data) => data.amenities.length === 0,
    });

    return {
      ...governed,
      reliability,
    };
  }

  private async queryNearbyTransitNodes(
    lon: number,
    lat: number,
    radiusMeters: number,
    fetchImpl?: typeof fetch,
    timeoutMs: number = 6000
  ): Promise<TransitAmenityRecord[]> {
    const qlQuery = `
      [out:json][timeout:20];
      (
        node["highway"="bus_stop"](around:${radiusMeters},${lat},${lon});
        node["railway"="station"](around:${radiusMeters},${lat},${lon});
        node["railway"="halt"](around:${radiusMeters},${lat},${lon});
        node["amenity"="bus_station"](around:${radiusMeters},${lat},${lon});
        node["amenity"="taxi"](around:${radiusMeters},${lat},${lon});
        node["public_transport"="platform"](around:${radiusMeters},${lat},${lon});
        node["public_transport"="stop_position"](around:${radiusMeters},${lat},${lon});
        node["public_transport"="station"](around:${radiusMeters},${lat},${lon});
      );
      out body 40;
    `.trim();

    let lastError: OsintUpstreamError | null = null;
    const errors: string[] = [];

    for (const mirror of this.OVERPASS_MIRRORS) {
      try {
        const res = await fetchWithOsintTimeout(
          mirror,
          {
            method: 'POST',
            headers: {
              'Content-Type': 'application/x-www-form-urlencoded',
              'User-Agent': 'CapeWise-GIS/2.0'
            },
            body: `data=${encodeURIComponent(qlQuery)}`,
          },
          {
            timeoutMs,
            fetchImpl,
            providerId: this.id,
            endpoint: mirror,
            throwOnHttpError: true,
          }
        );

        const data = (await res.json()) as {
          elements?: Array<{
            id: string | number;
            lon?: number;
            lat?: number;
            tags?: Record<string, string | undefined>;
          }>;
        };
        if (!Array.isArray(data.elements)) {
          errors.push(`${mirror}: malformed Overpass response`);
          lastError = new OsintUpstreamError('Overpass mirror returned malformed elements payload', {
            code: 'OSINT_MALFORMED_RESPONSE',
            providerId: this.id,
            endpoint: mirror,
          });
          continue;
        }

        const transitRecords: TransitAmenityRecord[] = [];
        for (const el of data.elements) {
          if (typeof el.lon !== 'number' || typeof el.lat !== 'number') continue;
          if (!Number.isFinite(el.lon) || !Number.isFinite(el.lat)) continue;

          const classification = classifyOsmElement(el.tags);
          if (!classification.transitKind) {
            // Exclude non-transit POIs (schools, clinics, supermarkets, parks, etc.)
            continue;
          }

          const dist = Math.round(haversineMeters(lat, lon, el.lat, el.lon));
          const name = el.tags?.name || classification.defaultName;

          transitRecords.push({
            id: `osm_${el.id}`,
            name,
            type: classification.transitKind,
            coordinates: [el.lon, el.lat] as [number, number],
            distanceMeters: dist
          });
        }

        return transitRecords;
      } catch (err: unknown) {
        if (err instanceof OsintUpstreamError) {
          lastError = err;
          errors.push(
            err.statusCode
              ? `${mirror}: HTTP ${err.statusCode}`
              : `${mirror}: ${err.message}`
          );
        } else {
          const detail = err instanceof Error ? err.message : String(err);
          errors.push(`${mirror}: ${detail}`);
          lastError = new OsintUpstreamError(
            `Overpass mirror ${mirror} failed: ${detail}`,
            {
              code: 'OSINT_OVERPASS_ERROR',
              providerId: this.id,
              endpoint: mirror,
              cause: err,
            }
          );
        }
      }
    }

    throw new OsintUpstreamError(
      `Overpass transit query failed across all mirrors (${errors.join('; ')})`,
      {
        code: lastError?.code ?? 'OSINT_OVERPASS_UNAVAILABLE',
        statusCode: lastError?.statusCode,
        providerId: this.id,
        endpoint: lastError?.endpoint,
        cause: lastError ?? undefined,
      }
    );
  }
}
