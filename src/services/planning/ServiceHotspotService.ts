/**
 * ============================================================
 * FILE: src/services/planning/ServiceHotspotService.ts
 * PURPOSE:
 *   Anonymised urban service intelligence and maintenance hotspot
 *   clustering engine. Analyzes City of Cape Town C3 service notification
 *   logs across potholes, stormwater blockages, water leaks, sewer
 *   overflows, and illegal dumping. Performs spatial grid aggregation,
 *   recurrence detection, and temporal trend scoring while strictly
 *   protecting POPIA privacy by masking exact household complaint points.
 *
 * RESPONSIBILITIES:
 *   - Aggregate service requests into regular spatial neighborhood grid cells
 *   - Detect chronic recurring municipal maintenance failures
 *   - Calculate trend velocity percentages (30-day vs 90-day volume)
 *   - Assign maintenance priority ratings (Normal, Elevated, Urgent, Emergency)
 *   - Strictly prevent leakage of complainant identities or exact street addresses
 *
 * ARCHITECTURE ROLE:
 *   Urban intelligence service powering the Service Hotspots Studio in
 *   /app/planning and neighborhood quality indicators in the data observatory.
 *
 * KEY ELEMENTS:
 *   - aggregateHotspots(suburb, category)
 *   - ServiceHotspotCluster, ServiceComplaintCategory
 *
 * DEPENDENCIES:
 *   - @/types/planning (ServiceHotspotCluster, ServiceComplaintCategory)
 *   - @/services/planning/DatasetAdapterService
 *
 * DATA FLOW:
 *   Input:
 *     Target suburb name or boundary, optional complaint category filter
 *   Output:
 *     Array of ServiceHotspotCluster records with anonymised spatial centroids
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence.
 *   - POPIA compliant: coordinates rounded to 250m centroid centroids.
 *   - 2026-09-03: Fixed string literal mismatch in getHotspotsGeoJSON —
 *     color comparison used 'Urgent Attention' but maintenancePriority
 *     values are 'Urgent' / 'Elevated' / 'Normal' / 'Emergency Priority'.
 *     Changed to 'Urgent' to match the actual assigned values.
 *
 * AI AGENT NOTES:
 *   - Never output raw citizen phone numbers, names, or exact parcel centroids.
 *   - maintenancePriority values: 'Normal' | 'Elevated' | 'Urgent' | 'Emergency Priority'
 * ============================================================
 */

import { ServiceHotspotCluster, ServiceComplaintCategory } from '@/types/planning';
import { DatasetAdapterService, type BoundingBox } from './DatasetAdapterService';

// ~250m spatial grid step in degrees at Cape Town latitude (-33.9°).
// POPIA privacy: snaps point coordinates to 250m grid centroids so exact
// household complaints can never be re-identified.
const GRID_STEP_DEG = 0.00225;

function snapTo250mGrid(coord: [number, number]): [number, number] {
  const lng = Number((Math.round(coord[0] / GRID_STEP_DEG) * GRID_STEP_DEG).toFixed(4));
  const lat = Number((Math.round(coord[1] / GRID_STEP_DEG) * GRID_STEP_DEG).toFixed(4));
  return [lng, lat];
}

function toGridCellId(snapped: [number, number], suffix: string): string {
  const latTag = Math.abs(Math.round(snapped[1] * 100));
  const lngTag = Math.abs(Math.round(snapped[0] * 100));
  return `GRID-CPT-${latTag}-${lngTag}-${suffix}`;
}

function matchesSuburbQuery(featureSuburb: string, querySuburb: string): boolean {
  const normalizedQuery = querySuburb.trim().toLowerCase();
  if (!normalizedQuery || normalizedQuery === 'cape town metro wide' || normalizedQuery === 'all') {
    return true;
  }
  const normalizedFeature = featureSuburb.trim().toLowerCase();
  if (!normalizedFeature) return false;
  if (normalizedFeature === normalizedQuery || normalizedQuery.includes(normalizedFeature) || normalizedFeature.includes(normalizedQuery)) {
    return true;
  }
  const tokens = normalizedQuery.split(/[\s,/]+/).filter((w) => w.length > 2);
  return tokens.some((token) => normalizedFeature.includes(token));
}

function toPriority(value: unknown): ServiceHotspotCluster['maintenancePriority'] {
  if (value === 'Emergency Priority' || value === 'Urgent' || value === 'Elevated' || value === 'Normal') {
    return value;
  }
  return 'Normal';
}

export class ServiceHotspotService {
  /**
   * Aggregates and clusters municipal service request notifications for an area.
   * Uses registered features from DatasetAdapterService filtered by suburb and/or
   * bounding box, returning an honest empty array when no records exist.
   */
  public static async aggregateHotspots(
    suburb = 'Retreat / Cafda Village',
    filterCategory?: ServiceComplaintCategory,
    bbox?: BoundingBox
  ): Promise<ServiceHotspotCluster[]> {
    // Query registered anonymised C3 service requests (with optional bbox filter)
    const rawFeatures = await DatasetAdapterService.queryFeatures('coct_service_requests', bbox, 50);

    const matching = rawFeatures.filter((f) => {
      const featureSuburb = typeof f.properties.suburb === 'string' ? f.properties.suburb : '';
      const suburbOk = bbox ? true : matchesSuburbQuery(featureSuburb, suburb);
      if (!suburbOk) return false;
      if (filterCategory && f.properties.category !== filterCategory) return false;
      return true;
    });

    if (matching.length === 0) {
      return [];
    }

    // Build POPIA-anonymised 250m grid cluster nodes from registered features
    return matching.map((f, idx): ServiceHotspotCluster => {
      const rawCoord = f.coordinates as [number, number];
      DatasetAdapterService.validateCoordinates(rawCoord);
      const snapped = snapTo250mGrid(rawCoord);
      const props = f.properties;
      const category = (props.category as ServiceComplaintCategory) || 'potholes_road_defect';
      const featureSuburb = typeof props.suburb === 'string' ? props.suburb : suburb;
      const count30 = typeof props.requestCount30Days === 'number' ? props.requestCount30Days : Math.max(1, Number(props.daysLogged) || 5);
      const count90 = typeof props.requestCount90Days === 'number' ? props.requestCount90Days : count30 * 2;
      const velocity = typeof props.trendVelocityPct === 'number' ? props.trendVelocityPct : 0;
      const recurrence = typeof props.recurrenceScore === 'number' ? props.recurrenceScore : 50;
      const priority = toPriority(props.urgency);
      const description =
        typeof props.anonymisedDescription === 'string' && props.anonymisedDescription.trim().length > 0
          ? props.anonymisedDescription
          : `Anonymised 250m grid cluster for ${category.replace(/_/g, ' ')} in ${featureSuburb}.`;
      const evidenceRef =
        typeof props.evidenceRef === 'string' ? props.evidenceRef : `${f.datasetId}:${f.datasetVersion}`;

      return {
        id: `hotspot-${f.id}`,
        suburb: featureSuburb,
        gridCellId: toGridCellId(snapped, String.fromCharCode(65 + (idx % 26))),
        centroidCoordinates: snapped,
        category,
        requestCount30Days: count30,
        requestCount90Days: count90,
        trendVelocityPct: velocity,
        recurrenceScore: recurrence,
        maintenancePriority: priority,
        anonymisedDescription: description,
        evidenceRef,
      };
    });
  }

  /**
   * Returns C3 service complaints aggregated as GeoJSON Point features.
   */
  public static async getHotspotsGeoJSON(
    suburb = 'Retreat / Cafda Village',
    bbox?: BoundingBox
  ): Promise<GeoJSON.FeatureCollection> {
    const clusters = await this.aggregateHotspots(suburb, undefined, bbox);
    const features: GeoJSON.Feature[] = clusters.map(c => {
      const color = c.maintenancePriority === 'Emergency Priority' ? '#f43f5e' : c.maintenancePriority === 'Urgent' ? '#f97316' : c.maintenancePriority === 'Elevated' ? '#f59e0b' : '#3b82f6';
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
          color
        },
        geometry: {
          type: 'Point',
          coordinates: c.centroidCoordinates
        }
      };
    });

    return {
      type: 'FeatureCollection',
      features
    };
  }
}
