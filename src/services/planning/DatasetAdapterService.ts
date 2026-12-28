/**
 * ============================================================
 * FILE: src/services/planning/DatasetAdapterService.ts
 * PURPOSE:
 *   Controlled adapter service for fetching, inspecting, and
 *   bounding registered geospatial and municipal datasets. Ensures
 *   all spatial interactions strictly conform to EPSG:4326,
 *   rejects Null-Island [0,0] coordinates, dispatches verified
 *   datasets to live CoCT or local PostGIS providers, and emits
 *   truthful provenance origin tiers without hardcoded fixtures.
 *
 * RESPONSIBILITIES:
 *   - Provide safe, bounded geospatial queries for registered datasets
 *   - Enforce EPSG:4326 [lng, lat] coordinate standards and spatial invariants
 *   - Reject Null-Island queries and out-of-range latitude/longitude
 *   - Dispatch verified datasets to live municipal FeatureServers or PostGIS tables
 *   - Degrade honestly to empty results with 'unavailable' originTier when unbacked
 *   - Perform live reachability probes in getDatasetHealth()
 *   - Prevent arbitrary URL or database access outside the registered catalog
 *
 * ARCHITECTURE ROLE:
 *   Core GIS infrastructure layer utilized by PlanningScreeningService,
 *   FifteenMinuteCityService, HousingSuitabilityService, ClimateResilienceService,
 *   ServiceHotspotService, UrbanChangeDetectionService, and PlanningAgentRuntime.
 *
 * KEY ELEMENTS:
 *   - queryFeatures(datasetId, bbox, limit, options)
 *   - queryFeaturesWithMeta(datasetId, bbox, limit, options)
 *   - validateCoordinates(coord)
 *   - validateBoundingBox(bbox): EPSG ranges, axis order, Null-Island
 *   - createQueryEvidence(...): emits exact originTier ('live-coct' | 'local-postgis' | 'unavailable')
 *   - getDatasetHealth(datasetId, options): live HTTP / PostGIS reachability probe
 *   - NormalizedPlanningFeature: datasetVersion + provenance + originTier
 *
 * DEPENDENCIES:
 *   - @/types/dataset-registry (datasets, DatasetMetadata)
 *   - @/types/spatial (Wgs84Coord, GeoJSONGeometry)
 *   - @/types/evidence-model (Evidence, EvidenceOrigin, createEvidence)
 *   - ./hpozLiveAdapter (ODP_SPLIT_3_HPOZ_URL, fetchLiveHpozFeatures)
 *
 * DATA FLOW:
 *   Input:
 *     datasetId, optional EPSG:4326 bounding box, limit, optional provider overrides
 *   Output:
 *     Normalized planning features with explicit originTier and provenance metadata
 *
 * CHANGE NOTES:
 *   - Created 2026-09-03 for CapeWise Urban Planning Intelligence domain.
 *   - 2026-09-04: bbox validated and applied as containment filter; limit clamped 1..200.
 *   - 2026-12-28: Removed all 15 hardcoded Retreat/Cafda fixtures. Wired verified
 *     live CoCT adapters (DATA-022 HPOZ, DATA-020 approved Split Zoning) and
 *     PostGIS schema tables (properties, property_observations, flood_zones,
 *     fire_risk_polygons) while leaving unverified HEL-42 layers unbacked.
 *     Added exact originTier ('live-coct' | 'local-postgis' | 'unavailable') and
 *     live endpoint/PostGIS probes in getDatasetHealth().
 *
 * AI AGENT NOTES:
 *   - Never query arbitrary external endpoints; enforce dataset-registry membership.
 *   - Never wire unverified datasets from HEL-42 or re-introduce static Retreat fixtures.
 *   - Coordinates must remain [longitude, latitude] across all interfaces.
 * ============================================================
 */

import { datasets, DatasetMetadata } from '@/types/dataset-registry';
import { Wgs84Coord, GeoJSONGeometry } from '@/types/spatial';
import { Evidence, EvidenceOrigin, EvidenceResultType, createEvidence } from '@/types/evidence-model';
import type { DatasetOriginTier } from '@/types/planning';
import { ODP_SPLIT_3_HPOZ_URL, fetchLiveHpozFeatures } from './hpozLiveAdapter';

export type { DatasetOriginTier };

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
  originTier: DatasetOriginTier;
  provenance: {
    source: string;
    licence: string;
    custodian: string;
    originTier: DatasetOriginTier;
  };
  distanceMeters?: number;
}

export interface DatasetQueryResult {
  datasetId: string;
  features: NormalizedPlanningFeature[];
  originTier: DatasetOriginTier;
  retrievedAt: string;
  unavailableReason?: string;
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
  status: 'current' | 'stale' | 'unavailable';
  originTier: DatasetOriginTier;
  liveCheck: 'reachable' | 'unreachable' | 'unconfigured';
  latencyMs?: number;
  httpStatus?: number;
  error?: string;
  checkedAt: string;
}

export interface PostgisQueryRow {
  id: string;
  geojson: string | GeoJSONGeometry;
  properties?: Record<string, unknown>;
}

export type PostgisQueryRunner = (
  sqlText: string,
  params?: unknown[]
) => Promise<{ rows: Record<string, unknown>[] }>;

export interface DatasetQueryOptions {
  fetchImpl?: typeof fetch;
  postgisQuery?: PostgisQueryRunner;
  timeoutMs?: number;
  bypassCache?: boolean;
  tenantId?: string;
}

export interface DatasetHealthOptions {
  fetchImpl?: typeof fetch;
  postgisQuery?: PostgisQueryRunner;
  timeoutMs?: number;
}

// Approved live CoCT ArcGIS FeatureServer endpoints (DATA-022 & DATA-020).
// Unverified layers in Linear Mode A (HEL-42) are deliberately excluded.
const APPROVED_SPLIT_ZONING_BASE_URL =
  'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_4/FeatureServer/1';

const APPROVED_HPOZ_BASE_URL = ODP_SPLIT_3_HPOZ_URL.replace(/\/query$/, '');

interface VerifiedProviderSpec {
  kind: 'live-coct-hpoz' | 'live-coct-arcgis' | 'local-postgis';
  endpoint?: string;
  postgisTable?: 'public.properties' | 'public.property_observations' | 'public.flood_zones' | 'public.fire_risk_polygons';
  custodian: string;
  outFields?: string;
}

const VERIFIED_PROVIDERS: Readonly<Record<string, VerifiedProviderSpec>> = {
  coct_heritage_inventory: {
    kind: 'live-coct-hpoz',
    endpoint: APPROVED_HPOZ_BASE_URL,
    custodian: 'City of Cape Town Open Data Portal (DATA-022)',
  },
  coct_zoning_map: {
    kind: 'live-coct-arcgis',
    endpoint: APPROVED_SPLIT_ZONING_BASE_URL,
    custodian: 'City of Cape Town Open Data Portal (DATA-020)',
    outFields: 'OBJECTID,INT_ZONE_CODE,INT_ZONE_DESC,SL_ZNG_SPLT_KEY',
  },
  property_observations: {
    kind: 'local-postgis',
    postgisTable: 'public.property_observations',
    custodian: 'CapeWise PostGIS Spatial Store',
  },
  coct_valuation_roll: {
    kind: 'local-postgis',
    postgisTable: 'public.properties',
    custodian: 'CapeWise PostGIS Spatial Store',
  },
  coct_flood_zones: {
    kind: 'local-postgis',
    postgisTable: 'public.flood_zones',
    custodian: 'CapeWise PostGIS Spatial Store',
  },
  coct_fire_risk: {
    kind: 'local-postgis',
    postgisTable: 'public.fire_risk_polygons',
    custodian: 'CapeWise PostGIS Spatial Store',
  },
};

const DEFAULT_TIMEOUT_MS = 6_000;
const MAX_RESPONSE_BYTES = 3_000_000;

let configuredPostgisRunner: PostgisQueryRunner | null = null;
let configuredFetchImpl: typeof fetch | null = null;

function isServerSqlConfigured(): boolean {
  return (
    typeof process !== 'undefined' &&
    typeof process.env === 'object' &&
    Boolean(process.env.SQL_HOST)
  );
}

async function resolvePostgisRunner(
  override?: PostgisQueryRunner
): Promise<PostgisQueryRunner | null> {
  if (override) return override;
  if (configuredPostgisRunner) return configuredPostgisRunner;
  if (!isServerSqlConfigured()) return null;

  try {
    // Dynamic runtime-guarded import so client/Vite bundles never pull in `pg`.
    const dbModulePath = '../../db/index.ts';
    const mod = (await import(/* @vite-ignore */ dbModulePath)) as {
      db?: { $client?: { query: (sql: string, params?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }> } };
    };
    const client = mod?.db?.$client;
    if (client && typeof client.query === 'function') {
      return (sqlText: string, params?: unknown[]) => client.query(sqlText, params);
    }
  } catch {
    return null;
  }
  return null;
}

export class DatasetAdapterService {
  /**
   * Optionally configure shared server-side PostGIS or fetch providers
   * (primarily for server bootstrap or deterministic unit tests).
   */
  public static configureProviders(providers: {
    postgisQuery?: PostgisQueryRunner | null;
    fetchImpl?: typeof fetch | null;
  }): void {
    if (providers.postgisQuery !== undefined) {
      configuredPostgisRunner = providers.postgisQuery;
    }
    if (providers.fetchImpl !== undefined) {
      configuredFetchImpl = providers.fetchImpl;
    }
  }

  /**
   * Validates coordinate values against EPSG:4326 boundaries and Null-Island guardrail.
   */
  public static validateCoordinates(coord: Wgs84Coord | [number, number]): void {
    const lng = Array.isArray(coord) ? coord[0] : (coord as any)?.lng ?? (coord as any)?.longitude;
    const lat = Array.isArray(coord) ? coord[1] : (coord as any)?.lat ?? (coord as any)?.latitude;

    if (typeof lng !== 'number' || typeof lat !== 'number' || Number.isNaN(lng) || Number.isNaN(lat)) {
      throw new Error(`[Spatial Validation Error] Coordinates must be valid numeric values: received [${lng}, ${lat}]`);
    }

    // Null-Island [0, 0] rejection
    if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
      throw new Error('[Spatial Invariant Violation] Null Island [0,0] coordinates strictly rejected.');
    }

    // EPSG:4326 range check
    if (lng < -180 || lng > 180 || lat < -90 || lat > 90) {
      throw new Error(`[Spatial Invariant Violation] Coordinates out of EPSG:4326 range: [${lng}, ${lat}]`);
    }
  }

  /**
   * Validates a query bounding box against EPSG:4326 ranges, axis
   * ordering, and the Null-Island guardrail.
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

  private static extractCoordinatePairs(coordinates: unknown): Array<[number, number]> {
    const flat: Array<[number, number]> = [];
    const collect = (node: unknown): void => {
      if (Array.isArray(node) && node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
        flat.push([node[0], node[1]]);
        return;
      }
      if (Array.isArray(node)) {
        for (const child of node) collect(child);
      }
    };
    collect(coordinates);
    return flat;
  }

  private static isValidGeometryCoordinates(coordinates: GeoJSONGeometry['coordinates']): boolean {
    const pairs = this.extractCoordinatePairs(coordinates);
    if (pairs.length === 0) return false;
    try {
      for (const pair of pairs) {
        this.validateCoordinates(pair);
      }
      return true;
    } catch {
      return false;
    }
  }

  private static featureInBbox(
    coordinates: GeoJSONGeometry['coordinates'],
    geometryType: string,
    bbox: BoundingBox
  ): boolean {
    const flat = this.extractCoordinatePairs(coordinates);
    if (flat.length === 0) return false;
    if (geometryType === 'Point') return this.coordInBbox(flat[0][0], flat[0][1], bbox);
    return flat.some(([lng, lat]) => this.coordInBbox(lng, lat, bbox));
  }

  /**
   * Live dataset health probe. Enforces dataset-registry allowlist membership,
   * probes configured live CoCT or local PostGIS backends with bounded timeouts,
   * and reports accurate reachability, originTier, and staleness.
   */
  public static async getDatasetHealth(
    datasetId: string,
    options: DatasetHealthOptions = {}
  ): Promise<DatasetHealth> {
    const meta = this.getMetadata(datasetId);
    const checkedAt = new Date().toISOString();
    const ageDays = Math.max(0, Math.round((Date.now() - Date.parse(meta.lastUpdated)) / 86400000));
    const safeAgeDays = Number.isFinite(ageDays) ? ageDays : -1;
    const freshnessStatus: 'current' | 'stale' =
      Number.isFinite(ageDays) && ageDays <= 730 ? 'current' : 'stale';

    const provider = VERIFIED_PROVIDERS[datasetId];
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;

    if (!provider) {
      return {
        datasetId: meta.id,
        name: meta.name,
        version: meta.version,
        source: meta.source,
        licence: meta.licence,
        tenantScope: meta.tenantScope,
        lastUpdated: meta.lastUpdated,
        ageDays: safeAgeDays,
        status: 'unavailable',
        originTier: 'unavailable',
        liveCheck: 'unconfigured',
        error: 'Dataset has no verified live provider configured.',
        checkedAt,
      };
    }

    if (provider.kind === 'live-coct-hpoz' || provider.kind === 'live-coct-arcgis') {
      const fetchImpl = options.fetchImpl ?? configuredFetchImpl ?? globalThis.fetch;
      if (typeof fetchImpl !== 'function' || !provider.endpoint) {
        return {
          datasetId: meta.id,
          name: meta.name,
          version: meta.version,
          source: provider.endpoint ?? meta.source,
          licence: meta.licence,
          tenantScope: meta.tenantScope,
          lastUpdated: meta.lastUpdated,
          ageDays: safeAgeDays,
          status: 'unavailable',
          originTier: 'unavailable',
          liveCheck: 'unconfigured',
          error: 'HTTP fetch runtime unavailable for live endpoint probe.',
          checkedAt,
        };
      }

      const start = Date.now();
      try {
        const probeUrl = `${provider.endpoint}?f=json`;
        const res = await fetchImpl(probeUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(timeoutMs),
        });
        const latencyMs = Date.now() - start;
        if (!res.ok) {
          return {
            datasetId: meta.id,
            name: meta.name,
            version: meta.version,
            source: provider.endpoint,
            licence: meta.licence,
            tenantScope: meta.tenantScope,
            lastUpdated: meta.lastUpdated,
            ageDays: safeAgeDays,
            status: 'unavailable',
            originTier: 'unavailable',
            liveCheck: 'unreachable',
            latencyMs,
            httpStatus: res.status,
            error: `Upstream endpoint returned HTTP ${res.status}`,
            checkedAt,
          };
        }

        return {
          datasetId: meta.id,
          name: meta.name,
          version: meta.version,
          source: provider.endpoint,
          licence: meta.licence,
          tenantScope: meta.tenantScope,
          lastUpdated: meta.lastUpdated,
          ageDays: safeAgeDays,
          status: freshnessStatus,
          originTier: 'live-coct',
          liveCheck: 'reachable',
          latencyMs,
          httpStatus: res.status,
          checkedAt,
        };
      } catch (err) {
        return {
          datasetId: meta.id,
          name: meta.name,
          version: meta.version,
          source: provider.endpoint,
          licence: meta.licence,
          tenantScope: meta.tenantScope,
          lastUpdated: meta.lastUpdated,
          ageDays: safeAgeDays,
          status: 'unavailable',
          originTier: 'unavailable',
          liveCheck: 'unreachable',
          latencyMs: Date.now() - start,
          error: err instanceof Error ? err.message : String(err),
          checkedAt,
        };
      }
    }

    // Local PostGIS probe
    const runner = await resolvePostgisRunner(options.postgisQuery);
    if (!runner || !provider.postgisTable) {
      return {
        datasetId: meta.id,
        name: meta.name,
        version: meta.version,
        source: meta.source,
        licence: meta.licence,
        tenantScope: meta.tenantScope,
        lastUpdated: meta.lastUpdated,
        ageDays: safeAgeDays,
        status: 'unavailable',
        originTier: 'unavailable',
        liveCheck: 'unconfigured',
        error: 'PostGIS connection is not configured (SQL_HOST unset).',
        checkedAt,
      };
    }

    const start = Date.now();
    try {
      const regRes = await runner('SELECT to_regclass($1) AS rel', [provider.postgisTable]);
      const latencyMs = Date.now() - start;
      const rel = regRes.rows?.[0]?.rel;
      if (!rel) {
        return {
          datasetId: meta.id,
          name: meta.name,
          version: meta.version,
          source: `postgis:${provider.postgisTable}`,
          licence: meta.licence,
          tenantScope: meta.tenantScope,
          lastUpdated: meta.lastUpdated,
          ageDays: safeAgeDays,
          status: 'unavailable',
          originTier: 'unavailable',
          liveCheck: 'unreachable',
          latencyMs,
          error: `PostGIS relation ${provider.postgisTable} is not installed.`,
          checkedAt,
        };
      }

      return {
        datasetId: meta.id,
        name: meta.name,
        version: meta.version,
        source: `postgis:${provider.postgisTable}`,
        licence: meta.licence,
        tenantScope: meta.tenantScope,
        lastUpdated: meta.lastUpdated,
        ageDays: safeAgeDays,
        status: freshnessStatus,
        originTier: 'local-postgis',
        liveCheck: 'reachable',
        latencyMs,
        checkedAt,
      };
    } catch (err) {
      return {
        datasetId: meta.id,
        name: meta.name,
        version: meta.version,
        source: `postgis:${provider.postgisTable}`,
        licence: meta.licence,
        tenantScope: meta.tenantScope,
        lastUpdated: meta.lastUpdated,
        ageDays: safeAgeDays,
        status: 'unavailable',
        originTier: 'unavailable',
        liveCheck: 'unreachable',
        latencyMs: Date.now() - start,
        error: err instanceof Error ? err.message : String(err),
        checkedAt,
      };
    }
  }

  /**
   * Retrieves dataset metadata by registered ID with allowlist enforcement.
   */
  public static getMetadata(datasetId: string): DatasetMetadata {
    const meta = datasets[datasetId];
    if (!meta) {
      throw new Error(`[Security Policy] Dataset '${datasetId}' is not in the approved dataset registry.`);
    }
    return meta;
  }

  /**
   * Generates a traceable Evidence object for a query operation against a dataset,
   * recording the exact origin tier ('live-coct' | 'local-postgis' | 'unavailable').
   */
  public static createQueryEvidence(
    datasetId: string,
    propertyId: string,
    operation: string,
    inputs: Record<string, unknown>,
    outputs: Record<string, unknown>,
    tenantId = 'capewise-default',
    originTier: DatasetOriginTier = 'unavailable'
  ): Evidence {
    const meta = this.getMetadata(datasetId);
    const provider = VERIFIED_PROVIDERS[datasetId];
    const provenance: Evidence['provenance'] =
      originTier === 'live-coct'
        ? 'coct-api'
        : originTier === 'local-postgis'
          ? 'postgres'
          : 'custom';

    return createEvidence({
      query: `adapter:${datasetId}:${operation}`,
      inputs: {
        propertyId,
        ...inputs,
        datasetVersion: meta.version,
        sourceUrl: provider?.endpoint ?? meta.source,
        custodian: provider?.custodian ?? 'Unverified / Unavailable Provider',
        originTier,
        dataAvailability: originTier === 'unavailable' ? 'unavailable' : 'available',
      },
      outputs: {
        propertyId,
        resultValue: 0,
        ...outputs,
        originTier,
      },
      origin: EvidenceOrigin.SpatialService,
      resultType: EvidenceResultType.Classification,
      provenance,
      tenantId,
    });
  }

  /**
   * Executes a bounded spatial query against verified live CoCT adapters or
   * local PostGIS tables, returning features along with exact originTier and
   * unavailability metadata. Never returns hardcoded Retreat fixtures.
   */
  public static async queryFeaturesWithMeta(
    datasetId: string,
    bbox?: BoundingBox,
    limit = 50,
    options: DatasetQueryOptions = {}
  ): Promise<DatasetQueryResult> {
    const meta = this.getMetadata(datasetId);
    if (bbox !== undefined) this.validateBoundingBox(bbox);
    const safeLimit = Math.min(Math.max(Math.floor(limit) || 50, 1), 200);
    const retrievedAt = new Date().toISOString();

    const provider = VERIFIED_PROVIDERS[datasetId];
    if (!provider) {
      return {
        datasetId,
        features: [],
        originTier: 'unavailable',
        retrievedAt,
        unavailableReason: `Dataset '${datasetId}' has no verified live provider configured.`,
      };
    }

    const stampLive = (
      rows: Array<{
        id: string;
        geometryType: string;
        coordinates: GeoJSONGeometry['coordinates'];
        properties: Record<string, unknown>;
      }>,
      originTier: DatasetOriginTier,
      sourceLabel: string
    ): NormalizedPlanningFeature[] => {
      const valid: NormalizedPlanningFeature[] = [];
      for (const f of rows) {
        if (!this.isValidGeometryCoordinates(f.coordinates)) continue;
        if (bbox && !this.featureInBbox(f.coordinates, f.geometryType, bbox)) continue;
        valid.push({
          id: f.id,
          datasetId,
          datasetVersion: meta.version,
          geometryType: f.geometryType,
          coordinates: f.coordinates,
          properties: f.properties,
          originTier,
          provenance: {
            source: sourceLabel,
            licence: meta.licence,
            custodian: provider.custodian,
            originTier,
          },
        });
        if (valid.length >= safeLimit) break;
      }
      return valid;
    };

    if (provider.kind === 'live-coct-hpoz') {
      try {
        const fetchImpl = options.fetchImpl ?? configuredFetchImpl ?? globalThis.fetch;
        const { features: hpozFeatures, retrievedAt: liveRetrievedAt } = await fetchLiveHpozFeatures({
          fetchImpl,
          timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          bypassCache: options.bypassCache,
        });
        const mapped = hpozFeatures.map((f) => ({
          id: String(f.id ?? f.properties.zoneId),
          geometryType: f.geometry.type,
          coordinates: f.geometry.coordinates as GeoJSONGeometry['coordinates'],
          properties: {
            name: f.properties.zoneName,
            grade: f.properties.grading,
            protectionTier: f.properties.protectionTier,
            proclamationGazette: f.properties.proclamationGazette,
            managementLevel: f.properties.managementLevel,
            planNumber: f.properties.planNumber,
            fileNumber: f.properties.fileNumber,
          },
        }));
        return {
          datasetId,
          features: stampLive(mapped, 'live-coct', ODP_SPLIT_3_HPOZ_URL),
          originTier: 'live-coct',
          retrievedAt: liveRetrievedAt,
        };
      } catch (err) {
        return {
          datasetId,
          features: [],
          originTier: 'unavailable',
          retrievedAt,
          unavailableReason: err instanceof Error ? err.message : String(err),
        };
      }
    }

    if (provider.kind === 'live-coct-arcgis' && provider.endpoint) {
      const fetchImpl = options.fetchImpl ?? configuredFetchImpl ?? globalThis.fetch;
      if (typeof fetchImpl !== 'function') {
        return {
          datasetId,
          features: [],
          originTier: 'unavailable',
          retrievedAt,
          unavailableReason: 'HTTP fetch runtime unavailable for live CoCT ArcGIS query.',
        };
      }
      try {
        const params = new URLSearchParams({
          where: '1=1',
          outFields: provider.outFields ?? '*',
          returnGeometry: 'true',
          outSR: '4326',
          geometryPrecision: '6',
          resultRecordCount: String(safeLimit),
          f: 'geojson',
        });
        if (bbox) {
          params.set('geometry', `${bbox.minLng},${bbox.minLat},${bbox.maxLng},${bbox.maxLat}`);
          params.set('geometryType', 'esriGeometryEnvelope');
          params.set('inSR', '4326');
          params.set('spatialRel', 'esriSpatialRelIntersects');
        }
        const queryUrl = `${provider.endpoint}/query?${params.toString()}`;
        const res = await fetchImpl(queryUrl, {
          method: 'GET',
          headers: { Accept: 'application/geo+json, application/json' },
          signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
        });
        if (!res.ok) {
          return {
            datasetId,
            features: [],
            originTier: 'unavailable',
            retrievedAt,
            unavailableReason: `Live CoCT FeatureServer returned HTTP ${res.status}`,
          };
        }
        const text = await res.text();
        if (text.length > MAX_RESPONSE_BYTES) {
          return {
            datasetId,
            features: [],
            originTier: 'unavailable',
            retrievedAt,
            unavailableReason: 'Live CoCT FeatureServer response exceeded size budget.',
          };
        }
        const parsed = JSON.parse(text) as { features?: Array<{ id?: string | number; geometry?: GeoJSONGeometry; properties?: Record<string, unknown> }> };
        if (!Array.isArray(parsed.features)) {
          return {
            datasetId,
            features: [],
            originTier: 'unavailable',
            retrievedAt,
            unavailableReason: 'Live CoCT FeatureServer payload missing features array.',
          };
        }
        const rows = parsed.features
          .filter((f) => f && f.geometry && f.geometry.type && f.geometry.coordinates)
          .map((f, idx) => ({
            id: String(f.id ?? f.properties?.OBJECTID ?? `${datasetId}-${idx + 1}`),
            geometryType: f.geometry!.type,
            coordinates: f.geometry!.coordinates,
            properties: (f.properties ?? {}) as Record<string, unknown>,
          }));
        return {
          datasetId,
          features: stampLive(rows, 'live-coct', `${provider.endpoint}/query`),
          originTier: 'live-coct',
          retrievedAt,
        };
      } catch (err) {
        return {
          datasetId,
          features: [],
          originTier: 'unavailable',
          retrievedAt,
          unavailableReason: err instanceof Error ? err.message : String(err),
        };
      }
    }

    // Local PostGIS provider backed by src/db/postgres-planning-schema.sql
    const runner = await resolvePostgisRunner(options.postgisQuery);
    if (!runner || !provider.postgisTable) {
      return {
        datasetId,
        features: [],
        originTier: 'unavailable',
        retrievedAt,
        unavailableReason: 'PostGIS database is not configured for this runtime.',
      };
    }

    try {
      const regRes = await runner('SELECT to_regclass($1) AS rel', [provider.postgisTable]);
      if (!regRes.rows?.[0]?.rel) {
        return {
          datasetId,
          features: [],
          originTier: 'unavailable',
          retrievedAt,
          unavailableReason: `PostGIS table ${provider.postgisTable} is not present.`,
        };
      }

      const sqlAndParams = this.buildPostgisQuery(provider.postgisTable, bbox, safeLimit, options.tenantId);
      const queryRes = await runner(sqlAndParams.sql, sqlAndParams.params);
      const rows: Array<{
        id: string;
        geometryType: string;
        coordinates: GeoJSONGeometry['coordinates'];
        properties: Record<string, unknown>;
      }> = [];

      for (const row of queryRes.rows ?? []) {
        const rawGeom = typeof row.geojson === 'string' ? JSON.parse(row.geojson) : row.geojson;
        if (!rawGeom || typeof rawGeom !== 'object' || !rawGeom.type || !rawGeom.coordinates) continue;
        const { id, geojson: _g, ...rest } = row;
        rows.push({
          id: String(id ?? `${datasetId}-${rows.length + 1}`),
          geometryType: String(rawGeom.type),
          coordinates: rawGeom.coordinates as GeoJSONGeometry['coordinates'],
          properties: rest,
        });
      }

      return {
        datasetId,
        features: stampLive(rows, 'local-postgis', `postgis:${provider.postgisTable}`),
        originTier: 'local-postgis',
        retrievedAt,
      };
    } catch (err) {
      return {
        datasetId,
        features: [],
        originTier: 'unavailable',
        retrievedAt,
        unavailableReason: err instanceof Error ? err.message : String(err),
      };
    }
  }

  private static buildPostgisQuery(
    table: NonNullable<VerifiedProviderSpec['postgisTable']>,
    bbox: BoundingBox | undefined,
    limit: number,
    tenantId?: string
  ): { sql: string; params: unknown[] } {
    const params: unknown[] = [];
    const conditions: string[] = ['geom IS NOT NULL'];

    if (bbox) {
      params.push(bbox.minLng, bbox.minLat, bbox.maxLng, bbox.maxLat);
      conditions.push(`ST_Intersects(geom, ST_MakeEnvelope($${params.length - 3}, $${params.length - 2}, $${params.length - 1}, $${params.length}, 4326))`);
    }

    if (tenantId && (table === 'public.properties' || table === 'public.property_observations')) {
      params.push(tenantId);
      conditions.push(`user_id = $${params.length}`);
    }

    params.push(limit);
    const limitPlaceholder = `$${params.length}`;
    const whereClause = `WHERE ${conditions.join(' AND ')}`;

    switch (table) {
      case 'public.properties':
        return {
          sql: `SELECT id, erf_number, zoning, current_valuation_zar, ST_AsGeoJSON(geom) AS geojson FROM public.properties ${whereClause} LIMIT ${limitPlaceholder}`,
          params,
        };
      case 'public.property_observations':
        return {
          sql: `SELECT id, property_id, observation_text, risk_rating, created_at, ST_AsGeoJSON(geom) AS geojson FROM public.property_observations ${whereClause} LIMIT ${limitPlaceholder}`,
          params,
        };
      case 'public.flood_zones':
        return {
          sql: `SELECT id, ST_AsGeoJSON(geom) AS geojson FROM public.flood_zones ${whereClause} LIMIT ${limitPlaceholder}`,
          params,
        };
      case 'public.fire_risk_polygons':
        return {
          sql: `SELECT id, ST_AsGeoJSON(geom) AS geojson FROM public.fire_risk_polygons ${whereClause} LIMIT ${limitPlaceholder}`,
          params,
        };
    }
  }

  /**
   * Query features from verified registered live sources within a bounding box.
   * Returns only validated EPSG:4326 live features or an empty array when
   * unconfigured/unreachable — never hardcoded Retreat fixtures.
   */
  public static async queryFeatures(
    datasetId: string,
    bbox?: BoundingBox,
    limit = 50,
    options: DatasetQueryOptions = {}
  ): Promise<NormalizedPlanningFeature[]> {
    const result = await this.queryFeaturesWithMeta(datasetId, bbox, limit, options);
    return result.features;
  }
}
