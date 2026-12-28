/**
 * ============================================================
 * FILE: src/services/planning/ServiceHotspotService.ts
 * PURPOSE:
 *   Anonymised urban service intelligence and maintenance hotspot
 *   clustering engine. Queries registered C3 service notification
 *   datasets via DatasetAdapterService and aggregates live points
 *   into 250m spatial grid cells while strictly protecting POPIA
 *   privacy. Returns empty / DATA_UNAVAILABLE results when no live
 *   C3 service dataset is connected — never hardcoded Retreat clusters.
 *
 * RESPONSIBILITIES:
 *   - Query DatasetAdapterService('coct_service_requests') for live C3 records
 *   - Aggregate live service requests into anonymised ~250m grid cells
 *   - Strictly prevent leakage of complainant identities or exact parcel points
 *   - Return structured DATA_UNAVAILABLE payloads when the live dataset is absent
 *
 * ARCHITECTURE ROLE:
 *   Urban intelligence service powering the Service Hotspots Studio in
 *   /app/planning, map hotspot overlays, and neighborhood quality indicators.
 *
 * KEY ELEMENTS:
 *   - aggregateHotspotsWithStatus(suburb, filterCategory, bbox, queryOptions)
 *   - aggregateHotspots(suburb, filterCategory, bbox, queryOptions)
 *   - getHotspotsGeoJSON(suburb, bbox, queryOptions)
 *
 * DEPENDENCIES:
 *   - @/types/planning (ServiceHotspotCluster, ServiceComplaintCategory, PlanningDataStatus)
 *   - ./DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Optional suburb filter, complaint category filter, bounding box, query options
 *   Output:
 *     Anonymised ServiceHotspotCluster[] or structured DATA_UNAVAILABLE response
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - 2026-12-28: Removed all 4 hardcoded Retreat / Cafda Village hotspot clusters
 *     and default 'Retreat / Cafda Village' suburb. Implemented genuine 250m grid
 *     aggregation over live DatasetAdapterService results and honest DATA_UNAVAILABLE
 *     degradation when C3 data is not connected.
 *
 * AI AGENT NOTES:
 *   - Never output raw citizen phone numbers, names, emails, or exact parcel centroids.
 *   - maintenancePriority values: 'Normal' | 'Elevated' | 'Urgent' | 'Emergency Priority'
 * ============================================================
 */

import {
  ServiceHotspotCluster,
  ServiceComplaintCategory,
  PlanningDataStatus,
} from '@/types/planning';
import {
  DatasetAdapterService,
  BoundingBox,
  DatasetQueryOptions,
  DatasetOriginTier,
} from './DatasetAdapterService';

export interface ServiceHotspotResult {
  dataStatus: PlanningDataStatus;
  originTier: DatasetOriginTier;
  clusters: ServiceHotspotCluster[];
  unavailableReason?: string;
}

const VALID_CATEGORIES: ReadonlySet<ServiceComplaintCategory> = new Set([
  'potholes_road_defect',
  'stormwater_flooding_drain',
  'illegal_dumping',
  'water_leak_pipe_burst',
  'sanitation_sewer_overflow',
  'street_light_outage',
  'vegetation_overgrowth',
  'traffic_signal_defect',
]);

// ~250m grid quantisation in degrees (POPIA privacy masking)
const GRID_STEP_DEG = 0.00225;

function snapToGridCentroid(coord: [number, number]): { centroid: [number, number]; cellId: string } {
  const gx = Math.floor(coord[0] / GRID_STEP_DEG);
  const gy = Math.floor(coord[1] / GRID_STEP_DEG);
  const lng = Number(((gx + 0.5) * GRID_STEP_DEG).toFixed(5));
  const lat = Number(((gy + 0.5) * GRID_STEP_DEG).toFixed(5));
  return {
    centroid: [lng, lat],
    cellId: `GRID-CPT-${Math.abs(gy)}-${Math.abs(gx)}`,
  };
}

export class ServiceHotspotService {
  /**
   * Queries live anonymised C3 service requests and aggregates them into
   * 250m grid clusters, returning an explicit DATA_UNAVAILABLE status when
   * no live provider is configured.
   */
  public static async aggregateHotspotsWithStatus(
    suburb = '',
    filterCategory?: ServiceComplaintCategory,
    bbox?: BoundingBox,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<ServiceHotspotResult> {
    const queryRes = await DatasetAdapterService.queryFeaturesWithMeta(
      'coct_service_requests',
      bbox,
      200,
      queryOptions
    );

    if (queryRes.originTier === 'unavailable') {
      return {
        dataStatus: 'DATA_UNAVAILABLE',
        originTier: 'unavailable',
        clusters: [],
        unavailableReason:
          queryRes.unavailableReason ??
          'DATA_UNAVAILABLE: Live CoCT C3 service request dataset is not connected.',
      };
    }

    const normalizedSuburb = suburb.trim().toLowerCase();
    const filtered = queryRes.features.filter((f) => {
      const cat = String(f.properties.category ?? '') as ServiceComplaintCategory;
      if (filterCategory && cat !== filterCategory) return false;
      if (normalizedSuburb && typeof f.properties.suburb === 'string') {
        if (!f.properties.suburb.toLowerCase().includes(normalizedSuburb)) return false;
      }
      return f.geometryType === 'Point' && Array.isArray(f.coordinates) && f.coordinates.length >= 2;
    });

    const buckets = new Map<
      string,
      {
        cellId: string;
        centroid: [number, number];
        category: ServiceComplaintCategory;
        suburb: string;
        count30d: number;
        count90d: number;
        urgentHits: number;
      }
    >();

    for (const f of filtered) {
      const pt: [number, number] = [Number(f.coordinates[0]), Number(f.coordinates[1])];
      DatasetAdapterService.validateCoordinates(pt);
      const { centroid, cellId } = snapToGridCentroid(pt);
      const rawCat = String(f.properties.category ?? 'potholes_road_defect') as ServiceComplaintCategory;
      const category: ServiceComplaintCategory = VALID_CATEGORIES.has(rawCat)
        ? rawCat
        : 'potholes_road_defect';
      const key = `${cellId}:${category}`;
      const existing = buckets.get(key) ?? {
        cellId,
        centroid,
        category,
        suburb: typeof f.properties.suburb === 'string' && f.properties.suburb ? f.properties.suburb : suburb || 'Cape Town',
        count30d: 0,
        count90d: 0,
        urgentHits: 0,
      };

      const daysLogged = Number(f.properties.daysLogged ?? 15);
      if (daysLogged <= 30) existing.count30d += 1;
      if (daysLogged <= 90) existing.count90d += 1;
      const urgency = String(f.properties.urgency ?? '').toLowerCase();
      if (urgency === 'urgent' || urgency === 'emergency') existing.urgentHits += 1;

      buckets.set(key, existing);
    }

    const clusters: ServiceHotspotCluster[] = Array.from(buckets.entries()).map(([key, b]) => {
      const avgMonthly90 = b.count90d > 0 ? b.count90d / 3 : 0;
      const trendVelocityPct =
        avgMonthly90 > 0 ? Number((((b.count30d - avgMonthly90) / avgMonthly90) * 100).toFixed(1)) : 0;
      const recurrenceScore = Math.min(100, b.count30d * 10 + b.urgentHits * 15);
      const maintenancePriority: ServiceHotspotCluster['maintenancePriority'] =
        recurrenceScore >= 85
          ? 'Emergency Priority'
          : recurrenceScore >= 65
            ? 'Urgent'
            : recurrenceScore >= 40
              ? 'Elevated'
              : 'Normal';

      return {
        id: `hotspot-${key.toLowerCase()}`,
        suburb: b.suburb,
        gridCellId: b.cellId,
        centroidCoordinates: b.centroid,
        category: b.category,
        requestCount30Days: b.count30d,
        requestCount90Days: b.count90d,
        trendVelocityPct,
        recurrenceScore,
        maintenancePriority,
        anonymisedDescription: `Aggregated ${b.category.replace(/_/g, ' ')} notifications within 250m grid cell ${b.cellId}.`,
        evidenceRef: `adapter:coct_service_requests:${queryRes.originTier}`,
      };
    });

    return {
      dataStatus: 'AVAILABLE',
      originTier: queryRes.originTier,
      clusters,
    };
  }

  /**
   * Aggregates and clusters municipal service request notifications for an area.
   * Returns an empty array when live C3 data is unavailable.
   */
  public static async aggregateHotspots(
    suburb = '',
    filterCategory?: ServiceComplaintCategory,
    bbox?: BoundingBox,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<ServiceHotspotCluster[]> {
    const res = await this.aggregateHotspotsWithStatus(suburb, filterCategory, bbox, queryOptions);
    return res.clusters;
  }

  /**
   * Returns live C3 service complaints aggregated as GeoJSON Point features.
   */
  public static async getHotspotsGeoJSON(
    suburb = '',
    bbox?: BoundingBox,
    queryOptions: DatasetQueryOptions = {}
  ): Promise<GeoJSON.FeatureCollection> {
    const res = await this.aggregateHotspotsWithStatus(suburb, undefined, bbox, queryOptions);
    const features: GeoJSON.Feature[] = res.clusters.map((c) => {
      const color =
        c.maintenancePriority === 'Emergency Priority'
          ? '#f43f5e'
          : c.maintenancePriority === 'Urgent'
            ? '#f97316'
            : c.maintenancePriority === 'Elevated'
              ? '#f59e0b'
              : '#3b82f6';
      return {
        type: 'Feature',
        id: c.id,
        properties: {
          id: c.id,
          category: c.category,
          requestCount30Days: c.requestCount30Days,
          priority: c.maintenancePriority,
          recurrenceScore: c.recurrenceScore,
          velocityPct: c.trendVelocityPct,
          description: c.anonymisedDescription,
          originTier: res.originTier,
          color,
        },
        geometry: {
          type: 'Point',
          coordinates: c.centroidCoordinates,
        },
      };
    });

    return {
      type: 'FeatureCollection',
      features,
    };
  }
}
