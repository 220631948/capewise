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

  return {
    isDetecting,
    error,
    detectedService,
    detectService,
    clearDetection: () => setDetectedService(null),
  };
}
