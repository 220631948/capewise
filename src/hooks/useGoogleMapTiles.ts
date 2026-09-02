/**
 * ============================================================
 * FILE: src/hooks/useGoogleMapTiles.ts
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
 * FILE: src/hooks/useGoogleMapTiles.ts
 * PURPOSE:
 *   Fetches a Google Maps tile session token from the /api/maps/session proxy
 *   endpoint for a given map type, enabling tile-based map rendering.
 *   Handles cleanup via abort controller and ignores expected aborts.
 *
 * RESPONSIBILITIES:
 *   - Request a tile session for the requested map type
 *   - Store and return the session string
 *   - Abort in-flight requests on unmount / map-type change
 *
 * ARCHITECTURE ROLE:
 *   Supplies the session token used by the Google Maps raster tile source.
 *
 * KEY ELEMENTS:
 *   - GoogleMapType type ('satellite' | 'roadmap' | 'terrain' | 'hybrid')
 *   - useGoogleMapTiles(mapType?)
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect)
 *   - fetch to /api/maps/session (server proxy)
 *
 * DATA FLOW:
 *   Input:
 *     mapType (default 'satellite')
 *   Output:
 *     session string (or null if unavailable)
 *
 * CHANGE NOTES:
 *   - Non-JSON / non-2xx responses are warned and yield null.
 *   - Negative-cache: a failed session for a mapType is not re-requested
 *     for 5 minutes (prevents 404 spam when Map Tiles API is disabled or
 *     billing is inactive on the GCP project).
 *
 * AI AGENT NOTES:
 *   - Session token should be scoped to the map type and proxied server-side.
 *   - A 404 from /api/maps/session usually means the Map Tiles API is not
 *     enabled on the key's Google Cloud project (or billing is off); this
 *     is environment configuration, not a code defect. Consumers must
 *     handle session === null with a non-Google basemap fallback.
 * ============================================================
 */
import { useState, useEffect } from 'react';

export type GoogleMapType = 'satellite' | 'roadmap' | 'terrain' | 'hybrid';

// Module-level negative cache shared across hook instances so multiple
// consumers (or StrictMode double-mounts) do not re-spam a failing endpoint.
const FAILED_SESSION_TTL_MS = 5 * 60 * 1000;
const failedSessionCache = new Map<GoogleMapType, number>();

function isSessionBlocked(mapType: GoogleMapType): boolean {
  const failedAt = failedSessionCache.get(mapType);
  if (!failedAt) return false;
  if (Date.now() - failedAt > FAILED_SESSION_TTL_MS) {
    failedSessionCache.delete(mapType);
    return false;
  }
  return true;
}

export function useGoogleMapTiles(mapType: GoogleMapType = 'satellite') {
  const [session, setSession] = useState<string | null>(null);

  useEffect(() => {
    let isMounted = true;
    const controller = new AbortController();

    const fetchSession = async () => {
      if (isSessionBlocked(mapType)) {
        return; // Recently failed; rely on basemap fallback until TTL expires
      }
      try {
        const apiMapType = mapType;
        const res = await fetch('/api/maps/session', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ mapType: apiMapType }),
            signal: controller.signal
        });
        if (!res.ok) {
            console.warn(`Google Maps Tile Session API returned status: ${res.status}. ` +
              `If this persists, enable the Map Tiles API and billing for the key's Google Cloud project.`);
            failedSessionCache.set(mapType, Date.now());
            return;
        }
        const contentType = res.headers.get('content-type');
        if (contentType && contentType.includes('application/json')) {
            const data = await res.json();
            if (isMounted && data.session) {
                setSession(data.session);
            }
        } else {
            console.error("Expected JSON response for tile session but got:", await res.text());
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return; // Expected cleanup
        }
        if (isMounted) {
          console.error("Failed to fetch Google Maps Tile Session", err);
        }
      }
    };
    fetchSession();
    return () => {
      isMounted = false;
      controller.abort();
    };
  }, [mapType]);

  return session;
}
