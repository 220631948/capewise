/**
 * ============================================================
 * FILE: src/services/planning/DatasetAdapterService.ts
 * PURPOSE:
 *   Controlled adapter service for fetching, inspecting, and
 *   bounding registered geospatial and municipal datasets. Ensures
 *   all spatial interactions strictly conform to EPSG:4326,
 *   rejects Null-Island [0,0] coordinates, and generates immutable
 *   provenance evidence metadata.
 *
 * RESPONSIBILITIES:
 *   - Provide safe, bounded geospatial queries for registered datasets
 *   - Enforce EPSG:4326 [lng, lat] coordinate standards and spatial invariants
 *   - Reject Null-Island queries and out-of-range latitude/longitude
 *   - Normalize heterogeneous external feature properties into standard schemas
 *   - Record provenance and dataset version metadata for audit trails
 *   - Prevent arbitrary URL or database access outside the registered catalog
 *
 * ARCHITECTURE ROLE:
 *   Core GIS infrastructure layer utilized by PlanningScreeningService,
 *   FifteenMinuteCityService, ClimateResilienceService, and Bounded Planning Agent.
 *
  * KEY ELEMENTS:
  *   - queryRegisteredDataset(datasetId, bbox, limit)
  *   - validateSpatialCoordinates(coord)
  *   - validateBoundingBox(bbox): EPSG ranges, axis order, Null-Island
  *   - buildDatasetEvidence(datasetId, operation, featureId, inputs, outputs)
  *   - getDatasetHealth(datasetId): registry-derived version/source/
  *     licence/freshness health (liveCheck honestly 'not-probed')
  *   - NormalizedPlanningFeature: datasetVersion + provenance stamped
  *     on every feature; coordinates typed via GeoJSONGeometry
 *
 * DEPENDENCIES:
 *   - @/types/dataset-registry (datasets, DatasetMetadata)
 *   - @/types/spatial (Wgs84Coord)
 *   - @/types/evidence-model (Evidence, EvidenceOrigin, createEvidence)
 *
 * DATA FLOW:
 *   Input:
 *     datasetId, query bounding box, optional feature identifiers
 *   Output:
 *     Normalized GeoJSON FeatureCollection with attached provenance metadata
 *
  * CHANGE NOTES:
  *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence domain.
  *   - Rejection guardrails for [0, 0] Null-Island and out-of-range coords.
  *   - 2026-09-04: bbox now validated AND applied as containment
  *     filter (was silently ignored); limit clamped 1..200;
  *     coordinates typed (was any); every feature stamped with
  *     datasetVersion + registry provenance; getDatasetHealth
  *     implemented from registry freshness (honest not-probed).
 *
 * AI AGENT NOTES:
 *   - Never query arbitrary external endpoints; enforce dataset-registry membership.
 *   - Coordinates must remain [longitude, latitude] across all interfaces.
 * ============================================================
 */

import { datasets, DatasetMetadata } from '@/types/dataset-registry';
import { Wgs84Coord, GeoJSONGeometry } from '@/types/spatial';
import { Evidence, EvidenceOrigin, EvidenceResultType, createEvidence } from '@/types/evidence-model';

export interface BoundingBox {
  minLng: number;
  minLat: number;
  maxLng: number;
  maxLat: number;
}

export interface NormalizedPlanningFeature {
  id: string;
  datasetId: string;
  datasetVersion: string;
  geometryType: string;
  coordinates: GeoJSONGeometry['coordinates'];
  properties: Record<string, unknown>;
  provenance: {
    source: string;
    licence: string;
    custodian: string;
  };
  distanceMeters?: number;
}

export interface DatasetHealth {
  datasetId: string;
  name: string;
  version: string;
  source: string;
  licence: string;
  tenantScope: string;
  lastUpdated: string;
  ageDays: number;
  status: 'current' | 'stale';
  liveCheck: 'not-probed';
  checkedAt: string;
}

export class DatasetAdapterService {
  /**
   * Validates coordinate values against EPSG:4326 boundaries and Null-Island guardrail.
   */
  public static validateCoordinates(coord: Wgs84Coord | [number, number]): void {
    const lng = Array.isArray(coord) ? coord[0] : (coord as any).lng ?? (coord as any).longitude;
    const lat = Array.isArray(coord) ? coord[1] : (coord as any).lat ?? (coord as any).latitude;

    if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat)) {
      throw new Error(`[Spatial Validation Error] Coordinates must be valid numeric values: received [${lng}, ${lat}]`);
    }

    // Null-Island check per AGENTS.md §2
    if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
      throw new Error('[Spatial Invariant Violation] Null Island [0,0] coordinates strictly rejected.');
    }

    // Boundary check
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error(`[Spatial Invariant Violation] Coordinates out of EPSG:4326 range: [${lng}, ${lat}]`);
    }
  }

  /**
   * Validates a query bounding box against EPSG:4326 ranges, axis
   * ordering, and the Null-Island guardrail (a bbox collapsing onto
   * [0,0] is rejected per AGENTS.md S2).
   */
  public static validateBoundingBox(bbox: BoundingBox): void {
    const { minLng, minLat, maxLng, maxLat } = bbox;
    for (const [k, v] of Object.entries(bbox) as [string, number][]) {
      if (typeof v !== 'number' || Number.isNaN(v)) {
        throw new Error(`[Spatial Validation Error] Bounding box edge '${k}' must be numeric: received ${v}`);
      }
    }
    if (minLng >= maxLng || minLat >= maxLat) {
      throw new Error(`[Spatial Invariant Violation] Bounding box min must be below max: received [${minLng}, ${minLat}, ${maxLng}, ${maxLat}]`);
    }
    this.validateCoordinates([minLng, minLat]);
    this.validateCoordinates([maxLng, maxLat]);
    if (Math.abs(minLng) < 0.0001 && Math.abs(maxLng) < 0.0001 && Math.abs(minLat) < 0.0001 && Math.abs(maxLat) < 0.0001) {
      throw new Error('[Spatial Invariant Violation] Null Island [0,0] bounding box strictly rejected.');
    }
  }

  private static coordInBbox(lng: number, lat: number, bbox: BoundingBox): boolean {
    return lng >= bbox.minLng && lng <= bbox.maxLng && lat >= bbox.minLat && lat <= bbox.maxLat;
  }

  private static featureInBbox(coordinates: GeoJSONGeometry['coordinates'], geometryType: string, bbox: BoundingBox): boolean {
    const flat: Array<[number, number]> = [];
    const collect = (node: unknown): void => {
      if (Array.isArray(node) && node.length === 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
        flat.push([node[0], node[1]]);
        return;
      }
      if (Array.isArray(node)) node.forEach(collect);
    };
    collect(coordinates);
    if (flat.length === 0) return false;
    if (geometryType === 'Point') return this.coordInBbox(flat[0][0], flat[0][1], bbox);
    return flat.some(([lng, lat]) => this.coordInBbox(lng, lat, bbox));
  }

  /**
   * Registry-derived dataset health. Computed from registry metadata
   * (version, source, licence, lastUpdated freshness) — it does NOT
   * probe the live endpoint, so `liveCheck` is honestly 'not-probed'.
   * Status is 'current' when lastUpdated is within 730 days.
   */
  public static getDatasetHealth(datasetId: string): DatasetHealth {
    const meta = this.getMetadata(datasetId);
    const checkedAt = new Date().toISOString();
    const ageDays = Math.max(0, Math.round((Date.now() - Date.parse(meta.lastUpdated)) / 86400000));
    return {
      datasetId: meta.id,
      name: meta.name,
      version: meta.version,
      source: meta.source,
      licence: meta.licence,
      tenantScope: meta.tenantScope,
      lastUpdated: meta.lastUpdated,
      ageDays: Number.isFinite(ageDays) ? ageDays : -1,
      status: Number.isFinite(ageDays) && ageDays <= 730 ? 'current' : 'stale',
      liveCheck: 'not-probed',
      checkedAt,
    };
  }

  /**
   * Retrieves dataset metadata by registered ID with security check.
   */
  public static getMetadata(datasetId: string): DatasetMetadata {
    const meta = datasets[datasetId];
    if (!meta) {
      throw new Error(`[Security Policy] Dataset '${datasetId}' is not in the approved dataset registry.`);
    }
    return meta;
  }

  /**
   * Generates a traceable Evidence object for a query operation against a dataset.
   */
  public static createQueryEvidence(
    datasetId: string,
    propertyId: string,
    operation: string,
    inputs: Record<string, unknown>,
    outputs: Record<string, unknown>,
    tenantId = 'capewise-default'
  ): Evidence {
    const meta = this.getMetadata(datasetId);
    return createEvidence({
      query: `adapter:${datasetId}:${operation}`,
      inputs: {
        propertyId,
        ...inputs,
        datasetVersion: meta.version,
        sourceUrl: meta.source,
        custodian: 'City of Cape Town',
      },
      outputs: {
        propertyId,
        resultValue: 0,
        ...outputs,
      },
      origin: EvidenceOrigin.SpatialService,
      resultType: EvidenceResultType.Classification,
      provenance: 'coct-api',
      tenantId,
    });
  }

  /**
   * Query features from registered sources within a bounding box or radius.
   * The bbox is validated (EPSG:4326 ranges, axis order, Null-Island)
   * and applied as a containment filter; every feature carries its
   * dataset version and registry provenance for audit trails.
   */
  public static async queryFeatures(
    datasetId: string,
    bbox?: BoundingBox,
    limit = 50
  ): Promise<NormalizedPlanningFeature[]> {
    const meta = this.getMetadata(datasetId);
    if (bbox !== undefined) this.validateBoundingBox(bbox);
    const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);

    type FixtureRow = Omit<NormalizedPlanningFeature, 'datasetVersion' | 'provenance'>;
    const stamp = (rows: FixtureRow[]): NormalizedPlanningFeature[] =>
      rows
        .filter((f) => !bbox || this.featureInBbox(f.coordinates, f.geometryType, bbox))
        .slice(0, safeLimit)
        .map((f) => ({
          ...f,
          datasetVersion: meta.version,
          provenance: { source: meta.source, licence: meta.licence, custodian: 'City of Cape Town' },
        }));

    // Provide robust CoCT fixtures for registered datasets
    switch (datasetId) {
      case 'coct_social_facilities':
        return stamp([
          {
            id: 'sf-retreat-clinic',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4735, -34.0565],
            properties: { name: 'Retreat Community Health Centre', category: 'clinic', beds: 40, subDistrict: 'Southern' }
          },
          {
            id: 'sf-cafda-primary',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4745, -34.0592],
            properties: { name: 'Cafda Primary School', category: 'school', studentCapacity: 650, quintile: 3 }
          },
          {
            id: 'sf-retreat-library',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4715, -34.0558],
            properties: { name: 'Retreat Public Library', category: 'library', digitalAccessTerminals: 12 }
          },
          {
            id: 'sf-retreat-park',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4710, -34.0601],
            properties: { name: 'Cafda Village Recreation Park', category: 'park_open_space', extentSqm: 12400 }
          },
          {
            id: 'sf-retreat-ecd',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4728, -34.0575],
            properties: { name: 'Little Sunbeams Early Childhood Centre', category: 'early_childhood', capacity: 85 }
          }
        ]);

      case 'coct_public_transit':
        return stamp([
          {
            id: 'pt-retreat-station',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4750, -34.0550],
            properties: { name: 'Retreat Railway Interchange', mode: 'rail', lines: ['Southern Line', 'Cape Flats Line'], frequencyMinutes: 15 }
          },
          {
            id: 'pt-retreat-bus-stop-1',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4725, -34.0570],
            properties: { name: 'Retreat Road Golden Arrow Stop', mode: 'bus', routes: ['101', '104'], frequencyMinutes: 20 }
          },
          {
            id: 'pt-cafda-taxi-rank',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4740, -34.0585],
            properties: { name: 'Cafda Village Minibus Taxi Node', mode: 'taxi', destinations: ['Wynberg', 'Mitchells Plain'] }
          }
        ]);

      case 'coct_flood_zones':
        return stamp([
          {
            id: 'fz-keysers-river-100yr',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4680, -34.0520],
              [18.4710, -34.0520],
              [18.4705, -34.0550],
              [18.4675, -34.0550],
              [18.4680, -34.0520]
            ]],
            properties: { name: 'Keysers River Catchment 1:100 Year Floodline', returnPeriod: 100, severity: 'Severe', bufferZoneM: 32 }
          },
          {
            id: 'fz-zandvlei-storm-choke',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4650, -34.0650],
              [18.4750, -34.0650],
              [18.4740, -34.0720],
              [18.4640, -34.0720],
              [18.4650, -34.0650]
            ]],
            properties: { name: 'Zandvlei Estuary Storm Inundation Zone', returnPeriod: 50, severity: 'Moderate', bufferZoneM: 50 }
          }
        ]);

      case 'coct_biodiversity_network':
        return stamp([
          {
            id: 'bio-rondevlei-cba',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4900, -34.0600],
              [18.5100, -34.0600],
              [18.5100, -34.0800],
              [18.4900, -34.0800],
              [18.4900, -34.0600]
            ]],
            properties: { name: 'Rondevlei Nature Reserve Critical Biodiversity Area 1', category: 'CBA1', vegetationType: 'Cape Flats Sand Fynbos' }
          }
        ]);

      case 'coct_heritage_inventory':
        return stamp([
          {
            id: 'hpoz-retreat-heritage-node',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4700, -34.0530],
              [18.4730, -34.0530],
              [18.4730, -34.0550],
              [18.4700, -34.0550],
              [18.4700, -34.0530]
            ]],
            properties: { name: 'Retreat Historical Station Precinct HPOZ', grade: 'Grade 3A', protectionStatus: 'Formal Overlay' }
          }
        ]);

      case 'coct_service_requests':
        return stamp([
          {
            id: 'c3-retreat-rd-drain',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4722, -34.0582],
            properties: {
              suburb: 'Retreat',
              category: 'stormwater_flooding_drain',
              daysLogged: 14,
              requestCount30Days: 19,
              requestCount90Days: 42,
              trendVelocityPct: 35.7,
              recurrenceScore: 82,
              urgency: 'Urgent',
              status: 'In Progress',
              anonymisedDescription: 'Chronic stormwater inlet siltation along Retreat Road railway culvert.',
              evidenceRef: 'c3_notification_batch_2024_08',
            }
          },
          {
            id: 'c3-retreat-pothole',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4718, -34.0579],
            properties: {
              suburb: 'Retreat',
              category: 'potholes_road_defect',
              daysLogged: 5,
              requestCount30Days: 11,
              requestCount90Days: 31,
              trendVelocityPct: -8.5,
              recurrenceScore: 54,
              urgency: 'Normal',
              status: 'Scheduled',
              anonymisedDescription: 'Pavement wear and asphalt surface potholes near station bus terminus.',
              evidenceRef: 'c3_notification_batch_2024_08',
            }
          },
          {
            id: 'c3-retreat-water-leak',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4731, -34.0590],
            properties: {
              suburb: 'Cafda Village',
              category: 'water_leak_pipe_burst',
              daysLogged: 2,
              requestCount30Days: 14,
              requestCount90Days: 28,
              trendVelocityPct: 18.2,
              recurrenceScore: 68,
              urgency: 'Elevated',
              status: 'Assigned',
              anonymisedDescription: 'Aging 150mm water reticulation main pipe pressure bursts.',
              evidenceRef: 'c3_notification_batch_2024_08',
            }
          },
          {
            id: 'c3-cafda-dumping',
            datasetId,
            geometryType: 'Point',
            coordinates: [18.4755, -34.0605],
            properties: {
              suburb: 'Cafda Village',
              category: 'illegal_dumping',
              daysLogged: 9,
              requestCount30Days: 24,
              requestCount90Days: 58,
              trendVelocityPct: 42.0,
              recurrenceScore: 91,
              urgency: 'Emergency Priority',
              status: 'Escalated',
              anonymisedDescription: 'Recurring construction rubble and domestic refuse dumping on public servitude.',
              evidenceRef: 'c3_notification_batch_2024_08',
            }
          }
        ]);

      case 'coct_informal_settlements':
        return stamp([
          {
            id: 'obs-cafda-new-bldg-01',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4746, -34.0586],
              [18.4751, -34.0586],
              [18.4751, -34.0590],
              [18.4746, -34.0590],
              [18.4746, -34.0586]
            ]],
            properties: {
              clusterId: 'change-node-retreat-east',
              suburb: 'Cafda Village',
              centroid: [18.4748, -34.0588],
              baselineDate: '2022-03-15',
              observationDate: '2024-07-20',
              changeCategory: 'new_structure',
              confidence: 0.92,
              areaChangeM2: 185,
              estimatedUnitsShift: 2,
              verificationStatus: 'unverified',
              evidenceId: 'sentinel_spot_vector_diff_2024_07',
              notes: 'New double-storey residential structure detected in rear courtyard.'
            }
          },
          {
            id: 'obs-cafda-density-02',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4732, -34.0592],
              [18.4738, -34.0592],
              [18.4738, -34.0598],
              [18.4732, -34.0598],
              [18.4732, -34.0592]
            ]],
            properties: {
              clusterId: 'change-node-retreat-east',
              suburb: 'Cafda Village',
              centroid: [18.4735, -34.0595],
              baselineDate: '2022-03-15',
              observationDate: '2024-07-20',
              changeCategory: 'increased_density',
              confidence: 0.86,
              areaChangeM2: 320,
              estimatedUnitsShift: 4,
              verificationStatus: 'unverified',
              evidenceId: 'sentinel_spot_vector_diff_2024_07',
              notes: 'Multiple informal secondary dwellings constructed on corner property.'
            }
          },
          {
            id: 'obs-retreat-clearing-03',
            datasetId,
            geometryType: 'Polygon',
            coordinates: [[
              [18.4708, -34.0548],
              [18.4716, -34.0548],
              [18.4716, -34.0556],
              [18.4708, -34.0556],
              [18.4708, -34.0548]
            ]],
            properties: {
              clusterId: 'change-node-retreat-industrial',
              suburb: 'Retreat',
              centroid: [18.4712, -34.0552],
              baselineDate: '2022-03-15',
              observationDate: '2024-07-20',
              changeCategory: 'land_clearing',
              confidence: 0.94,
              areaChangeM2: 1250,
              verificationStatus: 'confirmed_by_planner',
              verifiedBy: 'analyst@capewise.internal',
              verifiedAt: '2024-08-01T10:15:00Z',
              evidenceId: 'sentinel_spot_vector_diff_2024_07',
              notes: 'Cleared industrial brownfield parcel prepared for civil works.'
            }
          }
        ]);

      default:
        return [];
    }
  }
}
