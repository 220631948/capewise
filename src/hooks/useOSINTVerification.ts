/**
 * ============================================================
 * FILE: src/hooks/useOSINTVerification.ts
 * PURPOSE:
 *   Persists analyst-verified coordinate corrections for OSINT-flagged features
 *   through the tenant-scoped server API (`POST /api/osint/verified-locations`),
 *   and invalidates the tenant verified-locations cache so map layers and
 *   exports reflect updates immediately without a page reload.
 *
 * RESPONSIBILITIES:
 *   - Send authenticated coordinate verification payloads to the server API
 *   - Invalidate the tenant's verified-locations cache on success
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
 *   - @/contexts/AuthContext (user, claims)
 *   - ./useVerifiedLocations (invalidateVerifiedLocationsCache, VerifiedLocation)
 *
 * DATA FLOW:
 *   Input:
 *     layerId, featureId, original/new [lng,lat] coords, analyst reason
 *   Output:
 *     POST /api/osint/verified-locations -> invalidates tenant cache
 *
 * AI AGENT NOTES:
 *   - Coordinate arrays follow [longitude, latitude] WGS84 order.
 * ============================================================
 */
import { useCallback } from 'react';
import { useAuth } from '@/contexts/AuthContext';
import {
  invalidateVerifiedLocationsCache,
  type VerifiedLocation,
} from './useVerifiedLocations';

export function useOSINTVerification() {
  const { user, claims } = useAuth();

  const saveVerification = useCallback(
    async (
      layerId: string,
      featureId: string,
      originalCoords: [number, number],
      newCoords: [number, number],
      reason: string,
    ): Promise<VerifiedLocation> => {
      if (!user) throw new Error('Must be logged in');

      const token = await user.getIdToken();
      const response = await fetch('/api/osint/verified-locations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          layerId,
          featureId,
          originalCoords,
          newCoords,
          reason,
        }),
      });

      if (!response.ok) {
        let message = `Failed to save verification (HTTP ${response.status})`;
        try {
          const payload = (await response.json()) as { error?: string };
          if (payload?.error) message = payload.error;
        } catch {
          // Ignore non-JSON error bodies
        }
        throw new Error(message);
      }

      const payload = (await response.json()) as { location: VerifiedLocation };
      const tenantKey =
        (typeof claims?.tenantId === 'string' && claims.tenantId.trim()) ||
        payload.location?.tenantId ||
        user.uid;
      invalidateVerifiedLocationsCache(tenantKey);

      return payload.location;
    },
    [user, claims],
  );

  return { saveVerification };
}
