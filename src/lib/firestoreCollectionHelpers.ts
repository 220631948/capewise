/**
 * ============================================================
 * FILE: src/lib/firestoreCollectionHelpers.ts
 * PURPOSE:
 *   Provides pure helper functions for mapping and sorting Firestore
 *   query snapshot documents.
 *
 * RESPONSIBILITIES:
 *   - Map QuerySnapshot documents into typed objects with id and sort newest-first by updatedAt
 *
 * ARCHITECTURE ROLE:
 *   Shared pure snapshot helper module used by useTenantFirestoreCollection
 *   (backing useBookmarks, useSavedMaps, and useAnnotations).
 *
 * KEY ELEMENTS:
 *   - SnapshotDocLike, QuerySnapshotLike (exported interfaces)
 *   - mapAndSortSnapshotDocs (exported generic pure function)
 *
 * DEPENDENCIES:
 *   - firebase/firestore (type-only DocumentData)
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc, HasUpdatedAt)
 *
 * DATA FLOW:
 *   Input:
 *     QuerySnapshotLike containing Firestore snapshot documents
 *   Output:
 *     Typed, updatedAt-descending array of documents with id attached
 *
 * CHANGE NOTES:
 *   - Extracted from useBookmarks, useSavedMaps, and useAnnotations to remove
 *     duplicated snapshot mapping and sort blocks
 *   - Removed orphaned buildTenantCollectionQuery, TenantCollectionFilters, and
 *     FirestoreQueryPrimitives after useTenantFirestoreCollection became the
 *     single implementation for tenant-scoped queries
 *
 * AI AGENT NOTES:
 *   - Keep this module pure (no React imports or side effects).
 *   - Do not import this module from hooks that lazy-load Firebase (e.g. useProjects).
 * ============================================================
 */
import type { DocumentData } from 'firebase/firestore';
import { compareByUpdatedAtDesc, type HasUpdatedAt } from '@/lib/firestoreUtils';

export interface SnapshotDocLike<TData = DocumentData> {
  id: string;
  data: () => TData;
}

export interface QuerySnapshotLike<TData = DocumentData> {
  docs: ReadonlyArray<SnapshotDocLike<TData>>;
}

export function mapAndSortSnapshotDocs<T extends HasUpdatedAt>(
  snapshot: QuerySnapshotLike
): T[] {
  return snapshot.docs
    .map((docSnap) => ({ id: docSnap.id, ...docSnap.data() }) as unknown as T)
    .sort(compareByUpdatedAtDesc);
}
