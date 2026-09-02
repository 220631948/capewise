/**
 * ============================================================
 * FILE: src/hooks/useOfflineTileFallback.ts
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
 * FILE: src/hooks/useOfflineTileFallback.ts
 * PURPOSE:
 *   Provides offline resilience for map tiles by patching window.fetch to serve
 *   cached tile responses when offline or on network failure.
 *   Successfully fetched tiles are written to the tile cache for future use.
 *
 * RESPONSIBILITIES:
 *   - Detect tile/geospatial requests from request URLs
 *   - Serve cached tiles when offline
 *   - Cache successful tile responses (best-effort)
 *   - Track isOffline state from online/offline events
 *
 * ARCHITECTURE ROLE:
 *   Global fetch interceptor that wraps the tile data path with an IndexedDB
 *   cache layer.
 *
 * KEY ELEMENTS:
 *   - useOfflineTileFallback()
 *   - returned { isOffline }
 *
 * DEPENDENCIES:
 *   - react (useEffect, useState)
 *   - ../services/tileCacheService (getTile, putTile)
 *
 * DATA FLOW:
 *   Input:
 *     window fetch requests
 *   Output:
 *     cached Response or passthrough fetch results
 *
 * CHANGE NOTES:
 *   - Patches window.fetch once (module-level guard isFetchWrapped)
 *   - Tile detection heuristics: '/tile', '.pbf', '.mvt', 'MapServer', 'bbox='
 *   - Patching can fail inside sandboxed iframes and is handled gracefully
 *
 * AI AGENT NOTES:
 *   - The original fetch is restored only if this hook is remounted in a fresh
 *     module scope; global patch is intentional app-wide behavior.
 * ============================================================
 */
import { useEffect, useState } from 'react';
import { getTile, putTile } from '../services/tileCacheService';

let isFetchWrapped = false;

export function useOfflineTileFallback() {
  const [isOffline, setIsOffline] = useState(
    typeof navigator !== 'undefined' ? !navigator.onLine : false
  );

  useEffect(() => {
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    if (!isFetchWrapped) {
      isFetchWrapped = true;
      try {
        const originalFetch = window.fetch;

        const fallbackFetch = async (input: RequestInfo | URL, init?: RequestInit) => {
          const urlString = typeof input === 'string' ? input : 
                           (input instanceof URL ? input.toString() : 
                           (input as Request).url);

          // Detect if request is related to tiles or geospatial data
          const isTile = urlString.includes('/tile') || 
                         urlString.includes('.pbf') || 
                         urlString.includes('.mvt') ||
                         urlString.includes('MapServer') ||
                         urlString.includes('bbox=');

          if (!isTile) {
            return originalFetch(input, init);
          }

          try {
            if (!navigator.onLine) {
              const cachedData = await getTile(urlString);
              if (cachedData) {
                return new Response(cachedData, { status: 200 });
              }
            }

            const response = await originalFetch(input, init);

            if (response.ok) {
              const cloned = response.clone();
              cloned.arrayBuffer().then(buffer => {
                if (buffer.byteLength > 0) {
                  putTile(urlString, buffer).catch(() => {});
                }
              }).catch(() => {});
            }

            return response;
          } catch (error) {
            const cachedData = await getTile(urlString);
            if (cachedData) {
              return new Response(cachedData, { status: 200 });
            }
            throw error;
          }
        };

        Object.defineProperty(window, 'fetch', {
          value: fallbackFetch,
          writable: true,
          configurable: true
        });
      } catch (err) {
        console.warn("Could not patch window.fetch directly due to sandbox iframe security rules:", err);
      }
    }

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOffline };
}
