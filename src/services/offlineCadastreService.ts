/**
 * ============================================================
 * FILE: src/services/offlineCadastreService.ts
 * PURPOSE:
 *   Provides an offline-first client cadastre caching layer using browser IndexedDB
 *   (with seamless in-memory fallback for private browsing and testing environments).
 *   Enables instant 0ms address, street synonym, and Erf lookups without external
 *   network dependencies.
 *
 * RESPONSIBILITIES:
 *   - Manage IndexedDB database 'capewise-cadastre-offline-v1' with partitioned stores:
 *     'records' (lightweight search metadata), 'geometries' (lazy-loaded polygons),
 *     and 'shards' (hierarchical suburb ingestion state).
 *   - Enforce strict EPSG:4326 [longitude, latitude] spatial invariants, Cape Town
 *     metropolitan bounding box ([18.2, 19.1] lon, [-34.4, -33.5] lat), and Null-Island rejection.
 *   - Execute street synonym normalization ('rd' <-> 'road', 'st' <-> 'street', etc.)
 *     and token intersection scoring prioritizing exact Erf numbers before street addresses.
 *   - Provide progressive background hydration via dedicated Web Worker (cadastreHydrationWorker.ts)
 *     on requestIdleCallback ensuring 0 main-thread contention.
 *   - Lazy-load full polygon/MultiPolygon geometries on demand.
 *   - Maintain automatic in-memory fallback when IndexedDB is unavailable or blocked.
 *
 * ARCHITECTURE ROLE:
 *   Tier-0 instant local lookup engine sitting in front of Algolia, Google Places,
 *   and remote CCT FeatureServers. Consumed by useErfSearch, OmniSearchPalette,
 *   and GIS map detail drawers.
 *
 * KEY ELEMENTS:
 *   - OfflineParcelMetadata, OfflineParcelGeometry, OfflineShardMetadata interfaces
 *   - searchOfflineCadastre, getOfflineGeometry, getOfflineRecordById, getLastSearchMetrics
 *   - normalizeStreetName, tokenizeAddress, validateCapeTownLngLat, validateCoordinatesArray
 *   - hydrateCadastreRecords, initializeOfflineCadastre, startProgressiveHydration, forceInMemoryFallback
 *   - isIndexedDbSupported, isInMemoryFallbackActive, getOfflineCadastreStats
 *   - STREET_SYNONYMS dictionary and CORE_CAPE_TOWN_SEED_FIXTURES
 *
 * DEPENDENCIES:
 *   - Browser IndexedDB API (when available)
 *   - ../workers/cadastreHydrationWorker (spawned as ES module Web Worker)
 *
 * DATA FLOW:
 *   Input:
 *     Query strings, Erf numbers, street names, coordinates, and seed parcel records
 *   Output:
 *     Lightweight OfflineParcelMetadata[] at 0ms latency, full GeoJSON geometries on demand
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Gated CORE_CAPE_TOWN_SEED_FIXTURES off by default (zero synthetic
 *     records hydrated in production), aligned OfflineShardMetadata with the versioned
 *     suburb shard manifest contract, added staleness detection, delta version checks,
 *     worker-backed syncSuburbShard, client storage budget controls, and deterministic
 *     per-suburb LRU shard eviction across IndexedDB and in-memory fallback modes.
 *   - Wired background Web Worker progressive hydration on requestIdleCallback.
 *   - Fixed clearOfflineCadastre cache reset bug ensuring subsequent initializeOfflineCadastre re-seeds.
 *   - Supported MultiPolygon and Polygon depth auto-detection and vertex validation.
 *   - Enhanced Erf query parsing with suburb hints ('Erf 1029 Retreat') and prefix token immunity.
 *   - Enabled id or erfNumber dual lookup in getOfflineRecordById.
 *   - Precomputed normalized address/suburb strings and lowercase fields at hydration and IndexedDB
 *     warm load; added in-memory secondary indexes (exact erf, erf prefix, token, token prefix,
 *     address word, suburb) and bounded top-K heap selection to eliminate linear scans and per-query regex passes.
 *
 * AI AGENT NOTES:
 *   - Never flip coordinates: EPSG:4326 format is strictly [longitude, latitude].
 *   - Must reject any coordinate with absolute values < 0.0001 (Null Island).
 *   - In-memory fallback must mirror IndexedDB behavior identically.
 *   - Keep DB_VERSION at 1 for backwards compatibility with existing IndexedDB stores.
 * ============================================================
 */

import {
  COCT_CADASTRE_ATTRIBUTION,
  COCT_CADASTRE_CACHE_POLICY,
  COCT_CADASTRE_SOURCE_LICENSE,
  COCT_CADASTRE_STALE_AFTER_MS,
  type OfflineStorageBudget,
  type OfflineStorageBudgetStatus,
  type ShardDeltaCheckResult,
  type SuburbShardManifestEntry,
  type SuburbShardPayload,
} from '../types/cadastreShards';
import {
  handleSyncShardMessage,
  type WorkerSyncShardMessage,
} from '../workers/cadastreHydrationWorker';

export type {
  OfflineStorageBudget,
  OfflineStorageBudgetStatus,
  ShardDeltaCheckResult,
  SuburbShardManifestEntry,
  SuburbShardPayload,
};

export enum OfflineCadastreRecordProvenance {
  SYNTHETIC_SEED = 'synthetic_seed',
  LIVE_SYNCED_CACHE = 'live_synced_cache',
}

export interface OfflineParcelMetadata {
  id: string;
  objectId?: number;
  erfNumber: string;
  suburb: string;
  allotmentArea: string;
  municipality: string;
  address: string;
  zoningCode: string;
  zoningDescription?: string;
  zoningScheme?: string;
  valuationZar?: number;
  extentM2?: number;
  center: { lng: number; lat: number };
  hasGeometry: boolean;
  shardKey: string;
  normalizedTokens: string[];
  normalizedAddress?: string;
  normalizedSuburb?: string;
  addressLower?: string;
  suburbLower?: string;
  provenance: 'offline_cadastre' | 'synthetic_seed_fixture';
  recordProvenance?: OfflineCadastreRecordProvenance;
  isOffline: true;
  isSynthetic?: boolean;
  shardVersion?: number;
  syncedAt?: number;
  updatedAt?: string;
  sourceLicense?: string;
  attribution?: string;
  cachePolicy?: string;
}

export interface OfflineSearchMetrics {
  candidatesEvaluated: number;
  totalRecords: number;
  durationMs: number;
}

export interface OfflineParcelGeometry {
  id: string;
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
}

export interface OfflineShardMetadata {
  shardKey: string;
  suburb: string;
  recordCount: number;
  hydratedAt: number;
  version: number;
  updatedAt?: string;
  sourceLicense?: string;
  checksum?: string;
  attribution?: string;
  cachePolicy?: string;
  estimatedBytes?: number;
  lastAccessedAt?: number;
}

export interface SearchOfflineOptions {
  limit?: number;
  mapCenter?: { lat: number; lng: number };
  suburbFilter?: string;
  /** When false (default), excludes synthetic seed fixture records from search results. */
  includeSynthetic?: boolean;
  includeSyntheticSeeds?: boolean;
  excludeStale?: boolean;
}

export interface OfflineLookupOptions {
  includeSynthetic?: boolean;
  includeSyntheticSeeds?: boolean;
  excludeStale?: boolean;
}

export interface InitializeOfflineCadastreOptions {
  allowSyntheticSeeds?: boolean;
}

export interface OfflineCachePolicy {
  maxRecords: number;
  ttlMs: number;
}

export interface CadastreSeedInput {
  id: string;
  objectId?: number;
  erfNumber: string;
  suburb: string;
  allotmentArea?: string;
  municipality?: string;
  address: string;
  zoningCode: string;
  zoningDescription?: string;
  zoningScheme?: string;
  valuationZar?: number;
  extentM2?: number;
  center: { lng: number; lat: number };
  coordinates?: number[][][] | number[][][][];
  isSynthetic?: boolean;
  shardKey?: string;
  shardVersion?: number;
  recordProvenance?: OfflineCadastreRecordProvenance;
  syncedAt?: number;
  updatedAt?: string;
  sourceLicense?: string;
  attribution?: string;
  cachePolicy?: string;
}

export const DEFAULT_MAX_OFFLINE_RECORDS = 10_000;
export const DEFAULT_OFFLINE_CACHE_TTL_MS = 15 * 60 * 1000; // 15-minute CoCT ODP session cache policy

// Bounding box limits for Cape Town metropolitan municipality
export const CAPE_TOWN_BBOX = {
  minLng: 18.2,
  maxLng: 19.1,
  minLat: -34.4,
  maxLat: -33.5,
};

// Street suffix and synonym mappings
export const STREET_SYNONYMS: Record<string, string> = {
  'rd': 'road',
  'road': 'road',
  'st': 'street',
  'str': 'street',
  'street': 'street',
  'ave': 'avenue',
  'av': 'avenue',
  'avenue': 'avenue',
  'dr': 'drive',
  'drive': 'drive',
  'cres': 'crescent',
  'crescent': 'crescent',
  'cr': 'crescent',
  'cl': 'close',
  'close': 'close',
  'way': 'way',
  'pl': 'place',
  'place': 'place',
  'blvd': 'boulevard',
  'boulevard': 'boulevard',
  'ln': 'lane',
  'lane': 'lane',
  'ct': 'court',
  'court': 'court',
  'hwy': 'highway',
  'highway': 'highway',
  'pkwy': 'parkway',
  'parkway': 'parkway',
};

const DB_NAME = 'capewise-cadastre-offline-v1';
const DB_VERSION = 1;
const STORE_RECORDS = 'records';
const STORE_GEOMETRIES = 'geometries';
const STORE_SHARDS = 'shards';

interface IndexedParcelEntry {
  record: OfflineParcelMetadata;
  normalizedAddress: string;
  normalizedSuburb: string;
  addressLower: string;
  suburbLower: string;
  tokenSet: Set<string>;
  addressWords: Set<string>;
  insertionOrder: number;
}

interface SuburbBucket {
  suburbLower: string;
  normalizedSuburb: string;
  ids: Set<string>;
}

interface ScoredCandidate {
  record: OfflineParcelMetadata;
  score: number;
  insertionOrder: number;
}

// In-memory storage and secondary indexes
const inMemoryRecords = new Map<string, OfflineParcelMetadata>();
const inMemoryEntries = new Map<string, IndexedParcelEntry>();
const inMemoryGeometries = new Map<string, OfflineParcelGeometry>();
const inMemoryShards = new Map<string, OfflineShardMetadata>();

const erfExactIndex = new Map<string, Set<string>>();
const erfPrefixIndex = new Map<string, Set<string>>();
const tokenIndex = new Map<string, Set<string>>();
const tokenPrefixIndex = new Map<string, Set<string>>();
const addressWordIndex = new Map<string, Set<string>>();
const addressWordPrefixIndex = new Map<string, Set<string>>();
const suburbIndex = new Map<string, SuburbBucket>();
const shardRecordIndex = new Map<string, Set<string>>();

export const DEFAULT_OFFLINE_STORAGE_BUDGET: OfflineStorageBudget = {
  maxShards: 25,
  maxRecords: 50_000,
  maxEstimatedBytes: 25 * 1024 * 1024, // 25 MiB conservative IndexedDB budget
};

let storageBudget: OfflineStorageBudget = { ...DEFAULT_OFFLINE_STORAGE_BUDGET };

let nextInsertionOrder = 0;
let lastSearchMetrics: OfflineSearchMetrics = {
  candidatesEvaluated: 0,
  totalRecords: 0,
  durationMs: 0,
};

let forcedFallback = false;
let isInitialized = false;
let isHydrating = false;
let initPromise: Promise<void> | null = null;
let hydrationWorker: Worker | null = null;
let maxOfflineRecords = DEFAULT_MAX_OFFLINE_RECORDS;
let offlineCacheTtlMs = DEFAULT_OFFLINE_CACHE_TTL_MS;
let workerRequestCounter = 0;

interface PendingWorkerRequest {
  resolve: (records: CadastreSeedInput[]) => void;
  reject: (err: Error) => void;
}
const pendingWorkerRequests = new Map<string, PendingWorkerRequest>();

/**
 * Configures bounded LRU capacity and TTL staleness thresholds.
 */
export function configureOfflineCachePolicy(policy: Partial<OfflineCachePolicy>): void {
  if (typeof policy.maxRecords === 'number' && Number.isFinite(policy.maxRecords) && policy.maxRecords >= 1) {
    maxOfflineRecords = Math.floor(policy.maxRecords);
  }
  if (typeof policy.ttlMs === 'number' && Number.isFinite(policy.ttlMs) && policy.ttlMs >= 0) {
    offlineCacheTtlMs = policy.ttlMs;
  }
}

/**
 * Resets cache policy to production defaults.
 */
export function resetOfflineCachePolicy(): void {
  maxOfflineRecords = DEFAULT_MAX_OFFLINE_RECORDS;
  offlineCacheTtlMs = DEFAULT_OFFLINE_CACHE_TTL_MS;
}

/**
 * Returns the active bounded LRU and TTL cache policy.
 */
export function getOfflineCachePolicy(): OfflineCachePolicy {
  return {
    maxRecords: maxOfflineRecords,
    ttlMs: offlineCacheTtlMs,
  };
}

/**
 * Returns true only when synthetic fixture hydration is explicitly authorized
 * (automated tests passing allowSyntheticSeeds: true or explicit demo mode).
 */
export function isSyntheticSeedHydrationAllowed(options?: InitializeOfflineCadastreOptions): boolean {
  if (options?.allowSyntheticSeeds === true) return true;
  if (options?.allowSyntheticSeeds === false) return false;
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
    if (metaEnv?.VITE_ENABLE_DEMO_SEEDS === 'true' || metaEnv?.VITE_DEMO_MODE === 'true') {
      return true;
    }
  } catch {
    // ignore
  }
  if (typeof process !== 'undefined' && process.env?.CAPEWISE_DEMO_MODE === 'true') {
    return true;
  }
  if (
    typeof window !== 'undefined' &&
    (window as unknown as { __CAPEWISE_DEMO_MODE__?: boolean }).__CAPEWISE_DEMO_MODE__ === true
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if an offline cache record has exceeded its staleness window
 * (30-day statutory refresh window for versioned suburb shards; active TTL for live-synced cache)
 * or is a synthetic seed fixture.
 */
export function isOfflineRecordStale(
  record: Pick<OfflineParcelMetadata, 'syncedAt' | 'recordProvenance'> &
    Partial<Pick<OfflineParcelMetadata, 'updatedAt' | 'shardKey' | 'isSynthetic' | 'provenance' | 'shardVersion'>>,
  shardOrNowMs?: OfflineShardMetadata | null | number,
  nowMsArg?: number
): boolean {
  if (
    record.isSynthetic ||
    record.provenance === 'synthetic_seed_fixture' ||
    record.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED
  ) {
    return true;
  }

  const nowMs =
    typeof shardOrNowMs === 'number'
      ? shardOrNowMs
      : typeof nowMsArg === 'number'
        ? nowMsArg
        : Date.now();
  const explicitShard =
    typeof shardOrNowMs === 'object' && shardOrNowMs !== null ? shardOrNowMs : undefined;
  const effectiveShard =
    explicitShard ?? (record.shardKey ? inMemoryShards.get(record.shardKey) ?? null : null);

  const isVersionedShardRecord = Boolean(
    explicitShard ||
      record.shardVersion !== undefined ||
      typeof record.updatedAt === 'string' ||
      effectiveShard?.checksum ||
      effectiveShard?.updatedAt
  );

  if (isVersionedShardRecord) {
    const timestampCandidates: number[] = [];
    if (typeof record.syncedAt === 'number' && Number.isFinite(record.syncedAt)) {
      timestampCandidates.push(record.syncedAt);
    }
    if (typeof record.updatedAt === 'string') {
      const parsed = Date.parse(record.updatedAt);
      if (!Number.isNaN(parsed)) timestampCandidates.push(parsed);
    }
    if (effectiveShard) {
      if (typeof effectiveShard.hydratedAt === 'number' && Number.isFinite(effectiveShard.hydratedAt)) {
        timestampCandidates.push(effectiveShard.hydratedAt);
      }
      if (typeof effectiveShard.updatedAt === 'string') {
        const parsed = Date.parse(effectiveShard.updatedAt);
        if (!Number.isNaN(parsed)) timestampCandidates.push(parsed);
      }
    }
    if (timestampCandidates.length === 0) {
      return true;
    }
    const freshestTs = Math.max(...timestampCandidates);
    return nowMs - freshestTs > COCT_CADASTRE_STALE_AFTER_MS;
  }

  if (typeof record.syncedAt !== 'number' || !Number.isFinite(record.syncedAt)) {
    return true;
  }
  return nowMs - record.syncedAt > offlineCacheTtlMs;
}

function touchRecordLru(id: string): void {
  const rec = inMemoryRecords.get(id);
  if (!rec) return;
  inMemoryRecords.delete(id);
  inMemoryRecords.set(id, rec);
}

function removeRecordFromMemory(id: string): boolean {
  const existing = inMemoryEntries.get(id);
  if (existing) {
    removeEntryFromIndexes(existing);
    inMemoryEntries.delete(id);
  }
  inMemoryGeometries.delete(id);
  return inMemoryRecords.delete(id);
}

async function deleteIdsFromIndexedDb(ids: string[]): Promise<void> {
  if (ids.length === 0 || !isIndexedDbSupported()) return;
  try {
    const db = await openOfflineDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction([STORE_RECORDS, STORE_GEOMETRIES], 'readwrite');
      const recordStore = tx.objectStore(STORE_RECORDS);
      const geomStore = tx.objectStore(STORE_GEOMETRIES);
      for (const id of ids) {
        recordStore.delete(id);
        geomStore.delete(id);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch (e) {
    console.warn('[OfflineCadastre] IndexedDB eviction delete failed:', e);
  }
}

/**
 * Evicts least-recently-used records when the cache exceeds maxOfflineRecords.
 */
async function evictLruOverflow(): Promise<string[]> {
  if (inMemoryRecords.size <= maxOfflineRecords) return [];
  const evictedIds: string[] = [];
  const excess = inMemoryRecords.size - maxOfflineRecords;
  for (const id of inMemoryRecords.keys()) {
    if (evictedIds.length >= excess) break;
    evictedIds.push(id);
  }
  for (const id of evictedIds) {
    removeRecordFromMemory(id);
  }
  await deleteIdsFromIndexedDb(evictedIds);
  return evictedIds;
}

/**
 * Prunes all live-synced cache records older than the configured TTL.
 */
export async function pruneStaleOfflineRecords(nowMs: number = Date.now()): Promise<number> {
  const staleIds: string[] = [];
  for (const [id, rec] of inMemoryRecords.entries()) {
    if (
      rec.recordProvenance !== OfflineCadastreRecordProvenance.SYNTHETIC_SEED &&
      !rec.isSynthetic &&
      isOfflineRecordStale(rec, nowMs)
    ) {
      staleIds.push(id);
    }
  }
  for (const id of staleIds) {
    removeRecordFromMemory(id);
  }
  await deleteIdsFromIndexedDb(staleIds);
  return staleIds.length;
}

function addToMapSet(map: Map<string, Set<string>>, key: string, value: string): boolean {
  let set = map.get(key);
  const created = !set;
  if (!set) {
    set = new Set<string>();
    map.set(key, set);
  }
  set.add(value);
  return created;
}

function removeFromMapSet(map: Map<string, Set<string>>, key: string, value: string): boolean {
  const set = map.get(key);
  if (!set) return false;
  set.delete(value);
  if (set.size === 0) {
    map.delete(key);
    return true;
  }
  return false;
}

function removeEntryFromIndexes(entry: IndexedParcelEntry): void {
  const id = entry.record.id;
  const erf = entry.record.erfNumber;

  if (erf) {
    removeFromMapSet(erfExactIndex, erf, id);
    for (let len = 1; len <= erf.length; len++) {
      removeFromMapSet(erfPrefixIndex, erf.slice(0, len), id);
    }
  }

  for (const token of entry.tokenSet) {
    const emptied = removeFromMapSet(tokenIndex, token, id);
    if (emptied) {
      for (let len = 1; len <= token.length; len++) {
        removeFromMapSet(tokenPrefixIndex, token.slice(0, len), token);
      }
    }
  }

  for (const word of entry.addressWords) {
    const emptied = removeFromMapSet(addressWordIndex, word, id);
    if (emptied) {
      for (let len = 1; len <= word.length; len++) {
        removeFromMapSet(addressWordPrefixIndex, word.slice(0, len), word);
      }
    }
  }

  const suburbBucket = suburbIndex.get(entry.suburbLower);
  if (suburbBucket) {
    suburbBucket.ids.delete(id);
    if (suburbBucket.ids.size === 0) {
      suburbIndex.delete(entry.suburbLower);
    }
  }

  if (entry.record.shardKey) {
    removeFromMapSet(shardRecordIndex, entry.record.shardKey, id);
  }
}

/**
 * Populates any missing precomputed fields (for legacy IndexedDB records) and
 * atomically indexes the record across all in-memory secondary indexes.
 */
function indexRecord(record: OfflineParcelMetadata): IndexedParcelEntry {
  const existing = inMemoryEntries.get(record.id);
  const insertionOrder = existing ? existing.insertionOrder : nextInsertionOrder++;
  if (existing) {
    removeEntryFromIndexes(existing);
  }

  const normalizedAddress = record.normalizedAddress ?? normalizeStreetName(record.address);
  const normalizedSuburb = record.normalizedSuburb ?? normalizeStreetName(record.suburb);
  const addressLower = record.addressLower ?? record.address.toLowerCase();
  const suburbLower = record.suburbLower ?? record.suburb.toLowerCase();

  // Backfill onto record in memory so legacy IndexedDB records never re-normalize
  if (record.normalizedAddress === undefined) record.normalizedAddress = normalizedAddress;
  if (record.normalizedSuburb === undefined) record.normalizedSuburb = normalizedSuburb;
  if (record.addressLower === undefined) record.addressLower = addressLower;
  if (record.suburbLower === undefined) record.suburbLower = suburbLower;
  if (record.recordProvenance === undefined) {
    record.recordProvenance = OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE;
  }
  if (record.syncedAt === undefined) {
    record.syncedAt = Date.now();
  }

  const tokenSet = new Set<string>(record.normalizedTokens || []);
  const addressWords = new Set<string>(
    normalizedAddress ? normalizedAddress.split(' ').filter(Boolean) : []
  );
  const entry: IndexedParcelEntry = {
    record,
    normalizedAddress,
    normalizedSuburb,
    addressLower,
    suburbLower,
    tokenSet,
    addressWords,
    insertionOrder,
  };

  // Delete before re-inserting to move the entry to the MRU tail of the Map
  inMemoryRecords.delete(record.id);
  inMemoryRecords.set(record.id, record);
  inMemoryEntries.set(record.id, entry);
  if (record.shardKey) {
    addToMapSet(shardRecordIndex, record.shardKey, record.id);
  }

  // 1. Exact erf and erf prefix indexes
  const erf = record.erfNumber;
  if (erf) {
    addToMapSet(erfExactIndex, erf, record.id);
    for (let len = 1; len <= erf.length; len++) {
      addToMapSet(erfPrefixIndex, erf.slice(0, len), record.id);
    }
  }

  // 2. Token and token-prefix indexes
  for (const token of tokenSet) {
    if (!token) continue;
    const isNewToken = addToMapSet(tokenIndex, token, record.id);
    if (isNewToken) {
      for (let len = 1; len <= token.length; len++) {
        addToMapSet(tokenPrefixIndex, token.slice(0, len), token);
      }
    }
  }

  // 2b. Normalized address word and prefix indexes (for multi-word substring intersection)
  for (const word of addressWords) {
    const isNewWord = addToMapSet(addressWordIndex, word, record.id);
    if (isNewWord) {
      for (let len = 1; len <= word.length; len++) {
        addToMapSet(addressWordPrefixIndex, word.slice(0, len), word);
      }
    }
  }

  // 3. Suburb index
  let suburbBucket = suburbIndex.get(suburbLower);
  if (!suburbBucket) {
    suburbBucket = {
      suburbLower,
      normalizedSuburb,
      ids: new Set<string>(),
    };
    suburbIndex.set(suburbLower, suburbBucket);
  }
  suburbBucket.ids.add(record.id);

  return entry;
}

/**
 * Returns true if candidate `a` ranks strictly ahead of `b` (higher score,
 * breaking ties by earlier insertion order to match stable baseline sort).
 */
function isBetterCandidate(a: ScoredCandidate, b: ScoredCandidate): boolean {
  return a.score > b.score || (a.score === b.score && a.insertionOrder < b.insertionOrder);
}

/**
 * Inserts a scored candidate into a min-heap bounded to `limit` items.
 * The root (`heap[0]`) is always the worst-ranked element in the current top-K.
 */
function pushTopK(heap: ScoredCandidate[], item: ScoredCandidate, limit: number): void {
  if (limit <= 0) return;

  if (heap.length < limit) {
    heap.push(item);
    let idx = heap.length - 1;
    while (idx > 0) {
      const parent = (idx - 1) >> 1;
      // Min-heap by rank: worse item bubbles up to root
      if (isBetterCandidate(heap[parent], heap[idx])) {
        const tmp = heap[parent];
        heap[parent] = heap[idx];
        heap[idx] = tmp;
        idx = parent;
      } else {
        break;
      }
    }
    return;
  }

  if (!isBetterCandidate(item, heap[0])) {
    return;
  }

  heap[0] = item;
  let idx = 0;
  const len = heap.length;
  while (true) {
    const left = (idx << 1) + 1;
    const right = left + 1;
    let worst = idx;

    if (left < len && isBetterCandidate(heap[worst], heap[left])) {
      worst = left;
    }
    if (right < len && isBetterCandidate(heap[worst], heap[right])) {
      worst = right;
    }
    if (worst !== idx) {
      const tmp = heap[idx];
      heap[idx] = heap[worst];
      heap[worst] = tmp;
      idx = worst;
    } else {
      break;
    }
  }
}

function addSetWithFilter(source: Set<string> | undefined, target: Set<string>, allowedSet?: Set<string>): void {
  if (!source || source.size === 0) return;
  if (!allowedSet) {
    for (const id of source) {
      target.add(id);
    }
    return;
  }
  if (allowedSet.size < source.size) {
    for (const id of allowedSet) {
      if (source.has(id)) target.add(id);
    }
  } else {
    for (const id of source) {
      if (allowedSet.has(id)) target.add(id);
    }
  }
}

/**
 * Returns lightweight diagnostics from the most recent searchOfflineCadastre call.
 */
export function getLastSearchMetrics(): OfflineSearchMetrics {
  return { ...lastSearchMetrics };
}

/**
 * Validates coordinates against EPSG:4326, Null-Island guardrails, and Cape Town BBox.
 */
export function validateCapeTownLngLat(lng: number, lat: number): { valid: boolean; error?: string } {
  if (typeof lng !== 'number' || typeof lat !== 'number' || Number.isNaN(lng) || Number.isNaN(lat)) {
    return { valid: false, error: `Invalid numeric coordinates [${lng}, ${lat}]` };
  }
  if (Math.abs(lng) < 0.0001 && Math.abs(lat) < 0.0001) {
    return { valid: false, error: `Null Island coordinates [${lng}, ${lat}] are invalid.` };
  }
  if (lng < CAPE_TOWN_BBOX.minLng || lng > CAPE_TOWN_BBOX.maxLng || lat < CAPE_TOWN_BBOX.minLat || lat > CAPE_TOWN_BBOX.maxLat) {
    return {
      valid: false,
      error: `Coordinates [${lng}, ${lat}] outside Cape Town metropolitan bbox [${CAPE_TOWN_BBOX.minLng}..${CAPE_TOWN_BBOX.maxLng}, ${CAPE_TOWN_BBOX.minLat}..${CAPE_TOWN_BBOX.maxLat}]`
    };
  }
  return { valid: true };
}

/**
 * Normalizes an individual word or street synonym.
 */
export function normalizeWord(word: string): string {
  const clean = word.toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!clean) return '';
  return STREET_SYNONYMS[clean] || clean;
}

/**
 * Normalizes full street address or text query with street synonyms.
 */
export function normalizeStreetName(text: string): string {
  if (!text) return '';
  const tokens = text
    .toLowerCase()
    .replace(/[,.#/\\-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean)
    .map(normalizeWord)
    .filter(Boolean);
  return tokens.join(' ');
}

/**
 * Tokenizes text into searchable tokens with street synonyms resolved.
 */
export function tokenizeAddress(text: string): string[] {
  if (!text) return [];
  const rawWords = text
    .toLowerCase()
    .replace(/[,.#/\\-]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);

  const tokenSet = new Set<string>();
  for (const word of rawWords) {
    const norm = normalizeWord(word);
    if (norm) {
      tokenSet.add(norm);
    }
    const pureAlphaNum = word.toLowerCase().replace(/[^a-z0-9]/g, '');
    if (pureAlphaNum && pureAlphaNum !== norm) {
      tokenSet.add(pureAlphaNum);
    }
  }
  return Array.from(tokenSet);
}

/**
 * Checks if browser IndexedDB is supported.
 */
export function isIndexedDbSupported(): boolean {
  if (forcedFallback) return false;
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') return false;
  try {
    return !!indexedDB.open;
  } catch {
    return false;
  }
}

/**
 * Checks if in-memory fallback is currently active.
 */
export function isInMemoryFallbackActive(): boolean {
  return forcedFallback || !isIndexedDbSupported();
}

/**
 * Forces in-memory fallback mode (useful for testing incognito/private browsing).
 */
export function forceInMemoryFallback(active: boolean): void {
  forcedFallback = active;
}

/**
 * Opens or upgrades the IndexedDB database.
 */
function openOfflineDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error('IndexedDB unavailable or in fallback mode'));
      return;
    }
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const db = (event.target as IDBOpenDBRequest).result;

        if (!db.objectStoreNames.contains(STORE_RECORDS)) {
          const recordStore = db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
          recordStore.createIndex('erfNumber', 'erfNumber', { unique: false });
          recordStore.createIndex('suburb', 'suburb', { unique: false });
          recordStore.createIndex('shardKey', 'shardKey', { unique: false });
        }

        if (!db.objectStoreNames.contains(STORE_GEOMETRIES)) {
          db.createObjectStore(STORE_GEOMETRIES, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORE_SHARDS)) {
          db.createObjectStore(STORE_SHARDS, { keyPath: 'shardKey' });
        }
      };

      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('IndexedDB blocked'));
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Recursively validates an array of coordinate pairs against EPSG:4326 and Cape Town BBox.
 */
export function validateCoordinatesArray(coords: unknown): { valid: boolean; error?: string } {
  if (!Array.isArray(coords) || coords.length === 0) return { valid: true };
  if (Array.isArray(coords[0]) && typeof coords[0][0] === 'number') {
    for (const pt of coords as number[][]) {
      const check = validateCapeTownLngLat(pt[0], pt[1]);
      if (!check.valid) return check;
    }
    return { valid: true };
  }
  for (const child of coords) {
    const check = validateCoordinatesArray(child);
    if (!check.valid) return check;
  }
  return { valid: true };
}

/**
 * Converts a seed record to an indexed metadata record.
 */
function toOfflineMetadata(input: CadastreSeedInput): { metadata: OfflineParcelMetadata; geometry?: OfflineParcelGeometry } {
  const coordCheck = validateCapeTownLngLat(input.center.lng, input.center.lat);
  if (!coordCheck.valid) {
    throw new Error(`[OfflineCadastre] Cannot index parcel ${input.id}: ${coordCheck.error}`);
  }

  if (input.coordinates && input.coordinates.length > 0) {
    const geomCheck = validateCoordinatesArray(input.coordinates);
    if (!geomCheck.valid) {
      throw new Error(`[OfflineCadastre] Cannot index parcel ${input.id} geometry: ${geomCheck.error}`);
    }
  }

  const suburbNorm = input.suburb.trim().toLowerCase().replace(/[^a-z0-9]/g, '-');
  const shardKey = input.shardKey || `suburb:${suburbNorm}`;

  const addressTokens = tokenizeAddress(input.address);
  const suburbTokens = tokenizeAddress(input.suburb);
  const erfClean = input.erfNumber.toLowerCase();
  const erfTokens = [erfClean, `erf${erfClean}`, 'erf'];

  const allTokens = Array.from(new Set([...erfTokens, ...addressTokens, ...suburbTokens]));
  const normalizedAddress = normalizeStreetName(input.address);
  const normalizedSuburb = normalizeStreetName(input.suburb);
  const addressLower = input.address.toLowerCase();
  const suburbLower = input.suburb.toLowerCase();

  const hasGeom = !!(input.coordinates && input.coordinates.length > 0);
  const isSynthetic =
    Boolean(input.isSynthetic) ||
    input.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;

  const syncedAt =
    typeof input.syncedAt === 'number' && Number.isFinite(input.syncedAt)
      ? input.syncedAt
      : Date.now();
  const recordProvenance =
    input.recordProvenance ??
    (isSynthetic
      ? OfflineCadastreRecordProvenance.SYNTHETIC_SEED
      : OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE);

  const metadata: OfflineParcelMetadata = {
    id: input.id,
    objectId: input.objectId,
    erfNumber: input.erfNumber,
    suburb: input.suburb,
    allotmentArea: input.allotmentArea || input.suburb,
    municipality: input.municipality || 'City of Cape Town',
    address: input.address,
    zoningCode: input.zoningCode,
    zoningDescription: input.zoningDescription,
    zoningScheme: input.zoningScheme || 'DMS 2015',
    valuationZar: input.valuationZar,
    extentM2: input.extentM2,
    center: { lng: input.center.lng, lat: input.center.lat },
    hasGeometry: hasGeom,
    shardKey,
    normalizedTokens: allTokens,
    normalizedAddress,
    normalizedSuburb,
    addressLower,
    suburbLower,
    provenance: isSynthetic ? 'synthetic_seed_fixture' : 'offline_cadastre',
    recordProvenance,
    syncedAt,
    isOffline: true,
    ...(isSynthetic ? { isSynthetic: true } : {}),
    ...(input.shardVersion !== undefined ? { shardVersion: input.shardVersion } : {}),
    ...(input.updatedAt !== undefined ? { updatedAt: input.updatedAt } : {}),
    ...(input.sourceLicense !== undefined ? { sourceLicense: input.sourceLicense } : {}),
    ...(input.attribution !== undefined ? { attribution: input.attribution } : {}),
    ...(input.cachePolicy !== undefined ? { cachePolicy: input.cachePolicy } : {}),
  };

  let geometry: OfflineParcelGeometry | undefined;
  if (hasGeom && input.coordinates) {
    const isMultiPolygon =
      Array.isArray(input.coordinates) &&
      Array.isArray(input.coordinates[0]) &&
      Array.isArray(input.coordinates[0][0]) &&
      Array.isArray(input.coordinates[0][0][0]);

    geometry = {
      id: input.id,
      type: isMultiPolygon ? 'MultiPolygon' : 'Polygon',
      coordinates: input.coordinates,
    };
  }

  return { metadata, geometry };
}

/**
 * Hydrates an array of parcel seed records into IndexedDB and/or in-memory fallback.
 */
export async function hydrateCadastreRecords(seeds: CadastreSeedInput[]): Promise<number> {
  const validItems: { metadata: OfflineParcelMetadata; geometry?: OfflineParcelGeometry }[] = [];

  for (const seed of seeds) {
    try {
      const item = toOfflineMetadata(seed);
      validItems.push(item);
    } catch (err) {
      console.warn('[OfflineCadastre] Invariant rejection on seed item:', err);
    }
  }

  if (validItems.length === 0) return 0;

  const now = Date.now();
  const touchedShards = new Map<string, OfflineShardMetadata>();

  // Always mirror in memory and update secondary indexes for rapid instant cache read
  for (const item of validItems) {
    indexRecord(item.metadata);
    if (item.geometry) {
      inMemoryGeometries.set(item.geometry.id, item.geometry);
    }

    const currentShard = inMemoryShards.get(item.metadata.shardKey);
    const addedBytes = estimateParcelBytes(item.metadata, item.geometry);
    const nextShard: OfflineShardMetadata = {
      shardKey: item.metadata.shardKey,
      suburb: item.metadata.suburb,
      recordCount: shardRecordIndex.get(item.metadata.shardKey)?.size ?? ((currentShard?.recordCount || 0) + 1),
      hydratedAt: now,
      lastAccessedAt: now,
      version: item.metadata.shardVersion ?? currentShard?.version ?? 1,
      updatedAt: item.metadata.updatedAt ?? currentShard?.updatedAt,
      sourceLicense: item.metadata.sourceLicense ?? currentShard?.sourceLicense ?? COCT_CADASTRE_SOURCE_LICENSE,
      checksum: currentShard?.checksum,
      attribution: item.metadata.attribution ?? currentShard?.attribution ?? COCT_CADASTRE_ATTRIBUTION,
      cachePolicy: item.metadata.cachePolicy ?? currentShard?.cachePolicy ?? COCT_CADASTRE_CACHE_POLICY,
      estimatedBytes: (currentShard?.estimatedBytes || 0) + addedBytes,
    };
    inMemoryShards.set(item.metadata.shardKey, nextShard);
    touchedShards.set(item.metadata.shardKey, nextShard);
  }

  // Attempt IndexedDB write if supported
  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS, STORE_GEOMETRIES, STORE_SHARDS], 'readwrite');
        const recordStore = tx.objectStore(STORE_RECORDS);
        const geomStore = tx.objectStore(STORE_GEOMETRIES);
        const shardStore = tx.objectStore(STORE_SHARDS);

        for (const item of validItems) {
          recordStore.put(item.metadata);
          if (item.geometry) {
            geomStore.put(item.geometry);
          }
        }

        for (const shardMeta of touchedShards.values()) {
          shardStore.put(shardMeta);
        }

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[OfflineCadastre] IndexedDB write failed, falling back to memory store:', e);
    }
  }

  // Enforce bounded LRU capacity across memory and IndexedDB
  await evictLruOverflow();

  return validItems.length;
}

/**
 * Searches the offline cadastre at 0ms latency with exact Erf priority and street synonym matching.
 */
export async function searchOfflineCadastre(
  query: string,
  options: SearchOfflineOptions = {}
): Promise<OfflineParcelMetadata[]> {
  const startTime = performance.now();
  const cleanQuery = query.trim();
  if (!cleanQuery) {
    lastSearchMetrics = {
      candidatesEvaluated: 0,
      totalRecords: inMemoryRecords.size,
      durationMs: performance.now() - startTime,
    };
    return [];
  }

  const limit = options.limit || 10;
  const mapCenter = options.mapCenter;
  const suburbFilter = options.suburbFilter?.toLowerCase();

  // Check if query is explicitly an ERF pattern or pure digits
  const isExplicitErf = /^(?:erf|prty|parcel)\b/i.test(cleanQuery);
  const isPureNumeric = /^\d+$/.test(cleanQuery);

  // Parse potential ERF number pattern:
  // e.g. "1029", "erf 1029", "erf #1029", "Erf 1029 Retreat", "1029 Retreat", "erf 1029/1"
  const erfWithHintMatch = cleanQuery.match(/^(?:erf|prty|parcel)?\s*#?\s*([0-9]+(?:[-/][0-9a-zA-Z]+)?)(?:\s+(.*))?$/i);
  let targetErf: string | null = null;
  let erfHint: string | null = null;

  if (erfWithHintMatch) {
    targetErf = erfWithHintMatch[1];
    erfHint = erfWithHintMatch[2]?.trim().toLowerCase() || null;
  } else {
    const embeddedErf = cleanQuery.match(/(?:erf|prty|parcel)\s*#?\s*([0-9]+(?:[-/][0-9a-zA-Z]+)?)/i);
    if (embeddedErf) {
      targetErf = embeddedErf[1];
    } else if (isPureNumeric) {
      targetErf = cleanQuery;
    }
  }

  const queryTokens = tokenizeAddress(cleanQuery);
  // Meaningful tokens filter out erf/parcel query prefix keywords so they do not penalize tokenMatchRatio
  const meaningfulTokens = queryTokens.filter(t => !['erf', 'prty', 'parcel'].includes(t));
  const normalizedQueryString = normalizeStreetName(cleanQuery);

  // If memory store is empty and IndexedDB is active, warm-load persisted records & shards
  if (inMemoryEntries.size === 0 && isIndexedDbSupported()) {
    await warmLoadFromIndexedDB();
  }

  // Warm-load existing synced records from IndexedDB without auto-seeding synthetic fixtures
  if (inMemoryEntries.size === 0 && !isInitialized) {
    await initializeOfflineCadastre();
  }

  // Never auto-seed synthetic fixtures on empty store in production.
  if (inMemoryEntries.size === 0) {
    lastSearchMetrics = {
      candidatesEvaluated: 0,
      totalRecords: 0,
      durationMs: performance.now() - startTime,
    };
    return [];
  }

  const allowSynthetic =
    options.includeSynthetic === true ||
    options.includeSyntheticSeeds === true ||
    (options.includeSynthetic !== false &&
      options.includeSyntheticSeeds !== false &&
      isSyntheticSeedHydrationAllowed());
  const excludeStale = options.excludeStale === true;
  const nowMs = Date.now();

  // Optional suburb filter pre-narrowing via suburbIndex
  let allowedSuburbIds: Set<string> | undefined;
  if (suburbFilter) {
    let firstMatch: Set<string> | undefined;
    for (const bucket of suburbIndex.values()) {
      if (bucket.suburbLower.includes(suburbFilter)) {
        if (!firstMatch && !allowedSuburbIds) {
          firstMatch = bucket.ids;
        } else {
          if (!allowedSuburbIds) {
            allowedSuburbIds = new Set<string>(firstMatch);
          }
          for (const id of bucket.ids) {
            allowedSuburbIds.add(id);
          }
        }
      }
    }
    if (!allowedSuburbIds) {
      allowedSuburbIds = firstMatch;
    }
    if (!allowedSuburbIds || allowedSuburbIds.size === 0) {
      lastSearchMetrics = {
        candidatesEvaluated: 0,
        totalRecords: inMemoryRecords.size,
        durationMs: performance.now() - startTime,
      };
      return [];
    }
  }

  // Resolve candidate record IDs from secondary indexes without copying all records
  const candidateIds = new Set<string>();

  // 1. ERF exact and prefix candidates
  if (targetErf) {
    addSetWithFilter(erfExactIndex.get(targetErf), candidateIds, allowedSuburbIds);
    if (isExplicitErf || isPureNumeric) {
      addSetWithFilter(erfPrefixIndex.get(targetErf), candidateIds, allowedSuburbIds);
    }
  }

  // 2. Token and token-prefix candidates with exact Pigeonhole threshold pruning
  const effectiveTokens = meaningfulTokens.length > 0 ? meaningfulTokens : queryTokens;
  const tokenPrefixMatches: (Set<string> | undefined)[] = new Array(effectiveTokens.length);

  if (effectiveTokens.length > 0) {
    const nonEmptyGroups: { postingSets: Set<string>[]; estimatedSize: number }[] = [];

    for (let i = 0; i < effectiveTokens.length; i++) {
      const qToken = effectiveTokens[i];
      const matchingTokens = tokenPrefixIndex.get(qToken);
      tokenPrefixMatches[i] =
        matchingTokens && (matchingTokens.size > 1 || !matchingTokens.has(qToken))
          ? matchingTokens
          : undefined;

      if (matchingTokens && matchingTokens.size > 0) {
        const postingSets: Set<string>[] = [];
        let estimatedSize = 0;
        for (const matchedToken of matchingTokens) {
          const ids = tokenIndex.get(matchedToken);
          if (ids && ids.size > 0) {
            postingSets.push(ids);
            estimatedSize += ids.size;
          }
        }
        if (estimatedSize > 0) {
          nonEmptyGroups.push({ postingSets, estimatedSize });
        }
      }
    }

    // A record earns token-intersection points only if matchedTokens >= 0.5 * k,
    // which requires appearing in at least m = ceil(0.5 * k) distinct token posting groups.
    // Empty groups contribute 0 matches, so only non-empty groups can satisfy m:
    // - If nonEmptyGroups.length < m: no record can reach tokenMatchRatio >= 0.5.
    // - If nonEmptyGroups.length === m: every qualifying record must appear in ALL m groups.
    // - Otherwise: by Pigeonhole Principle, every qualifying record must appear in at least
    //   one of the (nonEmptyGroups.length - m + 1) smallest non-empty posting groups.
    const minTokenMatches = Math.ceil(effectiveTokens.length * 0.5);

    if (nonEmptyGroups.length >= minTokenMatches) {
      nonEmptyGroups.sort((a, b) => a.estimatedSize - b.estimatedSize);

      if (nonEmptyGroups.length === minTokenMatches && nonEmptyGroups.length > 1) {
        const isInGroup = (id: string, groupIdx: number): boolean => {
          for (const set of nonEmptyGroups[groupIdx].postingSets) {
            if (set.has(id)) return true;
          }
          return false;
        };

        if (allowedSuburbIds && allowedSuburbIds.size < nonEmptyGroups[0].estimatedSize) {
          for (const id of allowedSuburbIds) {
            if (candidateIds.has(id)) continue;
            let inAllGroups = true;
            for (let g = 0; g < nonEmptyGroups.length; g++) {
              if (!isInGroup(id, g)) {
                inAllGroups = false;
                break;
              }
            }
            if (inAllGroups) candidateIds.add(id);
          }
        } else {
          for (const sourceSet of nonEmptyGroups[0].postingSets) {
            for (const id of sourceSet) {
              if (allowedSuburbIds && !allowedSuburbIds.has(id)) continue;
              if (candidateIds.has(id)) continue;
              let inAllGroups = true;
              for (let g = 1; g < nonEmptyGroups.length; g++) {
                if (!isInGroup(id, g)) {
                  inAllGroups = false;
                  break;
                }
              }
              if (inAllGroups) candidateIds.add(id);
            }
          }
        }
      } else {
        const groupsToInspect = nonEmptyGroups.length - minTokenMatches + 1;
        for (let i = 0; i < groupsToInspect; i++) {
          for (const ids of nonEmptyGroups[i].postingSets) {
            addSetWithFilter(ids, candidateIds, allowedSuburbIds);
          }
        }
      }
    }
  }

  // 3. Multi-word address substring candidates (entry.normalizedAddress.includes(normalizedQueryString))
  // Because normalizedAddress and normalizedQueryString are space-delimited normalized words,
  // any substring match of "w0 w1 ... wk" must align on spaces: a record must contain a word
  // ending with w0, every interior word w1..w(k-1) verbatim, and a word starting with wk.
  // Intersecting these word-position posting groups avoids flooding candidateIds with high-frequency
  // street suffixes like "road" or "street".
  if (normalizedQueryString.length >= 2) {
    const normWords = normalizedQueryString.split(' ');
    if (normWords.length >= 2) {
      const positionGroups: { sets: Set<string>[]; estimatedSize: number }[] = [];
      let impossible = false;

      for (let i = 0; i < normWords.length; i++) {
        const word = normWords[i];
        const sets: Set<string>[] = [];
        let estimatedSize = 0;

        if (i === 0) {
          for (const [indexedWord, postingSet] of addressWordIndex.entries()) {
            if (indexedWord.endsWith(word)) {
              sets.push(postingSet);
              estimatedSize += postingSet.size;
            }
          }
        } else if (i === normWords.length - 1) {
          const matchingWords = addressWordPrefixIndex.get(word);
          if (matchingWords) {
            for (const mw of matchingWords) {
              const postingSet = addressWordIndex.get(mw);
              if (postingSet) {
                sets.push(postingSet);
                estimatedSize += postingSet.size;
              }
            }
          }
        } else {
          const postingSet = addressWordIndex.get(word);
          if (postingSet) {
            sets.push(postingSet);
            estimatedSize = postingSet.size;
          }
        }

        if (estimatedSize === 0) {
          impossible = true;
          break;
        }
        positionGroups.push({ sets, estimatedSize });
      }

      if (!impossible && positionGroups.length >= 2) {
        positionGroups.sort((a, b) => a.estimatedSize - b.estimatedSize);
        const smallest = positionGroups[0];
        const otherGroups = positionGroups.slice(1);

        for (const postingSet of smallest.sets) {
          for (const id of postingSet) {
            if (candidateIds.has(id)) continue;
            if (allowedSuburbIds && !allowedSuburbIds.has(id)) continue;

            let matchesAll = true;
            for (let g = 0; g < otherGroups.length; g++) {
              const groupSets = otherGroups[g].sets;
              let inGroup = false;
              for (let s = 0; s < groupSets.length; s++) {
                if (groupSets[s].has(id)) {
                  inGroup = true;
                  break;
                }
              }
              if (!inGroup) {
                matchesAll = false;
                break;
              }
            }
            if (matchesAll) {
              candidateIds.add(id);
            }
          }
        }
      }
    }
  }

  // 4. Suburb substring candidates (O(unique suburbs))
  if (normalizedQueryString.length >= 3) {
    for (const bucket of suburbIndex.values()) {
      if (bucket.normalizedSuburb.includes(normalizedQueryString)) {
        addSetWithFilter(bucket.ids, candidateIds, allowedSuburbIds);
      }
    }
  }

  // Precompute whether each query token has any non-exact prefix matches to avoid repeated checks per candidate
  const tokenExtraPrefixMatches: (Set<string> | null)[] = new Array(effectiveTokens.length);
  for (let i = 0; i < effectiveTokens.length; i++) {
    const pm = tokenPrefixMatches[i];
    tokenExtraPrefixMatches[i] =
      pm && (pm.size > 1 || !pm.has(effectiveTokens[i])) ? pm : null;
  }

  // Bounded top-K min-heap (avoids full O(M log M) sort across all scored matches)
  const topKHeap: ScoredCandidate[] = [];
  let candidatesEvaluated = 0;

  for (const id of candidateIds) {
    const entry = inMemoryEntries.get(id);
    if (!entry) continue;
    const record = entry.record;
    if (
      !allowSynthetic &&
      (record.isSynthetic ||
        record.provenance === 'synthetic_seed_fixture' ||
        record.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED)
    ) {
      continue;
    }
    if (excludeStale && isOfflineRecordStale(record, nowMs)) {
      continue;
    }

    candidatesEvaluated++;
    let score = 0;

    // 1. EXACT ERF NUMBER MATCH: Highest priority
    if (targetErf) {
      if (record.erfNumber === targetErf) {
        score += 10000;
        // Suburb or address hint bonus if provided in query
        if (erfHint && (entry.suburbLower.includes(erfHint) || entry.addressLower.includes(erfHint))) {
          score += 3000;
        }
      } else if ((isExplicitErf || isPureNumeric) && record.erfNumber.startsWith(targetErf)) {
        // Only award prefix startsWith boost if query explicitly indicates an Erf or is purely numeric typing
        score += 5000;
      }
    }

    // 2. STREET ADDRESS MATCH (using precomputed normalized strings, zero per-query regex)
    if (normalizedQueryString.length >= 2 && entry.normalizedAddress.includes(normalizedQueryString)) {
      score += 3000;
    }

    // 3. TOKEN INTERSECTION MATCHING (O(1) Set lookup + prefix fallback only when prefix index has matches)
    let matchedTokens = 0;
    for (let i = 0; i < effectiveTokens.length; i++) {
      const qToken = effectiveTokens[i];
      if (entry.tokenSet.has(qToken)) {
        matchedTokens++;
      } else {
        const prefixMatches = tokenExtraPrefixMatches[i];
        if (prefixMatches) {
          if (prefixMatches.size <= entry.tokenSet.size) {
            for (const matchedToken of prefixMatches) {
              if (entry.tokenSet.has(matchedToken)) {
                matchedTokens += 0.5;
                break;
              }
            }
          } else {
            for (const token of entry.tokenSet) {
              if (token.startsWith(qToken)) {
                matchedTokens += 0.5;
                break;
              }
            }
          }
        }
      }
    }

    if (effectiveTokens.length > 0) {
      const tokenMatchRatio = matchedTokens / effectiveTokens.length;
      if (tokenMatchRatio === 1) {
        score += 2000;
      } else if (tokenMatchRatio >= 0.5) {
        score += 1000 * tokenMatchRatio;
      }
    }

    // 4. SUBURB EXACT / PARTIAL BOOST (using precomputed normalized suburb)
    if (normalizedQueryString.length >= 3 && entry.normalizedSuburb.includes(normalizedQueryString)) {
      score += 1500;
    }

    if (score > 0) {
      // Spatial proximity boost if map center is available
      if (mapCenter && record.center) {
        const dLat = record.center.lat - mapCenter.lat;
        const dLng = record.center.lng - mapCenter.lng;
        const distSq = dLat * dLat + dLng * dLng;
        // Small inverse distance modifier (up to +100 points for close parcels)
        score += Math.max(0, 100 - distSq * 10000);
      }

      pushTopK(topKHeap, { record, score, insertionOrder: entry.insertionOrder }, limit);
    }
  }

  // Sort only the bounded top-K results by score descending, breaking ties by insertion order
  topKHeap.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.insertionOrder - b.insertionOrder));

  const results = topKHeap.map(item => {
    touchRecordLru(item.record.id);
    return item.record;
  });

  if (results.length > 0) {
    const accessTs = Date.now();
    for (const rec of results) {
      const shard = inMemoryShards.get(rec.shardKey);
      if (shard) {
        shard.lastAccessedAt = accessTs;
      }
    }
  }

  lastSearchMetrics = {
    candidatesEvaluated,
    totalRecords: inMemoryRecords.size,
    durationMs: performance.now() - startTime,
  };

  return results;
}

/**
 * Lazy-loads the full polygon geometry for a parcel by ID.
 */
export async function getOfflineGeometry(id: string): Promise<OfflineParcelGeometry | null> {
  // Check memory store first
  const memoryGeom = inMemoryGeometries.get(id);
  if (memoryGeom) return memoryGeom;

  // Check IndexedDB
  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      return new Promise<OfflineParcelGeometry | null>((resolve) => {
        const tx = db.transaction(STORE_GEOMETRIES, 'readonly');
        const store = tx.objectStore(STORE_GEOMETRIES);
        const req = store.get(id);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Retrieves a single offline parcel record by ID or erfNumber.
 * Excludes synthetic seed fixtures unless options.includeSynthetic is true.
 */
export async function getOfflineRecordById(
  idOrErf: string,
  options: OfflineLookupOptions = {}
): Promise<OfflineParcelMetadata | null> {
  const clean = idOrErf.trim();
  const cleanErf = clean.replace(/^erf\s*#?/i, '').trim();
  const allowSynthetic =
    options.includeSynthetic === true ||
    options.includeSyntheticSeeds === true ||
    (options.includeSynthetic !== false &&
      options.includeSyntheticSeeds !== false &&
      isSyntheticSeedHydrationAllowed());
  const excludeStale = options.excludeStale === true;
  const nowMs = Date.now();

  const acceptRecord = (rec: OfflineParcelMetadata | null | undefined): OfflineParcelMetadata | null => {
    if (!rec) return null;
    if (
      !allowSynthetic &&
      (rec.isSynthetic ||
        rec.provenance === 'synthetic_seed_fixture' ||
        rec.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED)
    ) {
      return null;
    }
    if (excludeStale && isOfflineRecordStale(rec, nowMs)) {
      return null;
    }
    touchRecordLru(rec.id);
    return rec;
  };

  // 1. Check memory store by ID
  const memoryRecord = acceptRecord(inMemoryRecords.get(clean));
  if (memoryRecord) return memoryRecord;

  // 2. Check memory store by erfNumber via O(1) secondary erf index
  const byCleanErfSet = erfExactIndex.get(clean);
  if (byCleanErfSet && byCleanErfSet.size > 0) {
    for (const candidateId of byCleanErfSet) {
      const rec = acceptRecord(inMemoryRecords.get(candidateId));
      if (rec) return rec;
    }
  }
  if (cleanErf && cleanErf !== clean) {
    const byStrippedErfSet = erfExactIndex.get(cleanErf);
    if (byStrippedErfSet && byStrippedErfSet.size > 0) {
      for (const candidateId of byStrippedErfSet) {
        const rec = acceptRecord(inMemoryRecords.get(candidateId));
        if (rec) return rec;
      }
    }
  }

  // 3. Check IndexedDB
  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      const byId = await new Promise<OfflineParcelMetadata | null>((resolve) => {
        const tx = db.transaction(STORE_RECORDS, 'readonly');
        const store = tx.objectStore(STORE_RECORDS);
        const req = store.get(clean);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      const acceptedById = acceptRecord(byId);
      if (acceptedById) return acceptedById;

      const byErf = await new Promise<OfflineParcelMetadata | null>((resolve) => {
        const tx = db.transaction(STORE_RECORDS, 'readonly');
        const store = tx.objectStore(STORE_RECORDS);
        const index = store.index('erfNumber');
        const req = index.get(cleanErf);
        req.onsuccess = () => resolve(req.result || null);
        req.onerror = () => resolve(null);
      });
      return acceptRecord(byErf);
    } catch {
      return null;
    }
  }

  return null;
}

/**
 * Returns summary metrics of the offline cache.
 */
export async function getOfflineCadastreStats(): Promise<{
  recordCount: number;
  geometryCount: number;
  shardCount: number;
  isFallback: boolean;
}> {
  return {
    recordCount: inMemoryRecords.size,
    geometryCount: inMemoryGeometries.size,
    shardCount: inMemoryShards.size,
    isFallback: isInMemoryFallbackActive(),
  };
}

/**
 * Clears the offline cadastre cache (IndexedDB and memory).
 */
export async function clearOfflineCadastre(): Promise<void> {
  inMemoryRecords.clear();
  inMemoryEntries.clear();
  inMemoryGeometries.clear();
  inMemoryShards.clear();
  erfExactIndex.clear();
  erfPrefixIndex.clear();
  tokenIndex.clear();
  tokenPrefixIndex.clear();
  addressWordIndex.clear();
  addressWordPrefixIndex.clear();
  suburbIndex.clear();
  shardRecordIndex.clear();
  nextInsertionOrder = 0;
  lastSearchMetrics = {
    candidatesEvaluated: 0,
    totalRecords: 0,
    durationMs: 0,
  };
  isInitialized = false;
  isHydrating = false;
  initPromise = null;

  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS, STORE_GEOMETRIES, STORE_SHARDS], 'readwrite');
        tx.objectStore(STORE_RECORDS).clear();
        tx.objectStore(STORE_GEOMETRIES).clear();
        tx.objectStore(STORE_SHARDS).clear();
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[OfflineCadastre] Error clearing IndexedDB:', e);
    }
  }
}

// ============================================================
// CORE SEED FIXTURES FOR PROGRESSIVE HYDRATION
// All coordinates rigorously validated in Cape Town bbox [18.2, 19.1] lon, [-34.4, -33.5] lat
// ============================================================
export const CORE_CAPE_TOWN_SEED_FIXTURES: CadastreSeedInput[] = [
  {
    id: "wcgp-1029",
    objectId: 1029,
    erfNumber: "1029",
    suburb: "Cafda Village, Retreat",
    allotmentArea: "Cafda Village, Retreat",
    municipality: "City of Cape Town",
    address: "5 Retreat Road, Cafda Village, Cape Town",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1: Conventional Housing (SR1)",
    valuationZar: 1450000,
    extentM2: 495,
    center: { lng: 18.4720, lat: -34.0580 },
    coordinates: [[
      [18.47175, -34.05785],
      [18.47225, -34.05785],
      [18.47225, -34.05815],
      [18.47175, -34.05815],
      [18.47175, -34.05785]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-2045",
    objectId: 2045,
    erfNumber: "2045",
    suburb: "Green Point",
    allotmentArea: "Green Point",
    municipality: "City of Cape Town",
    address: "42 Somerset Road, Green Point",
    zoningCode: "GR4",
    zoningDescription: "General Residential 4 (GR4)",
    valuationZar: 4850000,
    extentM2: 720,
    center: { lng: 18.4110, lat: -33.9080 },
    coordinates: [[
      [18.4107, -33.9078],
      [18.4113, -33.9078],
      [18.4113, -33.9082],
      [18.4107, -33.9082],
      [18.4107, -33.9078]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-3112",
    objectId: 3112,
    erfNumber: "3112",
    suburb: "Woodstock",
    allotmentArea: "Woodstock",
    municipality: "City of Cape Town",
    address: "180 Albert Road, Woodstock",
    zoningCode: "MU2",
    zoningDescription: "Mixed Use 2 (MU2)",
    valuationZar: 3200000,
    extentM2: 380,
    center: { lng: 18.4480, lat: -33.9270 },
    coordinates: [[
      [18.4477, -33.9268],
      [18.4483, -33.9268],
      [18.4483, -33.9272],
      [18.4477, -33.9272],
      [18.4477, -33.9268]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-4501",
    objectId: 4501,
    erfNumber: "4501",
    suburb: "Rondebosch",
    allotmentArea: "Rondebosch",
    municipality: "City of Cape Town",
    address: "12 Camp Ground Road, Rondebosch",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1 (SR1)",
    valuationZar: 3950000,
    extentM2: 560,
    center: { lng: 18.4610, lat: -33.9620 },
    coordinates: [[
      [18.4607, -33.9618],
      [18.4613, -33.9618],
      [18.4613, -33.9622],
      [18.4607, -33.9622],
      [18.4607, -33.9618]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-5890",
    objectId: 5890,
    erfNumber: "5890",
    suburb: "Claremont",
    allotmentArea: "Claremont",
    municipality: "City of Cape Town",
    address: "240 Main Road, Claremont",
    zoningCode: "GB5",
    zoningDescription: "General Business 5 (GB5)",
    valuationZar: 6200000,
    extentM2: 890,
    center: { lng: 18.4650, lat: -33.9840 },
    coordinates: [[
      [18.4647, -33.9838],
      [18.4653, -33.9838],
      [18.4653, -33.9842],
      [18.4647, -33.9842],
      [18.4647, -33.9838]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-6721",
    objectId: 6721,
    erfNumber: "6721",
    suburb: "Cape Town CBD",
    allotmentArea: "Cape Town Allotment Area",
    municipality: "City of Cape Town",
    address: "80 Buitengracht Street, Cape Town CBD",
    zoningCode: "MU3",
    zoningDescription: "Mixed Use 3 (MU3)",
    valuationZar: 8500000,
    extentM2: 650,
    center: { lng: 18.4200, lat: -33.9250 },
    coordinates: [[
      [18.4197, -33.9248],
      [18.4203, -33.9248],
      [18.4203, -33.9252],
      [18.4197, -33.9252],
      [18.4197, -33.9248]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-7801",
    objectId: 7801,
    erfNumber: "7801",
    suburb: "Camps Bay",
    allotmentArea: "Camps Bay",
    municipality: "City of Cape Town",
    address: "105 Victoria Road, Camps Bay",
    zoningCode: "GR2",
    zoningDescription: "General Residential 2 (GR2)",
    valuationZar: 16500000,
    extentM2: 950,
    center: { lng: 18.3780, lat: -33.9510 },
    coordinates: [[
      [18.3777, -33.9508],
      [18.3783, -33.9508],
      [18.3783, -33.9512],
      [18.3777, -33.9512],
      [18.3777, -33.9508]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-8114",
    objectId: 8114,
    erfNumber: "8114",
    suburb: "Constantia",
    allotmentArea: "Constantia",
    municipality: "City of Cape Town",
    address: "24 Spaanschemat River Road, Constantia",
    zoningCode: "SR1",
    zoningDescription: "Single Residential 1 (SR1)",
    valuationZar: 14200000,
    extentM2: 2400,
    center: { lng: 18.4230, lat: -34.0264 },
    coordinates: [[
      [18.4227, -34.0262],
      [18.4233, -34.0262],
      [18.4233, -34.0266],
      [18.4227, -34.0266],
      [18.4227, -34.0262]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-9230",
    objectId: 9230,
    erfNumber: "9230",
    suburb: "Bellville",
    allotmentArea: "Bellville",
    municipality: "City of Cape Town",
    address: "350 Voortrekker Road, Bellville",
    zoningCode: "GB3",
    zoningDescription: "General Business 3 (GB3)",
    valuationZar: 5800000,
    extentM2: 1100,
    center: { lng: 18.6272, lat: -33.9000 },
    coordinates: [[
      [18.6269, -33.8998],
      [18.6275, -33.8998],
      [18.6275, -33.9002],
      [18.6269, -33.9002],
      [18.6269, -33.8998]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  },
  {
    id: "wcgp-9510",
    objectId: 9510,
    erfNumber: "9510",
    suburb: "Century City",
    allotmentArea: "Century City",
    municipality: "City of Cape Town",
    address: "15 Century Boulevard, Century City",
    zoningCode: "MU3",
    zoningDescription: "Mixed Use 3 (MU3)",
    valuationZar: 11500000,
    extentM2: 1350,
    center: { lng: 18.4744, lat: -33.8222 },
    coordinates: [[
      [18.4741, -33.8220],
      [18.4747, -33.8220],
      [18.4747, -33.8224],
      [18.4741, -33.8224],
      [18.4741, -33.8220]
    ]],
    recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
  }
];

/**
 * Estimates the storage footprint (bytes) of a single parcel metadata + optional geometry.
 * Deterministic and JSON-independent for fast budget accounting.
 */
export function estimateParcelBytes(
  metadata: Pick<OfflineParcelMetadata, 'id' | 'address' | 'suburb' | 'normalizedTokens'>,
  geometry?: OfflineParcelGeometry
): number {
  const baseBytes = 320;
  const textBytes =
    (metadata.id.length + metadata.address.length + metadata.suburb.length) * 2 +
    metadata.normalizedTokens.reduce((sum, t) => sum + t.length * 2 + 8, 0);
  let geomBytes = 0;
  if (geometry?.coordinates) {
    const countPoints = (node: unknown): number => {
      if (!Array.isArray(node)) return 0;
      if (node.length >= 2 && typeof node[0] === 'number' && typeof node[1] === 'number') {
        return 1;
      }
      let total = 0;
      for (const child of node) total += countPoints(child);
      return total;
    };
    geomBytes = countPoints(geometry.coordinates) * 24 + 64;
  }
  return baseBytes + textBytes + geomBytes;
}

/**
 * Configures client-side IndexedDB / in-memory storage budget limits.
 */
export function configureOfflineStorageBudget(
  partial?: Partial<OfflineStorageBudget>
): OfflineStorageBudget {
  if (!partial) {
    storageBudget = { ...DEFAULT_OFFLINE_STORAGE_BUDGET };
    return { ...storageBudget };
  }
  storageBudget = {
    maxShards: partial.maxShards ?? storageBudget.maxShards,
    maxRecords: partial.maxRecords ?? storageBudget.maxRecords,
    maxEstimatedBytes: partial.maxEstimatedBytes ?? storageBudget.maxEstimatedBytes,
  };
  return { ...storageBudget };
}

/**
 * Returns current client storage budget consumption across all hydrated shards.
 */
export function getOfflineStorageBudgetStatus(): OfflineStorageBudgetStatus {
  let estimatedBytes = 0;
  for (const shard of inMemoryShards.values()) {
    estimatedBytes += shard.estimatedBytes ?? shard.recordCount * 512;
  }
  const totalShards = inMemoryShards.size;
  const totalRecords = inMemoryRecords.size;
  const ratios = [
    storageBudget.maxShards > 0 ? totalShards / storageBudget.maxShards : 0,
    storageBudget.maxRecords > 0 ? totalRecords / storageBudget.maxRecords : 0,
    storageBudget.maxEstimatedBytes > 0 ? estimatedBytes / storageBudget.maxEstimatedBytes : 0,
  ];
  return {
    ...storageBudget,
    totalShards,
    totalRecords,
    estimatedBytes,
    utilizationRatio: Math.max(...ratios),
  };
}

/**
 * Retrieves metadata for a single hydrated suburb shard.
 */
export function getOfflineShardMetadata(shardKey: string): OfflineShardMetadata | null {
  return inMemoryShards.get(shardKey) ?? null;
}

/**
 * Lists all locally hydrated suburb shards sorted deterministically by shardKey.
 */
export function listOfflineShards(): OfflineShardMetadata[] {
  return Array.from(inMemoryShards.values()).sort((a, b) => a.shardKey.localeCompare(b.shardKey));
}

/**
 * Warm-loads persisted records and shard metadata from IndexedDB into memory indexes.
 */
async function warmLoadFromIndexedDB(): Promise<void> {
  if (!isIndexedDbSupported()) return;
  try {
    const db = await openOfflineDB();
    const allIndexedRecords = await new Promise<OfflineParcelMetadata[]>((resolve) => {
      const tx = db.transaction(STORE_RECORDS, 'readonly');
      const store = tx.objectStore(STORE_RECORDS);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as OfflineParcelMetadata[]) || []);
      req.onerror = () => resolve([]);
    });
    for (const r of allIndexedRecords) {
      indexRecord(r);
    }

    try {
      const allShards = await new Promise<OfflineShardMetadata[]>((resolve) => {
        const tx = db.transaction(STORE_SHARDS, 'readonly');
        const store = tx.objectStore(STORE_SHARDS);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as OfflineShardMetadata[]) || []);
        req.onerror = () => resolve([]);
      });
      for (const s of allShards) {
        if (s && s.shardKey) {
          inMemoryShards.set(s.shardKey, s);
        }
      }
    } catch {
      // Older or mocked IndexedDB instances may only stub STORE_RECORDS
    }
  } catch (e) {
    console.warn('[OfflineCadastre] Failed reading from IndexedDB:', e);
  }
}

/**
 * Evicts all records, geometries, secondary index entries, and shard metadata
 * belonging to a single suburb shard (deterministically across memory and IndexedDB).
 */
export async function evictSuburbShard(shardKey: string): Promise<{
  evictedRecords: number;
  evictedGeometries: number;
  existed: boolean;
}> {
  const existed = inMemoryShards.has(shardKey) || (shardRecordIndex.get(shardKey)?.size ?? 0) > 0;
  const recordIds = Array.from(shardRecordIndex.get(shardKey) ?? []);
  let evictedRecords = 0;
  let evictedGeometries = 0;

  for (const id of recordIds) {
    const entry = inMemoryEntries.get(id);
    if (entry) {
      removeEntryFromIndexes(entry);
      inMemoryEntries.delete(id);
    }
    if (inMemoryRecords.delete(id)) {
      evictedRecords++;
    }
    if (inMemoryGeometries.delete(id)) {
      evictedGeometries++;
    }
  }

  shardRecordIndex.delete(shardKey);
  inMemoryShards.delete(shardKey);

  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS, STORE_GEOMETRIES, STORE_SHARDS], 'readwrite');
        const recordStore = tx.objectStore(STORE_RECORDS);
        const geomStore = tx.objectStore(STORE_GEOMETRIES);
        const shardStore = tx.objectStore(STORE_SHARDS);

        for (const id of recordIds) {
          recordStore.delete?.(id);
          geomStore.delete?.(id);
        }
        shardStore.delete?.(shardKey);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[OfflineCadastre] IndexedDB shard eviction warning:', e);
    }
  }

  return { evictedRecords, evictedGeometries, existed };
}

/**
 * Enforces configured storage budgets by deterministically evicting the
 * least-recently-used suburb shards (ordered by lastAccessedAt ?? hydratedAt ASC,
 * tie-broken by shardKey ASC), never evicting protectedShardKey.
 */
export async function enforceStorageBudget(options: {
  protectedShardKey?: string;
  incomingRecords?: number;
  incomingBytes?: number;
  incomingNewShard?: boolean;
} = {}): Promise<string[]> {
  const {
    protectedShardKey,
    incomingRecords = 0,
    incomingBytes = 0,
    incomingNewShard = false,
  } = options;

  const evicted: string[] = [];

  const needsEviction = (): boolean => {
    const status = getOfflineStorageBudgetStatus();
    const projectedShards = status.totalShards + (incomingNewShard ? 1 : 0);
    const projectedRecords = status.totalRecords + incomingRecords;
    const projectedBytes = status.estimatedBytes + incomingBytes;
    return (
      projectedShards > storageBudget.maxShards ||
      projectedRecords > storageBudget.maxRecords ||
      projectedBytes > storageBudget.maxEstimatedBytes
    );
  };

  while (needsEviction()) {
    const candidates = Array.from(inMemoryShards.values())
      .filter((s) => s.shardKey !== protectedShardKey)
      .sort((a, b) => {
        const tsA = a.lastAccessedAt ?? a.hydratedAt ?? 0;
        const tsB = b.lastAccessedAt ?? b.hydratedAt ?? 0;
        if (tsA !== tsB) return tsA - tsB;
        return a.shardKey.localeCompare(b.shardKey);
      });

    if (candidates.length === 0) break;
    const victim = candidates[0];
    await evictSuburbShard(victim.shardKey);
    evicted.push(victim.shardKey);
  }

  return evicted;
}

/**
 * Compares a remote suburb shard manifest entry against local shard state
 * to determine whether the client should download, refresh, or skip sync.
 */
export async function checkShardDelta(
  entry: SuburbShardManifestEntry
): Promise<ShardDeltaCheckResult> {
  if (inMemoryShards.size === 0 && isIndexedDbSupported()) {
    await warmLoadFromIndexedDB();
  }

  const local = inMemoryShards.get(entry.shardKey) ?? null;
  if (!local) {
    return {
      shardKey: entry.shardKey,
      action: 'download',
      localVersion: null,
      remoteVersion: entry.version,
      localChecksum: null,
      remoteChecksum: entry.checksum,
      reason: 'Shard not yet present in local offline cache',
    };
  }

  if (local.version < entry.version) {
    return {
      shardKey: entry.shardKey,
      action: 'refresh',
      localVersion: local.version,
      remoteVersion: entry.version,
      localChecksum: local.checksum ?? null,
      remoteChecksum: entry.checksum,
      reason: `Remote shard version (${entry.version}) is newer than local version (${local.version})`,
    };
  }

  if (local.checksum && local.checksum !== entry.checksum) {
    return {
      shardKey: entry.shardKey,
      action: 'refresh',
      localVersion: local.version,
      remoteVersion: entry.version,
      localChecksum: local.checksum,
      remoteChecksum: entry.checksum,
      reason: 'Remote shard checksum differs from local cached checksum',
    };
  }

  return {
    shardKey: entry.shardKey,
    action: 'up_to_date',
    localVersion: local.version,
    remoteVersion: entry.version,
    localChecksum: local.checksum ?? null,
    remoteChecksum: entry.checksum,
    reason: 'Local shard matches manifest version and checksum',
  };
}

/**
 * Hydrates a validated versioned suburb shard payload with delta version checks,
 * atomic stale-record replacement on version bump, and deterministic LRU budget eviction.
 */
export async function hydrateSuburbShard(
  payload: SuburbShardPayload,
  options: { enforceBudget?: boolean; nowMs?: number } = {}
): Promise<{
  hydratedCount: number;
  evictedShards: string[];
  skipped: boolean;
  shard: OfflineShardMetadata | null;
}> {
  const { enforceBudget = true, nowMs = Date.now() } = options;
  const delta = await checkShardDelta({
    shardKey: payload.shardKey,
    suburb: payload.suburb,
    version: payload.version,
    recordCount: payload.recordCount,
    updatedAt: payload.updatedAt,
    sourceLicense: payload.sourceLicense,
    checksum: payload.checksum,
    attribution: payload.attribution,
    cachePolicy: payload.cachePolicy,
  });

  if (delta.action === 'up_to_date') {
    const existing = inMemoryShards.get(payload.shardKey) ?? null;
    if (existing) existing.lastAccessedAt = nowMs;
    return {
      hydratedCount: 0,
      evictedShards: [],
      skipped: true,
      shard: existing,
    };
  }

  const validItems: { metadata: OfflineParcelMetadata; geometry?: OfflineParcelGeometry }[] = [];
  let estimatedShardBytes = 0;

  for (const rawRec of payload.records) {
    try {
      const item = toOfflineMetadata({
        ...rawRec,
        shardKey: payload.shardKey,
        shardVersion: payload.version,
        syncedAt: nowMs,
        updatedAt: payload.updatedAt,
        sourceLicense: payload.sourceLicense,
        attribution: payload.attribution || COCT_CADASTRE_ATTRIBUTION,
        cachePolicy: payload.cachePolicy || COCT_CADASTRE_CACHE_POLICY,
        isSynthetic: false,
      });
      estimatedShardBytes += estimateParcelBytes(item.metadata, item.geometry);
      validItems.push(item);
    } catch (err) {
      console.warn('[OfflineCadastre] Rejected invalid record in suburb shard:', err);
    }
  }

  // If refreshing an existing shard, atomically remove stale records from the previous version
  if (delta.action === 'refresh') {
    await evictSuburbShard(payload.shardKey);
  }

  let evictedShards: string[] = [];
  if (enforceBudget) {
    evictedShards = await enforceStorageBudget({
      protectedShardKey: payload.shardKey,
      incomingRecords: validItems.length,
      incomingBytes: estimatedShardBytes,
      incomingNewShard: !inMemoryShards.has(payload.shardKey),
    });
  }

  const shardMeta: OfflineShardMetadata = {
    shardKey: payload.shardKey,
    suburb: payload.suburb,
    recordCount: validItems.length,
    hydratedAt: nowMs,
    lastAccessedAt: nowMs,
    version: payload.version,
    updatedAt: payload.updatedAt,
    sourceLicense: payload.sourceLicense,
    checksum: payload.checksum,
    attribution: payload.attribution || COCT_CADASTRE_ATTRIBUTION,
    cachePolicy: payload.cachePolicy || COCT_CADASTRE_CACHE_POLICY,
    estimatedBytes: estimatedShardBytes,
  };

  for (const item of validItems) {
    indexRecord(item.metadata);
    if (item.geometry) {
      inMemoryGeometries.set(item.geometry.id, item.geometry);
    }
  }
  inMemoryShards.set(payload.shardKey, shardMeta);

  if (isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS, STORE_GEOMETRIES, STORE_SHARDS], 'readwrite');
        const recordStore = tx.objectStore(STORE_RECORDS);
        const geomStore = tx.objectStore(STORE_GEOMETRIES);
        const shardStore = tx.objectStore(STORE_SHARDS);

        for (const item of validItems) {
          recordStore.put(item.metadata);
          if (item.geometry) {
            geomStore.put(item.geometry);
          }
        }
        shardStore.put(shardMeta);

        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
      });
    } catch (e) {
      console.warn('[OfflineCadastre] IndexedDB shard write failed, retained in memory:', e);
    }
  }

  return {
    hydratedCount: validItems.length,
    evictedShards,
    skipped: false,
    shard: shardMeta,
  };
}

export interface SyncSuburbShardProgress {
  shardKey: string;
  suburb: string;
  phase: 'fetching' | 'validating';
  current: number;
  total: number;
  validCount: number;
  rejectedCount: number;
}

export interface SyncSuburbShardResult {
  status: 'synced' | 'up_to_date' | 'aborted' | 'error';
  shardKey: string;
  hydratedCount: number;
  evictedShards: string[];
  shard: OfflineShardMetadata | null;
  error?: string;
  httpStatus?: number;
}

/**
 * Synchronizes a single versioned suburb shard from its manifest entry:
 * checks delta version/checksum first, fetches and validates coordinates
 * via the hydration worker logic with AbortSignal support, enforces client
 * storage budgets, and persists to IndexedDB + in-memory indexes.
 */
export async function syncSuburbShard(
  entry: SuburbShardManifestEntry,
  options: {
    signal?: AbortSignal;
    fetchImpl?: typeof fetch;
    onProgress?: (progress: SyncSuburbShardProgress) => void;
    enforceBudget?: boolean;
    nowMs?: number;
  } = {}
): Promise<SyncSuburbShardResult> {
  const { signal, fetchImpl, onProgress, enforceBudget = true, nowMs } = options;

  if (signal?.aborted) {
    return {
      status: 'aborted',
      shardKey: entry.shardKey,
      hydratedCount: 0,
      evictedShards: [],
      shard: inMemoryShards.get(entry.shardKey) ?? null,
    };
  }

  const delta = await checkShardDelta(entry);
  if (delta.action === 'up_to_date') {
    return {
      status: 'up_to_date',
      shardKey: entry.shardKey,
      hydratedCount: 0,
      evictedShards: [],
      shard: inMemoryShards.get(entry.shardKey) ?? null,
    };
  }

  const url = entry.payloadUrl || `/api/cadastre/shards/${encodeURIComponent(entry.shardKey)}`;
  const requestId = `sync-${entry.shardKey}-${Date.now()}`;
  const syncPayload: WorkerSyncShardMessage['payload'] = {
    requestId,
    shardKey: entry.shardKey,
    suburb: entry.suburb,
    url,
    expectedVersion: entry.version,
    expectedChecksum: entry.checksum,
    sourceLicense: entry.sourceLicense,
    updatedAt: entry.updatedAt,
    attribution: entry.attribution,
    cachePolicy: entry.cachePolicy,
  };

  let completePayload: SuburbShardPayload | null = null;
  let aborted = false;
  let errorDetail: string | undefined;
  let httpStatus: number | undefined;

  const abortListener = () => {
    aborted = true;
  };
  signal?.addEventListener('abort', abortListener, { once: true });

  const guardedFetch: typeof fetch | undefined = fetchImpl
    ? (input, init) => {
        if (signal?.aborted) {
          const err = new Error('Shard sync aborted');
          err.name = 'AbortError';
          return Promise.reject(err);
        }
        return fetchImpl(input, { ...init, signal: signal ?? init?.signal });
      }
    : undefined;

  try {
    await handleSyncShardMessage(
      syncPayload,
      (msg: unknown) => {
        const m = msg as Record<string, unknown>;
        if (!m || typeof m.type !== 'string') return;
        if (m.type === 'HYDRATION_PROGRESS' && onProgress) {
          onProgress({
            shardKey: String(m.shardKey || entry.shardKey),
            suburb: String(m.suburb || entry.suburb),
            phase: m.phase === 'validating' ? 'validating' : 'fetching',
            current: Number(m.current || 0),
            total: Number(m.total || 0),
            validCount: Number(m.validCount || 0),
            rejectedCount: Number(m.rejectedCount || 0),
          });
        } else if (m.type === 'HYDRATION_COMPLETE') {
          const validatedRecords = (Array.isArray(m.records) ? m.records : []) as CadastreSeedInput[];
          completePayload = {
            shardKey: String(m.shardKey || entry.shardKey),
            suburb: String(m.suburb || entry.suburb),
            version: Number(m.version ?? entry.version),
            recordCount: validatedRecords.length,
            updatedAt: String(m.updatedAt || entry.updatedAt),
            sourceLicense: String(m.sourceLicense || entry.sourceLicense),
            checksum: String(m.checksum || entry.checksum),
            attribution: String(m.attribution || entry.attribution || COCT_CADASTRE_ATTRIBUTION),
            cachePolicy: String(m.cachePolicy || entry.cachePolicy || COCT_CADASTRE_CACHE_POLICY),
            records: validatedRecords,
          };
        } else if (m.type === 'SYNC_ABORTED') {
          aborted = true;
        } else if (m.type === 'ERROR') {
          errorDetail = typeof m.error === 'string' ? m.error : 'Shard sync failed';
          httpStatus = typeof m.status === 'number' ? m.status : undefined;
        }
      },
      guardedFetch ? { fetchImpl: guardedFetch } : undefined
    );
  } finally {
    signal?.removeEventListener('abort', abortListener);
  }

  if (aborted || signal?.aborted) {
    return {
      status: 'aborted',
      shardKey: entry.shardKey,
      hydratedCount: 0,
      evictedShards: [],
      shard: inMemoryShards.get(entry.shardKey) ?? null,
    };
  }

  if (errorDetail || !completePayload) {
    return {
      status: 'error',
      shardKey: entry.shardKey,
      hydratedCount: 0,
      evictedShards: [],
      shard: inMemoryShards.get(entry.shardKey) ?? null,
      error: errorDetail || 'Shard sync did not produce a valid payload',
      httpStatus,
    };
  }

  const result = await hydrateSuburbShard(completePayload, { enforceBudget, nowMs });
  return {
    status: result.skipped ? 'up_to_date' : 'synced',
    shardKey: entry.shardKey,
    hydratedCount: result.hydratedCount,
    evictedShards: result.evictedShards,
    shard: result.shard,
  };
}

/**
 * Returns whether synthetic seed fixture hydration is explicitly enabled.
 * Always false in production and false by default in all environments.
 */
export function isSyntheticCadastreSeedEnabled(): boolean {
  try {
    const metaEnv = (import.meta as unknown as { env?: Record<string, unknown> })?.env;
    if (metaEnv) {
      if (metaEnv.PROD === true || metaEnv.MODE === 'production') {
        return false;
      }
      if (metaEnv.VITE_ALLOW_SYNTHETIC_CADASTRE_SEEDS === 'true') {
        return true;
      }
    }
  } catch {
    // Non-Vite runtime
  }
  return false;
}

function ensureHydrationWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (hydrationWorker) return hydrationWorker;
  try {
    hydrationWorker = new Worker(
      new URL('../workers/cadastreHydrationWorker.ts', import.meta.url),
      { type: 'module' }
    );
    hydrationWorker.onmessage = (event: MessageEvent) => {
      const { data } = event;
      if (!data) return;
      const reqId = typeof data.requestId === 'string' ? data.requestId : undefined;
      if (reqId && pendingWorkerRequests.has(reqId)) {
        if (data.type === 'HYDRATION_COMPLETE' || data.type === 'VALIDATION_COMPLETE') {
          const pending = pendingWorkerRequests.get(reqId)!;
          pendingWorkerRequests.delete(reqId);
          pending.resolve((data.records || []) as CadastreSeedInput[]);
        } else if (data.type === 'ERROR') {
          const pending = pendingWorkerRequests.get(reqId)!;
          pendingWorkerRequests.delete(reqId);
          pending.reject(new Error(String(data.error || 'Worker validation failed')));
        }
      }
    };
    hydrationWorker.onerror = (err) => {
      const workerErr = new Error(err?.message || 'Cadastre hydration worker error');
      for (const [reqId, pending] of pendingWorkerRequests.entries()) {
        pendingWorkerRequests.delete(reqId);
        pending.reject(workerErr);
      }
      hydrationWorker = null;
    };
    return hydrationWorker;
  } catch (workerErr) {
    console.warn('[OfflineCadastre] Failed to spawn Web Worker, using main-thread validation:', workerErr);
    return null;
  }
}

function validateRecordsOffMainThread(
  records: CadastreSeedInput[],
  options: {
    shardKey?: string;
    suburb?: string;
    recordProvenance: OfflineCadastreRecordProvenance;
    syncedAt: number;
  }
): Promise<CadastreSeedInput[]> {
  const worker = ensureHydrationWorker();
  if (!worker) {
    return Promise.resolve(records);
  }
  const requestId = `cadastre-req-${++workerRequestCounter}`;
  return new Promise<CadastreSeedInput[]>((resolve) => {
    const timeout = setTimeout(() => {
      if (pendingWorkerRequests.has(requestId)) {
        pendingWorkerRequests.delete(requestId);
        resolve(records);
      }
    }, 5000);

    pendingWorkerRequests.set(requestId, {
      resolve: (validated) => {
        clearTimeout(timeout);
        resolve(validated);
      },
      reject: () => {
        clearTimeout(timeout);
        resolve(records);
      },
    });

    try {
      worker.postMessage({
        type: 'HYDRATE_BATCH',
        payload: {
          requestId,
          shardKey: options.shardKey || 'live-sync',
          suburb: options.suburb || 'Cape Town Metro',
          records,
          recordProvenance: options.recordProvenance,
          syncedAt: options.syncedAt,
          maxRecords: maxOfflineRecords,
        },
      });
    } catch {
      clearTimeout(timeout);
      pendingWorkerRequests.delete(requestId);
      resolve(records);
    }
  });
}

/**
 * Validates and hydrates live municipal API or viewport parcel batches into IndexedDB
 * off the main thread via cadastreHydrationWorker.ts, tagged as live_synced_cache.
 */
export async function hydrateLiveCadastreRecords(
  records: CadastreSeedInput[],
  options: { shardKey?: string; suburb?: string; useWorker?: boolean; syncedAt?: number } = {}
): Promise<number> {
  if (!Array.isArray(records) || records.length === 0) return 0;
  const syncedAt =
    typeof options.syncedAt === 'number' && Number.isFinite(options.syncedAt)
      ? options.syncedAt
      : Date.now();
  const tagged: CadastreSeedInput[] = records.map((rec) => ({
    ...rec,
    recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
    syncedAt: typeof rec.syncedAt === 'number' && Number.isFinite(rec.syncedAt) ? rec.syncedAt : syncedAt,
  }));

  const validated =
    options.useWorker === false
      ? tagged
      : await validateRecordsOffMainThread(tagged, {
          shardKey: options.shardKey,
          suburb: options.suburb,
          recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
          syncedAt,
        });

  return hydrateCadastreRecords(validated);
}

function extractCenterFromGeoJsonGeometry(geometry: unknown): { lng: number; lat: number } | null {
  if (!geometry || typeof geometry !== 'object') return null;
  const geom = geometry as { type?: string; coordinates?: unknown };
  if (geom.type === 'Point' && Array.isArray(geom.coordinates) && geom.coordinates.length >= 2) {
    const lng = Number(geom.coordinates[0]);
    const lat = Number(geom.coordinates[1]);
    return validateCapeTownLngLat(lng, lat).valid ? { lng, lat } : null;
  }
  const ring =
    geom.type === 'Polygon'
      ? (geom.coordinates as number[][][] | undefined)?.[0]
      : geom.type === 'MultiPolygon'
        ? (geom.coordinates as number[][][][] | undefined)?.[0]?.[0]
        : null;
  if (!Array.isArray(ring) || ring.length === 0) return null;

  let sumLng = 0;
  let sumLat = 0;
  let count = 0;
  for (const pt of ring) {
    if (Array.isArray(pt) && pt.length >= 2) {
      const lng = Number(pt[0]);
      const lat = Number(pt[1]);
      if (Number.isFinite(lng) && Number.isFinite(lat)) {
        sumLng += lng;
        sumLat += lat;
        count += 1;
      }
    }
  }
  if (count === 0) return null;
  const center = { lng: sumLng / count, lat: sumLat / count };
  return validateCapeTownLngLat(center.lng, center.lat).valid ? center : null;
}

/**
 * Converts live CoCT GeoJSON features into CadastreSeedInput records ready for
 * worker-validated write-through hydration into IndexedDB.
 */
export function geoJsonFeaturesToCadastreSeeds(
  features: unknown[],
  options: { syncedAt?: number } = {}
): CadastreSeedInput[] {
  if (!Array.isArray(features) || features.length === 0) return [];
  const syncedAt =
    typeof options.syncedAt === 'number' && Number.isFinite(options.syncedAt)
      ? options.syncedAt
      : Date.now();
  const seeds: CadastreSeedInput[] = [];

  for (const raw of features) {
    if (!raw || typeof raw !== 'object') continue;
    const f = raw as {
      id?: string | number;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    };
    const props = f.properties ?? {};
    const center = extractCenterFromGeoJsonGeometry(f.geometry);
    if (!center) continue;

    const rawObjectId = props.OBJECTID ?? props.SL_LAND_PRCL_KEY ?? f.id;
    const objectIdNum =
      typeof rawObjectId === 'number'
        ? rawObjectId
        : typeof rawObjectId === 'string' && /^\d+$/.test(rawObjectId.trim())
          ? Number(rawObjectId.trim())
          : undefined;
    const erfNumber = String(
      props.TAG_VALUE ??
        props.ERF_NO ??
        props.ERF_NMBR ??
        props.PRTY_NMBR ??
        props.erf_number ??
        props.erfNumber ??
        (objectIdNum !== undefined ? String(objectIdNum) : '')
    ).trim();
    if (!erfNumber) continue;

    const idKey = String(rawObjectId ?? erfNumber).trim();
    const id = idKey.startsWith('cct-') || idKey.startsWith('wcgp-') ? idKey : `cct-${idKey}`;

    const suburb =
      String(
        props.OFC_SBRB_NAME ??
          props.ADRS_SBRB ??
          props.Town_name ??
          props.ALLOTMENT_AREA ??
          'Cape Town'
      ).trim() || 'Cape Town';

    let address = '';
    if (typeof props.ADRS_STRT_NAME === 'string' && props.ADRS_STRT_NAME.trim()) {
      const strt = props.ADRS_STRT_NAME.trim();
      if (strt.includes(',')) {
        address = strt;
      } else {
        const num = props.ADRS_STRT_NO ? `${String(props.ADRS_STRT_NO).trim()} ` : '';
        address = `${num}${strt}, ${suburb}`.trim();
      }
    } else if (typeof props.STR_NAME === 'string' && props.STR_NAME.trim()) {
      const num = [props.ADR_NO, props.ADR_NO_SFX].filter(Boolean).join('').trim();
      const type = props.LU_STR_NAME_TYPE ? ` ${String(props.LU_STR_NAME_TYPE).trim()}` : '';
      address = `${num ? `${num} ` : ''}${props.STR_NAME.trim()}${type}, ${suburb}`.trim();
    } else if (typeof props.address === 'string' && props.address.trim()) {
      address = props.address.trim();
    } else {
      address = `Erf ${erfNumber}, ${suburb}`;
    }

    const zoningRaw = String(props.ZONING ?? props.zoning ?? props.INT_ZONE_DESC ?? '').trim();
    const zoningCode = zoningRaw || 'Unspecified';
    const zoningDescription =
      typeof props.LU_LGL_STS_DSCR === 'string' && props.LU_LGL_STS_DSCR.trim()
        ? props.LU_LGL_STS_DSCR.trim()
        : zoningRaw || undefined;

    const rawArea = Number(props.Shape__Area ?? props.SHAPE_Area ?? props['SHAPE.STArea()']);
    const extentM2 = Number.isFinite(rawArea) && rawArea > 0 ? Math.round(rawArea) : undefined;
    const rawVal = Number(props.MARKET_VALUATION ?? props.OFFICIAL_VALUE ?? props.VALUATION);
    const valuationZar = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : undefined;

    const coordinates =
      (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') &&
      Array.isArray(f.geometry.coordinates)
        ? (f.geometry.coordinates as number[][][] | number[][][][])
        : undefined;

    seeds.push({
      id,
      objectId: objectIdNum,
      erfNumber,
      suburb,
      allotmentArea: String(props.ALLOTMENT_AREA ?? props.Town_name ?? suburb).trim() || suburb,
      municipality: String(props.MUNICNAME ?? 'City of Cape Town').trim() || 'City of Cape Town',
      address,
      zoningCode,
      zoningDescription,
      valuationZar,
      extentM2,
      center,
      coordinates,
      recordProvenance: OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE,
      syncedAt,
    });
  }

  return seeds;
}

/**
 * Initializes the offline cadastre layer by warm-loading existing synced records from IndexedDB.
 * Synthetic seed fixtures are strictly gated to automated tests and explicit demo mode.
 */
export async function initializeOfflineCadastre(
  options: InitializeOfflineCadastreOptions = {}
): Promise<void> {
  const allowSynthetic =
    isSyntheticSeedHydrationAllowed(options) ||
    (options.allowSyntheticSeeds !== false && isSyntheticCadastreSeedEnabled());
  if (initPromise && !allowSynthetic) return initPromise;

  const task = (async () => {
    try {
      if (inMemoryEntries.size === 0 && isIndexedDbSupported()) {
        await warmLoadFromIndexedDB();
      }

      if (allowSynthetic && inMemoryRecords.size === 0) {
        const nowMs = Date.now();
        await hydrateCadastreRecords(
          CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => ({
            ...seed,
            isSynthetic: true,
            recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
            syncedAt: nowMs,
          }))
        );
      }

      isInitialized = true;
    } catch (err) {
      console.warn('[OfflineCadastre] Initialization encountered warning:', err);
    }
  })();

  if (!allowSynthetic) {
    initPromise = task;
  }
  return task;
}

/**
 * Initiates progressive background readiness on requestIdleCallback: warm-loads any
 * persisted live-synced IndexedDB records and prepares the Web Worker for live batches.
 * Never hydrates CORE_CAPE_TOWN_SEED_FIXTURES in production runtime.
 */
export function startProgressiveHydration(
  options: InitializeOfflineCadastreOptions = {}
): void {
  if (typeof window === 'undefined') return;
  if (isInitialized || isHydrating) return;

  const scheduleIdle = (callback: () => void) => {
    if ('requestIdleCallback' in window) {
      (window as unknown as { requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void }).requestIdleCallback(
        callback,
        { timeout: 3000 }
      );
    } else {
      setTimeout(callback, 200);
    }
  };

  scheduleIdle(() => {
    if (isInitialized || isHydrating) return;
    isHydrating = true;

    const allowSynthetic = isSyntheticSeedHydrationAllowed(options);

    if (allowSynthetic && typeof Worker !== 'undefined') {
      const nowMs = Date.now();
      const taggedSeeds = CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => ({
        ...seed,
        isSynthetic: true,
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        syncedAt: nowMs,
      }));
      validateRecordsOffMainThread(taggedSeeds, {
        shardKey: 'core-cape-town',
        suburb: 'Cape Town Metro',
        recordProvenance: OfflineCadastreRecordProvenance.SYNTHETIC_SEED,
        syncedAt: nowMs,
      })
        .then((validated) => hydrateCadastreRecords(validated))
        .then(() => {
          isInitialized = true;
          isHydrating = false;
        })
        .catch((err) => {
          console.warn('[OfflineCadastre] Demo seed worker hydration error:', err);
          isHydrating = false;
        });
      return;
    }

    // Production path: warm-load existing live-synced IndexedDB entries and prepare worker (0 synthetic seeds)
    ensureHydrationWorker();
    initializeOfflineCadastre({ allowSyntheticSeeds: false })
      .then(() => {
        isHydrating = false;
      })
      .catch((e) => {
        console.warn('[OfflineCadastre] Background warm-load error:', e);
        isHydrating = false;
      });
  });
}
