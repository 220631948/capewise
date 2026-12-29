/**
 * ============================================================
 * FILE: src/server/services/purgeGooglePlacesCache.ts
 * PURPOSE:
 *   Idempotent Firestore cleanup utility that purges all cached Google Places
 *   documents from the legacy `placeCache` collection and `_api_cache`
 *   (`places_nearby_*` and `place_detail_*` document IDs) while strictly
 *   preserving Google Solar API cache entries (`solar_*`) governed by the
 *   30-day Service Specific Terms deletion schedule.
 *
 * RESPONSIBILITIES:
 *   - Delete all documents in Firestore `placeCache` in bounded write batches
 *   - Delete Google Places documents (`places_nearby_*`, `place_detail_*`) in `_api_cache`
 *   - Preserve `solar_*` and all non-Places `_api_cache` documents untouched
 *   - Return structured purge counts for audit logging and automated tests
 *
 * ARCHITECTURE ROLE:
 *   Invoked by scripts/purge-google-places-cache.ts and non-blocking server
 *   startup cleanup when Firestore is active.
 *
 * KEY ELEMENTS:
 *   - GOOGLE_PLACES_API_CACHE_PREFIXES
 *   - isGooglePlacesApiCacheDocId
 *   - purgeGooglePlacesCache(db)
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (type Firestore)
 *
 * DATA FLOW:
 *   Input: Firestore instance (or null)
 *   Output: PurgeGooglePlacesCacheResult { placeCacheDeleted, apiCacheDeleted, totalDeleted }
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial implementation for Google Maps Platform ToS compliance.
 *
 * AI AGENT NOTES:
 *   - Never delete `solar_*` documents here; Solar cache expiry is enforced
 *     separately by `isSolarCacheFresh` in `server.ts`.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';

export const GOOGLE_PLACES_API_CACHE_PREFIXES = [
  'places_nearby_',
  'place_detail_',
] as const;

const MAX_BATCH_DELETE_SIZE = 400;

export interface PurgeGooglePlacesCacheResult {
  placeCacheDeleted: number;
  apiCacheDeleted: number;
  totalDeleted: number;
}

export function isGooglePlacesApiCacheDocId(docId: string): boolean {
  return GOOGLE_PLACES_API_CACHE_PREFIXES.some((prefix) => docId.startsWith(prefix));
}

async function deleteDocRefsInBatches(
  db: Firestore,
  refs: Array<{ delete: () => Promise<unknown> }>
): Promise<number> {
  if (refs.length === 0) return 0;

  let deleted = 0;
  if (typeof db.batch === 'function') {
    for (let i = 0; i < refs.length; i += MAX_BATCH_DELETE_SIZE) {
      const slice = refs.slice(i, i + MAX_BATCH_DELETE_SIZE);
      const batch = db.batch();
      for (const ref of slice) {
        batch.delete(ref as any);
      }
      await batch.commit();
      deleted += slice.length;
    }
  } else {
    for (const ref of refs) {
      await ref.delete();
      deleted += 1;
    }
  }
  return deleted;
}

/**
 * Purges all cached Google Places payloads from Firestore `placeCache` and
 * Google Places keys in `_api_cache` (`places_nearby_*`, `place_detail_*`).
 * Strictly preserves `solar_*` and other non-Places `_api_cache` entries.
 */
export async function purgeGooglePlacesCache(
  db: Firestore | null | undefined
): Promise<PurgeGooglePlacesCacheResult> {
  if (!db) {
    return { placeCacheDeleted: 0, apiCacheDeleted: 0, totalDeleted: 0 };
  }

  let placeCacheDeleted = 0;
  let apiCacheDeleted = 0;

  // 1. Purge all documents from `placeCache`
  const placeCacheCol = db.collection('placeCache');
  if (typeof placeCacheCol.get === 'function') {
    const placeSnap = await placeCacheCol.get();
    const placeRefs = placeSnap.docs.map((doc) => doc.ref);
    placeCacheDeleted = await deleteDocRefsInBatches(db, placeRefs);
  }

  // 2. Purge only Google Places keys (`places_nearby_*`, `place_detail_*`) from `_api_cache`
  const apiCacheCol = db.collection('_api_cache');
  if (typeof apiCacheCol.get === 'function') {
    const apiSnap = await apiCacheCol.get();
    const placesApiRefs = apiSnap.docs
      .filter((doc) => isGooglePlacesApiCacheDocId(doc.id))
      .map((doc) => doc.ref);
    apiCacheDeleted = await deleteDocRefsInBatches(db, placesApiRefs);
  }

  return {
    placeCacheDeleted,
    apiCacheDeleted,
    totalDeleted: placeCacheDeleted + apiCacheDeleted,
  };
}
