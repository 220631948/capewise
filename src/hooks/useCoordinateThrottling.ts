/**
 * ============================================================
 * FILE: src/hooks/useCoordinateThrottling.ts
 * PURPOSE:
 *   Throttles coordinate updates so downstream state only changes when the
 *   lat/lng movement exceeds a configurable threshold.
 *   Prevents excessive re-renders and storage writes during fine-grained
 *   cursor or device movement.
 *
 * RESPONSIBILITIES:
 *   - Compare incoming coordinates against the previous emitted pair
 *   - Only emit new coordinates when the delta meets the threshold
 *
 * ARCHITECTURE ROLE:
 *   Small reusable primitive used wherever high-frequency coordinate streams
 *   need to be stabilized.
 *
 * KEY ELEMENTS:
 *   - Coordinates interface
 *   - useCoordinateThrottling(lat, lng, threshold?)
 *
 * DEPENDENCIES:
 *   - react (useState, useEffect, useRef)
 *
 * DATA FLOW:
 *   Input:
 *     lat, lng (current), threshold (default 0.00001)
 *   Output:
 *     stabilized Coordinates object
 *
 * CHANGE NOTES:
 *   - Default threshold 0.00001 (~1m at the equator)
 *   - File also carries an inline JSDoc comment describing the hook itself.
 *
 * AI AGENT NOTES:
 *   - Initial render returns the input coordinates unchanged.
 * ============================================================
 */
import { useState, useEffect, useRef } from 'react';

export interface Coordinates {
  latitude: number;
  longitude: number;
}

/**
 * Custom hook to throttle coordinate changes.
 * Uses a useRef to store previous coordinate values and only updates
 * the output coords state if the difference exceeds the specified threshold.
 */
export function useCoordinateThrottling(
  lat: number,
  lng: number,
  threshold = 0.00001
): Coordinates {
  const [coords, setCoords] = useState<Coordinates>({ latitude: lat, longitude: lng });
  const prevCoordsRef = useRef<Coordinates>({ latitude: lat, longitude: lng });

  useEffect(() => {
    const latDiff = Math.abs(lat - prevCoordsRef.current.latitude);
    const lngDiff = Math.abs(lng - prevCoordsRef.current.longitude);

    if (latDiff >= threshold || lngDiff >= threshold) {
      const newCoords = { latitude: lat, longitude: lng };
      prevCoordsRef.current = newCoords;
      setCoords(newCoords);
    }
  }, [lat, lng, threshold]); // React hook deps, not GeoJSON

  return coords;
}
