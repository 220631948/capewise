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
 *   - Manage IndexedDB database 'capewise-cadastre-offline-v3' with partitioned stores:
 *     'records' (lightweight search metadata indexed by erfNumber, suburb, shardKey,
 *     recordProvenance, and syncedAt), 'geometries' (lazy-loaded polygons),
 *     and 'shards' (hierarchical suburb ingestion state).
 *   - Perform non-blocking best-effort deletion of legacy 'capewise-cadastre-offline-v1'
 *     and 'capewise-cadastre-offline-v2' once per session at startup.
 *   - Enforce fail-closed LIVE_SYNCED_CACHE provenance allowlist on production reads
 *     and reject synthetic/demo-badged inputs in geoJsonFeaturesToCadastreSeeds and
 *     hydrateLiveCadastreRecords; prune expired TTL records at startup and during periodic idle sweeps.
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
 *   - Wired background Web Worker progressive hydration on requestIdleCallback.
 *   - Fixed clearOfflineCadastre cache reset bug ensuring subsequent initializeOfflineCadastre re-seeds.
 *   - Supported MultiPolygon and Polygon depth auto-detection and vertex validation.
 *   - Enhanced Erf query parsing with suburb hints ('Erf 1029 Retreat') and prefix token immunity.
 *   - Enabled id or erfNumber dual lookup in getOfflineRecordById.
 *   - Precomputed normalized address/suburb strings and lowercase fields at hydration and IndexedDB
 *     warm load; added in-memory secondary indexes (exact erf, erf prefix, token, token prefix,
 *     address word, suburb) and bounded top-K heap selection to eliminate linear scans and per-query regex passes.
 *   - 2026-12-30: Cut over IndexedDB namespace to 'capewise-cadastre-offline-v3' (DB_VERSION = 1),
 *     extended non-blocking legacy deletion to remove both 'capewise-cadastre-offline-v1' and
 *     'capewise-cadastre-offline-v2', and added fail-closed synthetic/demo provenance guards in
 *     geoJsonFeaturesToCadastreSeeds and hydrateLiveCadastreRecords.
 *   - Cut over IndexedDB namespace to 'capewise-cadastre-offline-v2' (DB_VERSION = 1) with
 *     recordProvenance and syncedAt indexes, non-blocking legacy v1 database deletion,
 *     fail-closed LIVE_SYNCED_CACHE allowlist (isAllowedRecordProvenance), warm-load
 *     defense-in-depth purge, onblocked in-memory fallback, and automatic startup +
 *     periodic idle TTL pruning.
 *
 * AI AGENT NOTES:
 *   - Never flip coordinates: EPSG:4326 format is strictly [longitude, latitude].
 *   - Must reject any coordinate with absolute values < 0.0001 (Null Island).
 *   - In-memory fallback must mirror IndexedDB behavior identically.
 * ============================================================
 */

import {
  LAUNDERED_TIER2_FIXTURE_FINGERPRINTS,
  OfflineCadastreRecordProvenance,
  isSyntheticFeatureOrRecord,
} from './cadastreProvenance';
import { computeGeodesicAreaSqm } from '../utils/geodesicArea';

export { OfflineCadastreRecordProvenance };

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
  provenance: 'offline_cadastre';
  recordProvenance?: OfflineCadastreRecordProvenance;
  syncedAt?: number;
  isOffline: true;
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
}

export interface SearchOfflineOptions {
  limit?: number;
  mapCenter?: { lat: number; lng: number };
  suburbFilter?: string;
  includeSyntheticSeeds?: boolean;
  excludeStale?: boolean;
}

export interface OfflineLookupOptions {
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
  recordProvenance?: OfflineCadastreRecordProvenance;
  dataProvenance?: string;
  isDemoFixture?: boolean;
  syncedAt?: number;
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

const DB_NAME = 'capewise-cadastre-offline-v3';
const LEGACY_DB_NAMES = [
  'capewise-cadastre-offline-v1',
  'capewise-cadastre-offline-v2',
] as const;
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

let nextInsertionOrder = 0;
let lastSearchMetrics: OfflineSearchMetrics = {
  candidatesEvaluated: 0,
  totalRecords: 0,
  durationMs: 0,
};

let forcedFallback = false;
let indexedDbBlocked = false;
let isInitialized = false;
let isHydrating = false;
let initPromise: Promise<void> | null = null;
let hydrationWorker: Worker | null = null;
let legacyDbCleanupAttempted = false;
let stalePruneIntervalId: ReturnType<typeof setInterval> | null = null;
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
 * Fail-closed provenance allowlist:
 * - Production mode (!allowSynthetic) admits only explicit LIVE_SYNCED_CACHE records.
 * - Explicit demo/test mode (allowSynthetic) additionally admits SYNTHETIC_SEED records.
 * - Records with missing or unrecognized provenance are always rejected.
 */
function isAllowedRecordProvenance(
  record: Pick<OfflineParcelMetadata, 'recordProvenance'> | null | undefined,
  allowSynthetic: boolean
): boolean {
  if (!record) return false;
  if (record.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) {
    return true;
  }
  if (
    allowSynthetic &&
    record.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED
  ) {
    return true;
  }
  return false;
}

const LAUNDERED_TIER2_CENTROID_TOLERANCE_DEG = 0.0005;

/**
 * Returns true if a record matches one of the six hardcoded `CADASTRE_PARCELS_STORE`
 * fixtures that were previously laundered into IndexedDB v2 under `cct-<OBJECTID>` IDs.
 * Requires BOTH the `cct-<OBJECTID>` ID AND either a fixture address or centroid match
 * so legitimate live municipal parcels sharing the same numeric OBJECTID are preserved.
 */
function isLaunderedTier2FixtureRecord(
  rec: Pick<OfflineParcelMetadata, 'id' | 'address' | 'center'> | null | undefined
): boolean {
  if (!rec || typeof rec.id !== 'string') return false;
  const fp = LAUNDERED_TIER2_FIXTURE_FINGERPRINTS.get(rec.id);
  if (!fp) return false;

  const recAddressNorm =
    typeof rec.address === 'string' && rec.address.trim().length > 0
      ? normalizeStreetName(rec.address)
      : '';
  const fpAddressNorm = normalizeStreetName(fp.address);
  const addressMatches = recAddressNorm.length > 0 && recAddressNorm === fpAddressNorm;

  const center = rec.center;
  const centroidMatches =
    Boolean(center) &&
    typeof center.lng === 'number' &&
    typeof center.lat === 'number' &&
    Number.isFinite(center.lng) &&
    Number.isFinite(center.lat) &&
    Math.abs(center.lng - fp.center.lng) <= LAUNDERED_TIER2_CENTROID_TOLERANCE_DEG &&
    Math.abs(center.lat - fp.center.lat) <= LAUNDERED_TIER2_CENTROID_TOLERANCE_DEG;

  return addressMatches || centroidMatches;
}

/**
 * Returns true if a record loaded from IndexedDB is a legacy wcgp-* seed fixture,
 * a laundered Tier-2 cct-* fixture row, or lacks explicit verified provenance or a
 * finite syncedAt timestamp.
 */
function shouldPurgeOnWarmLoad(rec: OfflineParcelMetadata | null | undefined): boolean {
  if (!rec) return true;
  if (LEGACY_SYNTHETIC_SEED_IDS.has(rec.id)) {
    return true;
  }
  if (isLaunderedTier2FixtureRecord(rec)) {
    return true;
  }
  const hasVerifiedProvenance =
    rec.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE ||
    rec.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  if (!hasVerifiedProvenance) {
    return true;
  }
  if (typeof rec.syncedAt !== 'number' || !Number.isFinite(rec.syncedAt)) {
    return true;
  }
  return false;
}

/**
 * Warm-loads verified records from IndexedDB into in-memory secondary indexes
 * and deletes any legacy wcgp-* seed fixtures or unverified rows from IndexedDB.
 */
async function warmLoadRecordsFromIndexedDb(records: OfflineParcelMetadata[]): Promise<void> {
  const purgeIds: string[] = [];
  for (const rec of records) {
    if (shouldPurgeOnWarmLoad(rec)) {
      if (rec && typeof rec.id === 'string' && rec.id.length > 0) {
        purgeIds.push(rec.id);
      }
      continue;
    }
    indexRecord(rec);
  }
  if (purgeIds.length > 0) {
    await deleteIdsFromIndexedDb(purgeIds);
  }
}

/**
 * Returns true if an offline cache record has exceeded the active TTL window
 * or does not have verified live_synced_cache provenance.
 */
export function isOfflineRecordStale(
  record: Pick<OfflineParcelMetadata, 'syncedAt' | 'recordProvenance'>,
  nowMs: number = Date.now()
): boolean {
  if (record.recordProvenance !== OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) {
    return true;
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
      tx.onabort = () => reject(tx.error || new Error('IndexedDB eviction transaction aborted'));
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

  // Backfill precomputed address/suburb fields only for records that already carry verified provenance
  const hasVerifiedProvenance =
    record.recordProvenance === OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE ||
    record.recordProvenance === OfflineCadastreRecordProvenance.SYNTHETIC_SEED;
  if (hasVerifiedProvenance) {
    if (record.normalizedAddress === undefined) record.normalizedAddress = normalizedAddress;
    if (record.normalizedSuburb === undefined) record.normalizedSuburb = normalizedSuburb;
    if (record.addressLower === undefined) record.addressLower = addressLower;
    if (record.suburbLower === undefined) record.suburbLower = suburbLower;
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
  if (forcedFallback || indexedDbBlocked) return false;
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
  return forcedFallback || indexedDbBlocked || !isIndexedDbSupported();
}

/**
 * Forces in-memory fallback mode (useful for testing incognito/private browsing).
 */
export function forceInMemoryFallback(active: boolean): void {
  forcedFallback = active;
  if (!active) {
    indexedDbBlocked = false;
  }
}

/**
 * Opens or initializes the v3 IndexedDB database ('capewise-cadastre-offline-v3', DB_VERSION = 1)
 * with provenance and TTL indexes, handling onblocked gracefully via in-memory fallback.
 */
function openOfflineDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (!isIndexedDbSupported()) {
      reject(new Error('IndexedDB unavailable or in fallback mode'));
      return;
    }
    let settled = false;
    try {
      const request = indexedDB.open(DB_NAME, DB_VERSION);

      request.onupgradeneeded = (event) => {
        const req = (event.target as IDBOpenDBRequest) || request;
        const db = req.result;
        const tx = req.transaction ?? request.transaction;

        if (!db.objectStoreNames.contains(STORE_RECORDS)) {
          const recordStore = db.createObjectStore(STORE_RECORDS, { keyPath: 'id' });
          recordStore.createIndex('erfNumber', 'erfNumber', { unique: false });
          recordStore.createIndex('suburb', 'suburb', { unique: false });
          recordStore.createIndex('shardKey', 'shardKey', { unique: false });
          recordStore.createIndex('recordProvenance', 'recordProvenance', { unique: false });
          recordStore.createIndex('syncedAt', 'syncedAt', { unique: false });
        } else if (tx) {
          const recordStore = tx.objectStore(STORE_RECORDS);
          if (!recordStore.indexNames.contains('recordProvenance')) {
            recordStore.createIndex('recordProvenance', 'recordProvenance', { unique: false });
          }
          if (!recordStore.indexNames.contains('syncedAt')) {
            recordStore.createIndex('syncedAt', 'syncedAt', { unique: false });
          }
        }

        if (!db.objectStoreNames.contains(STORE_GEOMETRIES)) {
          db.createObjectStore(STORE_GEOMETRIES, { keyPath: 'id' });
        }

        if (!db.objectStoreNames.contains(STORE_SHARDS)) {
          db.createObjectStore(STORE_SHARDS, { keyPath: 'shardKey' });
        }
      };

      request.onsuccess = () => {
        const db = request.result;
        if (settled) {
          try {
            db?.close?.();
          } catch {
            // ignore close error on late settlement
          }
          return;
        }
        settled = true;
        if (db && typeof db.close === 'function') {
          db.onversionchange = () => {
            try {
              db.close();
            } catch {
              // ignore
            }
          };
        }
        resolve(db);
      };
      request.onerror = () => {
        if (settled) return;
        settled = true;
        reject(request.error);
      };
      request.onblocked = () => {
        if (settled) return;
        settled = true;
        indexedDbBlocked = true;
        console.warn('[OfflineCadastre] IndexedDB upgrade blocked by another open tab; falling back to in-memory storage.');
        reject(new Error('IndexedDB blocked'));
      };
    } catch (e) {
      if (!settled) {
        settled = true;
        reject(e);
      }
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
  const shardKey = `suburb:${suburbNorm}`;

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

  const syncedAt =
    typeof input.syncedAt === 'number' && Number.isFinite(input.syncedAt)
      ? input.syncedAt
      : Date.now();
  const recordProvenance =
    input.recordProvenance ?? OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE;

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
    provenance: 'offline_cadastre',
    recordProvenance,
    syncedAt,
    isOffline: true,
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

  // Always mirror in memory and update secondary indexes for rapid instant cache read
  for (const item of validItems) {
    indexRecord(item.metadata);
    if (item.geometry) {
      inMemoryGeometries.set(item.geometry.id, item.geometry);
    }

    const currentShard = inMemoryShards.get(item.metadata.shardKey);
    inMemoryShards.set(item.metadata.shardKey, {
      shardKey: item.metadata.shardKey,
      suburb: item.metadata.suburb,
      recordCount: (currentShard?.recordCount || 0) + 1,
      hydratedAt: Date.now(),
      version: 1,
    });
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

        const shardsMap = new Map<string, number>();
        for (const item of validItems) {
          shardsMap.set(item.metadata.shardKey, (shardsMap.get(item.metadata.shardKey) || 0) + 1);
        }

        for (const [shardKey, count] of shardsMap.entries()) {
          const suburb = shardKey.replace('suburb:', '');
          shardStore.put({
            shardKey,
            suburb,
            recordCount: count,
            hydratedAt: Date.now(),
            version: 1,
          });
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

  // If memory store is empty and IndexedDB is active, warm-load records and build in-memory indexes
  if (inMemoryEntries.size === 0 && isIndexedDbSupported()) {
    try {
      const db = await openOfflineDB();
      const allIndexedRecords = await new Promise<OfflineParcelMetadata[]>((resolve) => {
        const tx = db.transaction(STORE_RECORDS, 'readonly');
        const store = tx.objectStore(STORE_RECORDS);
        const req = store.getAll();
        req.onsuccess = () => resolve((req.result as OfflineParcelMetadata[]) || []);
        req.onerror = () => resolve([]);
      });
      await warmLoadRecordsFromIndexedDb(allIndexedRecords);
    } catch (e) {
      console.warn('[OfflineCadastre] Failed reading from IndexedDB:', e);
    }
  }

  // Warm-load existing synced records from IndexedDB without auto-seeding synthetic fixtures
  if (inMemoryEntries.size === 0 && !isInitialized) {
    await initializeOfflineCadastre();
  }

  const allowSynthetic =
    options.includeSyntheticSeeds === true ||
    (options.includeSyntheticSeeds !== false && isSyntheticSeedHydrationAllowed());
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
    if (!isAllowedRecordProvenance(record, allowSynthetic)) {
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
 */
export async function getOfflineRecordById(
  idOrErf: string,
  options: OfflineLookupOptions = {}
): Promise<OfflineParcelMetadata | null> {
  const clean = idOrErf.trim();
  const cleanErf = clean.replace(/^erf\s*#?/i, '').trim();
  const allowSynthetic =
    options.includeSyntheticSeeds === true ||
    (options.includeSyntheticSeeds !== false && isSyntheticSeedHydrationAllowed());
  const excludeStale = options.excludeStale === true;
  const nowMs = Date.now();

  const acceptRecord = (rec: OfflineParcelMetadata | null | undefined): OfflineParcelMetadata | null => {
    if (!rec || isLaunderedTier2FixtureRecord(rec) || !isAllowedRecordProvenance(rec, allowSynthetic)) {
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
 * Returns live-synced, non-stale offline cache records whose centers fall
 * inside the given EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat].
 * Strictly enforces LIVE_SYNCED_CACHE provenance and rejects synthetic seeds,
 * laundered Tier-2 fixtures, and Null-Island coordinates.
 */
export function getOfflineRecordsInBBox(
  bbox: [number, number, number, number] | null | undefined,
  options: { limit?: number; excludeStale?: boolean } = {}
): OfflineParcelMetadata[] {
  if (!Array.isArray(bbox) || bbox.length !== 4) return [];
  const [minLng, minLat, maxLng, maxLat] = bbox;
  if (![minLng, minLat, maxLng, maxLat].every((v) => typeof v === 'number' && Number.isFinite(v))) {
    return [];
  }
  if (minLng >= maxLng || minLat >= maxLat) return [];

  const limit = options.limit ?? 250;
  const excludeStale = options.excludeStale !== false;
  const nowMs = Date.now();
  const matches: OfflineParcelMetadata[] = [];

  for (const rec of inMemoryRecords.values()) {
    if (matches.length >= limit) break;
    if (rec.recordProvenance !== OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) continue;
    if (isSyntheticFeatureOrRecord(rec) || isLaunderedTier2FixtureRecord(rec)) continue;
    if (excludeStale && isOfflineRecordStale(rec, nowMs)) continue;
    const { lng, lat } = rec.center;
    if (!validateCapeTownLngLat(lng, lat).valid) continue;
    if (lng >= minLng && lng <= maxLng && lat >= minLat && lat <= maxLat) {
      matches.push(rec);
    }
  }

  return matches;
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
  nextInsertionOrder = 0;
  lastSearchMetrics = {
    candidatesEvaluated: 0,
    totalRecords: 0,
    durationMs: 0,
  };
  isInitialized = false;
  isHydrating = false;
  initPromise = null;
  legacyDbCleanupAttempted = false;
  indexedDbBlocked = false;
  if (stalePruneIntervalId !== null) {
    clearInterval(stalePruneIntervalId);
    stalePruneIntervalId = null;
  }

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

const LEGACY_SYNTHETIC_SEED_IDS = new Set<string>(
  CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => seed.id)
);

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

const SYNTHETIC_OR_DEMO_PROVENANCE_PATTERN =
  /demo_fixture_cadastre|demo_fixture_spatial|synthetic_seed|synthetic|demo-unverified|demo-geometry|\bdemo\b|fixture/i;

function isSyntheticOrDemoString(value: unknown): boolean {
  return typeof value === 'string' && SYNTHETIC_OR_DEMO_PROVENANCE_PATTERN.test(value.trim());
}

/**
 * Fail-closed provenance guard: returns true if a candidate GeoJSON feature,
 * properties bag, or CadastreSeedInput carries any synthetic or demo marker.
 */
function hasSyntheticOrDemoProvenance(candidate: unknown): boolean {
  if (!candidate || typeof candidate !== 'object') return false;
  const obj = candidate as Record<string, unknown>;

  if (obj.isDemoFixture === true || obj.isSynthetic === true || obj.isDemo === true) {
    return true;
  }

  if (typeof obj.status === 'string') {
    const statusLower = obj.status.trim().toLowerCase();
    if (statusLower === 'demo' || statusLower === 'synthetic') {
      return true;
    }
  }

  if (typeof obj.recordProvenance === 'string' && obj.recordProvenance.trim() !== '') {
    if (obj.recordProvenance !== OfflineCadastreRecordProvenance.LIVE_SYNCED_CACHE) {
      return true;
    }
  }

  for (const key of [
    'dataProvenance',
    'sourceProvenance',
    'verificationStatus',
    'sourceId',
    'sourceName',
    'displayMode',
  ] as const) {
    if (isSyntheticOrDemoString(obj[key])) {
      return true;
    }
  }

  if (typeof obj.provenance === 'string') {
    if (isSyntheticOrDemoString(obj.provenance)) {
      return true;
    }
  } else if (obj.provenance && typeof obj.provenance === 'object') {
    if (hasSyntheticOrDemoProvenance(obj.provenance)) {
      return true;
    }
  }

  if (typeof obj.id === 'string' && LEGACY_SYNTHETIC_SEED_IDS.has(obj.id.trim())) {
    return true;
  }

  return false;
}

/**
 * Validates and hydrates live municipal API or viewport parcel batches into IndexedDB
 * off the main thread via cadastreHydrationWorker.ts, tagged as live_synced_cache.
 * Fail-closed: rejects any record carrying synthetic or demo provenance markers.
 */
export async function hydrateLiveCadastreRecords(
  records: CadastreSeedInput[],
  options: { shardKey?: string; suburb?: string; useWorker?: boolean; syncedAt?: number } = {}
): Promise<number> {
  if (!Array.isArray(records) || records.length === 0) return 0;
  const liveOnlyRecords = records.filter(
    (rec) =>
      rec &&
      typeof rec === 'object' &&
      !LEGACY_SYNTHETIC_SEED_IDS.has(rec.id) &&
      !hasSyntheticOrDemoProvenance(rec) &&
      !isSyntheticFeatureOrRecord(rec) &&
      !isLaunderedTier2FixtureRecord(rec)
  );
  if (liveOnlyRecords.length === 0) return 0;
  const syncedAt =
    typeof options.syncedAt === 'number' && Number.isFinite(options.syncedAt)
      ? options.syncedAt
      : Date.now();
  const tagged: CadastreSeedInput[] = liveOnlyRecords.map((rec) => ({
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
    if (isSyntheticFeatureOrRecord(raw)) continue;
    const f = raw as {
      id?: string | number;
      geometry?: { type?: string; coordinates?: unknown };
      properties?: Record<string, unknown>;
    };
    const props = f.properties ?? {};
    if (hasSyntheticOrDemoProvenance(f) || hasSyntheticOrDemoProvenance(props)) {
      continue;
    }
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
    if (LEGACY_SYNTHETIC_SEED_IDS.has(id)) continue;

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

    const geodesicArea = computeGeodesicAreaSqm(f.geometry);
    const extentM2 = geodesicArea !== undefined ? Math.round(geodesicArea) : undefined;
    const rawVal = Number(props.MARKET_VALUATION ?? props.OFFICIAL_VALUE ?? props.VALUATION);
    const valuationZar = Number.isFinite(rawVal) && rawVal > 0 ? rawVal : undefined;

    const coordinates =
      (f.geometry?.type === 'Polygon' || f.geometry?.type === 'MultiPolygon') &&
      Array.isArray(f.geometry.coordinates)
        ? (f.geometry.coordinates as number[][][] | number[][][][])
        : undefined;

    if (isLaunderedTier2FixtureRecord({ id, address, center })) continue;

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
 * Triggers best-effort, non-blocking deletion of the legacy v1 and v2 IndexedDB
 * databases once per session so startup never stalls if another tab holds them open.
 */
function deleteLegacyOfflineDatabaseOnce(): void {
  if (legacyDbCleanupAttempted) return;
  if (!isIndexedDbSupported()) return;
  if (typeof indexedDB === 'undefined' || typeof indexedDB.deleteDatabase !== 'function') return;

  legacyDbCleanupAttempted = true;
  for (const legacyDbName of LEGACY_DB_NAMES) {
    try {
      const request = indexedDB.deleteDatabase(legacyDbName);
      if (request) {
        request.onerror = () => {
          // Ignore cleanup errors so startup never stalls
        };
        request.onblocked = () => {
          // Ignore blocked deletion (another tab may hold legacy v1/v2 open)
        };
      }
    } catch {
      // Ignore synchronous storage errors during best-effort cleanup
    }
  }
}

/**
 * Initializes the offline cadastre layer by warm-loading existing synced records from IndexedDB,
 * scheduling non-blocking legacy v1 database cleanup, and pruning expired TTL records.
 * Synthetic seed fixtures are strictly gated to automated tests and explicit demo mode.
 */
export async function initializeOfflineCadastre(
  options: InitializeOfflineCadastreOptions = {}
): Promise<void> {
  const allowSynthetic = isSyntheticSeedHydrationAllowed(options);
  if (initPromise && !allowSynthetic) return initPromise;

  const task = (async () => {
    try {
      deleteLegacyOfflineDatabaseOnce();

      if (inMemoryEntries.size === 0 && isIndexedDbSupported()) {
        try {
          const db = await openOfflineDB();
          const existingRecords = await new Promise<OfflineParcelMetadata[]>((resolve) => {
            const tx = db.transaction(STORE_RECORDS, 'readonly');
            const store = tx.objectStore(STORE_RECORDS);
            const req = store.getAll();
            req.onsuccess = () => resolve((req.result as OfflineParcelMetadata[]) || []);
            req.onerror = () => resolve([]);
          });
          await warmLoadRecordsFromIndexedDb(existingRecords);
        } catch (dbErr) {
          console.warn('[OfflineCadastre] IndexedDB warm-load unavailable, using in-memory fallback:', dbErr);
        }
      }

      // Evict expired live-synced cache entries and any unverified rows on startup
      await pruneStaleOfflineRecords();

      if (allowSynthetic) {
        const nowMs = Date.now();
        await hydrateCadastreRecords(
          CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => ({
            ...seed,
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

  initPromise = task;
  return task;
}

/**
 * Schedules a lightweight periodic idle sweep to evict expired offline cache records
 * during long-lived browser sessions.
 */
function schedulePeriodicStalePrune(): void {
  if (typeof window === 'undefined' || stalePruneIntervalId !== null) return;

  const sweepIntervalMs = Math.max(
    60_000,
    Math.min(offlineCacheTtlMs, Math.floor(DEFAULT_OFFLINE_CACHE_TTL_MS / 3))
  );

  const runIdleSweep = () => {
    if (inMemoryRecords.size === 0) return;
    const executePrune = () => {
      void pruneStaleOfflineRecords().catch((err) => {
        console.warn('[OfflineCadastre] Periodic TTL prune warning:', err);
      });
    };
    if (typeof window !== 'undefined' && 'requestIdleCallback' in window) {
      (
        window as unknown as {
          requestIdleCallback: (cb: () => void, opts?: { timeout: number }) => void;
        }
      ).requestIdleCallback(executePrune, { timeout: 5000 });
    } else {
      setTimeout(executePrune, 0);
    }
  };

  stalePruneIntervalId = setInterval(runIdleSweep, sweepIntervalMs);
  if (
    stalePruneIntervalId &&
    typeof (stalePruneIntervalId as unknown as { unref?: () => void }).unref === 'function'
  ) {
    (stalePruneIntervalId as unknown as { unref: () => void }).unref();
  }
}

/**
 * Initiates progressive background readiness on requestIdleCallback: warm-loads any
 * persisted live-synced IndexedDB records, prepares the Web Worker for live batches,
 * and schedules periodic idle TTL pruning sweeps.
 * Never hydrates CORE_CAPE_TOWN_SEED_FIXTURES in production runtime.
 */
export function startProgressiveHydration(
  options: InitializeOfflineCadastreOptions = {}
): void {
  if (typeof window === 'undefined') return;
  schedulePeriodicStalePrune();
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
      deleteLegacyOfflineDatabaseOnce();
      const nowMs = Date.now();
      const taggedSeeds = CORE_CAPE_TOWN_SEED_FIXTURES.map((seed) => ({
        ...seed,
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
