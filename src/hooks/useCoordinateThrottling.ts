/**
 * ============================================================
 * FILE: src/hooks/useCoordinateThrottling.ts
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
export function useCoordinateThrottling(lat: number, lng: number, threshold = 0.00001): Coordinates {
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
  }, [lat, lng, threshold]);

  return coords;
}
