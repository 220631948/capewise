/**
 * ============================================================
 * FILE: src/server/tiles/spatialBucketWriter.ts
 * PURPOSE:
 *   Canonical server-side write helper that synchronously attaches
 *   deterministic zoom-13 `spatialBuckets` to `erfs` and `property_data`
 *   documents before committing to Firestore via Admin SDK.
 *
 * RESPONSIBILITIES:
 *   - Export shared collection and `tile_index_status` contract constants
 *   - Wrap `withSpatialBuckets` with fail-closed geometry validation
 *   - Support full creates and geometry-preserving partial updates so
 *     metadata-only patches retain or recompute `spatialBuckets`
 *   - Provide a single reusable write path for Express API routes,
 *     ingestion pipelines, and seed scripts
 *
 * ARCHITECTURE ROLE:
 *   Shared server persistence layer consumed by `src/server/routes/erfsRoutes.ts`,
 *   `src/server/tiles/propertyTileService.ts`, `scripts/backfill-spatial-buckets.ts`,
 *   and `scripts/seed.ts`.
 *
 * KEY ELEMENTS:
 *   - SPATIAL_INDEXED_COLLECTIONS
 *   - TILE_INDEX_STATUS_COLLECTION
 *   - TileIndexStatusDocument
 *   - SpatialBucketWriteError
 *   - prepareSpatialBucketWritePayload
 *   - writeSpatialIndexedDoc
 *   - updateSpatialIndexedDoc
 *
 * DEPENDENCIES:
 *   - ./spatialBuckets.ts
 *
 * DATA FLOW:
 *   Input:
 *     Firestore Admin handle, collection ('erfs' | 'property_data'),
 *     document ID, and parcel payload/patch
 *   Output:
 *     Committed Firestore document containing sorted z13 `spatialBuckets`
 *
 * CHANGE NOTES:
 *   - Rejects writes with empty `spatialBuckets` (missing geometry or
 *     Null Island [0, 0]) by default via `SpatialBucketWriteError`.
 *   - Partial updates merge existing geometry fields before recomputing
 *     buckets so non-geometric updates never drop spatial indexing.
 *
 * AI AGENT NOTES:
 *   - Never bypass `prepareSpatialBucketWritePayload` when writing to
 *     `erfs` or `property_data` from server or ingestion code.
 * ============================================================
 */

import {
  SPATIAL_BUCKET_ZOOM,
  withSpatialBuckets,
  type SpatialBucketableDocument,
} from './spatialBuckets.ts';

export const SPATIAL_INDEXED_COLLECTIONS = ['property_data', 'erfs'] as const;
export type SpatialIndexedCollection = (typeof SPATIAL_INDEXED_COLLECTIONS)[number];

export const TILE_INDEX_STATUS_COLLECTION = 'tile_index_status';

export type TileIndexStatus = 'in_progress' | 'complete';

export interface TileIndexStatusDocument {
  collection: string;
  status: TileIndexStatus;
  bucketZoom: number;
  startedAt?: string;
  completedAt?: string;
  updatedAt: string;
  scanned?: number;
  updated?: number;
  skippedUpToDate?: number;
  skippedNoGeometry?: number;
}

export class SpatialBucketWriteError extends Error {
  readonly code: 'INVALID_GEOMETRY' | 'DOCUMENT_NOT_FOUND';

  constructor(code: 'INVALID_GEOMETRY' | 'DOCUMENT_NOT_FOUND', message: string) {
    super(message);
    this.name = 'SpatialBucketWriteError';
    this.code = code;
  }
}

export interface SpatialWriteDocSnapshotLike {
  exists: boolean;
  id?: string;
  data(): Record<string, unknown> | undefined;
}

export interface SpatialWriteDocRefLike {
  id: string;
  get(): Promise<SpatialWriteDocSnapshotLike>;
  set(data: Record<string, unknown>, options?: { merge?: boolean }): Promise<unknown>;
}

export interface SpatialWriteCollectionRefLike {
  doc(id?: string): SpatialWriteDocRefLike;
}

export interface SpatialWriteFirestoreLike {
  collection(name: string): SpatialWriteCollectionRefLike;
}

export interface PrepareSpatialBucketOptions {
  bucketZoom?: number;
  requireBuckets?: boolean;
}

export interface WriteSpatialIndexedDocOptions extends PrepareSpatialBucketOptions {
  merge?: boolean;
  onWrite?: () => void;
}

export interface SpatialIndexedWriteResult<T extends SpatialBucketableDocument> {
  id: string;
  collection: SpatialIndexedCollection;
  spatialBuckets: string[];
  data: T & { spatialBuckets: string[] };
}

function hasGeometryField(doc: SpatialBucketableDocument): boolean {
  return (
    doc.coordinates !== undefined ||
    doc.geometry !== undefined ||
    doc.location !== undefined ||
    doc.center !== undefined
  );
}

/**
 * Computes deterministic sorted zoom-13 `spatialBuckets` and attaches them to
 * a shallow copy of the document. Fails closed when `requireBuckets` is true
 * (default) and no valid EPSG:4326 geometry is present.
 */
export function prepareSpatialBucketWritePayload<T extends SpatialBucketableDocument>(
  doc: T,
  options: PrepareSpatialBucketOptions = {}
): T & { spatialBuckets: string[] } {
  const bucketZoom = options.bucketZoom ?? SPATIAL_BUCKET_ZOOM;
  const requireBuckets = options.requireBuckets ?? true;
  const enriched = withSpatialBuckets(doc, bucketZoom);

  if (requireBuckets && enriched.spatialBuckets.length === 0) {
    throw new SpatialBucketWriteError(
      'INVALID_GEOMETRY',
      'Parcel payload must include valid EPSG:4326 geometry (coordinates, geometry, location, or center) outside Null Island [0, 0].'
    );
  }

  return enriched;
}

/**
 * Synchronously computes `spatialBuckets` and writes a document to `erfs` or
 * `property_data`. When `merge: true` is used without geometry fields in the
 * incoming patch, existing document geometry is loaded first so `spatialBuckets`
 * remains deterministic and up to date.
 */
export async function writeSpatialIndexedDoc<T extends SpatialBucketableDocument>(
  db: SpatialWriteFirestoreLike,
  collectionName: SpatialIndexedCollection,
  docId: string | undefined,
  data: T,
  options: WriteSpatialIndexedDocOptions = {}
): Promise<SpatialIndexedWriteResult<T>> {
  const docRef = docId
    ? db.collection(collectionName).doc(docId)
    : db.collection(collectionName).doc();
  const merge = options.merge ?? false;

  let payloadForBuckets: SpatialBucketableDocument = data;
  if (merge && !hasGeometryField(data)) {
    const existingSnap = await docRef.get();
    if (existingSnap.exists) {
      const existingData = existingSnap.data() ?? {};
      payloadForBuckets = { ...existingData, ...data };
    }
  }

  const enrichedForBuckets = prepareSpatialBucketWritePayload(payloadForBuckets, options);
  const writePayload: T & { spatialBuckets: string[] } = {
    ...data,
    spatialBuckets: enrichedForBuckets.spatialBuckets,
  };

  if (merge) {
    await docRef.set(writePayload, { merge: true });
  } else {
    await docRef.set(writePayload);
  }

  options.onWrite?.();

  return {
    id: docRef.id,
    collection: collectionName,
    spatialBuckets: writePayload.spatialBuckets,
    data: writePayload,
  };
}

/**
 * Updates an existing document in `erfs` or `property_data`, merging existing
 * geometry with the patch so `spatialBuckets` is synchronously recomputed and
 * persisted in the same write.
 */
export async function updateSpatialIndexedDoc<T extends SpatialBucketableDocument>(
  db: SpatialWriteFirestoreLike,
  collectionName: SpatialIndexedCollection,
  docId: string,
  patch: T,
  options: Omit<WriteSpatialIndexedDocOptions, 'merge'> = {}
): Promise<SpatialIndexedWriteResult<SpatialBucketableDocument>> {
  const docRef = db.collection(collectionName).doc(docId);
  const existingSnap = await docRef.get();
  if (!existingSnap.exists) {
    throw new SpatialBucketWriteError(
      'DOCUMENT_NOT_FOUND',
      `Document ${collectionName}/${docId} does not exist.`
    );
  }

  const existingData = (existingSnap.data() ?? {}) as SpatialBucketableDocument;
  const merged = { ...existingData, ...patch };
  const enrichedMerged = prepareSpatialBucketWritePayload(merged, options);
  const writePayload = {
    ...patch,
    spatialBuckets: enrichedMerged.spatialBuckets,
  };

  await docRef.set(writePayload, { merge: true });
  options.onWrite?.();

  return {
    id: docRef.id,
    collection: collectionName,
    spatialBuckets: enrichedMerged.spatialBuckets,
    data: enrichedMerged,
  };
}
