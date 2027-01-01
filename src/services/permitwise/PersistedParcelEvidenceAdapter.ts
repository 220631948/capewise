/**
 * ============================================================
 * FILE: src/services/permitwise/PersistedParcelEvidenceAdapter.ts
 * PURPOSE:
 *   Production ParcelEvidenceAdapter backed by SpatialEvidenceLedger
 *   with bounded live City of Cape Town ArcGIS SG26_CODE hydration on
 *   cache miss/expiry and asynchronous background refresh via
 *   PermitwiseJobService.
 *
 * RESPONSIBILITIES:
 *   - Read fresh SERVER_VERIFIED_SPATIAL snapshots from the spatial
 *     evidence ledger without repeating upstream ArcGIS queries
 *   - Trigger non-blocking background refresh via PermitwiseJobService
 *     for expiring-soon snapshots and failed live refresh attempts
 *   - Validate and SQL-escape SG26_CODE inputs before querying
 *     CCT_OPEN_DATA_CONFIG.parcelsEndpoint on cache miss or expiry
 *   - Enrich missing zoning codes from CCT_OPEN_DATA_CONFIG.zoningEndpoint
 *   - Never treat expired ledger records as SERVER_VERIFIED_SPATIAL
 *     (fail closed to USER_SUPPLIED_UNVERIFIED / INSUFFICIENT_EVIDENCE
 *     when live refresh fails)
 *   - Persist newly screened SERVER_VERIFIED_SPATIAL snapshots with
 *     explicit verifiedAt, expiresAt, ttlMs, and sourceDatasets
 *
 * ARCHITECTURE ROLE:
 *   Production adapter wired into PermitWiseScreeningOrchestrator in
 *   server.ts, replacing CADASTRE_PARCELS_STORE for /blockers and
 *   /departure-eval routes.
 *
 * KEY ELEMENTS:
 *   - PersistedParcelEvidenceAdapter
 *   - PersistedParcelEvidenceAdapterOptions
 *   - createPersistedParcelEvidenceAdapter()
 *   - escapeArcGisSqlLiteral()
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon, Position)
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - ../../source_connectors/cctOpenDataClient (PARCEL_OUT_FIELDS)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *   - ./SpatialEvidenceLedger
 *   - ./PermitwiseJobService (PermitwiseJobService, IPermitwiseJobStore)
 *   - ./PermitWiseScreeningOrchestrator (type-only)
 *
 * DATA FLOW:
 *   Input:  SG26 cadastral code and optional resolve options
 *   Output: AdaptedParcelRecord with strict fail-closed provenance
 *
 * CHANGE NOTES:
 *   - Created to activate live CoCT parcel hydration and persisted
 *     spatial evidence reuse in production PermitWise screening.
 *
 * AI AGENT NOTES:
 *   - Never fall back to CADASTRE_PARCELS_STORE or DEMO_FIXTURE_CADASTRE.
 *   - Always validate and escape SG26_CODE before building ArcGIS WHERE clauses.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude] with Null Island rejected.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig';
import { PARCEL_OUT_FIELDS } from '../../source_connectors/cctOpenDataClient';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { computeGeodesicAreaSqm } from '../../utils/geodesicArea';
import { isValidSg26, normalizeSg26 } from './sg26';
import {
  DEFAULT_REFRESH_AHEAD_MS,
  DEFAULT_SPATIAL_EVIDENCE_TTL_MS,
  MemorySpatialEvidenceLedgerStore,
  isLedgerRecordExpiringSoon,
  isLedgerRecordFresh,
  type ISpatialEvidenceLedgerStore,
  type SpatialEvidenceLedgerRecord,
  type SpatialEvidenceSourceDatasets,
} from './SpatialEvidenceLedger';
import {
  PermitwiseJobService,
  type IPermitwiseJobStore,
} from './PermitwiseJobService';
import type {
  AdaptedParcelRecord,
  ParcelEvidenceAdapter,
  ParcelResolveOptions,
} from './PermitWiseScreeningOrchestrator';

export const DEFAULT_HYDRATION_TIMEOUT_MS = 8_000;

export interface PersistedParcelEvidenceAdapterOptions {
  /** Persistent spatial evidence ledger store (Firestore or in-memory). */
  ledger?: ISpatialEvidenceLedgerStore;
  /** Snapshot TTL in milliseconds (default: 24 hours). */
  ttlMs?: number;
  /** Refresh-ahead window in milliseconds before expiry (default: 2 hours). */
  refreshAheadMs?: number;
  /** Bounded timeout in milliseconds for live CoCT ArcGIS hydration (default: 8s). */
  hydrationTimeoutMs?: number;
  /** Custom fetch implementation for dependency injection in tests. */
  fetchFn?: typeof fetch;
  /** Deterministic clock for TTL verification in tests. */
  now?: () => Date;
  /** Optional PermitwiseJobService store for background refresh jobs. */
  jobStore?: IPermitwiseJobStore;
  /** Optional custom refresh scheduler (defaults to PermitwiseJobService.enqueueParcelEvidenceRefresh). */
  onScheduleRefresh?: (sg26: string) => void | Promise<void>;
  /** Optional callback invoked when PermitwiseJobService executes a background refresh job. */
  refreshHandler?: (sg26: string) => Promise<void>;
  /** Whether background refresh jobs auto-execute asynchronously (default: true). */
  autoProcessRefreshJobs?: boolean;
}

/**
 * Escapes single quotes for ArcGIS FeatureServer SQL WHERE literals.
 */
export function escapeArcGisSqlLiteral(value: string): string {
  return value.replace(/'/g, "''");
}

function isValidPolygonOrMultiPolygon(geom: unknown): geom is Polygon | MultiPolygon {
  if (!geom || typeof geom !== 'object') return false;
  const g = geom as { type?: unknown; coordinates?: unknown };
  if (g.type === 'Polygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const outerRing = g.coordinates[0];
    return Array.isArray(outerRing) && outerRing.length >= 4;
  }
  if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates) && g.coordinates.length > 0) {
    const firstPoly = g.coordinates[0];
    return (
      Array.isArray(firstPoly) &&
      firstPoly.length > 0 &&
      Array.isArray(firstPoly[0]) &&
      firstPoly[0].length >= 4
    );
  }
  return false;
}

function extractCentroidFromGeoJsonGeometry(
  geometry: unknown
): [number, number] | undefined {
  if (!geometry || typeof geometry !== 'object') return undefined;
  const g = geometry as { type?: unknown; coordinates?: unknown };

  if (g.type === 'Point' && Array.isArray(g.coordinates) && g.coordinates.length >= 2) {
    const valid = extractValidLngLat(
      [Number(g.coordinates[0]), Number(g.coordinates[1])],
      NULL_ISLAND_EPSILON_1E4
    );
    return valid ?? undefined;
  }

  let ring: Position[] | undefined;
  if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
    ring = (g.coordinates as Position[][])[0];
  } else if (g.type === 'MultiPolygon' && Array.isArray(g.coordinates)) {
    ring = (g.coordinates as Position[][][])[0]?.[0];
  }

  if (!ring || ring.length < 4) return undefined;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  // Exclude closing duplicate vertex if ring is closed
  const limit =
    ring.length > 4 &&
    ring[0][0] === ring[ring.length - 1][0] &&
    ring[0][1] === ring[ring.length - 1][1]
      ? ring.length - 1
      : ring.length;

  for (let i = 0; i < limit; i++) {
    const pt = extractValidLngLat([Number(ring[i][0]), Number(ring[i][1])], NULL_ISLAND_EPSILON_1E4);
    if (pt) {
      sumLng += pt[0];
      sumLat += pt[1];
      count += 1;
    }
  }

  if (count === 0) return undefined;
  const avgLng = Number((sumLng / count).toFixed(6));
  const avgLat = Number((sumLat / count).toFixed(6));
  const centroid = extractValidLngLat([avgLng, avgLat], NULL_ISLAND_EPSILON_1E4);
  return centroid ?? undefined;
}

interface LiveHydratedParcel {
  readonly sg26: string;
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly coordinates?: readonly [number, number];
  readonly geometry?: Feature<Polygon | MultiPolygon>;
  readonly sourceDatasets: SpatialEvidenceSourceDatasets;
}

type LiveHydrationOutcome =
  | { status: 'found'; parcel: LiveHydratedParcel }
  | { status: 'not_found' }
  | { status: 'unavailable'; reason: string };

/**
 * Persisted spatial evidence adapter with bounded live CoCT SG26 hydration
 * and background refresh via PermitwiseJobService.
 */
export class PersistedParcelEvidenceAdapter implements ParcelEvidenceAdapter {
  private readonly ledger: ISpatialEvidenceLedgerStore;
  private readonly ttlMs: number;
  private readonly refreshAheadMs: number;
  private readonly hydrationTimeoutMs: number;
  private readonly fetchFn: typeof fetch;
  private readonly now: () => Date;
  private readonly jobStore?: IPermitwiseJobStore;
  private readonly onScheduleRefresh?: (sg26: string) => void | Promise<void>;
  private readonly refreshHandler?: (sg26: string) => Promise<void>;
  private readonly autoProcessRefreshJobs: boolean;

  constructor(options: PersistedParcelEvidenceAdapterOptions = {}) {
    this.ledger = options.ledger ?? new MemorySpatialEvidenceLedgerStore();
    this.ttlMs =
      options.ttlMs !== undefined && options.ttlMs > 0
        ? options.ttlMs
        : DEFAULT_SPATIAL_EVIDENCE_TTL_MS;
    this.refreshAheadMs =
      options.refreshAheadMs !== undefined && options.refreshAheadMs >= 0
        ? options.refreshAheadMs
        : DEFAULT_REFRESH_AHEAD_MS;
    this.hydrationTimeoutMs =
      options.hydrationTimeoutMs !== undefined && options.hydrationTimeoutMs > 0
        ? options.hydrationTimeoutMs
        : DEFAULT_HYDRATION_TIMEOUT_MS;
    this.fetchFn = options.fetchFn ?? globalThis.fetch;
    this.now = options.now ?? (() => new Date());
    this.jobStore = options.jobStore;
    this.onScheduleRefresh = options.onScheduleRefresh;
    this.refreshHandler = options.refreshHandler;
    this.autoProcessRefreshJobs = options.autoProcessRefreshJobs ?? true;
  }

  public getTtlMs(): number {
    return this.ttlMs;
  }

  private scheduleBackgroundRefresh(sg26: string): void {
    if (this.onScheduleRefresh) {
      try {
        void Promise.resolve(this.onScheduleRefresh(sg26)).catch(() => {});
      } catch {
        // Non-blocking background scheduling must never fail the request
      }
      return;
    }

    void PermitwiseJobService.enqueueParcelEvidenceRefresh(sg26, {
      store: this.jobStore,
      autoProcessAsync: this.autoProcessRefreshJobs,
      parcelRefreshHandler: this.refreshHandler,
    }).catch(() => {});
  }

  private async fetchZoningForParcel(
    landParcelKey: string | undefined,
    coordinates: readonly [number, number] | undefined
  ): Promise<string | undefined> {
    try {
      const params = new URLSearchParams({
        f: 'geojson',
        outFields: 'SL_LAND_PRCL_KEY,INT_ZONE_CODE,INT_ZONE_DESC,INT_ZONE_VALUE,LU_IZNG_CD_KEY',
        returnGeometry: 'false',
        resultRecordCount: '1',
      });

      if (landParcelKey && landParcelKey.trim().length > 0) {
        const escapedKey = escapeArcGisSqlLiteral(landParcelKey.trim());
        params.set('where', `SL_LAND_PRCL_KEY = '${escapedKey}'`);
      } else if (coordinates) {
        params.set('where', '1=1');
        params.set(
          'geometry',
          JSON.stringify({ x: coordinates[0], y: coordinates[1], spatialReference: { wkid: 4326 } })
        );
        params.set('geometryType', 'esriGeometryPoint');
        params.set('inSR', '4326');
        params.set('spatialRel', 'esriSpatialRelIntersects');
      } else {
        return undefined;
      }

      const url = `${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?${params.toString()}`;
      const res = await this.fetchFn(url, {
        signal: AbortSignal.timeout(Math.min(this.hydrationTimeoutMs, 5_000)),
      });
      if (!res.ok) return undefined;

      const data = (await res.json()) as {
        features?: Array<{ properties?: Record<string, unknown> }>;
      };
      const props = data?.features?.[0]?.properties;
      if (!props) return undefined;
      const raw = String(
        props.INT_ZONE_CODE ?? props.INT_ZONE_VALUE ?? props.INT_ZONE_DESC ?? ''
      ).trim();
      return raw.length > 0 ? raw : undefined;
    } catch {
      return undefined;
    }
  }

  private async hydrateFromLiveCoct(normalizedSg26: string): Promise<LiveHydrationOutcome> {
    const escapedSg26 = escapeArcGisSqlLiteral(normalizedSg26);
    const params = new URLSearchParams({
      f: 'geojson',
      where: `SG26_CODE = '${escapedSg26}'`,
      outFields: PARCEL_OUT_FIELDS,
      returnGeometry: 'true',
      outSR: '4326',
      resultRecordCount: '1',
    });

    const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${params.toString()}`;

    let response: Response;
    try {
      response = await this.fetchFn(url, {
        signal: AbortSignal.timeout(this.hydrationTimeoutMs),
      });
    } catch (err: unknown) {
      const reason = err instanceof Error ? err.message : 'CoCT cadastre fetch failed';
      return { status: 'unavailable', reason };
    }

    if (!response.ok) {
      return {
        status: 'unavailable',
        reason: `CoCT cadastre returned HTTP ${response.status}`,
      };
    }

    let payload: {
      error?: { message?: string };
      features?: Array<{ geometry?: unknown; properties?: Record<string, unknown> }>;
    };
    try {
      payload = (await response.json()) as typeof payload;
    } catch {
      return {
        status: 'unavailable',
        reason: 'CoCT cadastre returned invalid JSON',
      };
    }

    if (payload?.error) {
      return {
        status: 'unavailable',
        reason: payload.error.message || 'CoCT cadastre query error',
      };
    }

    const features = Array.isArray(payload?.features) ? payload.features : [];
    if (features.length === 0) {
      return { status: 'not_found' };
    }

    const feature = features[0];
    const props = feature.properties ?? {};
    const geometry: Feature<Polygon | MultiPolygon> | undefined = isValidPolygonOrMultiPolygon(
      feature.geometry
    )
      ? {
          type: 'Feature',
          properties: {},
          geometry: feature.geometry,
        }
      : undefined;

    const coordinates = extractCentroidFromGeoJsonGeometry(feature.geometry);
    if (!geometry && !coordinates) {
      return {
        status: 'unavailable',
        reason: 'CoCT cadastre feature lacked valid WGS84 geometry or centroid',
      };
    }

    const landParcelKey =
      props.SL_LAND_PRCL_KEY !== undefined && props.SL_LAND_PRCL_KEY !== null
        ? String(props.SL_LAND_PRCL_KEY).trim()
        : undefined;

    let zoningCode =
      typeof props.ZONING === 'string' && props.ZONING.trim().length > 0
        ? props.ZONING.trim()
        : undefined;

    let zoningSource: string | undefined = zoningCode ? 'coct-property-featureserver' : undefined;
    if (!zoningCode) {
      zoningCode = await this.fetchZoningForParcel(landParcelKey, coordinates);
      if (zoningCode) {
        zoningSource = 'coct-zoning-featureserver';
      }
    }

    const geodesicArea = computeGeodesicAreaSqm(geometry ?? feature.geometry);
    const areaSqm = geodesicArea !== undefined ? Math.round(geodesicArea) : undefined;

    const sourceDatasets: SpatialEvidenceSourceDatasets = {
      cadastre: 'coct-property-featureserver',
      ...(zoningSource ? { zoning: zoningSource } : {}),
    };

    return {
      status: 'found',
      parcel: {
        sg26: normalizedSg26,
        ...(zoningCode ? { zoningCode } : {}),
        ...(areaSqm !== undefined ? { areaSqm } : {}),
        ...(coordinates ? { coordinates: Object.freeze([coordinates[0], coordinates[1]]) as readonly [number, number] } : {}),
        ...(geometry ? { geometry } : {}),
        sourceDatasets,
      },
    };
  }

  public async resolveParcel(
    sg26: string,
    options?: ParcelResolveOptions
  ): Promise<AdaptedParcelRecord | null> {
    if (!isValidSg26(sg26)) {
      return null;
    }

    const normalizedSg26 = normalizeSg26(sg26);
    const currentNow = this.now();
    const forceRefresh = Boolean(options?.forceRefresh);

    const existingRecord = await this.ledger.get(normalizedSg26);

    // 1. Fresh persisted ledger hit -> serve SERVER_VERIFIED_SPATIAL snapshot
    //    without repeating upstream ArcGIS queries.
    //    Legacy records missing `areaMethod: 'geodesic_wgs84'` (which could not
    //    be self-healed on read because stored `geometry` was absent) bypass the
    //    cache and trigger a live CoCT hydration.
    const hasVerifiedAreaMethod = existingRecord?.areaMethod === 'geodesic_wgs84';
    if (
      !forceRefresh &&
      existingRecord &&
      hasVerifiedAreaMethod &&
      isLedgerRecordFresh(existingRecord, currentNow)
    ) {
      if (isLedgerRecordExpiringSoon(existingRecord, currentNow, this.refreshAheadMs)) {
        this.scheduleBackgroundRefresh(normalizedSg26);
      }

      const recordObj: AdaptedParcelRecord = {
        sg26: normalizedSg26,
        ...(existingRecord.zoningCode ? { zoningCode: existingRecord.zoningCode } : {}),
        ...(existingRecord.areaSqm !== undefined ? { areaSqm: existingRecord.areaSqm } : {}),
        ...(existingRecord.centroid
          ? {
              coordinates: Object.freeze([
                existingRecord.centroid[0],
                existingRecord.centroid[1],
              ]) as readonly [number, number],
            }
          : {}),
        ...(existingRecord.geometry ? { geometry: existingRecord.geometry } : {}),
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: Object.freeze({}),
        persistedSnapshot: Object.freeze({
          ...(existingRecord.heritageVerdict
            ? { heritageVerdict: existingRecord.heritageVerdict }
            : {}),
          ...(existingRecord.environmentalVerdict
            ? { environmentalVerdict: existingRecord.environmentalVerdict }
            : {}),
          sourceDatasets: existingRecord.sourceDatasets,
          verifiedAt: existingRecord.verifiedAt,
          expiresAt: existingRecord.expiresAt,
        }),
        sourceDatasets: existingRecord.sourceDatasets,
      };
      return Object.freeze(recordObj);
    }

    // 2. Cache miss, expired snapshot, or forced refresh -> bounded live CoCT hydration
    const hydration = await this.hydrateFromLiveCoct(normalizedSg26);

    if (hydration.status === 'found') {
      const hydrated = hydration.parcel;
      const recordObj: AdaptedParcelRecord = {
        sg26: normalizedSg26,
        ...(hydrated.zoningCode ? { zoningCode: hydrated.zoningCode } : {}),
        ...(hydrated.areaSqm !== undefined ? { areaSqm: hydrated.areaSqm } : {}),
        ...(hydrated.coordinates ? { coordinates: hydrated.coordinates } : {}),
        ...(hydrated.geometry ? { geometry: hydrated.geometry } : {}),
        provenance: 'SERVER_VERIFIED_SPATIAL',
        spatialFlags: Object.freeze({}),
        sourceDatasets: hydrated.sourceDatasets,
      };
      return Object.freeze(recordObj);
    }

    // 3. Live refresh failed -> queue async hydration and FAIL CLOSED.
    //    Expired ledger records must NEVER be treated as SERVER_VERIFIED_SPATIAL.
    if (hydration.status === 'unavailable') {
      this.scheduleBackgroundRefresh(normalizedSg26);
    }

    if (existingRecord) {
      // Preserve only non-attested zoning/area metadata so departure delta calculations
      // can still report envelope variances while failing closed to INSUFFICIENT_EVIDENCE.
      const degradedRecord: AdaptedParcelRecord = {
        sg26: normalizedSg26,
        ...(existingRecord.zoningCode ? { zoningCode: existingRecord.zoningCode } : {}),
        ...(existingRecord.areaMethod === 'geodesic_wgs84' && existingRecord.areaSqm !== undefined
          ? { areaSqm: existingRecord.areaSqm }
          : {}),
        provenance: 'USER_SUPPLIED_UNVERIFIED',
        spatialFlags: Object.freeze({}),
      };
      return Object.freeze(degradedRecord);
    }

    return null;
  }

  public async persistSnapshot(record: SpatialEvidenceLedgerRecord): Promise<void> {
    if (!isValidSg26(record.sg26)) return;
    await this.ledger.put(record);
  }
}

export function createPersistedParcelEvidenceAdapter(
  options?: PersistedParcelEvidenceAdapterOptions
): PersistedParcelEvidenceAdapter {
  return new PersistedParcelEvidenceAdapter(options);
}

export {
  LiveCoctParcelEvidenceAdapter,
  createLiveCoctParcelEvidenceAdapter,
  type LiveCoctParcelEvidenceAdapterOptions,
} from './LiveCoctParcelEvidenceAdapter';
