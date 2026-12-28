/**
 * ============================================================
 * FILE: functions/src/spatialBucketIndex.ts
 * PURPOSE:
 *   Idempotent Cloud Functions v2 `onDocumentWritten` triggers that
 *   automatically populate and maintain zoom-13 `spatialBuckets` keys
 *   on `erfs/{erfId}` and `property_data/{docId}` documents.
 *
 * RESPONSIBILITIES:
 *   - Listen to writes on `erfs/{erfId}` and `property_data/{docId}`
 *   - Compute deterministic sorted `spatialBuckets` keys from geometry fields
 *   - Skip Firestore updates when `spatialBuckets` is already identical to
 *     the computed array (preventing infinite trigger loops)
 *   - Ignore document deletions and geometry-less documents without prior buckets
 *   - Export `handleSpatialBucketWrite` for isolated unit testing
 *
 * ARCHITECTURE ROLE:
 *   Server-side indexing trigger layer re-exported from `functions/src/index.ts`.
 *   Ensures every live client write, admin import, or ML pipeline record lands
 *   in the spatial bucket index without manual backfill re-runs.
 *
 * KEY ELEMENTS:
 *   - syncErfSpatialBuckets — `onDocumentWritten('erfs/{erfId}')`
 *   - syncPropertyDataSpatialBuckets — `onDocumentWritten('property_data/{docId}')`
 *   - handleSpatialBucketWrite — pure idempotent write handler
 *
 * DEPENDENCIES:
 *   - firebase-functions/v2/firestore (`onDocumentWritten`)
 *   - ./spatialBuckets (`computeDocumentSpatialBuckets`, `spatialBucketsEqual`, `SPATIAL_BUCKET_ZOOM`)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore v2 `onDocumentWritten` event on `erfs/{erfId}` or `property_data/{docId}`
 *   Output:
 *     Idempotent `ref.update({ spatialBuckets })` only when computed keys differ
 *
 * CHANGE NOTES:
 *   - Initial implementation replacing reliance on manual-only backfill scripts.
 *
 * AI AGENT NOTES:
 *   - Never remove the `spatialBucketsEqual` short-circuit — it is the sole
 *     guard against infinite `onDocumentWritten` trigger recursion.
 * ============================================================
 */

import { onDocumentWritten } from 'firebase-functions/v2/firestore';
import {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  spatialBucketsEqual,
  type SpatialBucketableDocument,
} from './spatialBuckets';

export {
  SPATIAL_BUCKET_ZOOM,
  computeDocumentSpatialBuckets,
  spatialBucketsEqual,
  type SpatialBucketableDocument,
};

export interface SpatialBucketDocRefLike {
  update(data: { spatialBuckets: string[] }): Promise<unknown>;
}

export interface SpatialBucketAfterSnapshotLike {
  exists: boolean;
  data(): SpatialBucketableDocument | undefined;
  ref: SpatialBucketDocRefLike;
}

/**
 * Computes and persists `spatialBuckets` on a written Firestore document
 * snapshot when the computed keys differ from the stored `spatialBuckets`.
 *
 * Returns `true` if a Firestore update was executed, or `false` if skipped.
 */
export async function handleSpatialBucketWrite(
  after: SpatialBucketAfterSnapshotLike | undefined,
  bucketZoom: number = SPATIAL_BUCKET_ZOOM
): Promise<boolean> {
  if (!after || !after.exists) {
    return false;
  }

  const data = after.data();
  if (!data) {
    return false;
  }

  const computedBuckets = computeDocumentSpatialBuckets(data, bucketZoom);
  const existingBuckets = data.spatialBuckets;

  if (computedBuckets.length === 0 && existingBuckets === undefined) {
    return false;
  }

  if (spatialBucketsEqual(existingBuckets, computedBuckets)) {
    return false;
  }

  await after.ref.update({ spatialBuckets: computedBuckets });
  return true;
}

export const syncErfSpatialBuckets = onDocumentWritten('erfs/{erfId}', async (event) => {
  await handleSpatialBucketWrite(event.data?.after);
});

export const syncPropertyDataSpatialBuckets = onDocumentWritten(
  'property_data/{docId}',
  async (event) => {
    await handleSpatialBucketWrite(event.data?.after);
  }
);
