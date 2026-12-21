/**
 * ============================================================
 * FILE: src/hooks/useLayerSymbology.ts
 * PURPOSE:
 *   Per-user, per-layer symbology persistence for CapeWise GIS.
 *   Stores LayerSymbologyConfig JSON blobs in Firestore at
 *   `layerSymbology/{uid}/{layerId}`, lazy-loaded per layer when
 *   the SymbologyPanel opens. Offline-first: IndexedDB cache +
 *   localStorage fallback + sync queue for pending writes.
 *
 * RESPONSIBILITIES:
 *   - Load a single layer's symbology config from Firestore (lazy, per layer)
 *   - Save a layer's symbology config to Firestore
 *   - Cache locally in IndexedDB + localStorage for offline access
 *   - Queue offline writes for sync when connectivity returns
 *
 * ARCHITECTURE ROLE:
 *   Data hook consumed by LayerPanel's SymbologyPanel dialog and
 *   ActiveVectorLayer rendering. Mirrors the useLayerPreferences
 *   pattern (Firestore + IndexedDB + sync queue) but scoped per
 *   layer for lazy loading.
 *
 * KEY ELEMENTS:
 *   - useLayerSymbology(uid) hook
 *   - loadSymbology(layerId): Promise<LayerSymbologyConfig | null>
 *   - saveSymbology(layerId, config): Promise<void>
 *   - Firestore path: layerSymbology/{uid}/{layerId}
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, serverTimestamp)
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db, getDocWithRetry)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/utils/preferencesIndexedDB (sync queue helpers)
 *   - @/registry/mapLayerRegistry (type LayerSymbologyConfig via SymbologyPanel)
 *
 * DATA FLOW:
 *   Input:
 *     uid (from auth), layerId, LayerSymbologyConfig
 *   Output:
 *     Persisted config in Firestore + local cache
 * ============================================================
 */

import { useState, useCallback, useEffect } from 'react';
import { doc, serverTimestamp } from 'firebase/firestore';
import { setDoc } from '@/lib/safeFirestore';
import { db, getDocWithRetry } from '@/lib/firebase';
import { useAuth } from '@/contexts/AuthContext';
import { addToSyncQueue } from '@/utils/preferencesIndexedDB';
import type { LayerSymbologyConfig } from '@/components/map/SymbologyPanel';

const COLLECTION = 'layerSymbology';
const LOCALSTORAGE_PREFIX = 'capewise_symbology_';

export interface UseLayerSymbologyReturn {
  loadSymbology: (layerId: string) => Promise<LayerSymbologyConfig | null>;
  saveSymbology: (layerId: string, config: LayerSymbologyConfig) => Promise<void>;
  loading: boolean;
  error: string | null;
}

export function useLayerSymbology(uid?: string | null): UseLayerSymbologyReturn {
  const { user } = useAuth();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadSymbology = useCallback(
    async (layerId: string): Promise<LayerSymbologyConfig | null> => {
      if (!user || !uid) return null;
      const localStorageKey = `${LOCALSTORAGE_PREFIX}${uid}_${layerId}`;

      // Check localStorage cache first (fast offline read)
      try {
        const cached = localStorage.getItem(localStorageKey);
        if (cached) {
          return JSON.parse(cached) as LayerSymbologyConfig;
        }
      } catch {
        // ignore parse errors, fall through to Firestore
      }

      // Fetch from Firestore
      setLoading(true);
      setError(null);
      try {
        const ref = doc(db, COLLECTION, `${uid}_${layerId}`);
        const snap = await getDocWithRetry(ref);
        if (snap.exists()) {
          const data = snap.data() as LayerSymbologyConfig & {
            createdAt?: unknown;
            updatedAt?: unknown;
          };
          const { createdAt, updatedAt, ...config } = data;
          // Cache locally
          try {
            localStorage.setItem(localStorageKey, JSON.stringify(config));
          } catch {
            // ignore storage errors
          }
          return config;
        }
        return null;
      } catch (err) {
        const message = err instanceof Error ? err.message : 'Failed to load symbology';
        setError(message);
        console.warn(`[useLayerSymbology] load failed for layer ${layerId}:`, message);
        return null;
      } finally {
        setLoading(false);
      }
    },
    [user, uid]
  );

  const saveSymbology = useCallback(
    async (layerId: string, config: LayerSymbologyConfig): Promise<void> => {
      if (!user || !uid) throw new Error('Must be logged in to save symbology');
      const localStorageKey = `${LOCALSTORAGE_PREFIX}${uid}_${layerId}`;

      // Write to local cache immediately (optimistic)
      try {
        localStorage.setItem(localStorageKey, JSON.stringify(config));
      } catch {
        // ignore storage errors
      }

      setLoading(true);
      setError(null);
      try {
        const ref = doc(db, COLLECTION, `${uid}_${layerId}`);
        await setDoc(ref, {
          ...config,
          uid,
          layerId,
          updatedAt: serverTimestamp(),
        });
      } catch (dbErr) {
        // Offline: queue for later sync
        console.warn(
          `[useLayerSymbology] Firestore write failed for layer ${layerId}, queueing for sync:`,
          dbErr
        );
        await addToSyncQueue(uid, {
          type: 'symbology',
          layerId,
          config,
          updatedAt: new Date().toISOString(),
        });
        throw dbErr;
      } finally {
        setLoading(false);
      }
    },
    [user, uid]
  );

  // Clear error when uid changes
  useEffect(() => {
    setError(null);
  }, [uid]);

  return { loadSymbology, saveSymbology, loading, error };
}

export default useLayerSymbology;
