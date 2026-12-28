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
 *   - Write a tenant-scoped verification record keyed by `${tenantId}_${layerId}_${featureId}`
 *   - Best-effort update of the imported feature's verification_status in `imported_geojson`
 *
 * ARCHITECTURE ROLE:
 *   Write side of the verified-locations override pipeline (read side is
 *   useVerifiedLocations).
 *
 * KEY ELEMENTS:
 *   - buildVerifiedLocationDocId(tenantId, layerId, featureId)
 *   - buildVerifiedLocationPayload(...)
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
 *     writes to verified_locations and (best-effort) imported_geojson/{layerId}/features/{featureId}
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Scoped document keys and payloads by tenantId + featureId,
 *     and fixed best-effort feature status target from importedGeoJsonLayers
 *     to imported_geojson.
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

export const IMPORTED_GEOJSON_COLLECTION = 'imported_geojson';

export function buildVerifiedLocationDocId(
  tenantId: string,
  layerId: string,
  featureId: string
): string {
  return `${tenantId}_${layerId}_${featureId}`;
}

export function buildVerifiedLocationPayload(params: {
  tenantId: string;
  layerId: string;
  featureId: string;
  originalCoords: [number, number];
  newCoords: [number, number];
  reason: string;
  verifiedBy: string;
  verifiedAt: unknown;
}) {
  return {
    tenantId: params.tenantId,
    layerId: params.layerId,
    featureId: params.featureId,
    originalCoords: params.originalCoords,
    newCoords: params.newCoords,
    reason: params.reason,
    verifiedBy: params.verifiedBy,
    verifiedAt: params.verifiedAt,
  };
}

export function useOSINTVerification() {
  const { user } = useAuth();

  const saveVerification = async (
    layerId: string,
    featureId: string,
    originalCoords: [number, number],
    newCoords: [number, number],
    reason: string
  ) => {
    if (!user) throw new Error('Must be logged in');
    const tenantId = user.tenantId || user.uid;

    // Create tenant-scoped verification record
    const docId = buildVerifiedLocationDocId(tenantId, layerId, featureId);
    await setDoc(
      doc(db, 'verified_locations', docId),
      buildVerifiedLocationPayload({
        tenantId,
        layerId,
        featureId,
        originalCoords,
        newCoords,
        reason,
        verifiedBy: user.uid,
        verifiedAt: serverTimestamp(),
      })
    );

    // Attempt to update the imported feature's properties if it exists.
    // If it fails, that means we don't have write access or it's not an imported feature (e.g. vector tile).
    try {
      const featureRef = doc(db, IMPORTED_GEOJSON_COLLECTION, layerId, 'features', featureId);
      await updateDoc(featureRef, {
        'properties.verification_status': 'pending_review',
        updatedAt: serverTimestamp(),
      });
    } catch (e) {
      console.warn('Could not update original feature verification_status. It might be read-only or an external tileset.', e);
    }
  };

  return { saveVerification };
}

