/**
 * ============================================================
 * FILE: src/server/compliance/googlePlacesCachePurge.ts
 * PURPOSE:
 *   Purges prohibited Google Places payload documents from Firestore
 *   (`placeCache` and `_api_cache`) and provides a compliant persistence
 *   guard that permits only `place_id` values or 30-day lat/lng coordinates
 *   with explicit expiry deletion matching the Google Solar cache pattern.
 *
 * RESPONSIBILITIES:
 *   - Delete all documents from Firestore `placeCache`
 *   - Delete `places_nearby_*` and `place_detail_*` documents from `_api_cache`
 *     while leaving `solar_*` documents untouched
 *   - Validate that any minimal persisted place coordinate record contains
 *     zero prohibited Google Places fields and expires after 30 calendar days
 *   - Delete expired coordinate records explicitly on read
 *
 * ARCHITECTURE ROLE:
 *   Compliance utility consumed by scripts/data/purge-google-places-cache.ts
 *   and verified by regression tests.
 *
 * KEY ELEMENTS:
 *   - PROHIBITED_PLACES_CACHE_FIELDS
 *   - PLACES_COORDINATE_CACHE_TTL_MS (30 days)
 *   - isPlacesCoordinateCacheFresh()
 *   - assertCompliantPlacesCoordinateRecord()
 *   - readOrDeletePlacesCoordinateCache()
 *   - purgeGooglePlacesCaches()
 *
 * DEPENDENCIES:
 *   - firebase-admin/firestore (type-only Firestore)
 *
 * DATA FLOW:
 *   Input: Firestore handle or candidate coordinate cache record
 *   Output: Purge summary counts or validated minimal coordinate record
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to purge legacy Google Places Firestore caches and
 *     enforce strict field/TTL compliance for any permitted place_id/lat-lng storage.
 * ============================================================
 */

import type { Firestore } from 'firebase-admin/firestore';

export const PLACES_COORDINATE_CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const PROHIBITED_PLACES_CACHE_FIELDS = new Set<string>([
  'displayName',
  'formattedAddress',
  'rating',
  'userRatingCount',
  'priceLevel',
  'websiteUri',
  'regularOpeningHours',
  'businessStatus',
  'accessibilityOptions',
  'types',
  'primaryType',
  'places',
  'payload',
  'results',
  'viewport',
  'photos',
  'reviews',
]);

export interface CompliantPlaceCoordinateRecord {
  placeId: string;
  latitude: number;
  longitude: number;
  timestamp: number;
}

export function isPlacesCoordinateCacheFresh(timestampMs: number, nowMs: number = Date.now()): boolean {
  if (!Number.isFinite(timestampMs)) return false;
  return nowMs - timestampMs <= PLACES_COORDINATE_CACHE_TTL_MS;
}

/**
 * Validates that a record persisted for place lookup contains ONLY placeId
 * and optional 30-day lat/lng coordinates — never prohibited Places fields.
 */
export function assertCompliantPlacesCoordinateRecord(
  record: Record<string, unknown>,
): asserts record is Record<string, unknown> & CompliantPlaceCoordinateRecord {
  for (const key of Object.keys(record)) {
    if (PROHIBITED_PLACES_CACHE_FIELDS.has(key)) {
      throw new Error(`Prohibited Google Places field "${key}" cannot be persisted in Firestore.`);
    }
  }
  if (typeof record.placeId !== 'string' || record.placeId.trim() === '') {
    throw new Error('Compliant place coordinate record requires a non-empty placeId.');
  }
  if (
    typeof record.latitude !== 'number' ||
    !Number.isFinite(record.latitude) ||
    record.latitude < -90 ||
    record.latitude > 90 ||
    typeof record.longitude !== 'number' ||
    !Number.isFinite(record.longitude) ||
    record.longitude < -180 ||
    record.longitude > 180 ||
    (Math.abs(record.latitude) < 0.0001 && Math.abs(record.longitude) < 0.0001)
  ) {
    throw new Error('Compliant place coordinate record requires valid EPSG:4326 latitude/longitude.');
  }
  if (typeof record.timestamp !== 'number' || !Number.isFinite(record.timestamp)) {
    throw new Error('Compliant place coordinate record requires a finite numeric timestamp.');
  }
}

/**
 * Reads a minimal place_id + lat/lng coordinate cache entry and explicitly
 * deletes it if expired (> 30 consecutive calendar days) or if it contains
 * any prohibited Google Places payload fields.
 */
export async function readOrDeletePlacesCoordinateCache(
  db: Firestore,
  docId: string,
  nowMs: number = Date.now(),
): Promise<CompliantPlaceCoordinateRecord | null> {
  const snap = await db.collection('_api_cache').doc(docId).get();
  if (!snap.exists) return null;

  const data = snap.data() as Record<string, unknown> | undefined;
  if (!data) {
    await snap.ref.delete();
    return null;
  }

  // Delete immediately if any prohibited Places fields are present
  for (const key of Object.keys(data)) {
    if (PROHIBITED_PLACES_CACHE_FIELDS.has(key)) {
      await snap.ref.delete();
      return null;
    }
  }

  if (
    typeof data.placeId === 'string' &&
    typeof data.latitude === 'number' &&
    typeof data.longitude === 'number' &&
    isPlacesCoordinateCacheFresh(Number(data.timestamp), nowMs)
  ) {
    return {
      placeId: data.placeId,
      latitude: data.latitude,
      longitude: data.longitude,
      timestamp: Number(data.timestamp),
    };
  }

  // Explicit deletion after 30 consecutive calendar days
  await snap.ref.delete();
  return null;
}

export function isLegacyGooglePlacesApiCacheDocId(docId: string): boolean {
  return docId.startsWith('places_nearby_') || docId.startsWith('place_detail_');
}

export interface PurgeGooglePlacesCachesResult {
  placeCacheDeleted: number;
  apiCacheDeleted: number;
  apiCachePreserved: number;
}

/**
 * Deletes all documents in `placeCache` and all Google Places documents
 * (`places_nearby_*`, `place_detail_*`) in `_api_cache` while preserving
 * unrelated cache entries such as `solar_*`.
 */
export async function purgeGooglePlacesCaches(
  db: Firestore,
): Promise<PurgeGooglePlacesCachesResult> {
  let placeCacheDeleted = 0;
  let apiCacheDeleted = 0;
  let apiCachePreserved = 0;

  const placeCacheSnap = await db.collection('placeCache').get();
  for (const doc of placeCacheSnap.docs) {
    await doc.ref.delete();
    placeCacheDeleted += 1;
  }

  const apiCacheSnap = await db.collection('_api_cache').get();
  for (const doc of apiCacheSnap.docs) {
    if (isLegacyGooglePlacesApiCacheDocId(doc.id)) {
      await doc.ref.delete();
      apiCacheDeleted += 1;
    } else {
      apiCachePreserved += 1;
    }
  }

  return {
    placeCacheDeleted,
    apiCacheDeleted,
    apiCachePreserved,
  };
}
