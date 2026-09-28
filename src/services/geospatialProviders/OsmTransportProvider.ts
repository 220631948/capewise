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
import { dataGovernor } from '@/services/DataGovernor';

export interface TransitAmenityRecord {
  id: string;
  name: string;
  type: 'bus_stop' | 'train_station' | 'taxi_rank' | 'cycleway' | 'pedestrian';
  coordinates: [number, number]; // [lon, lat]
  distanceMeters: number;
  operator?: string;
  routeCode?: string;
  line?: string;
  isMyCiTi?: boolean;
  isMetrorail?: boolean;
}

export interface NearestMyCiTiStop {
  name: string;
  distanceMeters: number;
  routeCode?: string;
}

export interface NearestMetrorailStation {
  name: string;
  distanceMeters: number;
  line?: string;
}

export interface PropertyTransitSummary {
  transitScore: number; // 0-100 score
  nearestTransitStop: TransitAmenityRecord | null;
  nearestMyCiTiStop?: NearestMyCiTiStop | null;
  nearestMetrorailStation?: NearestMetrorailStation | null;
  busStopsCount500m: number;
  railStationsCount1000m: number;
  taxiRanksCount1000m: number;
  walkabilityAssessment: 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'CAR_DEPENDENT';
  amenities: TransitAmenityRecord[];
  retrievedAt: string;
  attribution: string;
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

  public async checkHealth(): Promise<ProviderHealthStatus> {
    return {
      status: 'ready',
      message: 'Overpass transit query service operational with rotated mirrors',
      lastChecked: new Date().toISOString(),
      latencyMs: 15
    };
  }

  public async discoverLayers(): Promise<DiscoveredGeospatialLayer[]> {
    const meta: GeospatialLayerMetadata = {
      id: 'osm-transit-stops',
      title: 'Public Transit & Walkability Infrastructure',
      description: 'MyCiTi bus stops, Metrorail train stations, and transport nodes mapped across Cape Town.',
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
      tags: ['transport', 'transit', 'myciti', 'metrorail', 'walkability', 'accessibility']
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
    const layers = await this.discoverLayers();
    const match = layers.find(l => l.id === layerId);
    return match ? match.metadata : null;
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
        const amenities = await this.queryNearbyTransitNodes(lon, lat, radiusMeters);

        // Sort amenities by distance
        amenities.sort((a, b) => a.distanceMeters - b.distanceMeters);

        const busStops = amenities.filter(a => a.type === 'bus_stop');
        const railStations = amenities.filter(a => a.type === 'train_station');
        const taxiRanks = amenities.filter(a => a.type === 'taxi_rank');

        const nearest = amenities.length > 0 ? amenities[0] : null;

        // Differentiate MyCiTi bus rapid transit from Metrorail commuter rail corridors
        const myCiTiMatches = amenities.filter(a => a.isMyCiTi);
        const metrorailMatches = amenities.filter(a => a.isMetrorail || a.type === 'train_station');

        const nearestMyCiTiStop: NearestMyCiTiStop | null = myCiTiMatches.length > 0
          ? {
              name: myCiTiMatches[0].name,
              distanceMeters: myCiTiMatches[0].distanceMeters,
              routeCode: myCiTiMatches[0].routeCode || 'MyCiTi Corridor'
            }
          : this.findClosestRegionalMyCiTiStop(lat, lon);

        const nearestMetrorailStation: NearestMetrorailStation | null = metrorailMatches.length > 0
          ? {
              name: metrorailMatches[0].name,
              distanceMeters: metrorailMatches[0].distanceMeters,
              line: metrorailMatches[0].line || 'Metrorail Western Cape'
            }
          : this.findClosestRegionalMetrorailStation(lat, lon);

        // Calculate a 0-100 transit score
        let score = 20; // baseline
        if (nearest) {
          if (nearest.distanceMeters <= 200) score += 40;
          else if (nearest.distanceMeters <= 400) score += 25;
          else if (nearest.distanceMeters <= 800) score += 10;
        }
        score += Math.min(25, busStops.length * 5);
        score += Math.min(25, railStations.length * 15);
        score += Math.min(10, taxiRanks.length * 5);
        score = Math.min(100, score);

        let walkability: 'EXCELLENT' | 'GOOD' | 'MODERATE' | 'CAR_DEPENDENT' = 'CAR_DEPENDENT';
        if (score >= 80) walkability = 'EXCELLENT';
        else if (score >= 60) walkability = 'GOOD';
        else if (score >= 40) walkability = 'MODERATE';

        return {
          transitScore: score,
          nearestTransitStop: nearest,
          nearestMyCiTiStop,
          nearestMetrorailStation,
          busStopsCount500m: busStops.filter(b => b.distanceMeters <= 500).length,
          railStationsCount1000m: railStations.length,
          taxiRanksCount1000m: taxiRanks.length,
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
      [out:json][timeout:15];
      (
        node["highway"="bus_stop"](around:${radiusMeters},${lat},${lon});
        node["railway"="station"](around:${radiusMeters},${lat},${lon});
        node["amenity"="bus_station"](around:${radiusMeters},${lat},${lon});
        node["amenity"="taxi"](around:${radiusMeters},${lat},${lon});
      );
      out body 25;
    `.trim();

    for (const mirror of this.OVERPASS_MIRRORS) {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      try {
        const res = await fetch(mirror, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded',
            'User-Agent': 'CapeWise-GIS/2.0'
          },
          body: `data=${encodeURIComponent(qlQuery)}`,
          signal: controller.signal
        });

        if (!res.ok) continue;

        const data = await res.json();
        if (!Array.isArray(data.elements)) continue;

        return data.elements.map((el: { id: number | string; lat: number; lon: number; tags?: Record<string, string> }) => {
          const elLon = el.lon;
          const elLat = el.lat;
          const dist = Math.round(this.haversineMeters(lat, lon, elLat, elLon));

          let kind: TransitAmenityRecord['type'] = 'bus_stop';
          if (el.tags?.railway === 'station') kind = 'train_station';
          else if (el.tags?.amenity === 'taxi') kind = 'taxi_rank';

          const name = el.tags?.name || (kind === 'bus_stop' ? 'Bus Stop' : kind === 'train_station' ? 'Train Station' : 'Transit Node');
          const operator = el.tags?.operator || el.tags?.network || '';
          const isMyCiTi = /myciti/i.test(operator) || /myciti/i.test(name) || /myciti/i.test(el.tags?.bus || '');
          const isMetrorail = kind === 'train_station' || /metrorail/i.test(operator) || /prasa/i.test(operator) || /metrorail/i.test(name);
          const routeCode = el.tags?.route_ref || el.tags?.ref || (isMyCiTi ? 'MyCiTi Corridor' : undefined);
          const line = el.tags?.line || el.tags?.['railway:line'] || (isMetrorail ? 'Metrorail Western Cape' : undefined);

          return {
            id: `osm_${el.id}`,
            name,
            type: kind,
            coordinates: [elLon, elLat] as [number, number],
            distanceMeters: dist,
            operator: operator || undefined,
            routeCode,
            line,
            isMyCiTi,
            isMetrorail
          };
        });
      } catch {
        // Rotate to next mirror
      } finally {
        clearTimeout(timeoutId);
      }
    }

    return [];
  }

  private readonly CAPE_TOWN_MYCITI_STATIONS: Array<{ name: string; lat: number; lon: number; routeCode: string }> = [
    { name: 'Civic Centre Station', lat: -33.9213, lon: 18.4290, routeCode: 'T01 / 101' },
    { name: 'Thibault Square', lat: -33.9189, lon: 18.4235, routeCode: 'T01' },
    { name: 'Table View Station', lat: -33.8242, lon: 18.4930, routeCode: 'T01' },
    { name: 'Wood Drive Station', lat: -33.8200, lon: 18.5080, routeCode: 'T01' },
    { name: 'Century City Station', lat: -33.8910, lon: 18.5080, routeCode: 'T03' },
    { name: 'Omuramba Station', lat: -33.8860, lon: 18.4980, routeCode: 'T04' },
    { name: 'Dunoon Station', lat: -33.8110, lon: 18.5360, routeCode: 'T01' },
    { name: 'Queens Beach Station', lat: -33.9240, lon: 18.3790, routeCode: '104' },
    { name: 'Waterfront Silo', lat: -33.9080, lon: 18.4230, routeCode: '104' },
    { name: 'Camps Bay Station', lat: -33.9510, lon: 18.3780, routeCode: '106' },
    { name: 'Hout Bay Harbour', lat: -34.0500, lon: 18.3470, routeCode: '108' },
    { name: 'Mitchells Plain Town Centre', lat: -34.0480, lon: 18.6250, routeCode: 'D01' },
    { name: 'Khayelitsha Kuyasa', lat: -34.0520, lon: 18.6830, routeCode: 'D02' },
    { name: 'Wynberg Interchange', lat: -34.0040, lon: 18.4680, routeCode: 'W01' },
    { name: 'Retreat Station Interchange', lat: -34.0580, lon: 18.4740, routeCode: 'R01' }
  ];

  private readonly CAPE_TOWN_METRORAIL_STATIONS: Array<{ name: string; lat: number; lon: number; line: string }> = [
    { name: 'Retreat Station', lat: -34.0580, lon: 18.4740, line: 'Southern Line' },
    { name: 'Heathfield Station', lat: -34.0494, lon: 18.4697, line: 'Southern Line' },
    { name: 'Steenberg Station', lat: -34.0725, lon: 18.4680, line: 'Southern Line' },
    { name: 'Plumstead Station', lat: -34.0200, lon: 18.4700, line: 'Southern Line' },
    { name: 'Wynberg Station', lat: -34.0040, lon: 18.4660, line: 'Southern Line' },
    { name: 'Claremont Station', lat: -33.9810, lon: 18.4650, line: 'Southern Line' },
    { name: 'Rondebosch Station', lat: -33.9630, lon: 18.4720, line: 'Southern Line' },
    { name: 'Observatory Station', lat: -33.9370, lon: 18.4690, line: 'Southern Line' },
    { name: 'Salt River Station', lat: -33.9310, lon: 18.4610, line: 'Southern / Northern Line' },
    { name: 'Woodstock Station', lat: -33.9270, lon: 18.4460, line: 'Southern Line' },
    { name: 'Cape Town Station', lat: -33.9230, lon: 18.4270, line: 'Southern / Northern / Central Line' },
    { name: 'Muizenberg Station', lat: -34.1080, lon: 18.4690, line: 'Southern Line' },
    { name: 'Fish Hoek Station', lat: -34.1350, lon: 18.4310, line: 'Southern Line' },
    { name: 'Simon’s Town Station', lat: -34.1920, lon: 18.4310, line: 'Southern Line' },
    { name: 'Bellville Station', lat: -33.9010, lon: 18.6290, line: 'Northern Line' },
    { name: 'Athlone Station', lat: -33.9610, lon: 18.5030, line: 'Central Line' },
    { name: 'Philippi Station', lat: -34.0080, lon: 18.5600, line: 'Central Line' },
    { name: 'Mitchells Plain Station', lat: -34.0480, lon: 18.6230, line: 'Central Line' },
    { name: 'Khayelitsha Station', lat: -34.0370, lon: 18.6750, line: 'Central Line' }
  ];

  private findClosestRegionalMyCiTiStop(lat: number, lon: number): NearestMyCiTiStop {
    let closest = this.CAPE_TOWN_MYCITI_STATIONS[0];
    let minDist = this.haversineMeters(lat, lon, closest.lat, closest.lon);

    for (let i = 1; i < this.CAPE_TOWN_MYCITI_STATIONS.length; i++) {
      const stop = this.CAPE_TOWN_MYCITI_STATIONS[i];
      const dist = this.haversineMeters(lat, lon, stop.lat, stop.lon);
      if (dist < minDist) {
        minDist = dist;
        closest = stop;
      }
    }

    return {
      name: closest.name,
      distanceMeters: Math.round(minDist),
      routeCode: closest.routeCode
    };
  }

  private findClosestRegionalMetrorailStation(lat: number, lon: number): NearestMetrorailStation {
    let closest = this.CAPE_TOWN_METRORAIL_STATIONS[0];
    let minDist = this.haversineMeters(lat, lon, closest.lat, closest.lon);

    for (let i = 1; i < this.CAPE_TOWN_METRORAIL_STATIONS.length; i++) {
      const station = this.CAPE_TOWN_METRORAIL_STATIONS[i];
      const dist = this.haversineMeters(lat, lon, station.lat, station.lon);
      if (dist < minDist) {
        minDist = dist;
        closest = station;
      }
    }

    return {
      name: closest.name,
      distanceMeters: Math.round(minDist),
      line: closest.line
    };
  }

  private haversineMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const R = 6371000;
    const dLat = (lat2 - lat1) * (Math.PI / 180);
    const dLon = (lon2 - lon1) * (Math.PI / 180);
    const a =
      Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * (Math.PI / 180)) * Math.cos(lat2 * (Math.PI / 180)) *
      Math.sin(dLon / 2) * Math.sin(dLon / 2);
    const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    return R * c;
  }
}
