/**
 * ============================================================
 * FILE: src/hooks/useOSINTVerification.ts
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
 * FILE: src/hooks/useOSINTVerification.ts
 * PURPOSE:
 *   Persists analyst-verified coordinate corrections for OSINT-flagged features
 *   into Firestore `verified_locations`, and marks the originating feature as
 *   pending review when writable.
 *   Supplies the verification workflow for inaccurate source coordinates.
 *
 * RESPONSIBILITIES:
 *   - Write a verification record keyed by layerId_featureId
 *   - Best-effort update of the imported feature's verification_status
 *
 * ARCHITECTURE ROLE:
 *   Write side of the verified-locations override pipeline (read side is
 *   useVerifiedLocations).
 *
 * KEY ELEMENTS:
 *   - useOSINTVerification()
 *   - saveVerification(layerId, featureId, originalCoords, newCoords, reason)
 *
 * DEPENDENCIES:
 *   - firebase/firestore (doc, serverTimestamp)
 *   - @/lib/safeFirestore (setDoc, updateDoc)
 *   - ../lib/firebase (db), @/contexts/AuthContext (user)
 *
 * DATA FLOW:
 *   Input:
 *     layerId, featureId, original/new [lng,lat] coords, analyst reason
 *   Output:
 *     writes to verified_locations and (best-effort) importedGeoJsonLayers
 *
 * CHANGE NOTES:
 *   - Feature update is best-effort; read-only or external tilesets are ignored
 *   - Requires an authenticated user
 *
 * AI AGENT NOTES:
 *   - Coordinate arrays follow [longitude, latitude] WGS84 order.
 * ============================================================
 */
import { doc, serverTimestamp } from 'firebase/firestore';
import { setDoc, updateDoc } from '@/lib/safeFirestore';
import { db } from '../lib/firebase';
import { useAuth } from '@/contexts/AuthContext';

export function useOSINTVerification() {
  const { user } = useAuth();
  
  const saveVerification = async (
    layerId: string, 
    featureId: string, 
    originalCoords: [number, number], 
    newCoords: [number, number], 
    reason: string
  ) => {
    if (!user) throw new Error("Must be logged in");
    
    // Create verification record
    const docId = `${layerId}_${featureId}`;
    await setDoc(doc(db, 'verified_locations', docId), {
      layerId,
      originalCoords,
      newCoords,
      reason,
      verifiedBy: user.uid,
      verifiedAt: serverTimestamp()
    });

    // Attempt to update the imported feature's properties if it exists.
    // If it fails, that means we don't have write access or it's not an imported feature (e.g. vector tile).
    try {
      const featureRef = doc(db, 'importedGeoJsonLayers', layerId, 'features', featureId);
      await updateDoc(featureRef, {
        'properties.verification_status': 'pending_review',
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn("Could not update original feature verification_status. It might be read-only or an external tileset.", e);
    }
  };

  return { saveVerification };
}

