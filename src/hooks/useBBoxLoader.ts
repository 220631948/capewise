/**
 * ============================================================
 * FILE: src/hooks/useBBoxLoader.ts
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
 * FILE: src/hooks/useBBoxLoader.ts
 * PURPOSE:
 *   Regenerates a bounding-box-templated data URL whenever the MapLibre map
 *   viewport changes, so vector/raster sources can be fetched per viewport.
 *   Debounces on moveend, aborts stale in-flight requests, and avoids
 *   redundant updates when the bbox has not changed.
 *
 * RESPONSIBILITIES:
 *   - Read the current viewport bbox from the map
 *   - Substitute {minLng}/{minLat}/{maxLng}/{maxLat} placeholders or append ?bbox=
 *   - Abort previous requests and debounce updates by 500ms
 *
 * ARCHITECTURE ROLE:
 *   Shared URL-building hook feeding viewport-scoped data fetchers.
 *
 * KEY ELEMENTS:
 *   - useBBoxLoader(baseUrl)
 *   - returned { url, abortController }
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (useMap, MapRef)
 *   - ../utils/getViewportBBox
 *
 * DATA FLOW:
 *   Input:
 *     baseUrl with optional bbox placeholders
 *   Output:
 *     updated url string carrying the current viewport bbox
 *
 * CHANGE NOTES:
 *   - Empty bbox results are ignored (updateUrl returns early)
 *   - Cleanup aborts in-flight requests and removes moveend listener
 *
 * AI AGENT NOTES:
 *   - Dependents consume the returned url to trigger their own data loads.
 * ============================================================
 */
import { useState, useEffect, useRef, useCallback } from 'react';
import { useMap, MapRef } from 'react-map-gl/maplibre';
import { getViewportBBox } from '../utils/getViewportBBox';

export function useBBoxLoader(baseUrl: string) {
  const mapContext = useMap();
  const map = mapContext.current || Object.values(mapContext)[0];
  const [url, setUrl] = useState<string>(baseUrl);
  
  const timeoutRef = useRef<NodeJS.Timeout | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const prevBBoxKey = useRef<string>('');

  const updateUrl = useCallback(() => {
    if (!map) return;
    const bbox = getViewportBBox(map as MapRef);
    if (!bbox) return;

    const [minLng, minLat, maxLng, maxLat] = bbox;
    const bboxParam = `${minLng},${minLat},${maxLng},${maxLat}`;
    
    if (prevBBoxKey.current === bboxParam) return;
    prevBBoxKey.current = bboxParam;

    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    abortControllerRef.current = new AbortController();

    let newUrl = baseUrl;
    if (newUrl.includes('{minLng}')) {
      newUrl = newUrl
        .replace(/\{minLng\}/g, minLng.toString())
        .replace(/\{minLat\}/g, minLat.toString())
        .replace(/\{maxLng\}/g, maxLng.toString())
        .replace(/\{maxLat\}/g, maxLat.toString());
    } else {
      const separator = newUrl.includes('?') ? '&' : '?';
      newUrl = `${newUrl}${separator}bbox=${bboxParam}`;
    }

    setUrl(newUrl);
  }, [map, baseUrl]);

  useEffect(() => {
    if (!map) return;
    const maplibreMap = map.getMap();

    // Initial config
    updateUrl();

    const onMoveEnd = () => {
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      timeoutRef.current = setTimeout(() => {
        updateUrl();
      }, 500);
    };

    maplibreMap.on('moveend', onMoveEnd);
    
    return () => {
      maplibreMap.off('moveend', onMoveEnd);
      if (timeoutRef.current) clearTimeout(timeoutRef.current);
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, [map, updateUrl]);

  return { url, abortController: abortControllerRef.current };
}
