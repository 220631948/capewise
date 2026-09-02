/**
 * ============================================================
 * FILE: src/components/map/CoreMapViewer.tsx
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
 * FILE: src/components/map/CoreMapViewer.tsx
 * PURPOSE:
 *   Core interactive map viewport that hosts the MapLibre GL instance and
 *   coordinates basemap rendering, view state, and overlay composition for the
 *   whole application.
 *
 * RESPONSIBILITIES:
 *   - Initialize and own the MapLibre GL map instance
 *   - Drive view state (center, zoom, pitch, bearing) and user navigation
 *   - Mount basemap tiles and the global map chrome/overlays
 *
 * ARCHITECTURE ROLE:
 *   Central map host shared by the app shell; all map layers and tools compose
 *   onto this instance.
 *
 * KEY ELEMENTS:
 *   - CoreMapViewer component
 *   - MapLibre GL / react-map-gl map instance
 *   - View state model
 *   - Basemap source configuration
 *
 * DEPENDENCIES:
 *   - react-map-gl / maplibre-gl
 *   - @vis.gl/react-google-maps (google map overlays where used)
 *   - Map state store/context
 *
 * DATA FLOW:
 *   Input:
 *     Initial view state, base style, child overlay layers.
 *   Output:
 *     Map instance events (move, click, load) to the rest of the app.
 *
 * CHANGE NOTES:
 *   - Single shared instance; avoid re-initialization on re-render.
 *   - Layer ordering must keep raster basemaps under vector overlays.
 *
 * AI AGENT NOTES:
 *   - Use the map context to access the instance rather than re-creating it.
 * ============================================================
 */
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
