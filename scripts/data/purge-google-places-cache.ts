/**
 * ============================================================
 * FILE: scripts/data/purge-google-places-cache.ts
 * PURPOSE:
 *   CLI operational script to purge legacy Google Places cached documents
 *   from Firestore `placeCache` and `_api_cache` collections.
 *
 * RESPONSIBILITIES:
 *   - Initialize Firebase Admin Firestore via existing server helper
 *   - Execute purgeGooglePlacesCaches(db)
 *   - Log deletion summary and exit non-zero on failure
 *
 * ARCHITECTURE ROLE:
 *   One-off / scheduled operational cleanup script run via `npx tsx`.
 *
 * KEY ELEMENTS:
 *   - main() CLI entrypoint invoking purgeGooglePlacesCaches
 *
 * DEPENDENCIES:
 *   - firebase-admin/app, firebase-admin/firestore
 *   - ../../src/server/compliance/googlePlacesCachePurge.ts
 *
 * DATA FLOW:
 *   Input: Firebase Admin credentials from environment
 *   Output: Console summary of purged Firestore documents
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Google Maps Platform cache purge runbook.
 * ============================================================
 */

import { getApps, initializeApp, applicationDefault } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { purgeGooglePlacesCaches } from '../../src/server/compliance/googlePlacesCachePurge.ts';

async function main(): Promise<void> {
  if (getApps().length === 0) {
    initializeApp({ credential: applicationDefault() });
  }
  const db = getFirestore();
  const result = await purgeGooglePlacesCaches(db);
  console.log(
    `[purge-google-places-cache] Purged placeCache=${result.placeCacheDeleted}, ` +
      `_api_cache(places)=${result.apiCacheDeleted}, _api_cache(preserved)=${result.apiCachePreserved}`,
  );
}

main().catch((err) => {
  console.error('[purge-google-places-cache] Failed:', err);
  process.exit(1);
});
