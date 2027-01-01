/**
 * ============================================================
 * FILE: src/hooks/useSiteAssemblies.ts
 * PURPOSE:
 *   Tenant-scoped Firestore persistence hook for Site Assembly Studio
 *   scenarios stored in the `site_assemblies` collection. Stores lightweight
 *   summary metadata in `/site_assemblies/{assemblyId}` for bounded list
 *   subscriptions and stores heavy GeoJSON geometries, proforma payloads,
 *   and AI feasibility reports in `/site_assemblies/{assemblyId}/payload/detail`
 *   loaded on demand.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to a bounded, updatedAt-ordered page of tenant-scoped
 *     `site_assemblies` summary documents via useTenantFirestoreCollection
 *     with zero JSON.parse calls on parcel geometries during list updates
 *   - Validate EPSG:4326 [longitude, latitude] geometries and reject [0, 0]
 *     coordinates before persisting
 *   - Serialize GeoJSON polygon geometries to JSON strings on write into
 *     `/site_assemblies/{assemblyId}/payload/detail` and parse them on demand
 *   - Enforce tenantId and ownerUid metadata matching firestore.rules on both
 *     parent summary and child payload documents
 *   - Provide atomic writeBatch create, update, and delete mutations with
 *     optimistic UI updates and rollback
 *   - Provide async loadAssemblyDetail(id) with withFirestoreRetry and
 *     transparent fallback to inline fields on legacy monolithic documents
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook consumed by SiteAssemblyStudio to list, save, load on
 *   demand, update, and delete named development scenarios across sessions.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE, DEFAULT_SITE_ASSEMBLIES_LIMIT, getSiteAssemblyDetailRef
 *   - NewSiteAssemblyInput, SiteAssemblyUpdateInput, UseSiteAssembliesOptions
 *   - serializeAssemblyForFirestore, serializeAssemblySplitForFirestore
 *   - normalizeAssemblySummary, toSiteAssemblySummary, deserializeAssemblyFromFirestore
 *   - hydrateAssemblyDetail, hydrateAssemblyWithCache
 *   - assertValidSiteAssemblyId
 *   - useSiteAssemblies(projectId?, options?)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useMemo, useRef, useState)
 *   - firebase/firestore (doc, getDoc, serverTimestamp, Firestore)
 *   - @/lib/safeFirestore (commitBatchOperations, BatchWriteOperation)
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useTenantFirestoreCollection (useTenantFirestoreCollection)
 *   - @/services/siteAssemblyService (assertValidAssemblyGeometries)
 *   - @/types/siteAssembly (AssembledParcel, SiteAssemblyDetailPayload, SiteAssemblyProject, SiteAssemblySummary)
 *
 * DATA FLOW:
 *   Input:
 *     Optional projectId filter, hook options (enabled, limit), authenticated user tenant context
 *   Output:
 *     assemblies (lightweight summaries) + loadAssemblyDetail, loadMoreAssemblies,
 *     hasMore, isLoadingMore, createAssembly, updateAssembly, deleteAssembly,
 *     fetchAssemblies
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Split lightweight summary docs from on-demand `/payload/detail`
 *     documents, added bounded updatedAt desc query, atomic writeBatch mutations,
 *     and legacy inline fallback in loadAssemblyDetail.
 *   - 2026-12-28: Created for Site Assembly Studio scenario persistence in
 *     the tenant-isolated `site_assemblies` Firestore collection.
 *   - 2026-12-30: Bounded listener query by updatedAt desc with default page
 *     limit (25) and load-more pagination; replaced eager snapshot-wide
 *     JSON.parse with lightweight summary projection and on-demand cached
 *     hydration keyed by scenario id and updatedAt.
 *
 * AI AGENT NOTES:
 *   - Always set ownerUid = user.uid and tenantId = user.tenantId || user.uid
 *     on both parent summary and child payload docs so firestore.rules checks pass.
 *   - Never call JSON.parse on parcel geometries during list snapshot hydration.
 * ============================================================
 */

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { doc, getDoc, serverTimestamp, type Firestore } from 'firebase/firestore';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { commitBatchOperations, type BatchWriteOperation } from '@/lib/safeFirestore';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import { assertValidAssemblyGeometries } from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  SiteAssemblyDetailPayload,
  SiteAssemblyProject,
  SiteAssemblySummary,
} from '@/types/siteAssembly';

export const DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE = 25;
export const DEFAULT_SITE_ASSEMBLIES_LIMIT = DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE;
export const SITE_ASSEMBLY_PAYLOAD_SUBCOLLECTION = 'payload';
export const SITE_ASSEMBLY_DETAIL_DOC_ID = 'detail';

export interface SiteAssemblyPersistenceAdapter {
  saveDoc: (id: string, payload: Record<string, unknown>) => Promise<void>;
  patchDoc: (id: string, payload: Record<string, unknown>) => Promise<void>;
  removeDoc: (id: string) => Promise<void>;
}

export interface UseSiteAssembliesOptions {
  enabled?: boolean;
  pageSize?: number;
  limit?: number;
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

export interface RawSiteAssemblyDetailDocument
  extends Partial<Omit<SiteAssemblyDetailPayload, 'parcels' | 'mergedGeometry'>> {
  tenantId?: string;
  ownerUid?: string;
  updatedAt?: unknown;
  parcels?: SerializedAssembledParcel[];
  mergedGeometry?: string | Feature<Polygon | MultiPolygon> | null;
}

export interface RawSiteAssemblyDocument extends Partial<RawSiteAssemblyDetailDocument> {
  id: string;
  tenantId: string;
  ownerUid?: string;
  createdByUid: string;
  projectId: string | null;
  title: string;
  parcelCount?: number;
  combinedAreaSqm: number;
  asIsZoningCode?: string;
  proposedZoningCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SerializedSplitAssembly {
  summary: Record<string, unknown>;
  detail: Record<string, unknown>;
}

export interface SiteAssemblyHydrationCacheEntry {
  updatedAtKey: string;
  project: SiteAssemblyProject;
}

export function getSiteAssemblyDetailRef(firestoreDb: Firestore, id: string) {
  return doc(
    firestoreDb,
    'site_assemblies',
    id,
    SITE_ASSEMBLY_PAYLOAD_SUBCOLLECTION,
    SITE_ASSEMBLY_DETAIL_DOC_ID,
  );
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
 * Normalizes either a split summary document or a legacy monolithic
 * `site_assemblies` document into a lightweight `SiteAssemblySummary`
 * without ever calling `JSON.parse` on parcel geometries.
 */
export function normalizeAssemblySummary(rawDoc: RawSiteAssemblyDocument): SiteAssemblySummary {
  const parcelCount =
    typeof rawDoc.parcelCount === 'number' && Number.isFinite(rawDoc.parcelCount)
      ? rawDoc.parcelCount
      : Array.isArray(rawDoc.parcels)
        ? rawDoc.parcels.length
        : 0;

  return {
    id: rawDoc.id,
    tenantId: rawDoc.tenantId,
    ...(rawDoc.ownerUid ? { ownerUid: rawDoc.ownerUid } : {}),
    createdByUid: rawDoc.createdByUid,
    projectId: rawDoc.projectId ?? null,
    title: rawDoc.title,
    parcelCount,
    combinedAreaSqm: Number.isFinite(rawDoc.combinedAreaSqm) ? rawDoc.combinedAreaSqm : 0,
    asIsZoningCode: rawDoc.asIsZoningCode || rawDoc.asIsScenario?.zoningCode || 'SR1',
    proposedZoningCode: rawDoc.proposedZoningCode || rawDoc.proposedScenario?.zoningCode || 'MU2',
    createdAt: rawDoc.createdAt,
    updatedAt: rawDoc.updatedAt,
  };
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
 * Splits a full scenario payload into:
 * - `summary`: lightweight metadata written to `/site_assemblies/{id}`
 * - `detail`: geometry-validated, JSON-stringified heavy payload written to
 *   `/site_assemblies/{id}/payload/detail`
 */
export function serializeAssemblySplitForFirestore(
  payload: Omit<SiteAssemblyProject, 'createdAt' | 'updatedAt'> & {
    createdAt: unknown;
    updatedAt: unknown;
  },
): SerializedSplitAssembly {
  const summary = sanitizeForFirestore({
    id: payload.id,
    tenantId: payload.tenantId,
    ownerUid: payload.ownerUid ?? payload.createdByUid,
    createdByUid: payload.createdByUid,
    projectId: payload.projectId ?? null,
    title: payload.title,
    parcelCount: payload.parcels.length,
    combinedAreaSqm: payload.combinedAreaSqm,
    asIsZoningCode: payload.asIsScenario.zoningCode,
    proposedZoningCode: payload.proposedScenario.zoningCode,
    createdAt: payload.createdAt,
    updatedAt: payload.updatedAt,
  });

  const detailInput: Record<string, unknown> = {
    tenantId: payload.tenantId,
    ownerUid: payload.ownerUid ?? payload.createdByUid,
    parcels: payload.parcels,
    mergedGeometry: payload.mergedGeometry,
    combinedPerimeterMeters: payload.combinedPerimeterMeters,
    asIsScenario: payload.asIsScenario,
    proposedScenario: payload.proposedScenario,
    comparison: payload.comparison,
    updatedAt: payload.updatedAt,
  };

  if (payload.proposedOverrides !== undefined) {
    detailInput.proposedOverrides = payload.proposedOverrides;
  }
  if (payload.proformaInputs !== undefined) {
    detailInput.proformaInputs = payload.proformaInputs;
  }
  if (payload.proformaSummary !== undefined) {
    detailInput.proformaSummary = payload.proformaSummary;
  }
  if (payload.feasibilityReport !== undefined) {
    detailInput.feasibilityReport = payload.feasibilityReport;
  }

  const detail = serializeAssemblyForFirestore(
    detailInput as Partial<Pick<SiteAssemblyProject, 'parcels' | 'mergedGeometry'>>,
  );

  return { summary, detail };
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
    ...(rawDoc as unknown as SiteAssemblyProject),
    parcels,
    mergedGeometry: parseGeoJsonFeature(rawDoc.mergedGeometry),
  };
}

/**
 * Combines a parent summary document with its child `/payload/detail` document
 * (or falls back to inline fields on a legacy monolithic parent document) and
 * deserializes GeoJSON geometries for that single scenario.
 */
export function hydrateAssemblyDetail(
  parentDoc: RawSiteAssemblyDocument,
  detailDoc: RawSiteAssemblyDetailDocument | null,
): SiteAssemblyProject {
  if (detailDoc) {
    const merged: RawSiteAssemblyDocument = {
      ...parentDoc,
      ...detailDoc,
      id: parentDoc.id,
      tenantId: parentDoc.tenantId,
      ownerUid: parentDoc.ownerUid ?? detailDoc.ownerUid,
      createdByUid: parentDoc.createdByUid,
      projectId: parentDoc.projectId ?? null,
      title: parentDoc.title,
      combinedAreaSqm: parentDoc.combinedAreaSqm,
      createdAt: parentDoc.createdAt,
      updatedAt: parentDoc.updatedAt,
    };
    return deserializeAssemblyFromFirestore(merged);
  }

  return deserializeAssemblyFromFirestore(parentDoc);
}

/**
 * Alias for `normalizeAssemblySummary` that projects a raw Firestore
 * `site_assemblies` document into lightweight list summary metadata with
 * zero `JSON.parse` calls.
 */
export function toSiteAssemblySummary(rawDoc: RawSiteAssemblyDocument): SiteAssemblySummary {
  return normalizeAssemblySummary(rawDoc);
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
  const requestedPageSize = options?.pageSize ?? options?.limit;
  const pageSize =
    typeof requestedPageSize === 'number' &&
    Number.isFinite(requestedPageSize) &&
    requestedPageSize > 0
      ? Math.floor(requestedPageSize)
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

  const rawAssembliesRef = useRef(rawAssemblies);
  rawAssembliesRef.current = rawAssemblies;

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
    () => rawAssemblies.map(normalizeAssemblySummary),
    [rawAssemblies],
  );

  const loadAssemblyDetail = useCallback(async (id: string): Promise<SiteAssemblyProject> => {
    assertValidSiteAssemblyId(id);

    const existingParent = rawAssembliesRef.current.find((item) => item.id === id) ?? null;

    if (existingParent) {
      const updatedAtKey = getUpdatedAtCacheKey(existingParent.updatedAt);
      const cached = hydrationCacheRef.current.get(id);
      if (cached && cached.updatedAtKey === updatedAtKey) {
        return cached.project;
      }

      // Legacy fallback: pre-split monolithic parent document already in memory with inline parcels
      if (Array.isArray(existingParent.parcels)) {
        return hydrateAssemblyWithCache(existingParent, hydrationCacheRef.current);
      }
    }

    const detailRef = getSiteAssemblyDetailRef(db, id);
    const detailSnap = await withFirestoreRetry(() => getDoc(detailRef));

    if (detailSnap.exists()) {
      const detailData = detailSnap.data() as RawSiteAssemblyDetailDocument;
      let parentData = existingParent;
      if (!parentData) {
        const parentSnap = await withFirestoreRetry(() => getDoc(doc(db, 'site_assemblies', id)));
        if (!parentSnap.exists()) {
          throw new Error('Saved scenario not found.');
        }
        parentData = {
          id: parentSnap.id,
          ...(parentSnap.data() as Omit<RawSiteAssemblyDocument, 'id'>),
        };
      }
      const hydrated = hydrateAssemblyDetail(parentData, detailData);
      hydrationCacheRef.current.set(id, {
        updatedAtKey: getUpdatedAtCacheKey(parentData.updatedAt),
        project: hydrated,
      });
      return hydrated;
    }

    const parentSnap = await withFirestoreRetry(() => getDoc(doc(db, 'site_assemblies', id)));
    if (!parentSnap.exists()) {
      throw new Error('Saved scenario not found.');
    }
    const parentData = {
      id: parentSnap.id,
      ...(parentSnap.data() as Omit<RawSiteAssemblyDocument, 'id'>),
    };
    return hydrateAssemblyWithCache(parentData, hydrationCacheRef.current);
  }, []);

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
      id,
      tenantId,
      ownerUid: user.uid,
      createdByUid: user.uid,
      projectId: input.projectId ?? null,
      title: trimmedTitle,
      parcelCount: input.parcels.length,
      combinedAreaSqm: input.combinedAreaSqm,
      asIsZoningCode: input.asIsScenario.zoningCode,
      proposedZoningCode: input.proposedScenario.zoningCode,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setRawAssemblies((prev) => [optimisticRecord, ...prev]);

    try {
      const { summary, detail } = serializeAssemblySplitForFirestore({
        ...input,
        title: trimmedTitle,
        id,
        tenantId,
        ownerUid: user.uid,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      if (options?.persistence) {
        await options.persistence.saveDoc(id, { summary, detail });
      } else {
        const operations: BatchWriteOperation[] = [
          { type: 'set', reference: doc(db, 'site_assemblies', id), data: summary },
          { type: 'set', reference: getSiteAssemblyDetailRef(db, id), data: detail },
        ];
        await commitBatchOperations(db, operations);
      }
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
    } else if (normalizedUpdates.mergedGeometry) {
      assertValidAssemblyGeometries([], normalizedUpdates.mergedGeometry);
    }

    const previous = rawAssemblies.find((item) => item.id === id) ?? null;
    const nowIso = new Date().toISOString();
    const effectiveTenantId = previous?.tenantId || user.tenantId || user.uid;
    const effectiveOwnerUid = previous?.ownerUid || user.uid;

    const optimisticSummaryPatch: Partial<RawSiteAssemblyDocument> = {
      updatedAt: nowIso,
    };
    if (trimmedTitle !== undefined) optimisticSummaryPatch.title = trimmedTitle;
    if (normalizedUpdates.projectId !== undefined) {
      optimisticSummaryPatch.projectId = normalizedUpdates.projectId;
    }
    if (normalizedUpdates.parcels !== undefined) {
      optimisticSummaryPatch.parcelCount = normalizedUpdates.parcels.length;
    }
    if (normalizedUpdates.combinedAreaSqm !== undefined) {
      optimisticSummaryPatch.combinedAreaSqm = normalizedUpdates.combinedAreaSqm;
    }
    if (normalizedUpdates.asIsScenario !== undefined) {
      optimisticSummaryPatch.asIsZoningCode = normalizedUpdates.asIsScenario.zoningCode;
    }
    if (normalizedUpdates.proposedScenario !== undefined) {
      optimisticSummaryPatch.proposedZoningCode = normalizedUpdates.proposedScenario.zoningCode;
    }

    setRawAssemblies((prev) =>
      prev.map((item) =>
        item.id === id
          ? ({
              ...item,
              ...optimisticSummaryPatch,
            } as RawSiteAssemblyDocument)
          : item,
      ),
    );

    try {
      const summaryUpdates: Record<string, unknown> = {
        updatedAt: serverTimestamp(),
      };
      if (trimmedTitle !== undefined) summaryUpdates.title = trimmedTitle;
      if (normalizedUpdates.projectId !== undefined) {
        summaryUpdates.projectId = normalizedUpdates.projectId;
      }
      if (normalizedUpdates.parcels !== undefined) {
        summaryUpdates.parcelCount = normalizedUpdates.parcels.length;
      }
      if (normalizedUpdates.combinedAreaSqm !== undefined) {
        summaryUpdates.combinedAreaSqm = normalizedUpdates.combinedAreaSqm;
      }
      if (normalizedUpdates.asIsScenario !== undefined) {
        summaryUpdates.asIsZoningCode = normalizedUpdates.asIsScenario.zoningCode;
      }
      if (normalizedUpdates.proposedScenario !== undefined) {
        summaryUpdates.proposedZoningCode = normalizedUpdates.proposedScenario.zoningCode;
      }

      const detailUpdatesInput: Record<string, unknown> = {};
      let hasDetailUpdates = false;
      const detailKeys: Array<keyof SiteAssemblyDetailPayload> = [
        'parcels',
        'mergedGeometry',
        'combinedPerimeterMeters',
        'asIsScenario',
        'proposedScenario',
        'proposedOverrides',
        'comparison',
        'proformaInputs',
        'proformaSummary',
        'feasibilityReport',
      ];
      for (const key of detailKeys) {
        if (normalizedUpdates[key] !== undefined) {
          detailUpdatesInput[key] = normalizedUpdates[key];
          hasDetailUpdates = true;
        }
      }

      const sanitizedSummaryUpdates = sanitizeForFirestore(summaryUpdates);
      const serializedDetail = hasDetailUpdates
        ? serializeAssemblyForFirestore({
            ...detailUpdatesInput,
            tenantId: effectiveTenantId,
            ownerUid: effectiveOwnerUid,
            updatedAt: serverTimestamp(),
          } as Partial<Pick<SiteAssemblyProject, 'parcels' | 'mergedGeometry'>>)
        : null;

      hydrationCacheRef.current.delete(id);

      if (options?.persistence) {
        await options.persistence.patchDoc(id, {
          summary: sanitizedSummaryUpdates,
          ...(serializedDetail ? { detail: serializedDetail } : {}),
        });
      } else {
        const operations: BatchWriteOperation[] = [
          {
            type: 'update',
            reference: doc(db, 'site_assemblies', id),
            data: sanitizedSummaryUpdates,
          },
        ];

        if (serializedDetail) {
          operations.push({
            type: 'set',
            reference: getSiteAssemblyDetailRef(db, id),
            data: serializedDetail,
            options: { merge: true },
          });
        }

        await commitBatchOperations(db, operations);
      }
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
      if (options?.persistence) {
        await options.persistence.removeDoc(id);
      } else {
        const operations: BatchWriteOperation[] = [
          { type: 'delete', reference: getSiteAssemblyDetailRef(db, id) },
          { type: 'delete', reference: doc(db, 'site_assemblies', id) },
        ];
        await commitBatchOperations(db, operations);
      }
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
    loadAssemblyDetail,
    createAssembly,
    updateAssembly,
    deleteAssembly,
  };
}
