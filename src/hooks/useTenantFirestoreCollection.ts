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
 *   - @/lib/firestoreUtils (compareByUpdatedAtDesc)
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
 *
 * AI AGENT NOTES:
 *   - Every query always includes where('tenantId', '==', tenantId).
 *   - Filters are stabilized via JSON serialization so inline filter arrays
 *     from callers do not trigger repeated effect re-runs.
 * ============================================================
 */
import { useState, useCallback, useEffect, useMemo, type Dispatch, type SetStateAction } from 'react';
import { collection, query, where, getDocs, type Firestore, type Query, type DocumentData } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { useSafeFirestoreListener } from '@/hooks/useSafeFirestoreListener';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { compareByUpdatedAtDesc } from '@/lib/firestoreUtils';

export interface TenantCollectionFilter {
  field: string;
  value: string | null | undefined;
}

export interface TenantFilterClause {
  field: string;
  value: string;
}

export interface UseTenantFirestoreCollectionOptions {
  collectionName: string;
  listenerPrefix: string;
  errorFallback: string;
  filters?: ReadonlyArray<TenantCollectionFilter>;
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
): Query<DocumentData> {
  const clauses = buildTenantFilterClauses(tenantId, filters);
  const [tenantClause, ...extraClauses] = clauses;
  let baseQ = query(
    collection(firestoreDb, collectionName),
    where(tenantClause.field, '==', tenantClause.value),
  );
  for (const clause of extraClauses) {
    baseQ = query(baseQ, where(clause.field, '==', clause.value));
  }
  return baseQ;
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
  const { collectionName, listenerPrefix, errorFallback, filters } = options;
  const { user } = useAuth();
  const [items, setItems] = useState<T[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const tenantId = user ? user.tenantId || user.uid : null;

  const serializedFilters = JSON.stringify(filters ?? []);
  const stableFilters = useMemo<TenantCollectionFilter[]>(
    () => JSON.parse(serializedFilters) as TenantCollectionFilter[],
    [serializedFilters],
  );

  const fetchItems = useCallback(async () => {
    if (!user || !tenantId) return;
    setIsLoading(true);
    setError(null);
    try {
      const baseQ = buildTenantCollectionQuery(db, collectionName, tenantId, stableFilters);
      const snap = await withFirestoreRetry(() => getDocs(baseQ));
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
      data.sort(compareByUpdatedAtDesc);
      setItems(data);
    } catch (err: unknown) {
      setError(getErrorMessage(err, errorFallback));
    } finally {
      setIsLoading(false);
    }
  }, [user, tenantId, collectionName, stableFilters, errorFallback]);

  useEffect(() => {
    if (!user) {
      setItems([]);
      setIsLoading(false);
      setError(null);
    } else {
      fetchItems();
    }
  }, [user, fetchItems]);

  const q = useMemo(
    () => (user && tenantId ? buildTenantCollectionQuery(db, collectionName, tenantId, stableFilters) : null),
    [user, tenantId, collectionName, stableFilters],
  );

  const scopeSegments = useMemo(
    () => stableFilters.map((filter) => filter.value),
    [stableFilters],
  );

  const listenerId = formatTenantListenerId(listenerPrefix, tenantId, scopeSegments);

  const listenerDeps = useMemo(
    () => [user?.uid, user?.tenantId, ...scopeSegments],
    [user?.uid, user?.tenantId, scopeSegments],
  );

  useSafeFirestoreListener(
    listenerId,
    q,
    (snap) => {
      const data = snap.docs.map((d) => ({ id: d.id, ...d.data() }) as T);
      data.sort(compareByUpdatedAtDesc);
      setItems(data);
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
