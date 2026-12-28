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
 *   - Wired background Web Worker progressive hydration on requestIdleCallback.
 *   - Fixed clearOfflineCadastre cache reset bug ensuring subsequent initializeOfflineCadastre re-seeds.
 *   - Supported MultiPolygon and Polygon depth auto-detection and vertex validation.
 *   - Enhanced Erf query parsing with suburb hints ('Erf 1029 Retreat') and prefix token immunity.
 *   - Enabled id or erfNumber dual lookup in getOfflineRecordById.
 *   - Precomputed normalized address/suburb strings and lowercase fields at hydration and IndexedDB
 *     warm load; added in-memory secondary indexes (exact erf, erf prefix, token, token prefix,
 *     address word, suburb) and bounded top-K heap selection to eliminate linear scans and per-query regex passes.
 *   - 2026-12-28: Gated CORE_CAPE_TOWN_SEED_FIXTURES hydration behind explicit opt-in (`allowSyntheticSeeds`)
 *     so production starts with an empty offline store unless real records were cached earlier; added
 *     `recordOrigin` (`synthetic_seed` | `live_cache`) provenance tagging to OfflineParcelMetadata.
 *
 * AI AGENT NOTES:
 *   - Never flip coordinates: EPSG:4326 format is strictly [longitude, latitude].
 *   - Must reject any coordinate with absolute values < 0.0001 (Null Island).
 *   - In-memory fallback must mirror IndexedDB behavior identically.
 * ============================================================
 */

export type OfflineRecordOrigin = 'synthetic_seed' | 'live_cache';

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
  recordOrigin?: OfflineRecordOrigin;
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
  recordOrigin?: OfflineRecordOrigin;
}

export interface HydrateCadastreOptions {
  recordOrigin?: OfflineRecordOrigin;
}

export interface OfflineCadastreInitOptions {
  /**
   * Explicitly opt in to hydrating synthetic CORE_CAPE_TOWN_SEED_FIXTURES.
   * Defaults to false so production starts with an empty offline store unless
   * real live_cache records were previously persisted.
   */
  allowSyntheticSeeds?: boolean;
}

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

  // Backfill onto record in memory so legacy IndexedDB records never re-normalize
  if (record.normalizedAddress === undefined) record.normalizedAddress = normalizedAddress;
  if (record.normalizedSuburb === undefined) record.normalizedSuburb = normalizedSuburb;
  if (record.addressLower === undefined) record.addressLower = addressLower;
  if (record.suburbLower === undefined) record.suburbLower = suburbLower;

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
function toOfflineMetadata(
  input: CadastreSeedInput,
  defaultOrigin: OfflineRecordOrigin = 'synthetic_seed'
): { metadata: OfflineParcelMetadata; geometry?: OfflineParcelGeometry } {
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
    recordOrigin: input.recordOrigin ?? defaultOrigin,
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
export async function hydrateCadastreRecords(
  seeds: CadastreSeedInput[],
  options: HydrateCadastreOptions = {}
): Promise<number> {
  const defaultOrigin: OfflineRecordOrigin = options.recordOrigin ?? 'synthetic_seed';
  const validItems: { metadata: OfflineParcelMetadata; geometry?: OfflineParcelGeometry }[] = [];

  for (const seed of seeds) {
    try {
      const item = toOfflineMetadata(seed, defaultOrigin);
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
      for (const r of allIndexedRecords) {
        indexRecord(r);
      }
    } catch (e) {
      console.warn('[OfflineCadastre] Failed reading from IndexedDB:', e);
    }
  }

  // If still empty, mark initialized without seeding synthetic fixtures in production
  if (inMemoryEntries.size === 0) {
    await initializeOfflineCadastre();
  }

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

  lastSearchMetrics = {
    candidatesEvaluated,
    totalRecords: inMemoryRecords.size,
    durationMs: performance.now() - startTime,
  };

  return topKHeap.map(item => item.record);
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
export async function getOfflineRecordById(idOrErf: string): Promise<OfflineParcelMetadata | null> {
  const clean = idOrErf.trim();
  const cleanErf = clean.replace(/^erf\s*#?/i, '').trim();

  // 1. Check memory store by ID
  const memoryRecord = inMemoryRecords.get(clean);
  if (memoryRecord) return memoryRecord;

  // 2. Check memory store by erfNumber via O(1) secondary erf index
  const byCleanErfSet = erfExactIndex.get(clean);
  if (byCleanErfSet && byCleanErfSet.size > 0) {
    const firstId = byCleanErfSet.values().next().value;
    if (firstId !== undefined) {
      const rec = inMemoryRecords.get(firstId);
      if (rec) return rec;
    }
  }
  if (cleanErf && cleanErf !== clean) {
    const byStrippedErfSet = erfExactIndex.get(cleanErf);
    if (byStrippedErfSet && byStrippedErfSet.size > 0) {
      const firstId = byStrippedErfSet.values().next().value;
      if (firstId !== undefined) {
        const rec = inMemoryRecords.get(firstId);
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
      if (byId) return byId;

      return new Promise<OfflineParcelMetadata | null>((resolve) => {
        const tx = db.transaction(STORE_RECORDS, 'readonly');
        const store = tx.objectStore(STORE_RECORDS);
        const index = store.index('erfNumber');
        const req = index.get(cleanErf);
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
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
    ]]
  }
];

/**
 * Initializes the offline cadastre layer.
 * By default, production starts with an empty offline store unless real records were cached earlier.
 * Synthetic CORE_CAPE_TOWN_SEED_FIXTURES are only hydrated when `allowSyntheticSeeds: true` is explicitly passed.
 */
export async function initializeOfflineCadastre(
  options: OfflineCadastreInitOptions = {}
): Promise<void> {
  const allowSyntheticSeeds = options.allowSyntheticSeeds === true;

  if (!allowSyntheticSeeds) {
    isInitialized = true;
    return;
  }

  if (initPromise) return initPromise;
  initPromise = (async () => {
    try {
      await hydrateCadastreRecords(CORE_CAPE_TOWN_SEED_FIXTURES, { recordOrigin: 'synthetic_seed' });
      isInitialized = true;
    } catch (err) {
      console.warn('[OfflineCadastre] Seed hydration encountered warning:', err);
    }
  })();
  return initPromise;
}

/**
 * Initiates progressive background hydration via dedicated Web Worker on requestIdleCallback
 * with zero main-thread contention, falling back seamlessly to idle main-thread hydration.
 * Synthetic CORE_CAPE_TOWN_SEED_FIXTURES are gated behind `allowSyntheticSeeds: true` so
 * production runtime never hydrates hardcoded demo fixtures.
 */
export function startProgressiveHydration(options: OfflineCadastreInitOptions = {}): void {
  if (typeof window === 'undefined') return;
  if (options.allowSyntheticSeeds !== true) {
    isInitialized = true;
    return;
  }
  if (isInitialized || isHydrating) return;

  const scheduleIdle = (callback: () => void) => {
    if ('requestIdleCallback' in window) {
      (window as any).requestIdleCallback(callback, { timeout: 3000 });
    } else {
      setTimeout(callback, 200);
    }
  };

  scheduleIdle(() => {
    if (isInitialized || isHydrating) return;
    isHydrating = true;

    // Check if Web Worker is available in browser context
    if (typeof Worker !== 'undefined') {
      try {
        if (!hydrationWorker) {
          hydrationWorker = new Worker(
            new URL('../workers/cadastreHydrationWorker.ts', import.meta.url),
            { type: 'module' }
          );
        }

        hydrationWorker.onmessage = (event: MessageEvent) => {
          const { data } = event;
          if (!data) return;

          if (data.type === 'HYDRATION_COMPLETE') {
            const validatedRecords = (data.records || []) as CadastreSeedInput[];
            hydrateCadastreRecords(validatedRecords, { recordOrigin: 'synthetic_seed' }).then(() => {
              isInitialized = true;
              isHydrating = false;
            }).catch(err => {
              console.warn('[OfflineCadastre] Worker post-hydration commit error:', err);
              isHydrating = false;
            });
          } else if (data.type === 'ERROR') {
            console.warn('[OfflineCadastre] Worker reported error, falling back to main-thread:', data.error);
            isHydrating = false;
            initializeOfflineCadastre({ allowSyntheticSeeds: true });
          }
        };

        hydrationWorker.onerror = (err) => {
          console.warn('[OfflineCadastre] Worker execution error, falling back to main-thread:', err);
          isHydrating = false;
          initializeOfflineCadastre({ allowSyntheticSeeds: true });
        };

        hydrationWorker.postMessage({
          type: 'HYDRATE_BATCH',
          payload: {
            shardKey: 'core-cape-town',
            suburb: 'Cape Town Metro',
            records: CORE_CAPE_TOWN_SEED_FIXTURES,
          }
        });
        return;
      } catch (workerErr) {
        console.warn('[OfflineCadastre] Failed to spawn Web Worker, engaging main-thread fallback:', workerErr);
      }
    }

    // Main thread fallback
    initializeOfflineCadastre({ allowSyntheticSeeds: true }).then(() => {
      isHydrating = false;
    }).catch(e => {
      console.warn('[OfflineCadastre] Background hydration error:', e);
      isHydrating = false;
    });
  });
}
