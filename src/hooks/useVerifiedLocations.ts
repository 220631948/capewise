/**
 * ============================================================
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's hooks layer, contributing to overall system architecture.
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
 * FILE: src/hooks/useVerifiedLocations.ts
 * PURPOSE:
 *   Loads analyst-verified coordinate overrides from the Firestore
 *   `verified_locations` collection into memory.
 *   Provides the dataset used to correct inaccurate source feature positions.
 *
 * RESPONSIBILITIES:
 *   - Fetch all verified location records on mount
 *   - Expose verifiedLocations plus a loading flag
 *
 * ARCHITECTURE ROLE:
 *   Read side of the verified-locations override pipeline (write side is
 *   useOSINTVerification), consumed by vector layer merging.
 *
 * KEY ELEMENTS:
 *   - VerifiedLocation interface
 *   - useVerifiedLocations()
 *   - returned { verifiedLocations, loading }
 *
 * DEPENDENCIES:
 *   - @/lib/safeFirestore (getDocs)
 *   - ../lib/firebase (db)
 *   - firebase/firestore (collection, query)
 *
 * DATA FLOW:
 *   Input:
 *     none (loads once)
 *   Output:
 *     verifiedLocations: VerifiedLocation[]
 *
 * CHANGE NOTES:
 *   - id convention: '<layerId>_<featureId>' (see useOSINTVerification)
 *   - Load failures are logged; the hook still resolves loading to false
 *
 * AI AGENT NOTES:
 *   - Coordinates are [longitude, latitude] WGS84 pairs.
 * ============================================================
 */
import { getDocs } from '@/lib/safeFirestore';
import { useState, useEffect } from 'react';
import { collection, query } from 'firebase/firestore';
import { db } from '../lib/firebase';

export interface VerifiedLocation {
  id: string; // The objectId or unique string of the point
  layerId: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  verifiedAt: any;
}

export function useVerifiedLocations() {
  const [verifiedLocations, setVerifiedLocations] = useState<VerifiedLocation[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    async function load() {
      try {
        const q = query(collection(db, 'verified_locations'));
        const snap = await getDocs(q);
        const data = snap.docs.map(doc => ({ id: doc.id, ...doc.data() } as VerifiedLocation));
        setVerifiedLocations(data);
      } catch (err) {
        console.error("Failed to load verified locations", err);
      } finally {
         setLoading(false);
      }
    }
    load();
  }, []);

  return { verifiedLocations, loading };
}
