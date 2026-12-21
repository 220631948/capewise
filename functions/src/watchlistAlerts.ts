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
 *   - Load watchlists (preserving existing ownerUid-scoped docs) and
 *     verify each watchlist owner's tenant membership via `/users/{ownerUid}`
 *   - Fail closed whenever `property.tenantId` is non-empty and differs
 *     from the owner's tenantId (or the user doc is missing)
 *   - Deduplicate: skip a match when a match_logs entry already exists
 *     for that watchlistId + erfNumber pair
 *   - Batch-write new match_logs docs (unread by default)
 *
 * ARCHITECTURE ROLE:
 *   Consumer of the property (erf) dataset; produces the alert feed
 *   that surfaces in the client's watchlist UI. Re-exported from
 *   functions/src/index.ts for deployment.
 *
 * KEY ELEMENTS:
 *   - onPropertyCreated — onDocumentCreated('erfs/{erfId}')
 *   - onPropertyUpdated — onDocumentUpdated('erfs/{erfId}')
 *   - checkWatchlists — internal/testable matcher over the `watchlists` collection
 *   - `match_logs` collection (alert output)
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (onDocumentCreated/Updated)
 *   - firebase-admin (Firestore, batch writes)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore change event on erfs/{erfId} (created or updated snapshot)
 *   Output:
 *     Zero or more match_logs docs (watchlistId, ownerUid, optional tenantId,
 *     erfNumber, allotmentArea, matchedAt, read:false) committed in one batch.
 *
 * CHANGE NOTES:
 *   - 2026-12-21 (Tenant-scoped queries & batched dedup): Added watched-field
 *     diff guard (`hasWatchedFieldsChanged` / `handlePropertyUpdated`) to exit
 *     `onPropertyUpdated` with 0 Firestore reads when watched fields are
 *     unchanged; scoped tenant property writes by querying `/users` for
 *     authoritative tenant `ownerUid`s followed by bounded-parallel chunked
 *     `watchlists` `in` queries (<= 30 UIDs/chunk, never `.where('tenantId')`);
 *     switched legacy/public erfs without `tenantId` to a filter-first path
 *     with batched owner lookups; batched `match_logs` deduplication into a
 *     single `erfNumber` query per property write.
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
import * as admin from 'firebase-admin';

export const WATCHED_PROPERTY_FIELDS = [
  'allotmentArea',
  'zoning',
  'askingPrice',
  'lastValuation',
  'landValue',
  'tenantId',
  'erfNumber',
] as const;

export const FIRESTORE_IN_QUERY_LIMIT = 30;
export const MAX_CONCURRENT_CHUNK_QUERIES = 5;
const FIRESTORE_GET_ALL_CHUNK_LIMIT = 100;
const FIRESTORE_BATCH_WRITE_LIMIT = 500;

function getFirestoreDb(): admin.firestore.Firestore {
  if (!admin.apps.length) {
    admin.initializeApp();
  }
  return admin.firestore();
}

export interface WatchlistFirestoreDoc {
  id: string;
  data: () => Record<string, any> | undefined;
}

export interface WatchlistUserDoc {
  exists: boolean;
  data: () => Record<string, any> | undefined;
}

export interface WatchlistDbAdapter {
  getWatchlists: () => Promise<WatchlistFirestoreDoc[]>;
  getUserDoc: (uid: string) => Promise<WatchlistUserDoc>;
  hasExistingMatchLog: (watchlistId: string, erfNumber: string) => Promise<boolean>;
  commitMatchLogs: (entries: Array<Record<string, unknown>>) => Promise<void>;
  getTenantOwnerUids?: (tenantId: string) => Promise<string[]>;
  getWatchlistsByOwners?: (ownerUids: string[]) => Promise<WatchlistFirestoreDoc[]>;
  getUserDocs?: (uids: string[]) => Promise<Map<string, WatchlistUserDoc>>;
  getExistingMatchLogWatchlistIds?: (erfNumber: string) => Promise<Set<string>>;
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

export function createFirestoreAdapter(db: admin.firestore.Firestore): WatchlistDbAdapter {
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
      const chunkSnapshots = await mapWithConcurrency(
        chunks,
        MAX_CONCURRENT_CHUNK_QUERIES,
        async (uidChunk) => {
          const refs = uidChunk.map((uid) => db.collection('users').doc(uid));
          return db.getAll(...refs);
        }
      );
      for (const snaps of chunkSnapshots) {
        for (const snap of snaps) {
          result.set(snap.id, snap);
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
    if (!Object.is(before[field], after[field])) {
      return true;
    }
  }
  return false;
}

function matchesPropertyFilters(
  rawFilters: Record<string, any> | undefined,
  property: Record<string, any>
): boolean {
  const filters = rawFilters || {};

  // Check Allotment Area (case insensitive)
  if (filters.allotmentArea && property.allotmentArea) {
    if (String(property.allotmentArea).toLowerCase() !== String(filters.allotmentArea).toLowerCase()) {
      return false;
    }
  } else if (filters.allotmentArea) {
    return false;
  }

  // Check Zoning
  if (filters.zoning && property.zoning) {
    if (!String(property.zoning).toLowerCase().includes(String(filters.zoning).toLowerCase())) {
      return false;
    }
  } else if (filters.zoning) {
    return false;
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
    MAX_CONCURRENT_CHUNK_QUERIES,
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
  const adapter = dbAdapter ?? createFirestoreAdapter(getFirestoreDb());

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

  // Batched deduplication: single match_logs query by erfNumber when supported by adapter
  const existingWatchlistIds = adapter.getExistingMatchLogWatchlistIds
    ? await adapter.getExistingMatchLogWatchlistIds(erfNumber)
    : null;

  const matchesToCreate: Array<Record<string, unknown>> = [];
  const seenWatchlistIds = new Set<string>(existingWatchlistIds ?? []);
  const now = new Date().toISOString();

  for (const candidate of candidates) {
    if (seenWatchlistIds.has(candidate.watchlistId)) {
      continue;
    }

    if (existingWatchlistIds === null) {
      const alreadyMatched = await adapter.hasExistingMatchLog(candidate.watchlistId, erfNumber);
      if (alreadyMatched) {
        seenWatchlistIds.add(candidate.watchlistId);
        continue;
      }
    }

    seenWatchlistIds.add(candidate.watchlistId);
    const entry: Record<string, unknown> = {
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
