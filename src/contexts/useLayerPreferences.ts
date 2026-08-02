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

  // Synchronize dynamic offline updates from sync queue
  async function syncCachedPreferences(uid: string) {
    if (!navigator.onLine) return;
    try {
      const queue = await getSyncQueue();
      const userItems = queue.filter(item => item.uid === uid);
      if (userItems.length === 0) return;

      console.log(`[Sync Queue] Found ${userItems.length} pending updates to sync for user ${uid}`);
      const prefRef = doc(db, 'userPreferences', uid);

      for (const item of userItems) {
        try {
          await updateDoc(prefRef, {
            ...item.updates,
            updatedAt: serverTimestamp()
          });
          await deleteFromSyncQueue(item.id);
          console.log(`[Sync Queue] Successfully synced preferences update ${item.id}`);
        } catch (err) {
          console.warn(`[Sync Queue] Sync failed for item ${item.id}:`, err);
          break; // Stop draining queue to avoid out-of-order execution if connection was dropped
        }
      }
    } catch (queueErr) {
      console.warn("Error accessing IndexedDB synchronization queue:", queueErr);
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
      // Drain remaining items
      await syncCachedPreferences(user.uid);
    } catch (dbErr) {
      console.warn("[Firestore Offline Fallback] Failed to update preferences in Firestore, adding to sync queue:", dbErr);
      await addToSyncQueue(user.uid, updates);
    }
  };

  return { preferences, loading, error, updatePreferences };
}
