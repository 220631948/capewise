/**
 * ============================================================
 * FILE: functions/src/watchlistAlerts.ts
 * PURPOSE:
 *   Firestore-triggered functions that watch the `erfs/{erfId}`
 *   collection and, whenever an erf (property) is created or updated,
 *   evaluate stored watchlists with tenant-membership verification via
 *   `/users/{ownerUid}` before writing matching alerts into `match_logs`.
 *
 * RESPONSIBILITIES:
 *   - onPropertyCreated / onPropertyUpdated triggers on erfs/{erfId}
 *   - Skip unchanged property updates when watched fields did not change
 *   - For tenant-scoped erfs, query `/users` for authoritative tenant owners
 *     and fetch only their watchlists via bounded-parallel chunked `in` queries
 *     (<= 30 UIDs/chunk, never `.where('tenantId', ...)` on `watchlists`)
 *   - For legacy/public erfs (or adapters without tenant-scoped queries),
 *     evaluate property filters in memory first and batch-verify matching
 *     owners' tenant membership via `/users/{ownerUid}` (`db.getAll`)
 *   - Fail closed whenever `property.tenantId` is non-empty and differs
 *     from the owner's tenantId (or the user doc is missing)
 *   - Deduplicate in one `match_logs` query per `erfNumber`: skip a match
 *     when a match_logs entry already exists for that watchlistId + erfNumber pair
 *   - Batch-write new match_logs docs (unread by default), chunked at 500 writes
 *
 * ARCHITECTURE ROLE:
 *   Consumer of the property (erf) dataset; produces the alert feed
 *   that surfaces in the client's watchlist UI. Re-exported from
 *   functions/src/index.ts for deployment.
 *
 * KEY ELEMENTS:
 *   - onPropertyCreated — onDocumentCreated('erfs/{erfId}')
 *   - onPropertyUpdated — onDocumentUpdated('erfs/{erfId}')
 *   - hasWatchedFieldsChanged / hasWatchedPropertyFieldsChanged / handlePropertyUpdated — watched-field update gate
 *   - checkWatchlists — internal/testable matcher over the `watchlists` collection
 *   - createFirestoreAdapter — Firestore adapter with tenant-scoped chunked `in` queries, batched `getAll`, and `erfNumber` dedup
 *   - `match_logs` collection (alert output)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (onDocumentCreated/Updated)
 *   - firebase-admin/firestore (`Firestore` type)
 *   - ./admin (`getAdminDb`)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore change event on erfs/{erfId} (created or updated snapshot)
 *   Output:
 *     Zero or more match_logs docs (watchlistId, ownerUid, optional tenantId,
 *     erfNumber, allotmentArea, matchedAt, read:false) committed in batches of up to 500.
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced Object.is in hasWatchedFieldsChanged with structural
 *     value equality for nested coordinate objects, arrays, and GeoPoint-style
 *     values so unrelated erfs updates execute zero Firestore reads.
 *   - 2026-12-29: Extended `matchesPropertyFilters` with EPSG:4326 `filters.bbox`
 *     spatial matching against parcel centroids (with WGS84 bounds and Null-Island
 *     rejection) and added centroid/coordinate fields to `WATCHED_PROPERTY_FIELDS`.
 *   - 2026-12-24: Exported `matchesPropertyFilters` and extended filter evaluation
 *     to support `allotmentAreas`, `zonings`, `municipalities`, and `propertyTypes`
 *     arrays alongside legacy `allotmentArea`, `zoning`, and price checks.
 *   - 2026-12-21 (Tenant-scoped queries, filter-first batching & update gate):
 *     Added watched-field diff guard (`hasWatchedFieldsChanged` /
 *     `hasWatchedPropertyFieldsChanged` / `handlePropertyUpdated`) to exit
 *     `onPropertyUpdated` with 0 Firestore reads when watched fields are
 *     unchanged; scoped tenant property writes by querying `/users` for
 *     authoritative tenant `ownerUid`s followed by bounded-parallel chunked
 *     `watchlists` `in` queries (<= 30 UIDs/chunk, never `.where('tenantId')`);
 *     used filter-first evaluation with batched `db.getAll(...)` owner lookups
 *     for legacy/public erfs and fallback adapters; batched `match_logs`
 *     deduplication into a single `erfNumber` query per property write and
 *     chunked batch commits at 500 writes.
 *   - 2026-12-11 (Tenant isolation): Added cached `/users/{ownerUid}`
 *     tenant lookup in `checkWatchlists` so tenant-scoped erfs fail closed
 *     if the watchlist owner belongs to a different tenant or lacks a user
 *     doc, while preserving legacy `ownerUid`-only watchlists.
 *   - Price comparison falls back through askingPrice -> lastValuation
 *     -> landValue; filters min/max price gate on that value.
 *
 * AI AGENT NOTES:
 *   - Do NOT add `.where('tenantId', ...)` to the `watchlists` query;
 *     client watchlists are `ownerUid`-scoped and omit `tenantId`.
 *   - Keep the erfNumber used for dedup consistent with what the client
 *     writes, or duplicate alerts will appear.
 *   - Do not remove the match_logs existence check — it is the only
 *     guard against alert spam on repeated updates.
 * ============================================================
 */
import { onDocumentCreated, onDocumentUpdated } from 'firebase-functions/v2/firestore';
import type { Firestore } from 'firebase-admin/firestore';
import { getAdminDb } from './admin';

export const WATCHED_PROPERTY_FIELDS = [
  'allotmentArea',
  'municipality',
  'zoning',
  'propertyType',
  'parcelType',
  'askingPrice',
  'lastValuation',
  'landValue',
  'tenantId',
  'erfNumber',
  'centroid',
  'center',
  'location',
  'coordinates',
  'lng',
  'lat',
  'longitude',
  'latitude',
] as const;

export const FIRESTORE_IN_QUERY_LIMIT = 30;
export const MAX_CONCURRENT_CHUNK_QUERIES = 5;
const FIRESTORE_GET_ALL_CHUNK_LIMIT = 100;
const FIRESTORE_BATCH_WRITE_LIMIT = 500;
const FALLBACK_CONCURRENCY_LIMIT = 10;

export interface WatchlistFirestoreDoc {
  id: string;
  data: () => Record<string, any> | undefined;
}

export interface WatchlistUserDoc {
  exists: boolean;
  data: () => Record<string, any> | undefined;
}

export interface MatchLogEntry {
  watchlistId: string;
  ownerUid: string;
  tenantId?: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  read: boolean;
  sourceRegister?: string;
  changeSummary?: string;
  changeHash?: string;
  retrievedAt?: string;
  riskTier?: 'HIGH' | 'MEDIUM' | 'LOW' | 'INFO';
  aiImpactSummary?: string;
  suggestedPrompt?: string;
  triageStatus?: 'completed' | 'fallback';
  triageError?: string;
  triagedAt?: string;
  webhookDeliveryStatus?: 'sent' | 'skipped' | 'failed';
  webhookDeliveredAt?: string;
  webhookDeliveryError?: string;
  webhookHttpStatus?: number;
}

export interface WatchlistDbAdapter {
  getWatchlists: () => Promise<WatchlistFirestoreDoc[]>;
  getTenantOwnerUids?: (tenantId: string) => Promise<string[]>;
  getWatchlistsByOwners?: (ownerUids: string[]) => Promise<WatchlistFirestoreDoc[]>;
  getUserDoc: (uid: string) => Promise<WatchlistUserDoc>;
  getUserDocs?: (uids: string[]) => Promise<Map<string, WatchlistUserDoc>>;
  hasExistingMatchLog: (watchlistId: string, erfNumber: string) => Promise<boolean>;
  hasExistingMatchLogByChangeHash?: (watchlistId: string, changeHash: string) => Promise<boolean>;
  getExistingMatchLogWatchlistIds?: (erfNumber: string) => Promise<Set<string>>;
  commitMatchLogs: (entries: Array<Record<string, unknown>>) => Promise<void>;
}

function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += chunkSize) {
    chunks.push(items.slice(i, i + chunkSize));
  }
  return chunks;
}

async function mapWithConcurrency<T, R>(
  items: T[],
  concurrency: number,
  worker: (item: T) => Promise<R>
): Promise<R[]> {
  if (items.length === 0) {
    return [];
  }
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function runWorker(): Promise<void> {
    while (nextIndex < items.length) {
      const currentIndex = nextIndex;
      nextIndex += 1;
      results[currentIndex] = await worker(items[currentIndex]);
    }
  }

  const workerCount = Math.min(Math.max(1, concurrency), items.length);
  await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
  return results;
}

export function createFirestoreAdapter(db: Firestore): WatchlistDbAdapter {
  return {
    getWatchlists: async () => {
      const snap = await db.collection('watchlists').get();
      return snap.docs;
    },
    getTenantOwnerUids: async (tenantId: string) => {
      const snap = await db
        .collection('users')
        .where('tenantId', '==', tenantId)
        .get();
      const uids = new Set<string>();
      for (const doc of snap.docs) {
        const trimmed = typeof doc.id === 'string' ? doc.id.trim() : '';
        if (trimmed) {
          uids.add(trimmed);
        }
      }
      return Array.from(uids);
    },
    getWatchlistsByOwners: async (ownerUids: string[]) => {
      const uniqueUids = Array.from(
        new Set(
          ownerUids
            .map((uid) => (typeof uid === 'string' ? uid.trim() : ''))
            .filter(Boolean)
        )
      );
      if (uniqueUids.length === 0) {
        return [];
      }
      const chunks = chunkArray(uniqueUids, FIRESTORE_IN_QUERY_LIMIT);
      const chunkDocs = await mapWithConcurrency(
        chunks,
        MAX_CONCURRENT_CHUNK_QUERIES,
        async (uidChunk) => {
          const snap = await db
            .collection('watchlists')
            .where('ownerUid', 'in', uidChunk)
            .get();
          return snap.docs as WatchlistFirestoreDoc[];
        }
      );
      return chunkDocs.flat();
    },
    getUserDoc: async (uid: string) => {
      return db.collection('users').doc(uid).get();
    },
    getUserDocs: async (uids: string[]) => {
      const uniqueUids = Array.from(
        new Set(
          uids
            .map((uid) => (typeof uid === 'string' ? uid.trim() : ''))
            .filter(Boolean)
        )
      );
      const result = new Map<string, WatchlistUserDoc>();
      if (uniqueUids.length === 0) {
        return result;
      }
      const chunks = chunkArray(uniqueUids, FIRESTORE_GET_ALL_CHUNK_LIMIT);
      const chunkResults = await mapWithConcurrency(
        chunks,
        MAX_CONCURRENT_CHUNK_QUERIES,
        async (uidChunk) => {
          const refs = uidChunk.map((uid) => db.collection('users').doc(uid));
          const snaps = await db.getAll(...refs);
          return { uidChunk, snaps };
        }
      );
      for (const { uidChunk, snaps } of chunkResults) {
        for (let j = 0; j < uidChunk.length; j += 1) {
          const snap = snaps[j];
          if (snap) {
            result.set(snap.id || uidChunk[j], snap);
          }
        }
      }
      return result;
    },
    hasExistingMatchLog: async (watchlistId: string, erfNumber: string) => {
      const existingMatch = await db
        .collection('match_logs')
        .where('watchlistId', '==', watchlistId)
        .where('erfNumber', '==', erfNumber)
        .limit(1)
        .get();
      return !existingMatch.empty;
    },
    hasExistingMatchLogByChangeHash: async (watchlistId: string, changeHash: string) => {
      const existingMatch = await db
        .collection('match_logs')
        .where('watchlistId', '==', watchlistId)
        .where('changeHash', '==', changeHash)
        .limit(1)
        .get();
      return !existingMatch.empty;
    },
    getExistingMatchLogWatchlistIds: async (erfNumber: string) => {
      const snap = await db
        .collection('match_logs')
        .where('erfNumber', '==', erfNumber)
        .get();
      const matchedIds = new Set<string>();
      for (const doc of snap.docs) {
        const watchlistId = doc.data()?.watchlistId;
        if (typeof watchlistId === 'string' && watchlistId.length > 0) {
          matchedIds.add(watchlistId);
        }
      }
      return matchedIds;
    },
    commitMatchLogs: async (entries: Array<Record<string, unknown>>) => {
      const entryChunks = chunkArray(entries, FIRESTORE_BATCH_WRITE_LIMIT);
      for (const chunk of entryChunks) {
        const batch = db.batch();
        for (const match of chunk) {
          const ref = db.collection('match_logs').doc();
          batch.set(ref, match);
        }
        await batch.commit();
      }
    },
  };
}

function isGeoPointLike(value: object): value is { latitude: number; longitude: number } {
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.latitude === 'number' &&
    typeof candidate.longitude === 'number' &&
    Object.getPrototypeOf(value) !== Object.prototype
  );
}

export function areWatchedValuesEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) {
    return true;
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b || (Number.isNaN(a) && Number.isNaN(b));
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }

  if (a instanceof Date || b instanceof Date) {
    return a instanceof Date && b instanceof Date && Object.is(a.getTime(), b.getTime());
  }

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      return false;
    }
    for (let i = 0; i < a.length; i += 1) {
      if (!areWatchedValuesEqual(a[i], b[i])) {
        return false;
      }
    }
    return true;
  }

  const aWithIsEqual = a as { isEqual?: unknown };
  if (typeof aWithIsEqual.isEqual === 'function' && a.constructor === b.constructor) {
    try {
      return Boolean((aWithIsEqual.isEqual as (other: unknown) => boolean)(b));
    } catch {
      // Fall through to structural comparison
    }
  }

  if (isGeoPointLike(a) && isGeoPointLike(b)) {
    return (
      areWatchedValuesEqual(a.latitude, b.latitude) &&
      areWatchedValuesEqual(a.longitude, b.longitude)
    );
  }

  const recordA = a as Record<string, unknown>;
  const recordB = b as Record<string, unknown>;
  const keysA = Object.keys(recordA);
  const keysB = Object.keys(recordB);
  if (keysA.length !== keysB.length) {
    return false;
  }
  for (const key of keysA) {
    if (!Object.prototype.hasOwnProperty.call(recordB, key)) {
      return false;
    }
    if (!areWatchedValuesEqual(recordA[key], recordB[key])) {
      return false;
    }
  }
  return true;
}

export function hasWatchedFieldsChanged(
  before: Record<string, any> | undefined,
  after: Record<string, any> | undefined
): boolean {
  if (!after) {
    return false;
  }
  if (!before) {
    return true;
  }
  for (const field of WATCHED_PROPERTY_FIELDS) {
    if (!areWatchedValuesEqual(before[field], after[field])) {
      return true;
    }
  }
  return false;
}

export const hasWatchedPropertyFieldsChanged = hasWatchedFieldsChanged;

function normalizeFilterValues(single?: unknown, list?: unknown): string[] {
  const values: string[] = [];
  if (typeof single === 'string' && single.trim()) {
    values.push(single.trim().toLowerCase());
  }
  if (Array.isArray(list)) {
    for (const item of list) {
      if (typeof item === 'string' && item.trim()) {
        values.push(item.trim().toLowerCase());
      }
    }
  }
  return Array.from(new Set(values));
}

const NULL_ISLAND_EPSILON = 1e-4;

function isValidWgs84Coord(lng: unknown, lat: unknown): boolean {
  return (
    typeof lng === 'number' &&
    typeof lat === 'number' &&
    Number.isFinite(lng) &&
    Number.isFinite(lat) &&
    lng >= -180 &&
    lng <= 180 &&
    lat >= -90 &&
    lat <= 90
  );
}

function isNullIslandCoord(lng: number, lat: number): boolean {
  return Math.abs(lng) < NULL_ISLAND_EPSILON && Math.abs(lat) < NULL_ISLAND_EPSILON;
}

function parseValidBbox(raw: unknown): [number, number, number, number] | null {
  if (!Array.isArray(raw) || raw.length !== 4) {
    return null;
  }
  const [minLng, minLat, maxLng, maxLat] = raw;
  if (!isValidWgs84Coord(minLng, minLat) || !isValidWgs84Coord(maxLng, maxLat)) {
    return null;
  }
  if (minLng >= maxLng || minLat >= maxLat) {
    return null;
  }
  const centerLng = (minLng + maxLng) / 2;
  const centerLat = (minLat + maxLat) / 2;
  if (
    isNullIslandCoord(minLng, minLat) ||
    isNullIslandCoord(maxLng, maxLat) ||
    isNullIslandCoord(centerLng, centerLat)
  ) {
    return null;
  }
  return [minLng, minLat, maxLng, maxLat];
}

function parseLngLatCandidate(candidate: unknown): [number, number] | null {
  if (!candidate) {
    return null;
  }
  if (Array.isArray(candidate) && candidate.length >= 2) {
    const lng = Number(candidate[0]);
    const lat = Number(candidate[1]);
    if (isValidWgs84Coord(lng, lat) && !isNullIslandCoord(lng, lat)) {
      return [lng, lat];
    }
    return null;
  }
  if (typeof candidate === 'object') {
    const obj = candidate as Record<string, unknown>;
    if (obj.type === 'Point' && Array.isArray(obj.coordinates)) {
      return parseLngLatCandidate(obj.coordinates);
    }
    const rawLng = obj.lng ?? obj.longitude ?? obj._longitude;
    const rawLat = obj.lat ?? obj.latitude ?? obj._latitude;
    if (rawLng !== undefined && rawLat !== undefined) {
      const lng = Number(rawLng);
      const lat = Number(rawLat);
      if (isValidWgs84Coord(lng, lat) && !isNullIslandCoord(lng, lat)) {
        return [lng, lat];
      }
    }
  }
  return null;
}

export function extractPropertyCentroid(property: Record<string, any>): [number, number] | null {
  const candidates: unknown[] = [
    property.centroid,
    property.center,
    property.location,
    property.coordinates,
    property.geometry,
  ];
  for (const candidate of candidates) {
    const parsed = parseLngLatCandidate(candidate);
    if (parsed) {
      return parsed;
    }
  }
  const directLng = property.lng ?? property.longitude;
  const directLat = property.lat ?? property.latitude;
  if (directLng !== undefined && directLat !== undefined) {
    const lng = Number(directLng);
    const lat = Number(directLat);
    if (isValidWgs84Coord(lng, lat) && !isNullIslandCoord(lng, lat)) {
      return [lng, lat];
    }
  }
  return null;
}

export function matchesPropertyFilters(
  rawFilters: Record<string, any> | undefined,
  property: Record<string, any>
): boolean {
  const filters = rawFilters || {};

  // Check EPSG:4326 bounding box [minLng, minLat, maxLng, maxLat] when set
  if (filters.bbox !== undefined && filters.bbox !== null) {
    const validBbox = parseValidBbox(filters.bbox);
    if (!validBbox) {
      return false;
    }
    const centroid = extractPropertyCentroid(property);
    if (!centroid) {
      return false;
    }
    const [lng, lat] = centroid;
    const [minLng, minLat, maxLng, maxLat] = validBbox;
    if (lng < minLng || lng > maxLng || lat < minLat || lat > maxLat) {
      return false;
    }
  }

  // Check Allotment Area(s) (case-insensitive exact match)
  const targetAllotmentAreas = normalizeFilterValues(filters.allotmentArea, filters.allotmentAreas);
  if (targetAllotmentAreas.length > 0) {
    const propArea = typeof property.allotmentArea === 'string' ? property.allotmentArea.trim().toLowerCase() : '';
    if (!propArea || !targetAllotmentAreas.includes(propArea)) {
      return false;
    }
  }

  // Check Municipalities (case-insensitive exact match)
  const targetMunicipalities = normalizeFilterValues(undefined, filters.municipalities);
  if (targetMunicipalities.length > 0) {
    const propMunicipality = typeof property.municipality === 'string' ? property.municipality.trim().toLowerCase() : '';
    if (!propMunicipality || !targetMunicipalities.includes(propMunicipality)) {
      return false;
    }
  }

  // Check Zoning(s) (case-insensitive substring match)
  const targetZonings = normalizeFilterValues(filters.zoning, filters.zonings);
  if (targetZonings.length > 0) {
    const propZoning = typeof property.zoning === 'string' ? property.zoning.trim().toLowerCase() : '';
    if (!propZoning || !targetZonings.some((z) => propZoning.includes(z))) {
      return false;
    }
  }

  // Check Property Types (case-insensitive exact match against propertyType or parcelType)
  const targetPropertyTypes = normalizeFilterValues(undefined, filters.propertyTypes);
  if (targetPropertyTypes.length > 0) {
    const rawPropType =
      typeof property.propertyType === 'string' && property.propertyType.trim()
        ? property.propertyType
        : typeof property.parcelType === 'string'
          ? property.parcelType
          : '';
    const propType = rawPropType.trim().toLowerCase();
    if (!propType || !targetPropertyTypes.includes(propType)) {
      return false;
    }
  }

  // Check Price against askingPrice, lastValuation, or landValue
  const priceToCompare = property.askingPrice || property.lastValuation || property.landValue;
  if (priceToCompare) {
    if (filters.minPrice && priceToCompare < filters.minPrice) return false;
    if (filters.maxPrice && priceToCompare > filters.maxPrice) return false;
  } else if (filters.minPrice || filters.maxPrice) {
    return false;
  }

  return true;
}

interface CandidateMatch {
  watchlistId: string;
  ownerUid: string;
  ownerTenantId: string | null;
}

function extractOwnerTenantId(userSnap: WatchlistUserDoc | undefined): string | null {
  if (!userSnap || !userSnap.exists) {
    return null;
  }
  const rawTenant = userSnap.data()?.tenantId;
  return typeof rawTenant === 'string' ? rawTenant.trim() : '';
}

async function resolveOwnerTenants(
  ownerUids: string[],
  adapter: WatchlistDbAdapter
): Promise<Map<string, string | null>> {
  const ownerTenantMap = new Map<string, string | null>();
  const uniqueUids = Array.from(new Set(ownerUids));
  if (uniqueUids.length === 0) {
    return ownerTenantMap;
  }

  if (adapter.getUserDocs) {
    const userDocs = await adapter.getUserDocs(uniqueUids);
    for (const uid of uniqueUids) {
      ownerTenantMap.set(uid, extractOwnerTenantId(userDocs.get(uid)));
    }
    return ownerTenantMap;
  }

  const snaps = await mapWithConcurrency(
    uniqueUids,
    FALLBACK_CONCURRENCY_LIMIT,
    async (uid) => ({ uid, snap: await adapter.getUserDoc(uid) })
  );
  for (const { uid, snap } of snaps) {
    ownerTenantMap.set(uid, extractOwnerTenantId(snap));
  }
  return ownerTenantMap;
}

export async function checkWatchlists(
  property: Record<string, any>,
  propertyId: string,
  dbAdapter?: WatchlistDbAdapter
): Promise<Array<Record<string, unknown>>> {
  const adapter = dbAdapter ?? createFirestoreAdapter(getAdminDb());

  const propertyTenantId =
    typeof property.tenantId === 'string' ? property.tenantId.trim() : '';
  const erfNumber = String(property.erfNumber || propertyId);
  const candidates: CandidateMatch[] = [];

  if (propertyTenantId.length > 0 && adapter.getTenantOwnerUids && adapter.getWatchlistsByOwners) {
    // Tenant-scoped fast path: resolve authoritative owner UIDs in this tenant,
    // then fetch only their watchlists in chunked `ownerUid in [...]` queries.
    const rawTenantOwnerUids = await adapter.getTenantOwnerUids(propertyTenantId);
    const authorizedOwnerUids = new Set(
      rawTenantOwnerUids
        .map((uid) => (typeof uid === 'string' ? uid.trim() : ''))
        .filter(Boolean)
    );

    if (authorizedOwnerUids.size === 0) {
      return [];
    }

    const watchlistDocs = await adapter.getWatchlistsByOwners(Array.from(authorizedOwnerUids));
    for (const doc of watchlistDocs) {
      const list = doc.data() || {};
      const ownerUid = typeof list.ownerUid === 'string' ? list.ownerUid.trim() : '';
      // Fail closed: only owners from the authoritative /users tenant query may match.
      if (!ownerUid || !authorizedOwnerUids.has(ownerUid)) {
        continue;
      }
      if (!matchesPropertyFilters(list.filters, property)) {
        continue;
      }
      candidates.push({
        watchlistId: doc.id,
        ownerUid,
        ownerTenantId: propertyTenantId,
      });
    }
  } else {
    // Legacy/public property path (empty property.tenantId) or legacy mock adapter fallback:
    // evaluate property filters first before resolving owner documents.
    const watchlistDocs = await adapter.getWatchlists();
    const filterMatched: Array<{ watchlistId: string; ownerUid: string }> = [];

    for (const doc of watchlistDocs) {
      const list = doc.data() || {};
      const ownerUid = typeof list.ownerUid === 'string' ? list.ownerUid.trim() : '';
      if (!ownerUid) {
        continue;
      }
      if (!matchesPropertyFilters(list.filters, property)) {
        continue;
      }
      filterMatched.push({ watchlistId: doc.id, ownerUid });
    }

    if (filterMatched.length === 0) {
      return [];
    }

    const ownerTenants = await resolveOwnerTenants(
      filterMatched.map((m) => m.ownerUid),
      adapter
    );

    for (const matched of filterMatched) {
      const ownerTenantId = ownerTenants.get(matched.ownerUid) ?? null;

      // Fail closed when the property is tenant-scoped and either the owner user doc is missing
      // or the owner belongs to a different (or empty) tenant.
      if (propertyTenantId.length > 0) {
        if (ownerTenantId === null || ownerTenantId !== propertyTenantId) {
          continue;
        }
      }

      candidates.push({
        watchlistId: matched.watchlistId,
        ownerUid: matched.ownerUid,
        ownerTenantId,
      });
    }
  }

  if (candidates.length === 0) {
    return [];
  }

  // Batched deduplication: single match_logs query by erfNumber when supported by adapter,
  // falling back to bounded-parallel per-watchlist checks for legacy mock adapters.
  let existingWatchlistIds: Set<string>;
  if (adapter.getExistingMatchLogWatchlistIds) {
    existingWatchlistIds = await adapter.getExistingMatchLogWatchlistIds(erfNumber);
  } else {
    const uniqueCandidateIds = Array.from(new Set(candidates.map((c) => c.watchlistId)));
    const checks = await mapWithConcurrency(
      uniqueCandidateIds,
      FALLBACK_CONCURRENCY_LIMIT,
      async (watchlistId) =>
        [watchlistId, await adapter.hasExistingMatchLog(watchlistId, erfNumber)] as const
    );
    existingWatchlistIds = new Set(
      checks.filter(([, exists]) => exists).map(([watchlistId]) => watchlistId)
    );
  }

  const matchesToCreate: Array<Record<string, unknown>> = [];
  const seenWatchlistIds = new Set<string>(existingWatchlistIds);
  const now = new Date().toISOString();

  for (const candidate of candidates) {
    if (seenWatchlistIds.has(candidate.watchlistId)) {
      continue;
    }

    seenWatchlistIds.add(candidate.watchlistId);
    const entry: MatchLogEntry & Record<string, unknown> = {
      watchlistId: candidate.watchlistId,
      ownerUid: candidate.ownerUid,
      erfNumber,
      allotmentArea: property.allotmentArea || 'Unknown',
      matchedAt: now,
      read: false,
    };
    if (candidate.ownerTenantId) {
      entry.tenantId = candidate.ownerTenantId;
    }
    if (typeof property.sourceRegister === 'string' && property.sourceRegister.trim()) {
      entry.sourceRegister = property.sourceRegister.trim();
    }
    if (typeof property.changeSummary === 'string' && property.changeSummary.trim()) {
      entry.changeSummary = property.changeSummary.trim();
    }
    if (typeof property.changeHash === 'string' && property.changeHash.trim()) {
      entry.changeHash = property.changeHash.trim();
    }
    if (typeof property.retrievedAt === 'string' && property.retrievedAt.trim()) {
      entry.retrievedAt = property.retrievedAt.trim();
    }
    matchesToCreate.push(entry);
  }

  if (matchesToCreate.length > 0) {
    await adapter.commitMatchLogs(matchesToCreate);
  }

  return matchesToCreate;
}

export async function handlePropertyUpdated(
  before: Record<string, any> | undefined,
  after: Record<string, any> | undefined,
  propertyId: string,
  dbAdapter?: WatchlistDbAdapter
): Promise<Array<Record<string, unknown>>> {
  if (!after || !hasWatchedFieldsChanged(before, after)) {
    return [];
  }
  return checkWatchlists(after, propertyId, dbAdapter);
}

export const onPropertyCreated = onDocumentCreated('erfs/{erfId}', async (event) => {
  const data = event.data?.data();
  if (!data) return;
  await checkWatchlists(data, event.params.erfId);
});

export const onPropertyUpdated = onDocumentUpdated('erfs/{erfId}', async (event) => {
  const before = event.data?.before.data();
  const after = event.data?.after.data();
  await handlePropertyUpdated(before, after, event.params.erfId);
});
