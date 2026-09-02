/**
 * ============================================================
 * FILE: src/components/property/DynamicStreetView.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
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

export function DynamicStreetView({ location, heading, pitch }: { location: {lat: number, lng: number}, heading?: number, pitch?: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const streetViewLib = useMapsLibrary('streetView');
  const [pano, setPano] = React.useState<google.maps.StreetViewPanorama | null>(null);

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
