/**
 * ============================================================
 * FILE: scripts/purge-google-places-cache.ts
 * PURPOSE:
 *   Standalone maintenance script to purge legacy cached Google Places
 *   documents from Firestore (`placeCache` collection and `places_nearby_*` /
 *   `place_detail_*` documents in `_api_cache`) while preserving `solar_*`
 *   entries.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase Admin Firestore via existing server helper
 *   - Run purgeGooglePlacesCache(db) and report deleted document counts
 *
 * ARCHITECTURE ROLE:
 *   Operations / compliance cleanup script runnable via:
 *   `npx tsx scripts/purge-google-places-cache.ts`
 *
 * DEPENDENCIES:
 *   - src/server/firebaseAdmin.ts
 *   - src/server/services/purgeGooglePlacesCache.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Fixed firebaseAdmin import to use initializeServerAdminApp + getAdminDb.
 *   - 2026-12-28: Created for Google Maps Platform ToS compliance cache purge.
 * ============================================================
 */

import { getAdminDb, initializeServerAdminApp } from '../src/server/firebaseAdmin.ts';
import { purgeGooglePlacesCache } from '../src/server/services/purgeGooglePlacesCache.ts';

async function main() {
  initializeServerAdminApp();
  const db = getAdminDb();
  if (!db) {
    console.warn('[purge-google-places-cache] Firestore is not configured; nothing to purge.');
    return;
  }

  const result = await purgeGooglePlacesCache(db);
  console.log(
    `[purge-google-places-cache] Purged ${result.totalDeleted} Google Places cache document(s) ` +
      `(placeCache=${result.placeCacheDeleted}, _api_cache=${result.apiCacheDeleted}).`
  );
}

main().catch((err) => {
  console.error('[purge-google-places-cache] Failed:', err);
  process.exit(1);
});
