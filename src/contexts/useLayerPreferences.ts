/**
 * ============================================================
 * FILE: src/contexts/useLayerPreferences.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's contexts layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Writes go to Firestore path userPreferences/{uid}.
 *   - Do NOT re-add syncCachedPreferences() after every successful
 *     updatePreferences() write: viewport ticks (~2s) would turn each write
 *     into a full queue drain and starve the main thread (P1 loop defect).
 * ============================================================
 */
import { useState, useEffect } from 'react';
import { doc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db, getDocWithRetry } from '@/lib/firebase';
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
  };
  createdAt?: any;
  updatedAt?: any;
}

export function useLayerPreferences() {
  const { user } = useAuth();
  const [preferences, setPreferences] = useState<LayerPreferences | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Single-flight guard: concurrent drains (viewport ticks, online events,
  // multiple mounts) must not race on the same queue snapshot. Without this,
  // every caller re-syncs the same items forever (P1 write-amplification loop).
  let syncInFlight = false;

  async function syncCachedPreferences(uid: string) {
    if (!navigator.onLine || syncInFlight) return;
    syncInFlight = true;
    try {
      const queue = await getSyncQueue();
      const userItems = queue.filter(item => item.uid === uid);
      if (userItems.length === 0) return;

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
        const localPrefs = await getLocalPreferences(user.uid);
        if (localPrefs && isMounted) {
          setPreferences(localPrefs);
        }

        const prefRef = doc(db, 'userPreferences', user.uid);
        let snap;
        try {
          snap = await getDocWithRetry(prefRef);
        } catch (dbErr: any) {
          console.warn("[Firestore Offline Fallback] Failed to get preferences from Firestore:", dbErr);
          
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
  }, [user]);

  const updatePreferences = async (updates: Partial<LayerPreferences>) => {
    if (!user) throw new Error("Must be logged in to update layer preferences");
    
    const updated = preferences 
      ? { ...preferences, ...updates } 
      : { uid: user.uid, defaultViews: [], opacities: {}, ...updates };
    
    // Save locally to IndexedDB & localStorage first
    localStorage.setItem('capewise_layer_prefs_' + user.uid, JSON.stringify(updated));
    await saveLocalPreferences(user.uid, updated);
    setPreferences(updated as LayerPreferences);

    try {
      if (!navigator.onLine) {
        throw new Error("Local offline state detected");
      }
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
  };

  return { preferences, loading, error, updatePreferences };
}
