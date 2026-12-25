/**
 * ============================================================
 * FILE: src/lib/firestoreCollectionHelpers.ts
 * PURPOSE:
 *   Provides pure helper functions for building tenant-scoped Firestore
 *   collection queries and mapping/sorting query snapshot documents.
 *
 * RESPONSIBILITIES:
 *   - Build tenant-scoped Firestore queries with optional projectId and targetId filters
 *   - Map QuerySnapshot documents into typed objects with id and sort newest-first by updatedAt
 *
 * ARCHITECTURE ROLE:
 *   Shared pure query and snapshot helper module used by real-time Firestore
 *   data hooks (useBookmarks, useSavedMaps, useAnnotations) without introducing
 *   nested React hook abstractions.
 *
 * KEY ELEMENTS:
 *   - TenantCollectionFilters (exported interface)
 *   - FirestoreQueryPrimitives (exported interface)
 *   - SnapshotDocLike, QuerySnapshotLike (exported interfaces)
 *   - buildTenantCollectionQuery (exported pure function)
 *   - mapAndSortSnapshotDocs (exported generic pure function)
 *
 * DEPENDENCIES:
 *   - firebase/firestore (collection, query, where, types)
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc, HasUpdatedAt)
 *
 * DATA FLOW:
 *   Input:
 *     Firestore db, collectionName, tenantId, optional filters, or QuerySnapshot
 *   Output:
 *     Scoped Firestore Query or typed, updatedAt-descending array of documents
 *
 * CHANGE NOTES:
 *   - Extracted from useBookmarks, useSavedMaps, and useAnnotations to remove
 *     duplicated query builders, inline listener IIFEs, and snapshot sort blocks
 *
 * AI AGENT NOTES:
 *   - Keep this module pure (no React imports or side effects).
 *   - Do not import this module from hooks that lazy-load Firebase (e.g. useProjects).
 * ============================================================
 */
import {
  collection,
  query,
  where,
  type DocumentData,
  type Firestore,
  type Query,
  type QueryConstraint,
} from 'firebase/firestore';
import { compareByUpdatedAtDesc, type HasUpdatedAt } from '@/lib/firestoreUtils';

export interface TenantCollectionFilters {
  projectId: string | null | undefined;
  targetId: string | null | undefined;
}

export interface FirestoreQueryPrimitives {
  collection: typeof collection;
  query: typeof query;
  where: typeof where;
}

export interface SnapshotDocLike<TData = DocumentData> {
  id: string;
  data: () => TData;
}

export interface QuerySnapshotLike<TData = DocumentData> {
  docs: ReadonlyArray<SnapshotDocLike<TData>>;
}

const defaultQueryPrimitives: FirestoreQueryPrimitives = {
  collection,
  query,
  where,
};

export function buildTenantCollectionQuery(
  db: Firestore,
  collectionName: string,
  tenantId: string,
  filters?: Partial<TenantCollectionFilters>,
  primitives: FirestoreQueryPrimitives = defaultQueryPrimitives
): Query<DocumentData, DocumentData> {
  const constraints: QueryConstraint[] = [primitives.where('tenantId', '==', tenantId)];

  if (filters?.projectId) {
    constraints.push(primitives.where('projectId', '==', filters.projectId));
  }
  if (filters?.targetId) {
    constraints.push(primitives.where('targetId', '==', filters.targetId));
  }

  return primitives.query(primitives.collection(db, collectionName), ...constraints);
}

export function mapAndSortSnapshotDocs<T extends HasUpdatedAt>(
  snapshot: QuerySnapshotLike
): T[] {
  return snapshot.docs
    .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as unknown as T)
    .sort(compareByUpdatedAtDesc);
}
