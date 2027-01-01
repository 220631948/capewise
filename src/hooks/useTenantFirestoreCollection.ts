/**
 * ============================================================
 * FILE: src/hooks/useTenantFirestoreCollection.ts
 * PURPOSE:
 *   Shared hook and pure query/listener helpers for tenant-scoped Firestore
 *   collections that combine initial retryable fetches, auth-reset state
 *   handling, descending updatedAt sorting, and real-time subscriptions via
 *   useSafeFirestoreListener.
 *
 * RESPONSIBILITIES:
 *   - Build tenant-scoped Firestore queries with optional equality filters
 *   - Format stable listener IDs for FirestoreListenerManager
 *   - Fetch collection documents via withFirestoreRetry and sort by updatedAt desc
 *   - Reset state when unauthenticated and subscribe via useSafeFirestoreListener
 *
 * ARCHITECTURE ROLE:
 *   Shared read/subscription primitive backing workspace collection hooks
 *   (useBookmarks, useSavedMaps, useAnnotations) while leaving CRUD mutations
 *   owned by each domain hook.
 *
 * KEY ELEMENTS:
 *   - TenantCollectionFilter, TenantFilterClause interfaces
 *   - buildTenantFilterClauses, formatTenantListenerId, buildTenantCollectionQuery
 *   - useTenantFirestoreCollection<T>(options)
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback, useEffect, useMemo)
 *   - firebase/firestore (collection, query, where, getDocs, Firestore, Query)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/hooks/useSafeFirestoreListener (useSafeFirestoreListener)
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/lib/firestoreCollectionHelpers (mapAndSortSnapshotDocs)
 *
 * DATA FLOW:
 *   Input:
 *     collectionName, listenerPrefix, errorFallback, optional equality filters,
 *     authenticated user tenant context
 *   Output:
 *     { items, setItems, isLoading, error, fetchItems }
 *
 * CHANGE NOTES:
 *   - Extracted shared read/listener lifecycle from useBookmarks, useSavedMaps,
 *     and useAnnotations to eliminate duplicated query and sorting logic.
 *   - Removed automatic mount-time getDocs fetch in favor of live onSnapshot
 *     initial delivery; added optional enabled flag for write-only callers while
 *     keeping fetchItems exported for explicit retry handlers.
 *   - Added optional orderBy and limit query options to buildTenantCollectionQuery
 *     and useTenantFirestoreCollection so large collections can subscribe to
 *     bounded pages without breaking existing callers.
 *
 * AI AGENT NOTES:
 *   - Every query always includes where('tenantId', '==', tenantId).
 *   - Filters are stabilized via JSON serialization so inline filter arrays
 *     from callers do not trigger repeated effect re-runs.
 * ============================================================
 */
import { useState, useCallback, useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import {
  collection,
  query,
  where,
  orderBy as firestoreOrderBy,
  limit as firestoreLimit,
  getDocs,
  type Firestore,
  type Query,
  type QueryConstraint,
  type DocumentData,
  type OrderByDirection,
} from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { mapAndSortSnapshotDocs } from '@/lib/firestoreCollectionHelpers';

export interface TenantCollectionFilter {
  field: string;
  value: string | null | undefined;
}

export interface TenantFilterClause {
  field: string;
  value: string;
}

export interface TenantCollectionOrderBy {
  field: string;
  direction?: OrderByDirection;
}

export interface TenantCollectionQueryOptions {
  orderBy?: TenantCollectionOrderBy;
  limit?: number;
}

export type TenantCollectionQueryConstraints = TenantCollectionQueryOptions;

export interface UseTenantFirestoreCollectionOptions {
  collectionName: string;
  listenerPrefix: string;
  errorFallback: string;
  filters?: ReadonlyArray<TenantCollectionFilter>;
  orderBy?: TenantCollectionOrderBy;
  limit?: number;
  enabled?: boolean;
}

export interface UseTenantFirestoreCollectionResult<T> {
  items: T[];
  setItems: Dispatch<SetStateAction<T[]>>;
  isLoading: boolean;
  error: string | null;
  fetchItems: () => Promise<void>;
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
  queryOptions?: TenantCollectionQueryOptions,
): Query<DocumentData> {
  const clauses = buildTenantFilterClauses(tenantId, filters);
  const constraints: QueryConstraint[] = clauses.map((clause) =>
    where(clause.field, '==', clause.value),
  );

  if (queryOptions?.orderBy?.field) {
    constraints.push(
      firestoreOrderBy(queryOptions.orderBy.field, queryOptions.orderBy.direction ?? 'asc'),
    );
  }

  if (
    typeof queryOptions?.limit === 'number' &&
    Number.isFinite(queryOptions.limit) &&
    queryOptions.limit > 0
  ) {
    constraints.push(firestoreLimit(Math.floor(queryOptions.limit)));
  }

  return query(collection(firestoreDb, collectionName), ...constraints);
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
    orderBy,
    limit,
    enabled = true,
  } = options;
  const { user = null } = useOptionalAuth() ?? {};
  const [items, setItems] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(() => Boolean(user && enabled));
  const [error, setError] = useState<string | null>(null);

  const tenantId = user ? user.tenantId || user.uid : null;

  const serializedFilters = JSON.stringify(filters ?? []);
  const stableFilters = useMemo<TenantCollectionFilter[]>(
    () => JSON.parse(serializedFilters) as TenantCollectionFilter[],
    [serializedFilters],
  );

  const orderByField = orderBy?.field ?? null;
  const orderByDirection: OrderByDirection = orderBy?.direction ?? 'asc';
  const normalizedLimit =
    typeof limit === 'number' && Number.isFinite(limit) && limit > 0
      ? Math.floor(limit)
      : undefined;

  const queryOptions = useMemo<TenantCollectionQueryOptions | undefined>(() => {
    if (!orderByField && normalizedLimit === undefined) {
      return undefined;
    }
    return {
      ...(orderByField ? { orderBy: { field: orderByField, direction: orderByDirection } } : {}),
      ...(normalizedLimit !== undefined ? { limit: normalizedLimit } : {}),
    };
  }, [orderByField, orderByDirection, normalizedLimit]);

  const fetchItems = useCallback(async () => {
    if (!user || !tenantId) return;
    setIsLoading(true);
    setError(null);
    try {
      const baseQ = buildTenantCollectionQuery(
        db,
        collectionName,
        tenantId,
        stableFilters,
        queryOptions,
      );
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      setItems(mapAndSortSnapshotDocs<T>(snap));
    } catch (err: unknown) {
      setError(getErrorMessage(err, errorFallback));
    } finally {
      setIsLoading(false);
    }
  }, [user, tenantId, collectionName, stableFilters, queryOptions, errorFallback]);

  useEffect(() => {
    if (!user || !enabled) {
      setItems([]);
      setIsLoading(false);
      setError(null);
      return;
    }
    setIsLoading(true);
    setError(null);
  }, [user, enabled, tenantId, collectionName, serializedFilters, orderByField, orderByDirection]);

  const q = useMemo(
    () =>
      enabled && user && tenantId
        ? buildTenantCollectionQuery(db, collectionName, tenantId, stableFilters, queryOptions)
        : null,
    [enabled, user, tenantId, collectionName, stableFilters, queryOptions],
  );

  const scopeSegments = useMemo(() => {
    const segments: Array<string | null | undefined> = stableFilters.map((filter) => filter.value);
    if (orderByField) {
      segments.push(`order:${orderByField}:${orderByDirection}`);
    }
    if (normalizedLimit !== undefined) {
      segments.push(`limit:${normalizedLimit}`);
    }
    return segments;
  }, [stableFilters, orderByField, orderByDirection, normalizedLimit]);

  const listenerId = enabled ? formatTenantListenerId(listenerPrefix, tenantId, scopeSegments) : '';

  const listenerDeps = useMemo(
    () => [
      enabled,
      user?.uid,
      user?.tenantId,
      ...scopeSegments,
      orderByField ?? '',
      orderByDirection,
      normalizedLimit ?? '',
    ],
    [
      enabled,
      user?.uid,
      user?.tenantId,
      scopeSegments,
      orderByField,
      orderByDirection,
      normalizedLimit,
    ],
  );

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      setItems(mapAndSortSnapshotDocs<T>(snap));
      setError(null);
      setIsLoading(false);
    },
    (err) => {
      setError(getErrorMessage(err, errorFallback));
      setIsLoading(false);
    },
    listenerDeps,
  );

  return { items, setItems, isLoading, error, fetchItems };
}
