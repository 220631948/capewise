/**
 * ============================================================
 * FILE: src/hooks/useOGCAutoDetection.ts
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
 * FILE: src/hooks/useOGCAutoDetection.ts
 * PURPOSE:
 *   Detects the OGC service type (WMS/WMTS/ArcGIS REST, etc.) for a given
 *   service URL using the detectOGCService utility.
 *   Exposes detection state and results to layer-add UI.
 *
 * RESPONSIBILITIES:
 *   - Run service detection for a URL
 *   - Track isDetecting / error / detectedService state
 *   - Provide a way to clear a previous detection
 *
 * ARCHITECTURE ROLE:
 *   Feeds auto-detected OGC layer config into the custom layer pipeline.
 *
 * KEY ELEMENTS:
 *   - useOGCAutoDetection()
 *   - detectService(url), clearDetection
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - ../utils/detectOGCService (detectOGCService, OGCServiceInfo)
 *
 * DATA FLOW:
 *   Input:
 *     service URL
 *   Output:
 *     OGCServiceInfo (or error string) describing the detected service
 *
 * CHANGE NOTES:
 *   - Unsupported/no-service URLs produce an explanatory error.
 *
 * AI AGENT NOTES:
 *   - Clear detection before starting a new probe to avoid stale results.
 * ============================================================
 */
import { useState, useCallback } from 'react';
import { detectOGCService, OGCServiceInfo } from '../utils/detectOGCService';

export function useOGCAutoDetection() {
  const [isDetecting, setIsDetecting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [detectedService, setDetectedService] = useState<OGCServiceInfo | null>(null);

  const detectService = useCallback(async (url: string) => {
    setIsDetecting(true);
    setError(null);
    setDetectedService(null);
    try {
      const info = await detectOGCService(url);
      if (info) {
        setDetectedService(info);
      } else {
        setError('No supported OGC service detected at this URL.');
      }
    } catch (err: any) {
      setError(err.message || 'Error occurred during service detection');
    } finally {
      setIsDetecting(false);
    }
  }, []);

  return { isDetecting, error, detectedService, detectService, clearDetection: () => setDetectedService(null) };
}
