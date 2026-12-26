/**
 * ============================================================
 * FILE: src/hooks/useTenantFirestoreCollection.ts
 * PURPOSE:
 *   Shared hook and pure query/listener helpers for tenant-scoped Firestore
 *   collections that combine bounded indexed queries, cursor-based pagination,
 *   auth-reset state handling, retryable fetches, and real-time subscriptions
 *   via useSafeFirestoreListener.
 *
 * RESPONSIBILITIES:
 *   - Build tenant-scoped Firestore queries with optional equality filters,
 *     descending updatedAt ordering, startAfter cursor, and limit(pageSize)
 *   - Format stable listener IDs for FirestoreListenerManager
 *   - Subscribe to the newest page via a single bounded onSnapshot stream
 *   - Support explicit retry via fetchItems and cursor pagination via loadMore
 *   - Support an enabled flag so write-only callers skip subscriptions
 *
 * ARCHITECTURE ROLE:
 *   Shared read/subscription primitive backing workspace collection hooks
 *   (useBookmarks, useSavedMaps, useAnnotations) while leaving CRUD mutations
 *   owned by each domain hook.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_COLLECTION_PAGE_SIZE, TenantCollectionFilter, TenantFilterClause
 *   - TenantCollectionQueryOptions, TenantQueryPrimitives
 *   - buildTenantFilterClauses, formatTenantListenerId, buildTenantCollectionQuery
 *   - normalizeCollectionPageSize, mergePaginatedCollectionItems
 *   - useTenantFirestoreCollection<T>(options)
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback, useEffect, useMemo, useRef)
 *   - firebase/firestore (collection, query, where, orderBy, limit, startAfter, getDocs)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/hooks/useSafeFirestoreListener (useSafeFirestoreListener)
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/lib/firestoreCollectionHelpers (mapAndSortSnapshotDocs)
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc)
 *
 * DATA FLOW:
 *   Input:
 *     collectionName, listenerPrefix, errorFallback, optional equality filters,
 *     optional pageSize (default 100), optional enabled flag, authenticated tenant context
 *   Output:
 *     { items, setItems, isLoading, isLoadingMore, hasMore, error, fetchItems, loadMore }
 *
 * CHANGE NOTES:
 *   - Added orderBy('updatedAt', 'desc'), limit(pageSize), startAfter cursor pagination,
 *     and enabled flag; removed mount-time getDocs double-read in favor of listener-only sync.
 *   - Extracted shared read/listener lifecycle from useBookmarks, useSavedMaps,
 *     and useAnnotations to eliminate duplicated query and sorting logic.
 *   - Removed automatic mount-time getDocs fetch in favor of live onSnapshot
 *     initial delivery; added optional enabled flag for write-only callers while
 *     keeping fetchItems exported for explicit retry handlers.
 *
 * AI AGENT NOTES:
 *   - Every query always includes where('tenantId', '==', tenantId).
 *   - Filters are stabilized via JSON serialization so inline filter arrays
 *     from callers do not trigger repeated effect re-runs.
 * ============================================================
 */
import {
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  type Dispatch,
  type SetStateAction,
} from 'react';
import {
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
  getDocs,
  type Firestore,
  type Query,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { mapAndSortSnapshotDocs } from '@/lib/firestoreCollectionHelpers';
import { compareByUpdatedAtDesc } from '@/lib/firestoreUtils';

export const DEFAULT_COLLECTION_PAGE_SIZE = 100;

export interface TenantCollectionFilter {
  field: string;
  value: string | null | undefined;
}

export interface TenantFilterClause {
  field: string;
  value: string;
}

export interface TenantCollectionQueryOptions {
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}

export interface TenantQueryPrimitives {
  collection: typeof collection;
  query: typeof query;
  where: typeof where;
  orderBy: typeof orderBy;
  limit: typeof limit;
  startAfter: typeof startAfter;
}

const defaultTenantQueryPrimitives: TenantQueryPrimitives = {
  collection,
  query,
  where,
  orderBy,
  limit,
  startAfter,
};

export interface UseTenantFirestoreCollectionOptions {
  collectionName: string;
  listenerPrefix: string;
  errorFallback: string;
  filters?: ReadonlyArray<TenantCollectionFilter>;
  pageSize?: number;
  enabled?: boolean;
}

export interface UseTenantFirestoreCollectionResult<T> {
  items: T[];
  setItems: Dispatch<SetStateAction<T[]>>;
  isLoading: boolean;
  isLoadingMore: boolean;
  hasMore: boolean;
  error: string | null;
  fetchItems: () => Promise<void>;
  loadMore: () => Promise<void>;
}

export function normalizeCollectionPageSize(pageSize?: number): number {
  if (typeof pageSize !== 'number' || !Number.isFinite(pageSize) || pageSize < 1) {
    return DEFAULT_COLLECTION_PAGE_SIZE;
  }
  return Math.floor(pageSize);
}

export function mergePaginatedCollectionItems<T extends { id: string; updatedAt?: unknown }>(
  primaryItems: ReadonlyArray<T>,
  additionalItems: ReadonlyArray<T>,
): T[] {
  const byId = new Map<string, T>();
  for (const item of primaryItems) {
    byId.set(item.id, item);
  }
  for (const item of additionalItems) {
    if (!byId.has(item.id)) {
      byId.set(item.id, item);
    }
  }
  return Array.from(byId.values()).sort(compareByUpdatedAtDesc);
}

export function buildTenantFilterClauses(
  tenantId: string,
  filters: ReadonlyArray<TenantCollectionFilter> = [],
): TenantFilterClause[] {
  const clauses: TenantFilterClause[] = [{ field: 'tenantId', value: tenantId }];
  for (const filter of filters) {
    if (filter.value) {
      clauses.push({ field: filter.field, value: filter.value });
    }
  }
  return clauses;
}

export function formatTenantListenerId(
  prefix: string,
  tenantId: string | null | undefined,
  scopeSegments: ReadonlyArray<string | null | undefined> = [],
): string {
  if (!tenantId) {
    return '';
  }
  const normalizedSegments = scopeSegments.map((segment) => segment || 'all');
  return [prefix, tenantId, ...normalizedSegments].join('-');
}

export function buildTenantCollectionQuery(
  firestoreDb: Firestore,
  collectionName: string,
  tenantId: string,
  filters: ReadonlyArray<TenantCollectionFilter> = [],
  options: TenantCollectionQueryOptions = {},
  primitives: TenantQueryPrimitives = defaultTenantQueryPrimitives,
): Query<DocumentData> {
  const clauses = buildTenantFilterClauses(tenantId, filters);
  const constraints: QueryConstraint[] = clauses.map((clause) =>
    primitives.where(clause.field, '==', clause.value),
  );
  constraints.push(primitives.orderBy('updatedAt', 'desc'));
  if (options.cursor) {
    constraints.push(primitives.startAfter(options.cursor));
  }
  constraints.push(primitives.limit(normalizeCollectionPageSize(options.pageSize)));
  return primitives.query(primitives.collection(firestoreDb, collectionName), ...constraints);
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (
    err &&
    typeof err === 'object' &&
    'message' in err &&
    typeof (err as { message?: unknown }).message === 'string' &&
    (err as { message: string }).message.length > 0
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

export function useTenantFirestoreCollection<T extends { id: string; updatedAt?: unknown }>(
  options: UseTenantFirestoreCollectionOptions,
): UseTenantFirestoreCollectionResult<T> {
  const {
    collectionName,
    listenerPrefix,
    errorFallback,
    filters,
    pageSize,
    enabled = true,
  } = options;
  const { user = null } = useOptionalAuth() ?? {};
  const [items, setItemsState] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(() => Boolean(user && enabled));
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const olderItemsRef = useRef<T[]>([]);
  const hasLoadedExtraPagesRef = useRef(false);
  const lastCursorRef = useRef<QueryDocumentSnapshot<DocumentData> | null>(null);
  const isLoadingMoreRef = useRef(false);

  const userUid = user?.uid ?? null;
  const tenantId = user ? user.tenantId || user.uid : null;
  const effectivePageSize = normalizeCollectionPageSize(pageSize);

  const serializedFilters = JSON.stringify(filters ?? []);
  const stableFilters = useMemo<TenantCollectionFilter[]>(
    () => JSON.parse(serializedFilters) as TenantCollectionFilter[],
    [serializedFilters],
  );

  const setItems: Dispatch<SetStateAction<T[]>> = useCallback((action) => {
    setItemsState((prev) => {
      const next = typeof action === 'function' ? action(prev) : action;
      if (olderItemsRef.current.length > 0) {
        const nextById = new Map(next.map((item) => [item.id, item]));
        olderItemsRef.current = olderItemsRef.current
          .filter((item) => nextById.has(item.id))
          .map((item) => nextById.get(item.id) ?? item);
      }
      return next;
    });
  }, []);

  const fetchItems = useCallback(async () => {
    if (!enabled || !userUid || !tenantId) return;
    setIsLoading(true);
    setError(null);
    try {
      const firstPageQuery = buildTenantCollectionQuery(
        db,
        collectionName,
        tenantId,
        stableFilters,
        { pageSize: effectivePageSize },
      );
      const snap = await withFirestoreRetry(() => getDocs(firstPageQuery));
      olderItemsRef.current = [];
      hasLoadedExtraPagesRef.current = false;
      lastCursorRef.current = snap.docs[snap.docs.length - 1] ?? null;
      setHasMore(snap.docs.length >= effectivePageSize);
      setItemsState(mapAndSortSnapshotDocs<T>(snap));
    } catch (err: unknown) {
      setError(getErrorMessage(err, errorFallback));
    } finally {
      setIsLoading(false);
    }
  }, [enabled, userUid, tenantId, collectionName, stableFilters, effectivePageSize, errorFallback]);

  const loadMore = useCallback(async () => {
    if (
      !enabled ||
      !userUid ||
      !tenantId ||
      isLoadingMoreRef.current ||
      !hasMore ||
      !lastCursorRef.current
    ) {
      return;
    }

    isLoadingMoreRef.current = true;
    setIsLoadingMore(true);
    setError(null);
    try {
      const nextPageQuery = buildTenantCollectionQuery(
        db,
        collectionName,
        tenantId,
        stableFilters,
        {
          pageSize: effectivePageSize,
          cursor: lastCursorRef.current,
        },
      );
      const snap = await withFirestoreRetry(() => getDocs(nextPageQuery));
      const nextPageItems = mapAndSortSnapshotDocs<T>(snap);
      hasLoadedExtraPagesRef.current = true;
      if (snap.docs.length > 0) {
        lastCursorRef.current = snap.docs[snap.docs.length - 1];
      }
      setHasMore(snap.docs.length >= effectivePageSize);
      olderItemsRef.current = mergePaginatedCollectionItems(olderItemsRef.current, nextPageItems);
      setItemsState((prev) => mergePaginatedCollectionItems(prev, nextPageItems));
    } catch (err: unknown) {
      setError(getErrorMessage(err, errorFallback));
    } finally {
      isLoadingMoreRef.current = false;
      setIsLoadingMore(false);
    }
  }, [enabled, userUid, tenantId, hasMore, collectionName, stableFilters, effectivePageSize, errorFallback]);

  useEffect(() => {
    olderItemsRef.current = [];
    hasLoadedExtraPagesRef.current = false;
    lastCursorRef.current = null;
    isLoadingMoreRef.current = false;
    setHasMore(false);
    setIsLoadingMore(false);

    if (!enabled || !userUid || !tenantId) {
      setItemsState([]);
      setIsLoading(false);
      setError(null);
      return;
    }

    setError(null);
    setIsLoading(true);
  }, [enabled, userUid, tenantId, collectionName, serializedFilters, effectivePageSize]);

  const q = useMemo(
    () =>
      enabled && userUid && tenantId
        ? buildTenantCollectionQuery(db, collectionName, tenantId, stableFilters, {
            pageSize: effectivePageSize,
          })
        : null,
    [enabled, userUid, tenantId, collectionName, stableFilters, effectivePageSize],
  );

  const scopeSegments = useMemo(
    () => stableFilters.map((filter) => filter.value),
    [stableFilters],
  );

  const listenerId = enabled ? formatTenantListenerId(listenerPrefix, tenantId, scopeSegments) : '';

  const listenerDeps = useMemo(
    () => [enabled, user?.uid, user?.tenantId, effectivePageSize, ...scopeSegments],
    [enabled, user?.uid, user?.tenantId, effectivePageSize, scopeSegments],
  );

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const liveItems = mapAndSortSnapshotDocs<T>(snap);
      if (!hasLoadedExtraPagesRef.current) {
        lastCursorRef.current = snap.docs[snap.docs.length - 1] ?? null;
        setHasMore(snap.docs.length >= effectivePageSize);
        setItemsState(liveItems);
      } else {
        setItemsState(mergePaginatedCollectionItems(liveItems, olderItemsRef.current));
      }
      setError(null);
      setIsLoading(false);
    },
    (err) => {
      setError(getErrorMessage(err, errorFallback));
      setIsLoading(false);
    },
    listenerDeps,
  );

  return {
    items,
    setItems,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    fetchItems,
    loadMore,
  };
}
