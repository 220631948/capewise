/**
 * ============================================================
 * FILE: src/services/permitwise/SpatialEvidenceLedger.ts
 * PURPOSE:
 *   Persisted spatial evidence ledger and PersistedParcelEvidenceAdapter
 *   for live City of Cape Town SG26 cadastral hydration, TTL-bounded
 *   sub-screener snapshot reuse, and deduplicated background refresh
 *   via PermitwiseJobService.
 *
 * RESPONSIBILITIES:
 *   - Store strictly statutory parcel metadata and live screening verdicts
 *     (SG26 geometry, WGS84 centroid, zoning code, area, sub-screener
 *     verdicts, source dataset identifiers, verifiedAt, and expiresAt)
 *     with zero user PII or principal-to-parcel associations
 *   - Serve fresh SERVER_VERIFIED_SPATIAL snapshots within TTL without
 *     repeating upstream ArcGIS FeatureServer or sub-screener queries
 *   - Trigger bounded live CoCT ArcGIS SG26_CODE hydration on cache miss
 *     or expiry, with strict SG26 validation and SQL literal escaping
 *   - Enqueue deduplicated background refresh via PermitwiseJobService
 *     when snapshots approach expiry or live hydration fails
 *   - Fail closed on expired snapshots when live refresh fails (never
 *     treating expired records as SERVER_VERIFIED_SPATIAL)
 *
 * ARCHITECTURE ROLE:
 *   Production ParcelEvidenceAdapter wired into PermitWiseScreeningOrchestrator
 *   in server.ts for /api/permitwise/parcels/:sg26/blockers and
 *   /api/permitwise/parcels/:sg26/departure-eval.
 *
 * KEY ELEMENTS:
 *   - SpatialEvidenceLedgerRecord, ISpatialEvidenceLedgerStore
 *   - InMemorySpatialEvidenceLedgerStore, FirestoreSpatialEvidenceLedgerStore
 *   - isLedgerRecordFresh(), isLedgerRecordExpiringSoon()
 *   - hydrateLiveCoctParcelBySg26()
 *   - PersistedParcelEvidenceAdapter, createPersistedParcelEvidenceAdapter()
 *
 * DEPENDENCIES:
 *   - geojson (type-only)
 *   - ../../config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - ../../source_connectors/cctOpenDataClient (PARCEL_OUT_FIELDS)
 *   - ../../utils/coordinateGuards (NULL_ISLAND_EPSILON_1E4, extractValidLngLat, isValidLngLat)
 *   - ./sg26 (isValidSg26, normalizeSg26)
 *   - ./PermitwiseJobService (PermitwiseJobService, PermitwiseJobServiceDeps)
 *   - ./PermitWiseScreeningOrchestrator (type-only)
 *   - ./StatutoryHardBlockerService (type-only)
 *
 * DATA FLOW:
 *   Input:  Validated SG26 cadastral code + optional forceRefresh
 *   Output: AdaptedParcelRecord backed by fresh ledger snapshot or live CoCT
 *           hydration; fails closed to unverified/null when unavailable
 *
 * CHANGE NOTES:
 *   - Created to replace CADASTRE_PARCELS_STORE fixture binding in production
 *     PermitWise screening routes with a persisted TTL-governed spatial ledger.
 *
 * AI AGENT NOTES:
 *   - Never store user IDs, tenant IDs, emails, or principal-to-parcel mappings
 *     in the spatial evidence ledger.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude] with Null Island
 *     [0, 0] rejected.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon, Position } from 'geojson';
import { CCT_OPEN_DATA_CONFIG } from '../../config/cctOpenDataConfig';
import { PARCEL_OUT_FIELDS } from '../../source_connectors/cctOpenDataClient';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
  isValidLngLat,
} from '../../utils/coordinateGuards';
import { isValidSg26, normalizeSg26 } from './sg26';
import {
  PermitwiseJobService,
  type PermitwiseJobServiceDeps,
} from './PermitwiseJobService';
import type {
  AdaptedParcelRecord,
  LayerAttestation,
  ParcelEvidenceAdapter,
  ParcelResolveOptions,
  PersistedScreeningSnapshot,
} from './PermitWiseScreeningOrchestrator';
import type {
  SpatialBlockerContext,
  SubScreenerAdapters,
} from './StatutoryHardBlockerService';

export const SPATIAL_EVIDENCE_LEDGER_COLLECTION = 'spatial_evidence_ledger';
export const DEFAULT_LEDGER_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_LEDGER_REFRESH_WINDOW_MS = 2 * 60 * 60 * 1000; // 2 hours before expiry
export const DEFAULT_HYDRATION_TIMEOUT_MS = 5_000;

export interface SpatialEvidenceLedgerRecord {
  readonly sg26: string;
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly coordinates?: readonly [number, number];
  readonly geometry?: Feature<Polygon | MultiPolygon>;
  readonly provenance: 'SERVER_VERIFIED_SPATIAL';
  readonly spatialFlags: Readonly<Omit<SpatialBlockerContext, 'evidenceProvenance' | 'subScreeners'>>;
  readonly subScreeners: Readonly<SubScreenerAdapters>;
  readonly layers: {
    readonly heritage: LayerAttestation;
    readonly coastal: LayerAttestation;
    readonly flood: LayerAttestation;
  };
  readonly sourceDatasets: readonly string[];
  readonly verifiedAt: string;
  readonly expiresAt: string;
  readonly ttlMs: number;
}

export interface ISpatialEvidenceLedgerStore {
  get(sg26: string): Promise<SpatialEvidenceLedgerRecord | null>;
  put(record: SpatialEvidenceLedgerRecord): Promise<void>;
  delete?(sg26: string): Promise<void>;
}

/**
 * Pure freshness check: a ledger record is fresh only if it carries
 * SERVER_VERIFIED_SPATIAL provenance and valid timestamps with expiresAt > now.
 */
export function isLedgerRecordFresh(
  record: SpatialEvidenceLedgerRecord | null | undefined,
  now: Date = new Date()
): boolean {
  if (!record || record.provenance !== 'SERVER_VERIFIED_SPATIAL') {
    return false;
  }
  const verifiedMs = Date.parse(record.verifiedAt);
  const expiresMs = Date.parse(record.expiresAt);
  const nowMs = now.getTime();
  if (!Number.isFinite(verifiedMs) || !Number.isFinite(expiresMs) || !Number.isFinite(nowMs)) {
    return false;
  }
  if (expiresMs <= verifiedMs) {
    return false;
  }
  return nowMs < expiresMs;
}

/**
 * Returns true when a fresh ledger record is within the pre-expiry background
 * refresh window.
 */
export function isLedgerRecordExpiringSoon(
  record: SpatialEvidenceLedgerRecord | null | undefined,
  now: Date = new Date(),
  refreshWindowMs: number = DEFAULT_LEDGER_REFRESH_WINDOW_MS
): boolean {
  if (!record || !isLedgerRecordFresh(record, now)) {
    return false;
  }
  const expiresMs = Date.parse(record.expiresAt);
  const nowMs = now.getTime();
  return expiresMs - nowMs <= Math.max(0, refreshWindowMs);
}

/**
 * In-memory spatial evidence ledger store (used for unit tests and L1 caching).
 */
export class InMemorySpatialEvidenceLedgerStore implements ISpatialEvidenceLedgerStore {
  private readonly records = new Map<string, SpatialEvidenceLedgerRecord>();

  public async get(sg26: string): Promise<SpatialEvidenceLedgerRecord | null> {
    const key = normalizeSg26(sg26);
    if (!key) return null;
    return this.records.get(key) ?? null;
  }

  public async put(record: SpatialEvidenceLedgerRecord): Promise<void> {
    const key = normalizeSg26(record.sg26);
    if (!key) return;
    this.records.set(key, record);
  }

  public async delete(sg26: string): Promise<void> {
    const key = normalizeSg26(sg26);
    if (!key) return;
    this.records.delete(key);
  }

  public clear(): void {
    this.records.clear();
  }

  public size(): number {
    return this.records.size;
  }
}

export interface FirestoreLikeDocRef {
  get(): Promise<{ exists: boolean; data(): unknown }>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
  delete?(): Promise<unknown>;
}

export interface FirestoreLikeDb {
  collection(name: string): {
    doc(docKey: string): FirestoreLikeDocRef;
  };
}

function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefinedDeep(item)).filter((item) => item !== undefined);
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (v !== undefined) {
        const cleaned = stripUndefinedDeep(v);
        if (cleaned !== undefined) {
          out[k] = cleaned;
        }
      }
    }
    return out;
  }
  return value;
}

/**
 * Firestore-backed spatial evidence ledger store with an in-memory L1 cache.
 * Falls back gracefully to the L1 cache if Firestore is unavailable or offline.
 */
export class FirestoreSpatialEvidenceLedgerStore implements ISpatialEvidenceLedgerStore {
  private readonly getDb: () => FirestoreLikeDb | null;
  private readonly collectionName: string;
  private readonly l1Cache = new InMemorySpatialEvidenceLedgerStore();

  constructor(
    getDb: () => FirestoreLikeDb | null,
    collectionName: string = SPATIAL_EVIDENCE_LEDGER_COLLECTION
  ) {
    this.getDb = getDb;
    this.collectionName = collectionName;
  }

  public async get(sg26: string): Promise<SpatialEvidenceLedgerRecord | null> {
    const key = normalizeSg26(sg26);
    if (!key) return null;

    const cached = await this.l1Cache.get(key);
    if (cached) {
      return cached;
    }

    const db = this.getDb();
    if (!db || typeof db.collection !== 'function') {
      return null;
    }

    try {
      const snap = await db.collection(this.collectionName).doc(key).get();
      if (!snap.exists) return null;
      const raw = snap.data() as SpatialEvidenceLedgerRecord | undefined;
      if (!raw || typeof raw !== 'object' || typeof raw.sg26 !== 'string') {
        return null;
      }
      await this.l1Cache.put(raw);
      return raw;
    } catch {
      return null;
    }
  }

  public async put(record: SpatialEvidenceLedgerRecord): Promise<void> {
    const key = normalizeSg26(record.sg26);
    if (!key) return;

    await this.l1Cache.put(record);

    const db = this.getDb();
    if (!db || typeof db.collection !== 'function') {
      return;
    }

    try {
      const sanitized = stripUndefinedDeep(record) as Record<string, unknown>;
      await db.collection(this.collectionName).doc(key).set(sanitized);
    } catch {
      // Best-effort durable write; L1 cache still retains the verified snapshot.
    }
  }
}

export interface LiveCoctSg26HydrationResult {
  readonly sg26: string;
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly coordinates?: readonly [number, number];
  readonly geometry?: Feature<Polygon | MultiPolygon>;
  readonly sourceDatasets: readonly string[];
}

export interface LiveCoctSg26HydrationOptions {
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

function escapeArcGisSqlLiteral(val: string): string {
  return val.replace(/'/g, "''");
}

function isValidPolygonGeometry(geom: unknown): geom is Polygon | MultiPolygon {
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

function extractCentroid(geometry: Polygon | MultiPolygon): [number, number] | undefined {
  const ring: Position[] | undefined =
    geometry.type === 'Polygon' ? geometry.coordinates[0] : geometry.coordinates[0]?.[0];
  if (!ring || ring.length < 4) return undefined;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (let i = 0; i < ring.length - 1; i++) {
    const pt = extractValidLngLat([ring[i][0], ring[i][1]], NULL_ISLAND_EPSILON_1E4);
    if (pt) {
      sumLng += pt[0];
      sumLat += pt[1];
      count++;
    }
  }
  if (count === 0) return undefined;
  const avgLng = Number((sumLng / count).toFixed(6));
  const avgLat = Number((sumLat / count).toFixed(6));
  return isValidLngLat(avgLng, avgLat, NULL_ISLAND_EPSILON_1E4) ? [avgLng, avgLat] : undefined;
}

async function fetchLiveCoctZoningCode(
  landParcelKey: string | undefined,
  coordinates: readonly [number, number] | undefined,
  fetchFn: typeof fetch,
  timeoutMs: number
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

    const res = await fetchFn(`${CCT_OPEN_DATA_CONFIG.zoningEndpoint}/query?${params.toString()}`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return undefined;
    const json = (await res.json()) as {
      features?: Array<{ properties?: Record<string, unknown> }>;
    };
    const props = json?.features?.[0]?.properties;
    if (!props) return undefined;
    const zone = String(props.INT_ZONE_CODE || props.INT_ZONE_VALUE || props.INT_ZONE_DESC || '').trim();
    return zone.length > 0 ? zone : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Queries live City of Cape Town ArcGIS Property FeatureServer by validated
 * SG26_CODE with SQL literal escaping and bounded timeout.
 * Returns null if the parcel is not found, invalid, or upstream is unreachable.
 */
export async function hydrateLiveCoctParcelBySg26(
  rawSg26: string,
  options?: LiveCoctSg26HydrationOptions
): Promise<LiveCoctSg26HydrationResult | null> {
  if (!isValidSg26(rawSg26)) {
    return null;
  }
  const cleanSg26 = normalizeSg26(rawSg26);
  const escapedSg26 = escapeArcGisSqlLiteral(cleanSg26);
  const fetchFn = options?.fetchFn ?? globalThis.fetch;
  const timeoutMs =
    options?.timeoutMs !== undefined && options.timeoutMs > 0
      ? options.timeoutMs
      : DEFAULT_HYDRATION_TIMEOUT_MS;

  const queryParams = new URLSearchParams({
    f: 'geojson',
    where: `SG26_CODE = '${escapedSg26}'`,
    outFields: PARCEL_OUT_FIELDS,
    returnGeometry: 'true',
    outSR: '4326',
    resultRecordCount: '1',
  });

  const url = `${CCT_OPEN_DATA_CONFIG.parcelsEndpoint}/query?${queryParams.toString()}`;

  let response: Response;
  try {
    response = await fetchFn(url, {
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    return null;
  }

  if (!response.ok) {
    return null;
  }

  let data: {
    error?: unknown;
    features?: Array<{
      geometry?: unknown;
      properties?: Record<string, unknown>;
    }>;
  };
  try {
    data = (await response.json()) as typeof data;
  } catch {
    return null;
  }

  if (data?.error || !Array.isArray(data?.features) || data.features.length === 0) {
    return null;
  }

  const feature = data.features[0];
  const props = feature?.properties ?? {};
  const rawGeom = feature?.geometry;
  const geometry: Feature<Polygon | MultiPolygon> | undefined = isValidPolygonGeometry(rawGeom)
    ? {
        type: 'Feature',
        properties: {},
        geometry: rawGeom,
      }
    : undefined;

  const coordinates = geometry ? extractCentroid(geometry.geometry) : undefined;
  if (!geometry && !coordinates) {
    return null;
  }

  const rawArea = props.Shape__Area ?? props.AREA_SQM ?? props.areaSqm;
  const parsedArea =
    typeof rawArea === 'number'
      ? rawArea
      : typeof rawArea === 'string' && rawArea.trim().length > 0
        ? Number(rawArea)
        : Number.NaN;
  const areaSqm = Number.isFinite(parsedArea) && parsedArea > 0 ? Math.round(parsedArea) : undefined;

  const sourceDatasets: string[] = ['coct-property-featureserver'];
  let zoningCode =
    typeof props.ZONING === 'string' && props.ZONING.trim().length > 0
      ? props.ZONING.trim()
      : undefined;

  if (!zoningCode) {
    const landParcelKey =
      props.SL_LAND_PRCL_KEY !== undefined && props.SL_LAND_PRCL_KEY !== null
        ? String(props.SL_LAND_PRCL_KEY)
        : undefined;
    const enrichedZone = await fetchLiveCoctZoningCode(
      landParcelKey,
      coordinates,
      fetchFn,
      Math.min(timeoutMs, 3_000)
    );
    if (enrichedZone) {
      zoningCode = enrichedZone;
      sourceDatasets.push('coct-zoning-featureserver');
    }
  }

  return Object.freeze({
    sg26: cleanSg26,
    zoningCode,
    areaSqm,
    coordinates: coordinates
      ? (Object.freeze([coordinates[0], coordinates[1]]) as readonly [number, number])
      : undefined,
    geometry,
    sourceDatasets: Object.freeze(sourceDatasets),
  });
}

export type LiveParcelHydratorFn = (
  sg26: string
) => Promise<LiveCoctSg26HydrationResult | null>;

export type BackgroundRefreshEnqueuerFn = (sg26: string) => Promise<unknown> | void;

export interface PersistedParcelEvidenceAdapterOptions {
  ledger: ISpatialEvidenceLedgerStore;
  hydrateParcel?: LiveParcelHydratorFn;
  fetchFn?: typeof fetch;
  hydrationTimeoutMs?: number;
  ttlMs?: number;
  refreshWindowMs?: number;
  now?: () => Date;
  enqueueRefresh?: BackgroundRefreshEnqueuerFn;
  jobServiceDeps?: PermitwiseJobServiceDeps;
}

/**
 * Production ParcelEvidenceAdapter backed by the persisted spatial evidence ledger.
 *
 * - Fresh ledger hits return SERVER_VERIFIED_SPATIAL with persisted sub-screener
 *   snapshots (zero upstream ArcGIS calls). Expiring-soon records trigger a
 *   deduplicated background refresh via PermitwiseJobService.
 * - Cache misses and expired records attempt bounded live CoCT SG26_CODE hydration.
 * - If live hydration fails, expired records are NEVER treated as
 *   SERVER_VERIFIED_SPATIAL: the adapter queues asynchronous hydration and
 *   degrades fail-closed so evaluators emit INSUFFICIENT_EVIDENCE.
 */
export class PersistedParcelEvidenceAdapter implements ParcelEvidenceAdapter {
  private readonly ledger: ISpatialEvidenceLedgerStore;
  private readonly hydrateParcel: LiveParcelHydratorFn;
  private readonly ttlMs: number;
  private readonly refreshWindowMs: number;
  private readonly now: () => Date;
  private readonly enqueueRefresh: BackgroundRefreshEnqueuerFn;

  constructor(options: PersistedParcelEvidenceAdapterOptions) {
    this.ledger = options.ledger;
    this.ttlMs =
      options.ttlMs !== undefined && options.ttlMs > 0 ? options.ttlMs : DEFAULT_LEDGER_TTL_MS;
    this.refreshWindowMs =
      options.refreshWindowMs !== undefined && options.refreshWindowMs >= 0
        ? options.refreshWindowMs
        : DEFAULT_LEDGER_REFRESH_WINDOW_MS;
    this.now = options.now ?? (() => new Date());

    const hydrationTimeoutMs =
      options.hydrationTimeoutMs !== undefined && options.hydrationTimeoutMs > 0
        ? options.hydrationTimeoutMs
        : DEFAULT_HYDRATION_TIMEOUT_MS;

    this.hydrateParcel =
      options.hydrateParcel ??
      ((sg26) =>
        hydrateLiveCoctParcelBySg26(sg26, {
          fetchFn: options.fetchFn,
          timeoutMs: hydrationTimeoutMs,
        }));

    this.enqueueRefresh =
      options.enqueueRefresh ??
      ((sg26) =>
        PermitwiseJobService.enqueueSpatialEvidenceRefresh(sg26, options.jobServiceDeps ?? {}));
  }

  private triggerBackgroundRefresh(sg26: string): void {
    try {
      const pending = this.enqueueRefresh(sg26);
      if (pending && typeof (pending as Promise<unknown>).catch === 'function') {
        (pending as Promise<unknown>).catch(() => {});
      }
    } catch {
      // Background refresh enqueue must never fail the active screening request.
    }
  }

  public async resolveParcel(
    rawSg26: string,
    options?: ParcelResolveOptions
  ): Promise<AdaptedParcelRecord | null> {
    if (!isValidSg26(rawSg26)) {
      return null;
    }
    const cleanSg26 = normalizeSg26(rawSg26);
    const currentNow = this.now();

    const existing = await this.ledger.get(cleanSg26);
    const existingIsFresh = Boolean(existing && isLedgerRecordFresh(existing, currentNow));

    if (existing && existingIsFresh && !options?.forceRefresh) {
      if (isLedgerRecordExpiringSoon(existing, currentNow, this.refreshWindowMs)) {
        this.triggerBackgroundRefresh(cleanSg26);
      }

      return Object.freeze({
        sg26: cleanSg26,
        zoningCode: existing.zoningCode,
        areaSqm: existing.areaSqm,
        coordinates: existing.coordinates,
        geometry: existing.geometry,
        provenance: 'SERVER_VERIFIED_SPATIAL' as const,
        spatialFlags: Object.freeze({ ...existing.spatialFlags }),
        subScreeners: existing.subScreeners,
        layers: existing.layers,
        sourceDatasets: existing.sourceDatasets,
        verifiedAt: existing.verifiedAt,
        expiresAt: existing.expiresAt,
        snapshotFresh: true,
        snapshotExpired: false,
      });
    }

    // Cache miss, expired snapshot, or explicit forceRefresh: attempt bounded live hydration.
    let hydrated: LiveCoctSg26HydrationResult | null = null;
    try {
      hydrated = await this.hydrateParcel(cleanSg26);
    } catch {
      hydrated = null;
    }

    if (hydrated) {
      return Object.freeze({
        sg26: cleanSg26,
        zoningCode: hydrated.zoningCode ?? existing?.zoningCode,
        areaSqm: hydrated.areaSqm ?? existing?.areaSqm,
        coordinates: hydrated.coordinates,
        geometry: hydrated.geometry,
        provenance: 'SERVER_VERIFIED_SPATIAL' as const,
        spatialFlags: Object.freeze({}),
        sourceDatasets: hydrated.sourceDatasets,
        snapshotFresh: false,
        snapshotExpired: false,
      });
    }

    // Live hydration failed: queue asynchronous hydration and fail closed.
    this.triggerBackgroundRefresh(cleanSg26);

    if (existing) {
      // Expired snapshot MUST NEVER be treated as SERVER_VERIFIED_SPATIAL.
      // Return only non-attested cadastral metadata under USER_SUPPLIED_UNVERIFIED
      // with empty spatialFlags and no subScreeners so evaluators fail closed to
      // INSUFFICIENT_EVIDENCE.
      return Object.freeze({
        sg26: cleanSg26,
        zoningCode: existing.zoningCode,
        areaSqm: existing.areaSqm,
        provenance: 'USER_SUPPLIED_UNVERIFIED' as const,
        spatialFlags: Object.freeze({}),
        snapshotFresh: false,
        snapshotExpired: true,
      });
    }

    return null;
  }

  public async persistScreeningSnapshot(snapshot: PersistedScreeningSnapshot): Promise<void> {
    if (!isValidSg26(snapshot.sg26) || snapshot.provenance !== 'SERVER_VERIFIED_SPATIAL') {
      return;
    }
    const cleanSg26 = normalizeSg26(snapshot.sg26);
    const verifiedMs = Date.parse(snapshot.verifiedAt);
    const baseMs = Number.isFinite(verifiedMs) ? verifiedMs : this.now().getTime();
    const verifiedAt = new Date(baseMs).toISOString();
    const expiresAt = new Date(baseMs + this.ttlMs).toISOString();

    const record: SpatialEvidenceLedgerRecord = Object.freeze({
      sg26: cleanSg26,
      zoningCode: snapshot.zoningCode,
      areaSqm: snapshot.areaSqm,
      coordinates: snapshot.coordinates,
      geometry: snapshot.geometry,
      provenance: 'SERVER_VERIFIED_SPATIAL' as const,
      spatialFlags: Object.freeze({ ...snapshot.spatialFlags }),
      subScreeners: snapshot.subScreeners,
      layers: snapshot.layers,
      sourceDatasets: Object.freeze([...snapshot.sourceDatasets]),
      verifiedAt,
      expiresAt,
      ttlMs: this.ttlMs,
    });

    await this.ledger.put(record);
  }
}

export function createPersistedParcelEvidenceAdapter(
  options: PersistedParcelEvidenceAdapterOptions
): PersistedParcelEvidenceAdapter {
  return new PersistedParcelEvidenceAdapter(options);
}

export {
  LiveCoctParcelEvidenceAdapter,
  createLiveCoctParcelEvidenceAdapter,
  type LiveCoctParcelEvidenceAdapterOptions,
} from './LiveCoctParcelEvidenceAdapter';
