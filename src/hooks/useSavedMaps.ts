/**
 * ============================================================
 * FILE: src/hooks/useSavedMaps.ts
 * PURPOSE:
 *   Manages saved map views persisted in the Firestore `saved_views` collection,
 *   scoped to the user's tenant and an optional project.
 *   Provides a real-time subscription plus create/update/delete operations.
 *
 * RESPONSIBILITIES:
 *   - Subscribe to tenant/project-scoped saved view queries
 *   - Create, update, and delete saved map views
 *   - Sanitize writes for Firestore compatibility
 *
 * ARCHITECTURE ROLE:
 *   Data-access hook for saved viewport snapshots, enabling quick map restores.
 *
 * KEY ELEMENTS:
 *   - ViewportState, SavedMap interfaces
 *   - useSavedMaps(projectId?)
 *   - createSavedMap / updateSavedMap / deleteSavedMap / fetchSavedMaps
 *
 * DEPENDENCIES:
 *   - firebase/firestore
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db), @/contexts/AuthContext
 *   - @/lib/firestoreUtils (sanitizeForFirestore)
 *   - @/hooks/useTenantFirestoreCollection
 *
 * DATA FLOW:
 *   Input:
 *     projectId?, authenticated user tenant context
 *   Output:
 *     savedMaps list + CRUD operations writing to the `saved_views` collection
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Hardened updateSavedMap to reject unauthenticated writes and strip undefined fields via sanitizeForFirestore.
 *   - Subscriptions use useTenantFirestoreCollection (backed by useSafeFirestoreListener)
 *   - Keeps non-optimistic CRUD handlers local to this hook
 *   - Removed post-mutation fetchSavedMaps() scans in favor of live listener sync
 *
 * AI AGENT NOTES:
 *   - SavedMap.viewport drives a MapLibre viewport restore on selection.
 * ============================================================
 */
import { doc, deleteDoc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { sanitizeForFirestore } from '@/lib/firestoreUtils';
import { useTenantFirestoreCollection } from '@/hooks/useTenantFirestoreCollection';

export interface ViewportState {
  longitude: number;
  latitude: number;
  zoom: number;
  pitch: number;
  bearing: number;
}

export interface SavedMap {
  id: string;
  ownerUid: string;
  tenantId?: string;
  projectId: string | null;
  title: string;
  description: string;
  viewport: ViewportState;
  visibleLayers: string[];
  activeFilters: any; // e.g. zoning filters
  selectedParcelId: string | null;
  compareTrayIds: string[];
  createdAt: any;
  updatedAt: any;
  // Provenance contract (P1): source, provider, retrieval timestamp, CRS,
  // confidence, and limitation.
  provenance?: {
    source?: string;
    provider?: string;
    retrievedAt?: string;
    crs?: string;
    confidence?: number;
    limitation?: string;
  };
}

export interface UseSavedMapsOptions {
  pageSize?: number;
  enabled?: boolean;
}

export function useSavedMaps(projectId?: string, options?: UseSavedMapsOptions) {
  const { user } = useAuth();
  const {
    items: savedMaps,
    setItems: setSavedMaps,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    fetchItems: fetchSavedMaps,
    loadMore,
  } = useTenantFirestoreCollection<SavedMap>({
    collectionName: 'saved_views',
    listenerPrefix: 'saved-views',
    errorFallback: 'Failed to load saved maps.',
    filters: [{ field: 'projectId', value: projectId }],
    pageSize: options?.pageSize,
    enabled: options?.enabled,
  });

  const createSavedMap = async (savedMap: Omit<SavedMap, 'id' | 'ownerUid' | 'createdAt' | 'updatedAt'>) => {
    if (!user) throw new Error("Must be logged in.");
    const id = crypto.randomUUID();
    const newSavedMap = {
      ...savedMap,
      id,
      ownerUid: user.uid,
      tenantId: user.tenantId || user.uid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    
    await setDoc(doc(db, 'saved_views', id), sanitizeForFirestore(newSavedMap));
    return id;
  };

  const updateSavedMap = async (id: string, updates: Partial<SavedMap>) => {
    if (!user) throw new Error('Must be logged in.');
    const definedUpdates = Object.fromEntries(
      Object.entries(updates).filter(([, value]) => value !== undefined),
    ) as Partial<SavedMap>;
    const payload = {
      ...sanitizeForFirestore(definedUpdates),
      updatedAt: serverTimestamp(),
    };
    await updateDoc(doc(db, 'saved_views', id), payload);
    setSavedMaps((prev) => prev.map((m) => (m.id === id ? { ...m, ...updates } : m)));
  };

  const deleteSavedMap = async (id: string) => {
    if (!user) return;
    await deleteDoc(doc(db, 'saved_views', id));
    setSavedMaps((prev) => prev.filter((m) => m.id !== id));
  };

  return {
    savedMaps,
    isLoading,
    isLoadingMore,
    hasMore,
    error,
    fetchSavedMaps,
    loadMore,
    createSavedMap,
    updateSavedMap,
    deleteSavedMap,
  };
}
