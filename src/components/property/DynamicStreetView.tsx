/**
 * ============================================================
 * FILE: src/components/property/DynamicStreetView.tsx
 * PURPOSE:
 *   Placeholder for Google Street View panorama. Google Maps client-side
 *   integration has been removed in favor of MapLibre GL only. This component
 *   renders a placeholder until a MapLibre-compatible street view alternative
 *   is implemented.
 *
 * RESPONSIBILITIES:
 *   - Render a placeholder container for street view content
 *   - Expose DynamicStreetView passthrough alias
 *
 * ARCHITECTURE ROLE:
 *   Thin client boundary over street view content; replaced Google Maps
 *   Street View integration with MapLibre GL only map stack.
 *
 * KEY ELEMENTS:
 *   - DynamicStreetView component (props: location, heading, pitch)
 *   - GoogleStreetViewWrapper component (passthrough)
 *
 * DATA FLOW:
 *   Input:
 *     location ({lat, lng}), optional heading, pitch
 *   Output:
 *     Rendered placeholder container
 *
 * CHANGE NOTES:
 *   - Removed @vis.gl/react-google-maps dependency; replaced with placeholder
 *   - Google Street View integration removed as part of MapLibre-only map stack
 * ============================================================
 */
import React, { useRef } from 'react';

interface StreetViewPanoramaInstance {
  setPosition: (pos: { lat: number; lng: number }) => void;
  setPov: (pov: { heading: number; pitch: number }) => void;
}

export function DynamicStreetView({
  location,
  heading,
  pitch,
}: {
  location: { lat: number; lng: number };
  heading?: number;
  pitch?: number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  return (
    <div
      ref={containerRef}
      className="w-full h-full rounded-md bg-surface-200 dark:bg-surface-800 flex items-center justify-center text-surface-400 text-xs"
    >
      Street View not available
    </div>
  );
}

export function GoogleStreetViewWrapper(props: any) {
  return <DynamicStreetView {...props} />;
}
