/*
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE: Hook to fetch verified location corrections from Firestore (singleton cached for PERF-005)
 * LAST-VERIFIED: 2026-10-31
 * CHANGE NOTES:
 *   - 2026-10-31: Added module-level singleton cache to avoid N reads per layer (OPT-030)
 */

import { useEffect, useRef, useState } from 'react';
import { collection, getDocs, query } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface VerifiedLocation {
  id: string;
  erfNumber: string;
  layerId: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  verifiedAt: any;
}

export interface VerifiedLocationsDeps {
  db: typeof db;
  collection: typeof collection;
  query: typeof query;
  getDocs: typeof getDocs;
}

// Singleton cache to avoid multiple reads
let cachedLocations: VerifiedLocation[] | null = null;
let cachePromise: Promise<VerifiedLocation[]> | null = null;

export function resetVerifiedLocationsCache(): void {
  cachedLocations = null;
  cachePromise = null;
}

async function fetchVerifiedLocations(deps?: Partial<VerifiedLocationsDeps>): Promise<VerifiedLocation[]> {
  if (cachedLocations) return cachedLocations;
  if (cachePromise) return cachePromise;

  const firestoreDb = deps?.db ?? db;
  const collectionFn = deps?.collection ?? collection;
  const queryFn = deps?.query ?? query;
  const getDocsFn = deps?.getDocs ?? getDocs;

  cachePromise = (async () => {
    try {
      const q = queryFn(collectionFn(firestoreDb, 'verified_locations'));
      const snap = await getDocsFn(q);
      const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as VerifiedLocation));
      cachedLocations = data;
      return data;
    } catch (_err) {
      cachedLocations = [];
      return [];
    } finally {
      cachePromise = null;
    }
  })();

  return cachePromise;
}

export function useVerifiedLocations(deps?: Partial<VerifiedLocationsDeps>) {
  const depsRef = useRef(deps);
  depsRef.current = deps;
  const [verifiedLocations, setVerifiedLocations] = useState<VerifiedLocation[]>(cachedLocations || []);
  const [loading, setLoading] = useState(cachedLocations ? false : true);

  useEffect(() => {
    if (cachedLocations) {
      setVerifiedLocations(cachedLocations);
      setLoading(false);
      return;
    }

    fetchVerifiedLocations(depsRef.current).then(data => {
      setVerifiedLocations(data);
      setLoading(false);
    });
  }, []);

  return { verifiedLocations, loading };
}
