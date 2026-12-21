/*
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE: Hook to fetch verified location corrections from Firestore (singleton cached for PERF-005)
 * LAST-VERIFIED: 2026-10-31
 * CHANGE NOTES:
 *   - 2026-10-31: Added module-level singleton cache to avoid N reads per layer (OPT-030)
 */

import { useEffect, useState } from 'react';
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

// Singleton cache to avoid multiple reads
let cachedLocations: VerifiedLocation[] | null = null;
let cachePromise: Promise<VerifiedLocation[]> | null = null;

async function fetchVerifiedLocations(): Promise<VerifiedLocation[]> {
  if (cachedLocations) return cachedLocations;
  if (cachePromise) return cachePromise;

  cachePromise = (async () => {
    try {
      const q = query(collection(db, 'verified_locations'));
      const snap = await getDocs(q);
      const data = snap.docs.map((doc) => ({ id: doc.id, ...doc.data() }) as VerifiedLocation);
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

export function useVerifiedLocations() {
  const [verifiedLocations, setVerifiedLocations] = useState<VerifiedLocation[]>(
    cachedLocations || []
  );
  const [loading, setLoading] = useState(cachedLocations ? false : true);

  useEffect(() => {
    if (cachedLocations) {
      setVerifiedLocations(cachedLocations);
      setLoading(false);
      return;
    }

    fetchVerifiedLocations().then((data) => {
      setVerifiedLocations(data);
      setLoading(false);
    });
  }, []);

  return { verifiedLocations, loading };
}
