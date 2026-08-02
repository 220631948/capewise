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
