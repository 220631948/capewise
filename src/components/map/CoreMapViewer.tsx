import React, { useEffect, useState } from 'react';
import { Map, Map3D, useMap } from '@vis.gl/react-google-maps';
import { isWebGL2Available } from '@/utils/webgl';

export interface CoreMapViewerProps {
  mapState: {
    center: { lat: number; lng: number };
    zoom: number;
    pitch: number;
    bearing: number;
    is3D?: boolean;
    mapType?: string;
  };
  onMapStateChange: (state: any) => void;
  geoJsonData?: any; // To accept dynamic GeoJSON layers
}

export function CoreMapViewer({ mapState, onMapStateChange, geoJsonData }: CoreMapViewerProps) {
  const map = useMap();
  const [webglAvailable] = useState(() => isWebGL2Available());

  useEffect(() => {
    if (map && geoJsonData) {
      // Clear previous
      map.data.forEach((feature) => map.data.remove(feature));
      // Load new
      try {
        map.data.addGeoJson(geoJsonData);
        map.data.setStyle({
          fillColor: '#10b981', // emerald-500
          strokeColor: '#0ea5e9', // cyan-500
          strokeWeight: 2,
          fillOpacity: 0.3
        });
      } catch (e) {
        console.error("Failed to add GeoJSON to Google Maps:", e);
      }
    }
  }, [map, geoJsonData]);

  if (mapState.is3D && webglAvailable) {
    return (
      <Map3D
        center={mapState.center}
        tilt={mapState.pitch || 45}
        heading={mapState.bearing}
        range={1000} // Approximate distance from camera
        mode="HYBRID"
        onCameraChanged={(e: any) => {
          onMapStateChange({
            ...mapState,
            center: { lat: e.detail.center.lat, lng: e.detail.center.lng },
            pitch: e.detail.tilt,
            bearing: e.detail.heading,
            zoom: mapState.zoom // Map3D uses range mostly, rough calc
          });
        }}
        defaultUIHidden={false}
      />
    );
  }

  return (
    <Map
      mapId="DEMO_MAP_ID"
      center={mapState.center}
      zoom={mapState.zoom}
      heading={mapState.bearing}
      tilt={mapState.pitch}
      disableDefaultUI={true}
      colorScheme="DARK"
      mapTypeId={mapState.mapType || 'roadmap'}
      onCameraChanged={(e: any) => {
        onMapStateChange({
          ...mapState,
          center: e.detail.center,
          zoom: e.detail.zoom,
          bearing: e.detail.heading,
          pitch: e.detail.tilt
        });
      }}
    />
  );
}
