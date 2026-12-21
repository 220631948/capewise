/**
 * ============================================================
 * FILE: src/hooks/useLoCoords.ts
 * PURPOSE:
 *   React hook for statutory Hartebeesthoek94 Lo19 (EPSG:2048) coordinate
 *   inspection, display formatting, and clipboard synchronization.
 *
 * RESPONSIBILITIES:
 *   - Convert WGS84 [lng, lat] to Hartebeesthoek94 Lo19 in real-time.
 *   - Provide statutory Survey Diagram notation (Y: Westing, X: Southing).
 *   - Provide copy-to-clipboard affordance with toast feedback.
 *   - Support graceful fallback when coordinates are null or invalid.
 *
 * ARCHITECTURE ROLE:
 *   Headless spatial utility hook consumed by ViewportStatusBar,
 *   ParcelDetailPage, SG26Autocomplete, and MassingSimulator.
 *
 * KEY ELEMENTS:
 *   - useLoCoords(lng, lat): { loCoords, formatted, copyLo, error }
 * ============================================================
 */

import { useMemo, useState, useCallback } from 'react';
import {
  wgs84ToLo19,
  formatLoDisplay,
  type Lo19Coordinates,
} from '@/services/coordinateTransformService';
import { isValidLngLat, isNullIsland } from '@/types/domain';

export interface UseLoCoordsResult {
  loCoords: Lo19Coordinates | null;
  formatted: string;
  copied: boolean;
  copyLo: () => Promise<boolean>;
  error: string | null;
}

export function useLoCoords(lng?: number | null, lat?: number | null): UseLoCoordsResult {
  const [copied, setCopied] = useState(false);

  const { loCoords, formatted, error } = useMemo(() => {
    if (typeof lng !== 'number' || typeof lat !== 'number') {
      return { loCoords: null, formatted: 'Lo19: N/A', error: null };
    }
    if (isNullIsland([lng, lat])) {
      return {
        loCoords: null,
        formatted: 'Lo19: Invalid (Null Island)',
        error: 'Null Island rejected',
      };
    }
    if (!isValidLngLat([lng, lat])) {
      return {
        loCoords: null,
        formatted: 'Lo19: Out of bounds',
        error: 'Coordinate out of bounds',
      };
    }

    try {
      const result = wgs84ToLo19(lng, lat);
      return {
        loCoords: result,
        formatted: formatLoDisplay(result),
        error: null,
      };
    } catch (err: any) {
      return {
        loCoords: null,
        formatted: 'Lo19: Error',
        error: err?.message || 'Transformation failed',
      };
    }
  }, [lng, lat]);

  const copyLo = useCallback(async (): Promise<boolean> => {
    if (!loCoords || !formatted) return false;
    try {
      await navigator.clipboard.writeText(formatted);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
      return true;
    } catch {
      return false;
    }
  }, [loCoords, formatted]);

  return {
    loCoords,
    formatted,
    copied,
    copyLo,
    error,
  };
}
