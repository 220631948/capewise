/**
 * ============================================================
 * FILE: src/contexts/useLayerPreferences.ts
 * PURPOSE:
 *   Offline-first hook for per-user map layer preferences (active
 *   views, opacities, map theme/base map/view state). Reads from
 *   IndexedDB and Firestore, falls back to localStorage, and queues
 *   offline updates for later sync when connectivity returns.
 *
 * RESPONSIBILITIES:
 *   - Load preferences from IndexedDB/Firestore/localStorage
 *   - Provide updatePreferences with local-first writes
 *   - Drain the offline sync queue on recovery
 *
 * ARCHITECTURE ROLE:
 *   Data hook consumed by map/layer contexts (e.g. EnvironmentalContext)
 *   to persist user map state.
 *
 * KEY ELEMENTS:
 *   - useLayerPreferences, LayerPreferences (exported interface)
 *   - updatePreferences, syncCachedPreferences
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, serverTimestamp)
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - @/lib/firebase (db, getDocWithRetry)
 *   - @/utils/preferencesIndexedDB (local + sync queue helpers)
 *
 * DATA FLOW:
 *   Input:
 *     none (derives from useAuth user)
 *   Output:
 *     { preferences, loading, error, updatePreferences }
 *
 * CHANGE NOTES:
 *   - Mirrors legacy layer_preferences collection when present.
 *   - Sync queue drains are single-flight and merge-batched (one updateDoc
 *     per drain, last-write-wins) to prevent write amplification loops.
 *     2026-10-08 (OPT-034/PERF-014): the single-flight flag was hoisted to
 *     module scope — at hook scope it was re-created `false` every render, so
 *     the documented guard had never actually applied.
 *   - Stabilized updatePreferences with useCallback and functional setPreferences updater to prevent React effect cascade loops.
 *   - 2026-09-09: Stabilized loadPreferences dependency on user?.uid to eliminate load and queue drain churn on user reference updates.
 *   - 2026-09-11: Bypass remote Firestore network writes during automated Lighthouse audits to eliminate Listen/channel hangs.
 *   - 2026-12-26: Allow `viewState` to be `null` so saving map defaults in ProfilePage clears the remembered viewport across Firestore, localStorage, and IndexedDB without Firestore sentinel values.
 *
 * AI AGENT NOTES:
 *   - Writes go to Firestore path userPreferences/{uid}.
 *   - Do NOT re-add syncCachedPreferences() after every successful
 *     updatePreferences() write: viewport ticks (~2s) would turn each write
 *     into a full queue drain and starve the main thread (P1 loop defect).
 * ============================================================
 */
import { useState, useEffect, useCallback } from 'react';
import { loadFirebaseModule, loadFirestore, loadSafeFirestore } from '@/lib/firebaseLazy';
import { useAuth } from '@/contexts/AuthContext';
import { 
  getLocalPreferences, 
  saveLocalPreferences, 
  addToSyncQueue, 
  getSyncQueue, 
  deleteFromSyncQueue 
} from '@/utils/preferencesIndexedDB';

export interface LayerPreferences {
  uid: string;
  defaultViews: string[]; // array of layer IDs or names
  opacities?: Record<string, number>;
  mapTheme?: string;
  baseMap?: string;
  viewState?: {
    latitude: number;
    longitude: number;
    zoom: number;
    pitch?: number;
    bearing?: number;
  } | null;
  createdAt?: any;
  updatedAt?: any;
}

// Single-flight guard: concurrent drains (viewport ticks, online events,
// multiple mounts) must not race on the same queue snapshot. Without this,
// every caller re-syncs the same items forever (P1 write-amplification loop).
// OPT-034 / PERF-014: this MUST stay at module scope. Declared inside the hook it
// was re-created `false` on every render, so the guard never applied to anyone.
// Safe to hoist only because syncCachedPreferences() resets it in a `finally`
// (early return and both catch paths included) — otherwise a thrown error would
// strand it `true` and silently disable offline preference syncing.
let syncInFlight = false;

export function useLayerPreferences(enabled = true) {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState<LayerPreferences | null>(null);
  const [loading, setLoading] = useState(enabled);
  const [error, setError] = useState<string | null>(null);

  async function syncCachedPreferences(uid: string) {
    if (!navigator.onLine || syncInFlight) return;
    syncInFlight = true;
    try {
      const queue = await getSyncQueue();
      const userItems = queue.filter(item => item.uid === uid);
      if (userItems.length === 0) return;

      const [{ db }, { doc, serverTimestamp }, { updateDoc }] = await Promise.all([
        loadFirebaseModule(),
        loadFirestore(),
        loadSafeFirestore(),
      ]);
      const prefRef = doc(db, 'userPreferences', uid);

      // Merge-batch: queued updates are partial patches to the same document,
      // so later entries supersede earlier ones per field (last-write-wins).
      // One updateDoc replaces N sequential writes and cannot interleave with
      // viewport ticks, eliminating the same-item-resyncs-forever defect.
      const mergedUpdates: Record<string, any> = {};
      for (const item of userItems) {
        Object.assign(mergedUpdates, item.updates);
      }
      mergedUpdates.updatedAt = serverTimestamp();

      try {
        await updateDoc(prefRef, mergedUpdates);
        // Delete only after the merged write is durably applied.
        await Promise.all(userItems.map(item => deleteFromSyncQueue(item.id)));
      } catch (err) {
        console.warn(`[Sync Queue] Sync failed for batch of ${userItems.length} item(s):`, err);
        // Stop draining: connection likely dropped; retry on next trigger.
      }
    } catch (queueErr) {
      console.warn("Error accessing IndexedDB synchronization queue:", queueErr);
    } finally {
      syncInFlight = false;
    }
  }

  useEffect(() => {
    if (!enabled) {
      setLoading(false);
      return;
    }
    let isMounted = true;
    
    async function loadPreferences() {
      if (!user) {
        if (isMounted) {
          setPreferences(null);
          setLoading(false);
        }
        return;
      }

      setLoading(true);
      setError(null);
      
      try {
        // Attempt IndexedDB first as a reliable offline-first cache
        const localPrefs = await getLocalPreferences<LayerPreferences>(user.uid);
        if (localPrefs && isMounted) {
          setPreferences(localPrefs);
        }

        const [{ db, getDocWithRetry }, { doc, serverTimestamp }, { setDoc }] = await Promise.all([
          loadFirebaseModule(),
          loadFirestore(),
          loadSafeFirestore(),
        ]);

        const prefRef = doc(db, 'userPreferences', user.uid);
        let snap;
        try {
          snap = await getDocWithRetry(prefRef);
        } catch (_dbErr: unknown) {
          if (!localPrefs) {
            const cached = localStorage.getItem('capewise_layer_prefs_' + user.uid);
            if (cached) {
              try {
                const cachedData = JSON.parse(cached);
                if (isMounted) {
                  setPreferences(cachedData);
                  await saveLocalPreferences(user.uid, cachedData);
                }
                setLoading(false);
                return;
              } catch (jsonErr) {
                console.error("Failed to parse cached preferences:", jsonErr);
              }
            }
            // Fallback to standard defaults if offline and no cache
            const defaultPrefs: LayerPreferences = {
              uid: user.uid,
              defaultViews: [],
              opacities: {}
            };
            if (isMounted) {
              setPreferences(defaultPrefs);
              await saveLocalPreferences(user.uid, defaultPrefs);
            }
          }
          if (isMounted) setLoading(false);
          return;
        }
        
        if (!snap.exists()) {
          // Check layer_preferences fallback
          const oldRef = doc(db, 'layer_preferences', user.uid);
          try {
            const oldSnap = await getDocWithRetry(oldRef);
            if (oldSnap.exists()) {
              await setDoc(prefRef, {
                ...oldSnap.data(),
                updatedAt: serverTimestamp()
              });
              snap = await getDocWithRetry(prefRef);
            }
          } catch (oldErr) {
            console.warn("Failed to check legacy layer_preferences collection:", oldErr);
          }
        }

        if (snap && snap.exists()) {
          const data = snap.data() as LayerPreferences;
          localStorage.setItem('capewise_layer_prefs_' + user.uid, JSON.stringify(data));
          await saveLocalPreferences(user.uid, data);
          if (isMounted) setPreferences(data);

          // Drain synchronization queue on background recovery
          syncCachedPreferences(user.uid).catch(console.error);
        } else {
          // Initialize if it doesn't exist
          const newPrefs: LayerPreferences = {
            uid: user.uid,
            defaultViews: [],
            opacities: {}
          };
          try {
            await setDoc(prefRef, {
              ...newPrefs,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
          } catch (writeErr) {
            console.warn("Failed to write initial preferences to Firestore (could be offline):", writeErr);
          }
          localStorage.setItem('capewise_layer_prefs_' + user.uid, JSON.stringify(newPrefs));
          await saveLocalPreferences(user.uid, newPrefs);
          if (isMounted) setPreferences(newPrefs);
        }
      } catch (err: any) {
        console.error("Error loading layer preferences:", err);
        const cached = localStorage.getItem('capewise_layer_prefs_' + user.uid);
        if (cached && isMounted) {
          try {
            setPreferences(JSON.parse(cached));
          } catch (jsonErr) {
            // Ignore
          }
        } else if (isMounted) {
          setError(err.message || "Failed to load layer preferences");
        }
      } finally {
        if (isMounted) setLoading(false);
      }
    }

    loadPreferences();

    const handleOnline = () => {
      if (user) {
        syncCachedPreferences(user.uid)
          .then(() => loadPreferences())
          .catch(err => console.warn("Failed syncing on network recovery:", err));
      }
    };

    window.addEventListener('online', handleOnline);

    return () => {
      isMounted = false;
      window.removeEventListener('online', handleOnline);
    };
  }, [user, enabled]);

  const updatePreferences = useCallback(async (updates: Partial<LayerPreferences>) => {
    if (!user) throw new Error("Must be logged in to update layer preferences");
    
    setPreferences(prev => {
      const updated = prev 
        ? { ...prev, ...updates } 
        : { uid: user.uid, defaultViews: [], opacities: {}, ...updates };
      
      // Save locally to IndexedDB & localStorage first
      try {
        localStorage.setItem('capewise_layer_prefs_' + user.uid, JSON.stringify(updated));
        saveLocalPreferences(user.uid, updated);
      } catch (storageErr) {
        console.warn("Failed caching local preferences:", storageErr);
      }
      return updated as LayerPreferences;
    });

    try {
      if (!navigator.onLine) {
        throw new Error("Local offline state detected");
      }
      const [{ db }, { doc, serverTimestamp }, { updateDoc }] = await Promise.all([
        loadFirebaseModule(),
        loadFirestore(),
        loadSafeFirestore(),
      ]);
      const prefRef = doc(db, 'userPreferences', user.uid);
      await updateDoc(prefRef, {
        ...updates,
        updatedAt: serverTimestamp()
      });
      // NOTE: intentionally no inline syncCachedPreferences() here. Draining
      // the offline queue after every viewport tick caused a P1 loop where
      // each successful write triggered another full drain attempt. The
      // queue is drained on load and on the window 'online' event instead.
    } catch (dbErr) {
      console.warn("[Firestore Offline Fallback] Failed to update preferences in Firestore, adding to sync queue:", dbErr);
      await addToSyncQueue(user.uid, updates);
    }
  }, [user]);

  return { preferences, loading, error, updatePreferences };
}
