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

export interface OSINTVerificationDeps {
  db: typeof db;
  doc: typeof doc;
  serverTimestamp: typeof serverTimestamp;
  setDoc: typeof setDoc;
  updateDoc: typeof updateDoc;
}

export function useOSINTVerification(deps?: Partial<OSINTVerificationDeps>) {
  const { user } = useAuth();
  const firestoreDb = deps?.db ?? db;
  const docFn = deps?.doc ?? doc;
  const serverTimestampFn = deps?.serverTimestamp ?? serverTimestamp;
  const setDocFn = deps?.setDoc ?? setDoc;
  const updateDocFn = deps?.updateDoc ?? updateDoc;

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
    await setDocFn(docFn(firestoreDb, 'verified_locations', docId), {
      layerId,
      originalCoords,
      newCoords,
      reason,
      verifiedBy: user.uid,
      verifiedAt: serverTimestampFn()
    });

    // Attempt to update the imported feature's properties if it exists.
    // If it fails, that means we don't have write access or it's not an imported feature (e.g. vector tile).
    try {
      const featureRef = docFn(firestoreDb, 'importedGeoJsonLayers', layerId, 'features', featureId);
      await updateDocFn(featureRef, {
        'properties.verification_status': 'pending_review',
        updatedAt: serverTimestampFn(),
      });
    } catch (e) {
      console.warn("Could not update original feature verification_status. It might be read-only or an external tileset.", e);
    }
  };

  return { saveVerification };
}

