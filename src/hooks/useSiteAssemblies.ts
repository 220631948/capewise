/**
 * ============================================================
 * FILE: src/hooks/useSiteAssemblies.ts
 * PURPOSE:
 *   Tenant-scoped Firestore persistence hook for Site Assembly Studio
 *   scenarios stored in the `site_assemblies` collection. Supports creating,
 *   listing, loading, updating, and deleting named multi-parcel assemblies
 *   with zoning overrides, development proforma inputs/summaries, and AI
 *   statutory feasibility reports.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant-scoped `site_assemblies` documents via
 *     useTenantFirestoreCollection
 *   - Validate EPSG:4326 [longitude, latitude] geometries and reject [0, 0]
 *     coordinates before persisting
 *   - Serialize GeoJSON polygon geometries to JSON strings on write (avoiding
 *     Firestore's nested-array restriction) and parse them back on read
 *   - Enforce tenantId and ownerUid metadata matching firestore.rules
 *   - Provide optimistic create, update, and delete mutations with rollback
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook consumed by SiteAssemblyStudio to save and reload
 *   named development scenarios across browser sessions.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE
 *   - NewSiteAssemblyInput, SiteAssemblyUpdateInput, UseSiteAssembliesOptions
 *   - serializeAssemblyForFirestore, deserializeAssemblyFromFirestore
 *   - toSiteAssemblySummary, hydrateAssemblyWithCache
 *   - assertValidSiteAssemblyId
 *   - useSiteAssemblies(projectId?, options?)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useMemo, useRef, useState)
 *   - firebase/firestore (doc, deleteDoc, serverTimestamp)
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useTenantFirestoreCollection (useTenantFirestoreCollection)
 *   - @/services/siteAssemblyService (assertValidAssemblyGeometries)
 *   - @/types/siteAssembly (AssembledParcel, SiteAssemblyProject, SiteAssemblySummary)
 *
 * DATA FLOW:
 *   Input:
 *     Optional projectId filter, hook options, authenticated user tenant context
 *   Output:
 *     lightweight assemblies summaries + hydrateAssembly, loadMoreAssemblies,
 *     hasMore, isLoadingMore, createAssembly, updateAssembly, deleteAssembly,
 *     fetchAssemblies
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Site Assembly Studio scenario persistence in
 *     the tenant-isolated `site_assemblies` Firestore collection.
 *   - 2026-12-30: Bounded listener query by updatedAt desc with default page
 *     limit (25) and load-more pagination; replaced eager snapshot-wide
 *     JSON.parse with lightweight summary projection and on-demand cached
 *     hydration keyed by scenario id and updatedAt.
 *
 * AI AGENT NOTES:
 *   - Always set ownerUid = user.uid and tenantId = user.tenantId || user.uid
 *     so firestore.rules isRequestOwnerMatch() and isRequestTenantMatch() pass.
 *   - Always serialize nested GeoJSON coordinate arrays as JSON strings when
 *     writing to Firestore and deserialize them on demand via hydrateAssembly.
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import { assertValidAssemblyGeometries } from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  SiteAssemblyProject,
  SiteAssemblySummary,
} from '@/types/siteAssembly';

export const DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE = 25;

export interface SiteAssemblyPersistenceAdapter {
  saveDoc: (id: string, payload: Record<string, unknown>) => Promise<void>;
  patchDoc: (id: string, payload: Record<string, unknown>) => Promise<void>;
  removeDoc: (id: string) => Promise<void>;
}

export interface UseSiteAssembliesOptions {
  enabled?: boolean;
  pageSize?: number;
  persistence?: SiteAssemblyPersistenceAdapter;
}

export type NewSiteAssemblyInput = Omit<
  SiteAssemblyProject,
  'id' | 'tenantId' | 'ownerUid' | 'createdByUid' | 'createdAt' | 'updatedAt'
>;

export type SiteAssemblyUpdateInput = Partial<NewSiteAssemblyInput>;

export interface SerializedAssembledParcel extends Omit<AssembledParcel, 'geometry'> {
  geometry: string | Feature<Polygon | MultiPolygon>;
}

export interface RawSiteAssemblyDocument extends Omit<SiteAssemblyProject, 'parcels' | 'mergedGeometry'> {
  parcels?: SerializedAssembledParcel[];
  mergedGeometry?: string | Feature<Polygon | MultiPolygon> | null;
}

export interface SiteAssemblyHydrationCacheEntry {
  updatedAtKey: string;
  project: SiteAssemblyProject;
}

function getUpdatedAtCacheKey(updatedAt: unknown): string {
  if (typeof updatedAt === 'string' || typeof updatedAt === 'number') {
    return String(updatedAt);
  }
  if (updatedAt && typeof updatedAt === 'object') {
    if (
      'toMillis' in updatedAt &&
      typeof (updatedAt as { toMillis?: unknown }).toMillis === 'function'
    ) {
      return String((updatedAt as { toMillis: () => number }).toMillis());
    }
    if ('seconds' in updatedAt) {
      const ts = updatedAt as { seconds?: unknown; nanoseconds?: unknown };
      return `${String(ts.seconds ?? '')}:${String(ts.nanoseconds ?? '')}`;
    }
  }
  return '';
}

export function assertValidSiteAssemblyId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.trim().length === 0) {
    throw new Error('Invalid site assembly ID.');
  }
}

function parseGeoJsonFeature(
  raw: string | Feature<Polygon | MultiPolygon> | null | undefined,
): Feature<Polygon | MultiPolygon> | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw) as Feature<Polygon | MultiPolygon>;
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return raw;
}

/**
 * Validates EPSG:4326 geometries (rejecting [0, 0] Null Island) and serializes
 * nested GeoJSON coordinate arrays into JSON strings for Firestore storage.
 */
export function serializeAssemblyForFirestore<
  T extends Partial<Pick<SiteAssemblyProject, 'parcels' | 'mergedGeometry'>>,
>(payload: T): Record<string, unknown> {
  if (payload.parcels) {
    assertValidAssemblyGeometries(payload.parcels, payload.mergedGeometry ?? null);
  } else if (payload.mergedGeometry) {
    assertValidAssemblyGeometries([], payload.mergedGeometry);
  }

  const serialized: Record<string, unknown> = { ...payload };

  if (payload.parcels !== undefined) {
    serialized.parcels = payload.parcels.map((parcel) => ({
      ...parcel,
      geometry: JSON.stringify(parcel.geometry),
    }));
  }

  if (payload.mergedGeometry !== undefined) {
    serialized.mergedGeometry = payload.mergedGeometry
      ? JSON.stringify(payload.mergedGeometry)
      : null;
  }

  return sanitizeForFirestore(serialized);
}

/**
 * Hydrates a Firestore `site_assemblies` document back into a typed
 * `SiteAssemblyProject` with parsed EPSG:4326 GeoJSON features.
 */
export function deserializeAssemblyFromFirestore(
  rawDoc: RawSiteAssemblyDocument,
): SiteAssemblyProject {
  const parcels: AssembledParcel[] = Array.isArray(rawDoc.parcels)
    ? rawDoc.parcels
        .map((parcel) => {
          const parsedGeometry = parseGeoJsonFeature(parcel.geometry);
          if (!parsedGeometry) return null;
          return {
            ...parcel,
            geometry: parsedGeometry,
          };
        })
        .filter((p): p is AssembledParcel => p !== null)
    : [];

  return {
    ...rawDoc,
    parcels,
    mergedGeometry: parseGeoJsonFeature(rawDoc.mergedGeometry),
  };
}

/**
 * Projects a raw Firestore `site_assemblies` document into lightweight list
 * summary metadata without running JSON.parse on parcel or merged geometries.
 */
export function toSiteAssemblySummary(rawDoc: RawSiteAssemblyDocument): SiteAssemblySummary {
  return {
    id: rawDoc.id,
    tenantId: rawDoc.tenantId,
    projectId: rawDoc.projectId ?? null,
    title: rawDoc.title,
    parcelCount: Array.isArray(rawDoc.parcels) ? rawDoc.parcels.length : 0,
    combinedAreaSqm: rawDoc.combinedAreaSqm,
    asIsScenario: {
      zoningCode: rawDoc.asIsScenario?.zoningCode ?? 'SR1',
    },
    proposedScenario: {
      zoningCode: rawDoc.proposedScenario?.zoningCode ?? 'MU2',
    },
    createdAt: rawDoc.createdAt,
    updatedAt: rawDoc.updatedAt,
  };
}

/**
 * Deserializes a single `site_assemblies` document on demand and caches the
 * hydrated result by scenario `id` and `updatedAt` so repeated opens avoid
 * redundant JSON.parse passes.
 */
export function hydrateAssemblyWithCache(
  rawDoc: RawSiteAssemblyDocument,
  cache: Map<string, SiteAssemblyHydrationCacheEntry>,
): SiteAssemblyProject {
  const updatedAtKey = getUpdatedAtCacheKey(rawDoc.updatedAt);
  const cached = cache.get(rawDoc.id);
  if (cached && cached.updatedAtKey === updatedAtKey) {
    return cached.project;
  }
  const hydrated = deserializeAssemblyFromFirestore(rawDoc);
  cache.set(rawDoc.id, { updatedAtKey, project: hydrated });
  return hydrated;
}

export function useSiteAssemblies(projectId?: string, options?: UseSiteAssembliesOptions) {
  const { user = null } = useOptionalAuth() ?? {};
  const enabled = options?.enabled ?? true;
  const pageSize =
    typeof options?.pageSize === 'number' &&
    Number.isFinite(options.pageSize) &&
    options.pageSize > 0
      ? Math.floor(options.pageSize)
      : DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE;

  const [pageLimit, setPageLimit] = useState<number>(pageSize);
  const [isLoadingMore, setIsLoadingMore] = useState<boolean>(false);
  const hydrationCacheRef = useRef<Map<string, SiteAssemblyHydrationCacheEntry>>(new Map());

  useEffect(() => {
    setPageLimit(pageSize);
    setIsLoadingMore(false);
  }, [projectId, pageSize]);

  const {
    items: rawAssemblies,
    setItems: setRawAssemblies,
    isLoading,
    error,
    fetchItems: fetchAssemblies,
  } = useTenantFirestoreCollection<RawSiteAssemblyDocument>({
    collectionName: 'site_assemblies',
    listenerPrefix: 'site-assemblies',
    errorFallback: 'Failed to load saved site assemblies.',
    filters: [{ field: 'projectId', value: projectId }],
    orderBy: { field: 'updatedAt', direction: 'desc' },
    limit: pageLimit,
    enabled,
  });

  useEffect(() => {
    setIsLoadingMore(false);
    const activeIds = new Set(rawAssemblies.map((item) => item.id));
    for (const cachedId of hydrationCacheRef.current.keys()) {
      if (!activeIds.has(cachedId)) {
        hydrationCacheRef.current.delete(cachedId);
      }
    }
  }, [rawAssemblies, error]);

  const assemblies = useMemo<SiteAssemblySummary[]>(
    () => rawAssemblies.map(toSiteAssemblySummary),
    [rawAssemblies],
  );

  const rawAssembliesById = useMemo(
    () => new Map(rawAssemblies.map((item) => [item.id, item])),
    [rawAssemblies],
  );

  const hydrateAssembly = useCallback(
    (id: string): SiteAssemblyProject | null => {
      const rawDoc = rawAssembliesById.get(id);
      if (!rawDoc) return null;
      return hydrateAssemblyWithCache(rawDoc, hydrationCacheRef.current);
    },
    [rawAssembliesById],
  );

  const hasMore = rawAssemblies.length >= pageLimit;

  const loadMoreAssemblies = useCallback(() => {
    setIsLoadingMore(true);
    setPageLimit((prev) => prev + pageSize);
  }, [pageSize]);

  const createAssembly = async (input: NewSiteAssemblyInput): Promise<string> => {
    if (!user) throw new Error('Sign in required to save site assembly scenarios.');
    const trimmedTitle = input.title.trim();
    if (!trimmedTitle) {
      throw new Error('Scenario name is required.');
    }
    if (!input.parcels || input.parcels.length === 0) {
      throw new Error('Select at least one parcel before saving a scenario.');
    }

    assertValidAssemblyGeometries(input.parcels, input.mergedGeometry);

    const id = crypto.randomUUID();
    const tenantId = user.tenantId || user.uid;
    const nowIso = new Date().toISOString();

    const optimisticRecord: RawSiteAssemblyDocument = {
      ...input,
      title: trimmedTitle,
      id,
      tenantId,
      ownerUid: user.uid,
      createdByUid: user.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setRawAssemblies((prev) => [optimisticRecord, ...prev]);

    try {
      const firestorePayload = serializeAssemblyForFirestore({
        ...input,
        title: trimmedTitle,
        id,
        tenantId,
        ownerUid: user.uid,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await (options?.persistence
        ? options.persistence.saveDoc(id, firestorePayload)
        : setDoc(doc(db, 'site_assemblies', id), firestorePayload));
      return id;
    } catch (err) {
      setRawAssemblies((prev) => prev.filter((item) => item.id !== id));
      throw err;
    }
  };

  const updateAssembly = async (id: string, updates: SiteAssemblyUpdateInput): Promise<void> => {
    if (!user) throw new Error('Sign in required to update site assembly scenarios.');
    assertValidSiteAssemblyId(id);

    const trimmedTitle = updates.title !== undefined ? updates.title.trim() : undefined;
    if (trimmedTitle !== undefined && trimmedTitle.length === 0) {
      throw new Error('Scenario name is required.');
    }

    const normalizedUpdates: SiteAssemblyUpdateInput = {
      ...updates,
      ...(trimmedTitle !== undefined ? { title: trimmedTitle } : {}),
    };

    if (normalizedUpdates.parcels) {
      assertValidAssemblyGeometries(
        normalizedUpdates.parcels,
        normalizedUpdates.mergedGeometry ?? null,
      );
    }

    const previous = rawAssemblies.find((item) => item.id === id) ?? null;
    const nowIso = new Date().toISOString();

    setRawAssemblies((prev) =>
      prev.map((item) =>
        item.id === id
          ? ({
              ...item,
              ...normalizedUpdates,
              updatedAt: nowIso,
            } as RawSiteAssemblyDocument)
          : item,
      ),
    );

    try {
      const firestorePayload = serializeAssemblyForFirestore({
        ...normalizedUpdates,
        updatedAt: serverTimestamp(),
      });
      await (options?.persistence
        ? options.persistence.patchDoc(id, firestorePayload)
        : updateDoc(doc(db, 'site_assemblies', id), firestorePayload));
    } catch (err) {
      if (previous) {
        setRawAssemblies((prev) => prev.map((item) => (item.id === id ? previous : item)));
      }
      throw err;
    }
  };

  const deleteAssembly = async (id: string): Promise<void> => {
    if (!user) throw new Error('Sign in required to delete site assembly scenarios.');
    assertValidSiteAssemblyId(id);

    const prevSnapshot = rawAssemblies;
    const removed = prevSnapshot.find((item) => item.id === id);

    hydrationCacheRef.current.delete(id);
    setRawAssemblies((prev) => prev.filter((item) => item.id !== id));

    try {
      await (options?.persistence
        ? options.persistence.removeDoc(id)
        : deleteDoc(doc(db, 'site_assemblies', id)));
    } catch (err) {
      if (removed) {
        setRawAssemblies(prevSnapshot);
      }
      throw err;
    }
  };

  return {
    assemblies,
    isLoading,
    isLoadingMore,
    hasMore,
    pageLimit,
    error,
    fetchAssemblies,
    loadMoreAssemblies,
    hydrateAssembly,
    createAssembly,
    updateAssembly,
    deleteAssembly,
  };
}
