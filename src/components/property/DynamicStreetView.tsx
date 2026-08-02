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
