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
 *   - 2026-12-26: Wired `user_profiles/{uid}.notificationPreferences.emailAlerts`
 *     (batch-fetched via `db.getAll`) and per-watchlist `alertsEnabled` into
 *     post-commit alert email dispatch via `WatchlistAlertEmailService` (Resend
 *     with `firestore_mail_queue` fallback), isolated in try/catch so email
 *     failures never block or roll back `match_logs`.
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
import {
  WatchlistAlertEmailService,
  type WatchlistAlertEmailDispatchResult,
  type WatchlistAlertEmailPayload,
} from './watchlistAlertEmail';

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
] as const;

export const FIRESTORE_IN_QUERY_LIMIT = 30;
export const MAX_CONCURRENT_CHUNK_QUERIES = 5;
const FIRESTORE_GET_ALL_CHUNK_LIMIT = 100;
const FIRESTORE_BATCH_WRITE_LIMIT = 500;
const FALLBACK_CONCURRENCY_LIMIT = 10;

export interface WatchlistFirestoreDoc {
  id: string;
  data: () => Record<string, unknown> | undefined;
}

export interface WatchlistUserDoc {
  exists: boolean;
  data: () => Record<string, unknown> | undefined;
}

export interface WatchlistDbAdapter {
  getWatchlists: () => Promise<WatchlistFirestoreDoc[]>;
  getTenantOwnerUids?: (tenantId: string) => Promise<string[]>;
  getWatchlistsByOwners?: (ownerUids: string[]) => Promise<WatchlistFirestoreDoc[]>;
  getUserDoc: (uid: string) => Promise<WatchlistUserDoc>;
  getUserDocs?: (uids: string[]) => Promise<Map<string, WatchlistUserDoc>>;
  getUserProfileDocs?: (uids: string[]) => Promise<Map<string, WatchlistUserDoc>>;
  getCachedUserEmail?: (uid: string) => string | undefined;
  enqueueMail?: (outboxId: string, doc: Record<string, unknown>) => Promise<void>;
  hasExistingMatchLog: (watchlistId: string, erfNumber: string) => Promise<boolean>;
  getExistingMatchLogWatchlistIds?: (erfNumber: string) => Promise<Set<string>>;
  commitMatchLogs: (entries: Array<Record<string, unknown>>) => Promise<void>;
}

export interface WatchlistAlertOptions {
  env?: Record<string, string | undefined>;
  fetchImpl?: typeof fetch;
  logger?: Pick<Console, 'warn' | 'error'>;
  sendAlertEmail?: (
    payload: WatchlistAlertEmailPayload
  ) => Promise<WatchlistAlertEmailDispatchResult>;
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

function extractTrimmedEmail(data: Record<string, unknown> | undefined): string | undefined {
  const raw = data?.email;
  if (typeof raw !== 'string') {
    return undefined;
  }
  const trimmed = raw.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

export function createFirestoreAdapter(db: Firestore): WatchlistDbAdapter {
  const cachedUserEmails = new Map<string, string>();

  async function batchGetCollectionDocs(
    collectionName: string,
    uids: string[]
  ): Promise<Map<string, WatchlistUserDoc>> {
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
        const refs = uidChunk.map((uid) => db.collection(collectionName).doc(uid));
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
  }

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
          const email = extractTrimmedEmail(doc.data?.());
          if (email) {
            cachedUserEmails.set(trimmed, email);
          }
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
      const snap = await db.collection('users').doc(uid).get();
      const email = extractTrimmedEmail(snap.data?.());
      if (email) {
        cachedUserEmails.set(uid, email);
      }
      return snap;
    },
    getUserDocs: async (uids: string[]) => {
      const result = await batchGetCollectionDocs('users', uids);
      for (const [uid, snap] of result.entries()) {
        const email = extractTrimmedEmail(snap.data?.());
        if (email) {
          cachedUserEmails.set(uid, email);
        }
      }
      return result;
    },
    getUserProfileDocs: async (uids: string[]) => {
      return batchGetCollectionDocs('user_profiles', uids);
    },
    getCachedUserEmail: (uid: string) => cachedUserEmails.get(uid),
    enqueueMail: async (outboxId: string, doc: Record<string, unknown>) => {
      await db.collection('mail').doc(outboxId).set(doc, { merge: true });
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
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined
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

export function matchesPropertyFilters(
  rawFilters: Record<string, unknown> | undefined,
  property: Record<string, unknown>
): boolean {
  const filters = rawFilters || {};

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
  const rawPrice = property.askingPrice || property.lastValuation || property.landValue;
  if (rawPrice) {
    const priceToCompare = typeof rawPrice === 'number' ? rawPrice : Number(rawPrice);
    const minPrice =
      typeof filters.minPrice === 'number' ? filters.minPrice : Number(filters.minPrice);
    const maxPrice =
      typeof filters.maxPrice === 'number' ? filters.maxPrice : Number(filters.maxPrice);
    if (filters.minPrice && priceToCompare < minPrice) return false;
    if (filters.maxPrice && priceToCompare > maxPrice) return false;
  } else if (filters.minPrice || filters.maxPrice) {
    return false;
  }

  return true;
}

interface CandidateMatch {
  watchlistId: string;
  watchlistName?: string;
  alertsEnabled: boolean;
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

async function resolveOwnerUsers(
  ownerUids: string[],
  adapter: WatchlistDbAdapter
): Promise<{
  ownerTenantMap: Map<string, string | null>;
  ownerEmailMap: Map<string, string>;
}> {
  const ownerTenantMap = new Map<string, string | null>();
  const ownerEmailMap = new Map<string, string>();
  const uniqueUids = Array.from(new Set(ownerUids));
  if (uniqueUids.length === 0) {
    return { ownerTenantMap, ownerEmailMap };
  }

  if (adapter.getUserDocs) {
    const userDocs = await adapter.getUserDocs(uniqueUids);
    for (const uid of uniqueUids) {
      const snap = userDocs.get(uid);
      ownerTenantMap.set(uid, extractOwnerTenantId(snap));
      const email = snap?.exists ? extractTrimmedEmail(snap.data?.()) : undefined;
      if (email) {
        ownerEmailMap.set(uid, email);
      }
    }
    return { ownerTenantMap, ownerEmailMap };
  }

  const snaps = await mapWithConcurrency(
    uniqueUids,
    FALLBACK_CONCURRENCY_LIMIT,
    async (uid) => ({ uid, snap: await adapter.getUserDoc(uid) })
  );
  for (const { uid, snap } of snaps) {
    ownerTenantMap.set(uid, extractOwnerTenantId(snap));
    const email = snap?.exists ? extractTrimmedEmail(snap.data?.()) : undefined;
    if (email) {
      ownerEmailMap.set(uid, email);
    }
  }
  return { ownerTenantMap, ownerEmailMap };
}

interface CreatedMatchAlertTarget {
  watchlistId: string;
  watchlistName?: string;
  ownerUid: string;
  erfNumber: string;
  allotmentArea: string;
  matchedAt: string;
  tenantId?: string;
}

async function dispatchWatchlistAlertEmails(
  targets: CreatedMatchAlertTarget[],
  ownerEmailMap: Map<string, string>,
  adapter: WatchlistDbAdapter,
  options?: WatchlistAlertOptions
): Promise<void> {
  if (targets.length === 0) {
    return;
  }

  const logger = options?.logger ?? console;
  const uniqueOwnerUids = Array.from(new Set(targets.map((t) => t.ownerUid)));

  let profileDocs = new Map<string, WatchlistUserDoc>();
  if (adapter.getUserProfileDocs) {
    profileDocs = await adapter.getUserProfileDocs(uniqueOwnerUids);
  }

  const emailService = options?.sendAlertEmail
    ? null
    : new WatchlistAlertEmailService({
        enqueueMail: adapter.enqueueMail,
        env: options?.env,
        fetchImpl: options?.fetchImpl,
        logger,
      });

  await mapWithConcurrency(targets, FALLBACK_CONCURRENCY_LIMIT, async (target) => {
    const profileSnap = profileDocs.get(target.ownerUid);
    const profileData = profileSnap?.exists ? profileSnap.data?.() : undefined;
    const notificationPrefs =
      profileData &&
      typeof profileData.notificationPreferences === 'object' &&
      profileData.notificationPreferences !== null
        ? (profileData.notificationPreferences as Record<string, unknown>)
        : undefined;
    const emailAlertsFlag = notificationPrefs?.emailAlerts;
    // Default to true when unset; suppress only when explicitly false.
    if (emailAlertsFlag === false) {
      return;
    }

    const toEmail =
      ownerEmailMap.get(target.ownerUid) ||
      adapter.getCachedUserEmail?.(target.ownerUid) ||
      extractTrimmedEmail(profileData);
    if (!toEmail) {
      return;
    }

    const payload: WatchlistAlertEmailPayload = {
      watchlistId: target.watchlistId,
      watchlistName: target.watchlistName,
      ownerUid: target.ownerUid,
      toEmail,
      erfNumber: target.erfNumber,
      allotmentArea: target.allotmentArea,
      matchedAt: target.matchedAt,
      tenantId: target.tenantId,
    };

    try {
      if (options?.sendAlertEmail) {
        await options.sendAlertEmail(payload);
      } else if (emailService) {
        await emailService.sendMatchAlert(payload);
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(
        `[watchlistAlerts] Failed to send alert email for watchlist=${target.watchlistId} erf=${target.erfNumber}: ${msg}`
      );
    }
  });
}

export async function checkWatchlists(
  property: Record<string, unknown>,
  propertyId: string,
  dbAdapter?: WatchlistDbAdapter,
  options?: WatchlistAlertOptions
): Promise<Array<Record<string, unknown>>> {
  const adapter = dbAdapter ?? createFirestoreAdapter(getAdminDb());

  const propertyTenantId =
    typeof property.tenantId === 'string' ? property.tenantId.trim() : '';
  const erfNumber = String(property.erfNumber || propertyId);
  const candidates: CandidateMatch[] = [];
  const ownerEmailMap = new Map<string, string>();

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
      const listFilters =
        list.filters && typeof list.filters === 'object'
          ? (list.filters as Record<string, unknown>)
          : undefined;
      if (!matchesPropertyFilters(listFilters, property)) {
        continue;
      }
      candidates.push({
        watchlistId: doc.id,
        watchlistName: typeof list.name === 'string' ? list.name.trim() : undefined,
        alertsEnabled: list.alertsEnabled !== false,
        ownerUid,
        ownerTenantId: propertyTenantId,
      });
    }
  } else {
    // Legacy/public property path (empty property.tenantId) or legacy mock adapter fallback:
    // evaluate property filters first before resolving owner documents.
    const watchlistDocs = await adapter.getWatchlists();
    const filterMatched: Array<{
      watchlistId: string;
      watchlistName?: string;
      alertsEnabled: boolean;
      ownerUid: string;
    }> = [];

    for (const doc of watchlistDocs) {
      const list = doc.data() || {};
      const ownerUid = typeof list.ownerUid === 'string' ? list.ownerUid.trim() : '';
      if (!ownerUid) {
        continue;
      }
      const fallbackFilters =
        list.filters && typeof list.filters === 'object'
          ? (list.filters as Record<string, unknown>)
          : undefined;
      if (!matchesPropertyFilters(fallbackFilters, property)) {
        continue;
      }
      filterMatched.push({
        watchlistId: doc.id,
        watchlistName: typeof list.name === 'string' ? list.name.trim() : undefined,
        alertsEnabled: list.alertsEnabled !== false,
        ownerUid,
      });
    }

    if (filterMatched.length === 0) {
      return [];
    }

    const resolvedOwners = await resolveOwnerUsers(
      filterMatched.map((m) => m.ownerUid),
      adapter
    );
    for (const [uid, email] of resolvedOwners.ownerEmailMap.entries()) {
      ownerEmailMap.set(uid, email);
    }

    for (const matched of filterMatched) {
      const ownerTenantId = resolvedOwners.ownerTenantMap.get(matched.ownerUid) ?? null;

      // Fail closed when the property is tenant-scoped and either the owner user doc is missing
      // or the owner belongs to a different (or empty) tenant.
      if (propertyTenantId.length > 0) {
        if (ownerTenantId === null || ownerTenantId !== propertyTenantId) {
          continue;
        }
      }

      candidates.push({
        watchlistId: matched.watchlistId,
        watchlistName: matched.watchlistName,
        alertsEnabled: matched.alertsEnabled,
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
  const alertTargets: CreatedMatchAlertTarget[] = [];
  const seenWatchlistIds = new Set<string>(existingWatchlistIds);
  const now = new Date().toISOString();

  for (const candidate of candidates) {
    if (seenWatchlistIds.has(candidate.watchlistId)) {
      continue;
    }

    seenWatchlistIds.add(candidate.watchlistId);
    const allotmentArea =
      typeof property.allotmentArea === 'string' && property.allotmentArea
        ? property.allotmentArea
        : 'Unknown';
    const entry: Record<string, unknown> = {
      watchlistId: candidate.watchlistId,
      ownerUid: candidate.ownerUid,
      erfNumber,
      allotmentArea,
      matchedAt: now,
      read: false,
    };
    if (candidate.ownerTenantId) {
      entry.tenantId = candidate.ownerTenantId;
    }
    matchesToCreate.push(entry);

    if (candidate.alertsEnabled) {
      alertTargets.push({
        watchlistId: candidate.watchlistId,
        watchlistName: candidate.watchlistName,
        ownerUid: candidate.ownerUid,
        erfNumber,
        allotmentArea,
        matchedAt: now,
        tenantId: candidate.ownerTenantId || undefined,
      });
    }
  }

  if (matchesToCreate.length > 0) {
    await adapter.commitMatchLogs(matchesToCreate);

    if (alertTargets.length > 0) {
      try {
        await dispatchWatchlistAlertEmails(alertTargets, ownerEmailMap, adapter, options);
      } catch (err: unknown) {
        const logger = options?.logger ?? console;
        const msg = err instanceof Error ? err.message : String(err);
        logger.error(`[watchlistAlerts] Non-fatal alert email pipeline error: ${msg}`);
      }
    }
  }

  return matchesToCreate;
}

export async function handlePropertyUpdated(
  before: Record<string, unknown> | undefined,
  after: Record<string, unknown> | undefined,
  propertyId: string,
  dbAdapter?: WatchlistDbAdapter,
  options?: WatchlistAlertOptions
): Promise<Array<Record<string, unknown>>> {
  if (!after || !hasWatchedFieldsChanged(before, after)) {
    return [];
  }
  return checkWatchlists(after, propertyId, dbAdapter, options);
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
