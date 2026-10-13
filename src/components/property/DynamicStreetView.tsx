/**
 * ============================================================
 * FILE: src/components/property/DynamicStreetView.tsx
 * PURPOSE:
 *   Embeds a Google Maps Street View panorama at a given location
 *   using the @vis.gl/react-google-maps streetView library. Creates
 *   the panorama once and updates its position/pov on prop changes.
 *
 * RESPONSIBILITIES:
 *   - Instantiate a StreetViewPanorama in a container div
 *   - Update position and heading/pitch when location props change
 *   - Expose GoogleStreetViewWrapper passthrough alias
 *
 * ARCHITECTURE ROLE:
 *   Thin integration layer between react-google-maps and the
 *   StreetView UI card; provides interactive panorama rendering.
 *
 * KEY ELEMENTS:
 *   - DynamicStreetView component (props: location, heading, pitch)
 *   - GoogleStreetViewWrapper component (passthrough)
 *
 * DEPENDENCIES:
 *   - @vis.gl/react-google-maps useMapsLibrary('streetView')
 *
 * DATA FLOW:
 *   Input:
 *     location ({lat, lng}), optional heading, pitch
 *   Output:
 *     Rendered StreetViewPanorama container
 *
 * CHANGE NOTES:
 *   - panorama created once; subsequent updates via setPosition/setPov
 * ============================================================
 */
import React, { useEffect, useRef } from 'react';
import { useMapsLibrary } from '@vis.gl/react-google-maps';

interface StreetViewPanoramaInstance {
  setPosition: (pos: { lat: number; lng: number }) => void;
  setPov: (pov: { heading: number; pitch: number }) => void;
}

export function DynamicStreetView({ location, heading, pitch }: { location: {lat: number, lng: number}, heading?: number, pitch?: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const streetViewLib = useMapsLibrary('streetView');
  const [pano, setPano] = React.useState<StreetViewPanoramaInstance | null>(null);

  useEffect(() => {
    if (!streetViewLib || !containerRef.current) return;
    
    if (!pano) {
      const newPano = new streetViewLib.StreetViewPanorama(containerRef.current, {
        position: location,
        pov: { heading: heading || 0, pitch: pitch || 0 },
        zoom: 1,
        disableDefaultUI: false, // Let user look around
        showRoadLabels: true,
      });
      setPano(newPano);
      
      return () => {
         // Cleanup if possible
      }
    } else {
      pano.setPosition(location);
      pano.setPov({ heading: heading || 0, pitch: pitch || 0 });
    }
  }, [streetViewLib, location, heading, pitch, pano]); // Removed containerRef from dep array

  return <div ref={containerRef} className="w-full h-full rounded-md" />;
}

export function GoogleStreetViewWrapper(props: any) {
  return (
    <DynamicStreetView {...props} />
  );
}
