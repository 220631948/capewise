/**
 * ============================================================
 * FILE: src/hooks/useSiteAssemblies.ts
 * PURPOSE:
 *   Tenant-scoped Firestore persistence hook for saved Site Assembly
 *   Studio scenarios (`site_assemblies` collection), storing versioned
 *   Rook-contiguity evaluation metadata and development proforma state.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant-scoped `site_assemblies` documents via useTenantFirestoreCollection
 *   - Serialize GeoJSON polygon coordinates to JSON strings for Firestore write compatibility
 *   - Hydrate serialized GeoJSON geometries on read back into SiteAssemblyProject
 *   - Provide optimistic saveAssemblyScenario and deleteAssemblyScenario mutations
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook backing SiteAssemblyStudio scenario persistence and
 *   side-by-side scenario comparison.
 *
 * KEY ELEMENTS:
 *   - serializeAssemblyForFirestore()
 *   - hydrateAssemblyFromFirestore()
 *   - useSiteAssemblies()
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, deleteDoc)
 *   - @/lib/safeFirestore (setDoc)
 *   - @/lib/firebase (db)
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/hooks/useTenantFirestoreCollection
 *   - @/types/siteAssembly
 *
 * DATA FLOW:
 *   Input:  SiteAssemblyProject draft + authenticated user tenant context
 *   Output: Persisted SiteAssemblyProject[] + save/delete/fetch actions
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for Site Assembly Studio scenario persistence & comparison.
 *
 * AI AGENT NOTES:
 *   - GeoJSON Polygon/MultiPolygon coordinates are nested arrays unsupported by
 *     Firestore; always serialize geometry fields to JSON strings before setDoc.
 *   - Never pass `{ key: undefined }` to Firestore payloads (no-undefined-firestore-payload).
 * ============================================================
 */

import { useMemo } from 'react';
import { doc, deleteDoc } from 'firebase/firestore';
import type { Feature, Polygon, MultiPolygon } from 'geojson';
import { setDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';
import type {
  AssembledParcel,
  AssemblyCluster,
  AssemblyEvaluationResult,
  SiteAssemblyProject,
} from '@/types/siteAssembly';

export type NewSiteAssemblyInput = Omit<
  SiteAssemblyProject,
  'id' | 'tenantId' | 'ownerUid' | 'createdByUid' | 'createdAt' | 'updatedAt'
>;

export interface UseSiteAssembliesOptions {
  projectId: string | null;
  enabled?: boolean;
}

function serializeGeometry(geom: Feature<Polygon | MultiPolygon> | null | undefined): string | null {
  if (!geom) return null;
  if (typeof geom === 'string') return geom;
  return JSON.stringify(geom);
}

function hydrateGeometry(raw: unknown): Feature<Polygon | MultiPolygon> | null {
  if (!raw) return null;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw) as Feature<Polygon | MultiPolygon>;
    } catch {
      return null;
    }
  }
  if (typeof raw === 'object') {
    return raw as Feature<Polygon | MultiPolygon>;
  }
  return null;
}

function serializeCluster(cluster: AssemblyCluster): Record<string, unknown> {
  return {
    ...cluster,
    geometry: serializeGeometry(cluster.geometry),
  };
}

function hydrateCluster(raw: unknown): AssemblyCluster | null {
  if (!raw || typeof raw !== 'object') return null;
  const cluster = raw as AssemblyCluster & { geometry: unknown };
  const hydratedGeom = hydrateGeometry(cluster.geometry);
  if (!hydratedGeom) return null;
  return {
    ...cluster,
    geometry: hydratedGeom,
  };
}

/**
 * Prepares a SiteAssemblyProject for Firestore write by serializing nested
 * GeoJSON coordinate arrays to JSON strings and stripping undefined keys.
 */
export function serializeAssemblyForFirestore(
  project: SiteAssemblyProject,
): Record<string, unknown> {
  const serializedParcels = project.parcels.map((parcel) => ({
    ...parcel,
    sg26: parcel.sg26 ?? null,
    geometry: serializeGeometry(parcel.geometry),
  }));

  const evalData = project.contiguityEvaluation
    ? {
        ...project.contiguityEvaluation,
        clusters: project.contiguityEvaluation.clusters.map(serializeCluster),
        primaryCluster: project.contiguityEvaluation.primaryCluster
          ? serializeCluster(project.contiguityEvaluation.primaryCluster)
          : null,
      }
    : null;

  return sanitizeForFirestore({
    ...project,
    parcels: serializedParcels,
    mergedGeometry: serializeGeometry(project.mergedGeometry),
    contiguityEvaluation: evalData,
    feasibilityReport: project.feasibilityReport ?? null,
  }) as Record<string, unknown>;
}

/**
 * Hydrates a Firestore document back into a typed SiteAssemblyProject with
 * parsed GeoJSON geometries.
 */
export function hydrateAssemblyFromFirestore(raw: SiteAssemblyProject): SiteAssemblyProject {
  const hydratedParcels: AssembledParcel[] = Array.isArray(raw.parcels)
    ? raw.parcels.map((parcel) => {
        const geom = hydrateGeometry((parcel as unknown as { geometry?: unknown }).geometry);
        return {
          ...parcel,
          geometry:
            geom ??
            ({
              type: 'Feature',
              properties: {},
              geometry: { type: 'Polygon', coordinates: [] },
            } as Feature<Polygon>),
        };
      })
    : [];

  let hydratedEval: AssemblyEvaluationResult | null = null;
  if (raw.contiguityEvaluation) {
    const clusters = Array.isArray(raw.contiguityEvaluation.clusters)
      ? raw.contiguityEvaluation.clusters
          .map((c) => hydrateCluster(c))
          .filter((c): c is AssemblyCluster => c !== null)
      : [];
    const primaryCluster = raw.contiguityEvaluation.primaryCluster
      ? hydrateCluster(raw.contiguityEvaluation.primaryCluster)
      : null;
    hydratedEval = {
      ...raw.contiguityEvaluation,
      clusters,
      primaryCluster,
    };
  }

  return {
    ...raw,
    parcels: hydratedParcels,
    mergedGeometry: hydrateGeometry((raw as unknown as { mergedGeometry?: unknown }).mergedGeometry),
    contiguityEvaluation: hydratedEval,
  };
}

export function useSiteAssemblies(options?: UseSiteAssembliesOptions) {
  const { user = null } = useOptionalAuth() ?? {};
  const enabled = options?.enabled ?? true;
  const projectId = options?.projectId ?? null;

  const {
    items: rawAssemblies,
    setItems: setRawAssemblies,
    isLoading,
    error,
    fetchItems: fetchAssemblies,
  } = useTenantFirestoreCollection<SiteAssemblyProject>({
    collectionName: 'site_assemblies',
    listenerPrefix: 'site-assemblies',
    errorFallback: 'Failed to load saved site assembly scenarios.',
    filters: projectId ? [{ field: 'projectId', value: projectId }] : [],
    enabled: Boolean(enabled && user),
  });

  const assemblies = useMemo(
    () => rawAssemblies.map(hydrateAssemblyFromFirestore),
    [rawAssemblies],
  );

  const saveAssemblyScenario = async (input: NewSiteAssemblyInput): Promise<SiteAssemblyProject> => {
    if (!user) {
      throw new Error('Sign in to save site assembly scenarios.');
    }
    const id = crypto.randomUUID();
    const nowIso = new Date().toISOString();
    const tenantId = user.tenantId || user.uid;

    const record: SiteAssemblyProject = {
      ...input,
      id,
      tenantId,
      ownerUid: user.uid,
      createdByUid: user.uid,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    setRawAssemblies((prev) => [record, ...prev]);

    try {
      const payload = serializeAssemblyForFirestore(record);
      await setDoc(doc(db, 'site_assemblies', id), payload);
      return record;
    } catch (err) {
      setRawAssemblies((prev) => prev.filter((item) => item.id !== id));
      throw err;
    }
  };

  const deleteAssemblyScenario = async (id: string): Promise<void> => {
    if (!user) {
      throw new Error('Sign in to delete saved scenarios.');
    }
    if (!id || !id.trim()) {
      throw new Error('Invalid assembly scenario ID.');
    }
    const prevSnapshot = rawAssemblies;
    setRawAssemblies((prev) => prev.filter((item) => item.id !== id));

    try {
      await deleteDoc(doc(db, 'site_assemblies', id));
    } catch (err) {
      setRawAssemblies(prevSnapshot);
      throw err;
    }
  };

  return {
    assemblies,
    isLoading,
    error,
    fetchAssemblies,
    saveAssemblyScenario,
    deleteAssemblyScenario,
    isAuthenticated: Boolean(user),
  };
}
