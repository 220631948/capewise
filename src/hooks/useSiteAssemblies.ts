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
 *   - Subscribe to bounded tenant-scoped `site_assemblies` summary documents via
 *     useTenantFirestoreCollection (ordered by updatedAt desc with limit)
 *   - Validate EPSG:4326 [longitude, latitude] geometries and reject [0, 0]
 *     coordinates before persisting
 *   - Store lightweight summary metadata in `/site_assemblies/{assemblyId}` and
 *     heavy GeoJSON/proforma/report payloads in
 *     `/site_assemblies/{assemblyId}/payload/detail` atomically via writeBatch
 *   - Fetch and deserialize single-scenario detail payloads on demand via
 *     loadAssemblyDetail(id) with fallback to legacy monolithic parent documents
 *   - Enforce tenantId and ownerUid metadata matching firestore.rules
 *   - Provide optimistic create, update, and delete mutations with rollback
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook consumed by SiteAssemblyStudio to save and reload
 *   named development scenarios across browser sessions.
 *
 * KEY ELEMENTS:
 *   - DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE, DEFAULT_SITE_ASSEMBLIES_LIMIT
 *   - NewSiteAssemblyInput, SiteAssemblyUpdateInput, UseSiteAssembliesOptions
 *   - serializeAssemblyForFirestore, deserializeAssemblyFromFirestore
 *   - serializeAssemblySummaryForFirestore, serializeAssemblyDetailForFirestore
 *   - splitAssemblyForFirestore, extractAssemblySummary, hydrateAssemblyDetail
 *   - hydrateAssemblyWithCache
 *   - assertValidSiteAssemblyId
 *   - useSiteAssemblies(projectId?, options?)
 *
 * DEPENDENCIES:
 *   - react (useCallback, useEffect, useMemo, useRef, useState)
 *   - firebase/firestore (doc, getDoc, serverTimestamp)
 *   - @/lib/safeFirestore (commitBatchOperations, BatchWriteOperation)
 *   - @/lib/firebase (db)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/lib/firestoreRetry (withFirestoreRetry)
 *   - @/hooks/useTenantFirestoreCollection (useTenantFirestoreCollection)
 *   - @/services/siteAssemblyService (assertValidAssemblyGeometries)
 *   - @/types/siteAssembly (AssembledParcel, SiteAssemblyProject, SiteAssemblySummary)
 *
 * DATA FLOW:
 *   Input:
 *     Optional projectId filter, hook options, authenticated user tenant context
 *   Output:
 *     lightweight assemblies summaries + loadAssemblyDetail, loadMoreAssemblies,
 *     hasMore, isLoadingMore, createAssembly, updateAssembly, deleteAssembly,
 *     fetchAssemblies
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Split scenario summary metadata from on-demand
 *     `/site_assemblies/{assemblyId}/payload/detail` documents using atomic
 *     writeBatch commits, bounded orderBy/limit list queries, zero-parse list
 *     snapshots, and legacy monolithic fallback in loadAssemblyDetail.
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
import { doc, getDoc, serverTimestamp } from 'firebase/firestore';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { commitBatchOperations, type BatchWriteOperation } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { withFirestoreRetry } from '@/lib/firestoreRetry';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import { assertValidAssemblyGeometries } from '@/services/siteAssemblyService';
import type {
  AssembledParcel,
  SiteAssemblyProject,
  SiteAssemblySummary,
} from '@/types/siteAssembly';

export const DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE = 25;
export const DEFAULT_SITE_ASSEMBLIES_LIMIT = DEFAULT_SITE_ASSEMBLIES_PAGE_SIZE;

export interface UseSiteAssembliesDeps {
  commitBatchOperations?: typeof commitBatchOperations;
  getDoc?: typeof getDoc;
}

export interface UseSiteAssembliesOptions {
  enabled?: boolean;
  limit?: number;
  pageSize?: number;
  deps?: UseSiteAssembliesDeps;
}

export type NewSiteAssemblyInput = Omit<
  SiteAssemblyProject,
  'id' | 'tenantId' | 'ownerUid' | 'createdByUid' | 'createdAt' | 'updatedAt'
>;

export type SiteAssemblyUpdateInput = Partial<NewSiteAssemblyInput>;

export interface SerializedAssembledParcel extends Omit<AssembledParcel, 'geometry'> {
  geometry: string | Feature<Polygon | MultiPolygon>;
}

export interface RawSiteAssemblyDocument {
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
  description?: string;
  parcels?: SerializedAssembledParcel[];
  combinedPerimeterMeters?: number;
  mergedGeometry?: string | Feature<Polygon | MultiPolygon> | null;
  asIsScenario?: SiteAssemblyProject['asIsScenario'];
  proposedScenario?: SiteAssemblyProject['proposedScenario'];
  proposedOverrides?: SiteAssemblyProject['proposedOverrides'];
  comparison?: SiteAssemblyProject['comparison'];
  proformaInputs?: SiteAssemblyProject['proformaInputs'];
  proformaSummary?: SiteAssemblyProject['proformaSummary'];
  feasibilityReport?: SiteAssemblyProject['feasibilityReport'];
}

export interface RawSiteAssemblyDetailDocument {
  tenantId?: string;
  ownerUid?: string;
  createdByUid?: string;
  parcels?: SerializedAssembledParcel[];
  mergedGeometry?: string | Feature<Polygon | MultiPolygon> | null;
  combinedPerimeterMeters?: number;
  asIsScenario?: SiteAssemblyProject['asIsScenario'];
  proposedScenario?: SiteAssemblyProject['proposedScenario'];
  proposedOverrides?: SiteAssemblyProject['proposedOverrides'];
  comparison?: SiteAssemblyProject['comparison'];
  proformaInputs?: SiteAssemblyProject['proformaInputs'];
  proformaSummary?: SiteAssemblyProject['proformaSummary'];
  feasibilityReport?: SiteAssemblyProject['feasibilityReport'];
  updatedAt?: unknown;
}

export interface SplitSiteAssemblyPayloads {
  summary: Record<string, unknown>;
  detail: Record<string, unknown>;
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

export type SiteAssemblySummaryWriteInput = Partial<
  Omit<SiteAssemblySummary, 'createdAt' | 'updatedAt'>
> & {
  createdAt?: unknown;
  updatedAt?: unknown;
};

/**
 * Builds the lightweight summary payload stored in `/site_assemblies/{assemblyId}`.
 */
export function serializeAssemblySummaryForFirestore(
  input: SiteAssemblySummaryWriteInput,
): Record<string, unknown> {
  const summary: Record<string, unknown> = {};
  if (input.id !== undefined) summary.id = input.id;
  if (input.tenantId !== undefined) summary.tenantId = input.tenantId;
  if (input.ownerUid !== undefined) summary.ownerUid = input.ownerUid;
  if (input.createdByUid !== undefined) summary.createdByUid = input.createdByUid;
  if (input.projectId !== undefined) summary.projectId = input.projectId;
  if (input.title !== undefined) summary.title = input.title;
  if (input.parcelCount !== undefined) summary.parcelCount = input.parcelCount;
  if (input.combinedAreaSqm !== undefined) summary.combinedAreaSqm = input.combinedAreaSqm;
  if (input.asIsZoningCode !== undefined) summary.asIsZoningCode = input.asIsZoningCode;
  if (input.proposedZoningCode !== undefined) summary.proposedZoningCode = input.proposedZoningCode;
  if (input.createdAt !== undefined) summary.createdAt = input.createdAt;
  if (input.updatedAt !== undefined) summary.updatedAt = input.updatedAt;

  return sanitizeForFirestore(summary);
}

/**
 * Builds the heavy detail payload stored in `/site_assemblies/{assemblyId}/payload/detail`.
 * Preserves EPSG:4326 Null-Island [0, 0] validation and JSON-string geometry serialization.
 */
export function serializeAssemblyDetailForFirestore(
  input: Partial<
    Pick<
      SiteAssemblyProject,
      | 'tenantId'
      | 'ownerUid'
      | 'createdByUid'
      | 'parcels'
      | 'mergedGeometry'
      | 'combinedPerimeterMeters'
      | 'asIsScenario'
      | 'proposedScenario'
      | 'proposedOverrides'
      | 'comparison'
      | 'proformaInputs'
      | 'proformaSummary'
      | 'feasibilityReport'
    >
  > & { updatedAt?: unknown },
): Record<string, unknown> {
  const detail: Record<string, unknown> = {};
  if (input.tenantId !== undefined) detail.tenantId = input.tenantId;
  if (input.ownerUid !== undefined) detail.ownerUid = input.ownerUid;
  if (input.createdByUid !== undefined) detail.createdByUid = input.createdByUid;
  if (input.parcels !== undefined) detail.parcels = input.parcels;
  if (input.mergedGeometry !== undefined) detail.mergedGeometry = input.mergedGeometry;
  if (input.combinedPerimeterMeters !== undefined) {
    detail.combinedPerimeterMeters = input.combinedPerimeterMeters;
  }
  if (input.asIsScenario !== undefined) detail.asIsScenario = input.asIsScenario;
  if (input.proposedScenario !== undefined) detail.proposedScenario = input.proposedScenario;
  if (input.proposedOverrides !== undefined) detail.proposedOverrides = input.proposedOverrides;
  if (input.comparison !== undefined) detail.comparison = input.comparison;
  if (input.proformaInputs !== undefined) detail.proformaInputs = input.proformaInputs;
  if (input.proformaSummary !== undefined) detail.proformaSummary = input.proformaSummary;
  if (input.feasibilityReport !== undefined) detail.feasibilityReport = input.feasibilityReport;
  if (input.updatedAt !== undefined) detail.updatedAt = input.updatedAt;

  return serializeAssemblyForFirestore(
    detail as Partial<Pick<SiteAssemblyProject, 'parcels' | 'mergedGeometry'>>,
  );
}

/**
 * Splits a full site assembly scenario into its lightweight parent summary document
 * and its on-demand child detail payload document.
 */
export function splitAssemblyForFirestore(
  input: NewSiteAssemblyInput & {
    id: string;
    tenantId: string;
    ownerUid: string;
    createdByUid: string;
    createdAt: unknown;
    updatedAt: unknown;
  },
): SplitSiteAssemblyPayloads {
  const summary = serializeAssemblySummaryForFirestore({
    id: input.id,
    tenantId: input.tenantId,
    ownerUid: input.ownerUid,
    createdByUid: input.createdByUid,
    projectId: input.projectId,
    title: input.title,
    parcelCount: input.parcels.length,
    combinedAreaSqm: input.combinedAreaSqm,
    asIsZoningCode: input.asIsScenario.zoningCode,
    proposedZoningCode: input.proposedScenario.zoningCode,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
  });

  const detail = serializeAssemblyDetailForFirestore({
    tenantId: input.tenantId,
    ownerUid: input.ownerUid,
    createdByUid: input.createdByUid,
    parcels: input.parcels,
    mergedGeometry: input.mergedGeometry,
    combinedPerimeterMeters: input.combinedPerimeterMeters,
    asIsScenario: input.asIsScenario,
    proposedScenario: input.proposedScenario,
    proposedOverrides: input.proposedOverrides,
    comparison: input.comparison,
    proformaInputs: input.proformaInputs,
    proformaSummary: input.proformaSummary,
    feasibilityReport: input.feasibilityReport,
    updatedAt: input.updatedAt,
  });

  return { summary, detail };
}

/**
 * Extracts a lightweight `SiteAssemblySummary` from either a new split summary
 * document or a legacy monolithic document without running `JSON.parse` on geometries.
 */
export function extractAssemblySummary(rawDoc: RawSiteAssemblyDocument): SiteAssemblySummary {
  const parcelCount =
    typeof rawDoc.parcelCount === 'number' && Number.isFinite(rawDoc.parcelCount)
      ? rawDoc.parcelCount
      : Array.isArray(rawDoc.parcels)
        ? rawDoc.parcels.length
        : 0;

  const asIsZoningCode =
    typeof rawDoc.asIsZoningCode === 'string' && rawDoc.asIsZoningCode.length > 0
      ? rawDoc.asIsZoningCode
      : rawDoc.asIsScenario?.zoningCode || 'SR1';

  const proposedZoningCode =
    typeof rawDoc.proposedZoningCode === 'string' && rawDoc.proposedZoningCode.length > 0
      ? rawDoc.proposedZoningCode
      : rawDoc.proposedScenario?.zoningCode || 'MU2';

  return {
    id: rawDoc.id,
    tenantId: rawDoc.tenantId,
    ...(rawDoc.ownerUid ? { ownerUid: rawDoc.ownerUid } : {}),
    createdByUid: rawDoc.createdByUid ?? rawDoc.ownerUid ?? '',
    projectId: rawDoc.projectId ?? null,
    title: rawDoc.title ?? '',
    parcelCount,
    combinedAreaSqm: typeof rawDoc.combinedAreaSqm === 'number' ? rawDoc.combinedAreaSqm : 0,
    asIsZoningCode,
    proposedZoningCode,
    createdAt: rawDoc.createdAt ?? '',
    updatedAt: rawDoc.updatedAt ?? '',
  };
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
 * Hydrates a single scenario from its parent summary document and child
 * `/payload/detail` document, falling back to inline `parcels` on legacy
 * monolithic parent documents when no detail document exists.
 */
export function hydrateAssemblyDetail(
  summaryDoc: RawSiteAssemblyDocument | null,
  detailDoc: RawSiteAssemblyDetailDocument | null,
): SiteAssemblyProject | null {
  if (detailDoc) {
    const merged: RawSiteAssemblyDocument = {
      ...(summaryDoc ?? {
        id: '',
        tenantId: detailDoc.tenantId ?? '',
        createdByUid: detailDoc.createdByUid ?? detailDoc.ownerUid ?? '',
        projectId: null,
        title: '',
        combinedAreaSqm: 0,
        createdAt: '',
        updatedAt: '',
      }),
      ...detailDoc,
      id: summaryDoc?.id ?? '',
      tenantId: summaryDoc?.tenantId ?? detailDoc.tenantId ?? '',
      createdByUid:
        summaryDoc?.createdByUid ?? detailDoc.createdByUid ?? detailDoc.ownerUid ?? '',
      projectId: summaryDoc?.projectId ?? null,
      title: summaryDoc?.title ?? '',
      combinedAreaSqm: summaryDoc?.combinedAreaSqm ?? 0,
      createdAt: summaryDoc?.createdAt ?? '',
      updatedAt: summaryDoc?.updatedAt ?? '',
    };
    return deserializeAssemblyFromFirestore(merged);
  }

  if (summaryDoc && Array.isArray(summaryDoc.parcels)) {
    return deserializeAssemblyFromFirestore(summaryDoc);
  }

  return null;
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

function hasDetailFields(updates: SiteAssemblyUpdateInput): boolean {
  return (
    updates.parcels !== undefined ||
    updates.mergedGeometry !== undefined ||
    updates.combinedPerimeterMeters !== undefined ||
    updates.asIsScenario !== undefined ||
    updates.proposedScenario !== undefined ||
    updates.proposedOverrides !== undefined ||
    updates.comparison !== undefined ||
    updates.proformaInputs !== undefined ||
    updates.proformaSummary !== undefined ||
    updates.feasibilityReport !== undefined
  );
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
  const commitBatchFn = options?.deps?.commitBatchOperations ?? commitBatchOperations;
  const getDocFn = options?.deps?.getDoc ?? getDoc;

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
    () => rawAssemblies.map(extractAssemblySummary),
    [rawAssemblies],
  );

  const hasMore = rawAssemblies.length >= pageLimit;

  const loadMoreAssemblies = useCallback(() => {
    setIsLoadingMore(true);
    setPageLimit((prev) => prev + pageSize);
  }, [pageSize]);

  const loadAssemblyDetail = useCallback(
    async (id: string): Promise<SiteAssemblyProject> => {
      assertValidSiteAssemblyId(id);

      const cachedSummary = rawAssemblies.find((item) => item.id === id) ?? null;
      const updatedAtKey = cachedSummary ? getUpdatedAtCacheKey(cachedSummary.updatedAt) : '';
      const cached = hydrationCacheRef.current.get(id);
      if (cached && updatedAtKey && cached.updatedAtKey === updatedAtKey) {
        return cached.project;
      }

      // Untouched legacy monolithic documents already carry inline `parcels` and
      // omit `parcelCount`; hydrate directly with cache to avoid an extra read.
      if (
        cachedSummary &&
        Array.isArray(cachedSummary.parcels) &&
        cachedSummary.parcelCount === undefined
      ) {
        return hydrateAssemblyWithCache(cachedSummary, hydrationCacheRef.current);
      }

      const detailRef = doc(db, 'site_assemblies', id, 'payload', 'detail');
      const detailSnap = await withFirestoreRetry(() => getDocFn(detailRef));

      if (detailSnap.exists()) {
        let parentDoc = cachedSummary;
        if (!parentDoc) {
          const parentSnap = await withFirestoreRetry(() =>
            getDocFn(doc(db, 'site_assemblies', id)),
          );
          if (parentSnap.exists()) {
            parentDoc = {
              id: parentSnap.id,
              ...(parentSnap.data() as Omit<RawSiteAssemblyDocument, 'id'>),
            };
          }
        }
        const hydrated = hydrateAssemblyDetail(
          parentDoc,
          detailSnap.data() as RawSiteAssemblyDetailDocument,
        );
        if (hydrated) {
          const result: SiteAssemblyProject = { ...hydrated, id };
          const cacheKey = updatedAtKey || getUpdatedAtCacheKey(result.updatedAt);
          if (cacheKey) {
            hydrationCacheRef.current.set(id, { updatedAtKey: cacheKey, project: result });
          }
          return result;
        }
      }

      if (cachedSummary && Array.isArray(cachedSummary.parcels)) {
        return hydrateAssemblyWithCache(cachedSummary, hydrationCacheRef.current);
      }

      const parentSnap = await withFirestoreRetry(() =>
        getDocFn(doc(db, 'site_assemblies', id)),
      );
      if (parentSnap.exists()) {
        const parentDoc: RawSiteAssemblyDocument = {
          id: parentSnap.id,
          ...(parentSnap.data() as Omit<RawSiteAssemblyDocument, 'id'>),
        };
        const legacyHydrated = hydrateAssemblyDetail(parentDoc, null);
        if (legacyHydrated) {
          const cacheKey = getUpdatedAtCacheKey(legacyHydrated.updatedAt);
          if (cacheKey) {
            hydrationCacheRef.current.set(id, {
              updatedAtKey: cacheKey,
              project: legacyHydrated,
            });
          }
          return legacyHydrated;
        }
      }

      throw new Error('Scenario details could not be found.');
    },
    [rawAssemblies, getDocFn],
  );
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
      projectId: input.projectId,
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
      const { summary, detail } = splitAssemblyForFirestore({
        ...input,
        title: trimmedTitle,
        id,
        tenantId,
        ownerUid: user.uid,
        createdByUid: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const operations: BatchWriteOperation[] = [
        { type: 'set', reference: doc(db, 'site_assemblies', id), data: summary },
        {
          type: 'set',
          reference: doc(db, 'site_assemblies', id, 'payload', 'detail'),
          data: detail,
        },
      ];

      await commitBatchFn(db, operations);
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
    const tenantId = previous?.tenantId || user.tenantId || user.uid;
    const ownerUid = previous?.ownerUid || user.uid;
    const createdByUid = previous?.createdByUid || user.uid;
    const nowIso = new Date().toISOString();

    const optimisticSummaryPatch: Partial<RawSiteAssemblyDocument> = {
      ...(normalizedUpdates.projectId !== undefined
        ? { projectId: normalizedUpdates.projectId }
        : {}),
      ...(normalizedUpdates.title !== undefined ? { title: normalizedUpdates.title } : {}),
      ...(normalizedUpdates.parcels !== undefined
        ? { parcelCount: normalizedUpdates.parcels.length }
        : {}),
      ...(normalizedUpdates.combinedAreaSqm !== undefined
        ? { combinedAreaSqm: normalizedUpdates.combinedAreaSqm }
        : {}),
      ...(normalizedUpdates.asIsScenario?.zoningCode !== undefined
        ? { asIsZoningCode: normalizedUpdates.asIsScenario.zoningCode }
        : {}),
      ...(normalizedUpdates.proposedScenario?.zoningCode !== undefined
        ? { proposedZoningCode: normalizedUpdates.proposedScenario.zoningCode }
        : {}),
      updatedAt: nowIso,
    };

    setRawAssemblies((prev) =>
      prev.map((item) =>
        item.id === id
          ? {
              ...item,
              ...optimisticSummaryPatch,
            }
          : item,
      ),
    );

    try {
      const summaryUpdate = serializeAssemblySummaryForFirestore({
        ...(normalizedUpdates.projectId !== undefined
          ? { projectId: normalizedUpdates.projectId }
          : {}),
        ...(normalizedUpdates.title !== undefined ? { title: normalizedUpdates.title } : {}),
        ...(normalizedUpdates.parcels !== undefined
          ? { parcelCount: normalizedUpdates.parcels.length }
          : {}),
        ...(normalizedUpdates.combinedAreaSqm !== undefined
          ? { combinedAreaSqm: normalizedUpdates.combinedAreaSqm }
          : {}),
        ...(normalizedUpdates.asIsScenario?.zoningCode !== undefined
          ? { asIsZoningCode: normalizedUpdates.asIsScenario.zoningCode }
          : {}),
        ...(normalizedUpdates.proposedScenario?.zoningCode !== undefined
          ? { proposedZoningCode: normalizedUpdates.proposedScenario.zoningCode }
          : {}),
        updatedAt: serverTimestamp(),
      });
      hydrationCacheRef.current.delete(id);

      const operations: BatchWriteOperation[] = [
        { type: 'update', reference: doc(db, 'site_assemblies', id), data: summaryUpdate },
      ];

      if (hasDetailFields(normalizedUpdates)) {
        const detailUpdate = serializeAssemblyDetailForFirestore({
          tenantId,
          ownerUid,
          createdByUid,
          ...(normalizedUpdates.parcels !== undefined ? { parcels: normalizedUpdates.parcels } : {}),
          ...(normalizedUpdates.mergedGeometry !== undefined
            ? { mergedGeometry: normalizedUpdates.mergedGeometry }
            : {}),
          ...(normalizedUpdates.combinedPerimeterMeters !== undefined
            ? { combinedPerimeterMeters: normalizedUpdates.combinedPerimeterMeters }
            : {}),
          ...(normalizedUpdates.asIsScenario !== undefined
            ? { asIsScenario: normalizedUpdates.asIsScenario }
            : {}),
          ...(normalizedUpdates.proposedScenario !== undefined
            ? { proposedScenario: normalizedUpdates.proposedScenario }
            : {}),
          ...(normalizedUpdates.proposedOverrides !== undefined
            ? { proposedOverrides: normalizedUpdates.proposedOverrides }
            : {}),
          ...(normalizedUpdates.comparison !== undefined
            ? { comparison: normalizedUpdates.comparison }
            : {}),
          ...(normalizedUpdates.proformaInputs !== undefined
            ? { proformaInputs: normalizedUpdates.proformaInputs }
            : {}),
          ...(normalizedUpdates.proformaSummary !== undefined
            ? { proformaSummary: normalizedUpdates.proformaSummary }
            : {}),
          ...(normalizedUpdates.feasibilityReport !== undefined
            ? { feasibilityReport: normalizedUpdates.feasibilityReport }
            : {}),
          updatedAt: serverTimestamp(),
        });

        operations.push({
          type: 'set',
          reference: doc(db, 'site_assemblies', id, 'payload', 'detail'),
          data: detailUpdate,
          options: { merge: true },
        });
      }

      await commitBatchFn(db, operations);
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
      const operations: BatchWriteOperation[] = [
        { type: 'delete', reference: doc(db, 'site_assemblies', id, 'payload', 'detail') },
        { type: 'delete', reference: doc(db, 'site_assemblies', id) },
      ];
      await commitBatchFn(db, operations);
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
    loadAssemblyDetail,
    loadMoreAssemblies,
    createAssembly,
    updateAssembly,
    deleteAssembly,
  };
}
