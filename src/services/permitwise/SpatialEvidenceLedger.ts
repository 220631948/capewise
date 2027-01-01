/**
 * ============================================================
 * FILE: src/services/permitwise/SpatialEvidenceLedger.ts
 * PURPOSE:
 *   Persistent spatial evidence ledger for PermitWise statutory
 *   parcel screening. Stores verified City of Cape Town SG26 parcel
 *   geometry, EPSG:4326 centroid coordinates, zoning code, area,
 *   live heritage and environmental sub-screener verdicts, source
 *   dataset identifiers, and verifiedAt / expiresAt TTL metadata.
 *
 * RESPONSIBILITIES:
 *   - Define the canonical SpatialEvidenceLedgerRecord schema
 *   - Enforce strict TTL freshness and refresh-ahead window checks
 *   - Store only statutory parcel metadata and screening verdicts
 *     (zero user PII or principal-to-parcel associations)
 *   - Provide MemorySpatialEvidenceLedgerStore and
 *     FirestoreSpatialEvidenceLedgerStore implementations
 *   - Serialize GeoJSON polygon geometries safely for Firestore
 *     (avoiding Firestore nested-array rejection) and strip undefined keys
 *
 * ARCHITECTURE ROLE:
 *   Persistence layer for PersistedParcelEvidenceAdapter and
 *   PermitWiseScreeningOrchestrator in src/services/permitwise/.
 *
 * KEY ELEMENTS:
 *   - SpatialEvidenceLedgerRecord, PersistedHeritageVerdict,
 *     PersistedEnvironmentalVerdict, SpatialEvidenceSourceDatasets
 *   - DEFAULT_SPATIAL_EVIDENCE_TTL_MS, DEFAULT_REFRESH_AHEAD_MS
 *   - isLedgerRecordFresh(), isLedgerRecordExpiringSoon()
 *   - ISpatialEvidenceLedgerStore
 *   - MemorySpatialEvidenceLedgerStore, FirestoreSpatialEvidenceLedgerStore
 *
 * DEPENDENCIES:
 *   - geojson (Feature, Polygon, MultiPolygon)
 *   - ./sg26 (normalizeSg26)
 *   - ../../utils/coordinateGuards (extractValidLngLat, NULL_ISLAND_EPSILON_1E4)
 *   - ./StatutoryHardBlockerService (type-only SubScreenerAdapters)
 *
 * DATA FLOW:
 *   Input:  Normalized SG26 code and verified SpatialEvidenceLedgerRecord
 *   Output: Persisted or retrieved SpatialEvidenceLedgerRecord with TTL checks
 *
 * CHANGE NOTES:
 *   - Created to persist server-verified CoCT parcel geometries and
 *     sub-screener snapshots with explicit TTL expiry.
 *   - Hardened PersistedHeritageVerdict sanitization to strip request-local
 *     NHRA Section 34 fields, bounded MemorySpatialEvidenceLedgerStore with
 *     LRU + TTL eviction, and stopped FirestoreSpatialEvidenceLedgerStore from
 *     mirroring successful writes or resurrecting deleted Firestore records.
 *
 * AI AGENT NOTES:
 *   - Never store user IDs, tenant IDs, emails, or principal-to-parcel
 *     associations in SpatialEvidenceLedgerRecord.
 *   - Coordinates are strictly EPSG:4326 [longitude, latitude] with
 *     Null Island [0, 0] rejection.
 * ============================================================
 */

import type { Feature, MultiPolygon, Polygon } from 'geojson';
import { normalizeSg26 } from './sg26';
import {
  NULL_ISLAND_EPSILON_1E4,
  extractValidLngLat,
} from '../../utils/coordinateGuards';
import { computeGeodesicAreaSqm } from '../../utils/geodesicArea';
import type { SubScreenerAdapters } from './StatutoryHardBlockerService';

export const DEFAULT_SPATIAL_EVIDENCE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const DEFAULT_REFRESH_AHEAD_MS = 2 * 60 * 60 * 1000; // 2 hours before expiry
export const DEFAULT_MEMORY_LEDGER_MAX_ENTRIES = 500;

export type PersistedHeritageVerdict = Pick<
  NonNullable<SubScreenerAdapters['heritageScreener']>,
  'verdict' | 'grade'
> & {
  datasetId?: string;
  dataSource?: string;
  retrievedAt?: string;
};

export type PersistedEnvironmentalVerdict = NonNullable<
  SubScreenerAdapters['environmentalScreener']
> & {
  datasetId?: string;
  dataSource?: string;
  evaluatedAt?: string;
};

export interface SpatialEvidenceSourceDatasets {
  readonly cadastre?: string;
  readonly zoning?: string;
  readonly heritage?: string;
  readonly environmental?: string;
}

export type SpatialEvidenceAreaMethod = 'geodesic_wgs84';

/**
 * Statutory-only persisted snapshot for a Cape Town SG26 parcel.
 * Deliberately excludes all user PII and principal-to-parcel associations.
 */
export interface SpatialEvidenceLedgerRecord {
  readonly sg26: string;
  readonly geometry?: Feature<Polygon | MultiPolygon>;
  readonly centroid?: readonly [number, number];
  readonly zoningCode?: string;
  readonly areaSqm?: number;
  readonly areaMethod?: SpatialEvidenceAreaMethod;
  readonly heritageVerdict?: PersistedHeritageVerdict;
  readonly environmentalVerdict?: PersistedEnvironmentalVerdict;
  readonly sourceDatasets: SpatialEvidenceSourceDatasets;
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
 * Returns true strictly when a ledger record has valid ISO timestamps and
 * its explicit expiresAt deadline is strictly in the future relative to `now`.
 */
export function isLedgerRecordFresh(
  record: SpatialEvidenceLedgerRecord | null | undefined,
  now: Date = new Date()
): boolean {
  if (!record || typeof record.verifiedAt !== 'string' || typeof record.expiresAt !== 'string') {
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
  return expiresMs > nowMs;
}

/**
 * Returns true when a ledger record is still fresh, but its remaining TTL
 * falls within `refreshAheadMs` and should trigger asynchronous background refresh.
 */
export function isLedgerRecordExpiringSoon(
  record: SpatialEvidenceLedgerRecord | null | undefined,
  now: Date = new Date(),
  refreshAheadMs: number = DEFAULT_REFRESH_AHEAD_MS
): boolean {
  if (!isLedgerRecordFresh(record, now) || !record) {
    return false;
  }
  const expiresMs = Date.parse(record.expiresAt);
  const remainingMs = expiresMs - now.getTime();
  return remainingMs <= Math.max(0, refreshAheadMs);
}

/**
 * Sanitizes and clones a SpatialEvidenceLedgerRecord so only statutory parcel
 * fields are persisted and invalid/Null-Island coordinates are dropped.
 */
function sanitizeLedgerRecord(record: SpatialEvidenceLedgerRecord): SpatialEvidenceLedgerRecord {
  const sg26 = normalizeSg26(record.sg26);
  const validCentroid = record.centroid
    ? extractValidLngLat([record.centroid[0], record.centroid[1]], NULL_ISLAND_EPSILON_1E4)
    : null;

  const clean: Record<string, unknown> = {
    sg26,
    sourceDatasets: {
      ...(record.sourceDatasets.cadastre ? { cadastre: record.sourceDatasets.cadastre } : {}),
      ...(record.sourceDatasets.zoning ? { zoning: record.sourceDatasets.zoning } : {}),
      ...(record.sourceDatasets.heritage ? { heritage: record.sourceDatasets.heritage } : {}),
      ...(record.sourceDatasets.environmental
        ? { environmental: record.sourceDatasets.environmental }
        : {}),
    },
    verifiedAt: record.verifiedAt,
    expiresAt: record.expiresAt,
    ttlMs: record.ttlMs,
  };

  if (record.geometry) {
    clean.geometry = record.geometry;
  }
  if (validCentroid) {
    clean.centroid = [validCentroid[0], validCentroid[1]] as const;
  }
  if (typeof record.zoningCode === 'string' && record.zoningCode.trim().length > 0) {
    clean.zoningCode = record.zoningCode.trim();
  }
  if (record.areaMethod === 'geodesic_wgs84') {
    clean.areaMethod = 'geodesic_wgs84';
    if (typeof record.areaSqm === 'number' && Number.isFinite(record.areaSqm) && record.areaSqm > 0) {
      clean.areaSqm = record.areaSqm;
    }
  } else if (record.geometry) {
    const geodesicArea = computeGeodesicAreaSqm(record.geometry);
    if (geodesicArea !== undefined) {
      clean.areaSqm = Math.round(geodesicArea);
      clean.areaMethod = 'geodesic_wgs84';
    }
  } else if (
    typeof record.areaSqm === 'number' &&
    Number.isFinite(record.areaSqm) &&
    record.areaSqm > 0
  ) {
    clean.areaSqm = record.areaSqm;
  }
  if (record.heritageVerdict) {
    const rawHeritage = record.heritageVerdict as Record<string, unknown>;
    const cleanHeritage: Record<string, unknown> = {};
    if (typeof rawHeritage.verdict === 'string' && rawHeritage.verdict.length > 0) {
      cleanHeritage.verdict = rawHeritage.verdict;
    }
    if (typeof rawHeritage.grade === 'string' && rawHeritage.grade.trim().length > 0) {
      cleanHeritage.grade = rawHeritage.grade.trim();
    }
    if (typeof rawHeritage.datasetId === 'string' && rawHeritage.datasetId.length > 0) {
      cleanHeritage.datasetId = rawHeritage.datasetId;
    }
    if (typeof rawHeritage.dataSource === 'string' && rawHeritage.dataSource.length > 0) {
      cleanHeritage.dataSource = rawHeritage.dataSource;
    }
    if (typeof rawHeritage.retrievedAt === 'string' && rawHeritage.retrievedAt.length > 0) {
      cleanHeritage.retrievedAt = rawHeritage.retrievedAt;
    }
    clean.heritageVerdict = cleanHeritage;
  }
  if (record.environmentalVerdict) {
    clean.environmentalVerdict = {
      ...record.environmentalVerdict,
      ...(record.environmentalVerdict.hazardTypes
        ? { hazardTypes: [...record.environmentalVerdict.hazardTypes] }
        : {}),
    };
  }

  return clean as unknown as SpatialEvidenceLedgerRecord;
}

export interface MemorySpatialEvidenceLedgerStoreOptions {
  maxEntries?: number;
  ttlMs?: number;
  now?: () => Date;
}

interface MemoryLedgerEntry {
  record: SpatialEvidenceLedgerRecord;
  expiresAtMs: number;
}

/**
 * Bounded in-memory spatial evidence ledger store with LRU and TTL eviction
 * (used for unit tests, local dev, and L1 fallback when Firestore is unavailable).
 */
export class MemorySpatialEvidenceLedgerStore implements ISpatialEvidenceLedgerStore {
  private readonly records = new Map<string, MemoryLedgerEntry>();
  private readonly maxEntries: number;
  private readonly maxTtlMs: number;
  private readonly now: () => Date;

  constructor(options: MemorySpatialEvidenceLedgerStoreOptions = {}) {
    const configuredMax = options.maxEntries;
    this.maxEntries =
      typeof configuredMax === 'number' && Number.isFinite(configuredMax) && configuredMax >= 1
        ? Math.floor(configuredMax)
        : DEFAULT_MEMORY_LEDGER_MAX_ENTRIES;

    const configuredTtl = options.ttlMs;
    this.maxTtlMs =
      typeof configuredTtl === 'number' && Number.isFinite(configuredTtl) && configuredTtl > 0
        ? Math.floor(configuredTtl)
        : DEFAULT_SPATIAL_EVIDENCE_TTL_MS;

    this.now = options.now ?? (() => new Date());
  }

  private pruneExpired(nowMs: number): void {
    for (const [key, entry] of this.records.entries()) {
      if (nowMs >= entry.expiresAtMs) {
        this.records.delete(key);
      }
    }
  }

  public async get(sg26: string): Promise<SpatialEvidenceLedgerRecord | null> {
    const key = normalizeSg26(sg26);
    if (!key) return null;
    const found = this.records.get(key);
    if (!found) return null;

    const nowMs = this.now().getTime();
    if (nowMs >= found.expiresAtMs) {
      this.records.delete(key);
      return null;
    }

    // Refresh LRU recency on hit
    this.records.delete(key);
    this.records.set(key, found);
    return sanitizeLedgerRecord(found.record);
  }

  public async put(record: SpatialEvidenceLedgerRecord): Promise<void> {
    const clean = sanitizeLedgerRecord(record);
    if (!clean.sg26) return;

    const nowMs = this.now().getTime();
    this.pruneExpired(nowMs);

    const recordTtlMs =
      typeof clean.ttlMs === 'number' && Number.isFinite(clean.ttlMs) && clean.ttlMs > 0
        ? clean.ttlMs
        : this.maxTtlMs;
    const boundedTtlMs = Math.min(recordTtlMs, this.maxTtlMs);
    const parsedExpiresMs = Date.parse(clean.expiresAt);
    const expiresAtMs =
      Number.isFinite(parsedExpiresMs) && parsedExpiresMs > nowMs
        ? Math.min(parsedExpiresMs, nowMs + boundedTtlMs)
        : nowMs + boundedTtlMs;

    // Delete existing key first so re-insertion refreshes LRU order
    if (this.records.has(clean.sg26)) {
      this.records.delete(clean.sg26);
    }

    while (this.records.size >= this.maxEntries) {
      const oldestKey = this.records.keys().next().value;
      if (oldestKey === undefined) break;
      this.records.delete(oldestKey);
    }

    this.records.set(clean.sg26, { record: clean, expiresAtMs });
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
    this.pruneExpired(this.now().getTime());
    return this.records.size;
  }
}

export interface FirestoreLikeDoc {
  get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }>;
  set: (data: Record<string, unknown>) => Promise<unknown>;
  delete?: () => Promise<unknown>;
}

export interface FirestoreLikeCollection {
  doc: (id: string) => FirestoreLikeDoc;
}

export interface FirestoreLikeDb {
  collection: (name: string) => FirestoreLikeCollection;
}

export interface FirestoreSpatialEvidenceLedgerStoreDeps {
  db?: FirestoreLikeDb | null;
  getDb?: () => FirestoreLikeDb | null;
  collectionName?: string;
  fallbackStore?: ISpatialEvidenceLedgerStore;
}

function stripUndefinedDeep(value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map(stripUndefinedDeep);
  }
  if (value !== null && typeof value === 'object' && !(value instanceof Date)) {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .filter(([, entry]) => entry !== undefined)
        .map(([key, entry]) => [key, stripUndefinedDeep(entry)])
    );
  }
  return value;
}

/**
 * Firestore-backed spatial evidence ledger store.
 *
 * Serializes GeoJSON polygon geometry to `geometryJson` so Firestore never
 * rejects nested GeoJSON coordinate arrays, and gracefully falls back to an
 * in-memory store when Firestore is not initialized.
 */
export class FirestoreSpatialEvidenceLedgerStore implements ISpatialEvidenceLedgerStore {
  private readonly db?: FirestoreLikeDb | null;
  private readonly getDb?: () => FirestoreLikeDb | null;
  private readonly collectionName: string;
  private readonly fallbackStore: ISpatialEvidenceLedgerStore;

  constructor(deps: FirestoreSpatialEvidenceLedgerStoreDeps = {}) {
    this.db = deps.db;
    this.getDb = deps.getDb;
    this.collectionName = deps.collectionName ?? 'spatial_evidence_ledger';
    this.fallbackStore = deps.fallbackStore ?? new MemorySpatialEvidenceLedgerStore();
  }

  private resolveDb(): FirestoreLikeDb | null {
    if (this.getDb) {
      return this.getDb() ?? null;
    }
    return this.db ?? null;
  }

  public async get(sg26: string): Promise<SpatialEvidenceLedgerRecord | null> {
    const key = normalizeSg26(sg26);
    if (!key) return null;

    const db = this.resolveDb();
    if (!db) {
      return this.fallbackStore.get(key);
    }

    try {
      const snap = await db.collection(this.collectionName).doc(key).get();
      if (!snap.exists) {
        return null;
      }
      const raw = snap.data();
      if (!raw || typeof raw !== 'object') {
        return null;
      }

      let geometry: Feature<Polygon | MultiPolygon> | undefined;
      if (typeof raw.geometryJson === 'string' && raw.geometryJson.length > 0) {
        try {
          geometry = JSON.parse(raw.geometryJson) as Feature<Polygon | MultiPolygon>;
        } catch {
          geometry = undefined;
        }
      }

      const record: Record<string, unknown> = {
        sg26: typeof raw.sg26 === 'string' ? raw.sg26 : key,
        sourceDatasets:
          raw.sourceDatasets && typeof raw.sourceDatasets === 'object'
            ? raw.sourceDatasets
            : {},
        verifiedAt: typeof raw.verifiedAt === 'string' ? raw.verifiedAt : '',
        expiresAt: typeof raw.expiresAt === 'string' ? raw.expiresAt : '',
        ttlMs:
          typeof raw.ttlMs === 'number' && Number.isFinite(raw.ttlMs)
            ? raw.ttlMs
            : DEFAULT_SPATIAL_EVIDENCE_TTL_MS,
      };

      if (geometry) record.geometry = geometry;
      if (Array.isArray(raw.centroid) && raw.centroid.length === 2) {
        record.centroid = raw.centroid;
      }
      if (typeof raw.zoningCode === 'string') record.zoningCode = raw.zoningCode;
      if (typeof raw.areaSqm === 'number') record.areaSqm = raw.areaSqm;
      if (raw.areaMethod === 'geodesic_wgs84') record.areaMethod = 'geodesic_wgs84';
      if (raw.heritageVerdict && typeof raw.heritageVerdict === 'object') {
        record.heritageVerdict = raw.heritageVerdict;
      }
      if (raw.environmentalVerdict && typeof raw.environmentalVerdict === 'object') {
        record.environmentalVerdict = raw.environmentalVerdict;
      }

      return sanitizeLedgerRecord(record as unknown as SpatialEvidenceLedgerRecord);
    } catch {
      return this.fallbackStore.get(key);
    }
  }

  public async put(record: SpatialEvidenceLedgerRecord): Promise<void> {
    const clean = sanitizeLedgerRecord(record);
    if (!clean.sg26) return;

    const db = this.resolveDb();
    if (!db) {
      await this.fallbackStore.put(clean);
      return;
    }

    const payload: Record<string, unknown> = {
      sg26: clean.sg26,
      sourceDatasets: clean.sourceDatasets,
      verifiedAt: clean.verifiedAt,
      expiresAt: clean.expiresAt,
      ttlMs: clean.ttlMs,
    };
    if (clean.geometry) {
      payload.geometryJson = JSON.stringify(clean.geometry);
    }
    if (clean.centroid) {
      payload.centroid = [clean.centroid[0], clean.centroid[1]];
    }
    if (clean.zoningCode !== undefined) {
      payload.zoningCode = clean.zoningCode;
    }
    if (clean.areaSqm !== undefined) {
      payload.areaSqm = clean.areaSqm;
    }
    if (clean.areaMethod !== undefined) {
      payload.areaMethod = clean.areaMethod;
    }
    if (clean.heritageVerdict) {
      payload.heritageVerdict = clean.heritageVerdict;
    }
    if (clean.environmentalVerdict) {
      payload.environmentalVerdict = clean.environmentalVerdict;
    }

    try {
      await db
        .collection(this.collectionName)
        .doc(clean.sg26)
        .set(stripUndefinedDeep(payload) as Record<string, unknown>);
    } catch {
      // Persist to bounded fallback store only when Firestore write fails; never crash request path
      await this.fallbackStore.put(clean);
    }
  }

  public async delete(sg26: string): Promise<void> {
    const key = normalizeSg26(sg26);
    if (!key) return;
    if (this.fallbackStore.delete) {
      await this.fallbackStore.delete(key);
    }
    const db = this.resolveDb();
    if (!db) return;
    try {
      const docRef = db.collection(this.collectionName).doc(key);
      if (docRef.delete) {
        await docRef.delete();
      }
    } catch {
      // Best-effort cleanup
    }
  }
}
