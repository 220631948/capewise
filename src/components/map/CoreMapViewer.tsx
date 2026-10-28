/**
 * ============================================================
 * FILE: src/components/map/CoreMapViewer.tsx
 * PURPOSE:
 *   Google Maps (@vis.gl/react-google-maps) 2D/3D viewport used for the
 *   MapPage 3D alternative view and Map3DPage. Renders <Map> or <Map3D>
 *   inside an <APIProvider> (required by the library); shows a graceful
 *   fallback when VITE_GOOGLE_MAPS_PLATFORM_KEY is unset.
 *
 * RESPONSIBILITIES:
 *   - Provide the APIProvider + API-key gate for Google Maps surfaces
 *   - Drive view state (center, zoom, pitch, bearing) and user navigation
 *   - Load dynamic GeoJSON into map.data with emerald/cyan styling
 *
 * ARCHITECTURE ROLE:
 *   3D-alternative host composed by MapCanvasZone (is3DMap) and Map3DPage;
 *   the MapLibre 2D canvas lives elsewhere.
 *
 * KEY ELEMENTS:
 *   - CoreMapViewer component (provider wrapper + key gate)
 *   - CoreMapViewerInner (map content; uses useMap, must stay under provider)
 *   - MapLibre GL / react-map-gl map instance
 *   - View state model
 *   - Basemap source configuration
 *
 * DEPENDENCIES:
 *   - @vis.gl/react-google-maps (APIProvider, Map, Map3D, useMap)
 *   - VITE_GOOGLE_MAPS_PLATFORM_KEY (never commit a real key)
 *   - @/utils/webgl (isWebGL2Available)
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
 *   - 2026-10-04 (app-map QA F9): wrap content in <APIProvider> — Map3D
 *     outside a provider crashed the 3D toggle into the error boundary;
 *     render a graceful fallback when the platform key is unset.
 *   - 2026-10-26: Dropped dark:bg-surface-950 override on key-fallback screen to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Use the map context to access the instance rather than re-creating it.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import { APIProvider, Map, Map3D, useMap } from '@vis.gl/react-google-maps';
import { isWebGL2Available } from '@/utils/webgl';

const GOOGLE_MAPS_API_KEY =
  (import.meta.env?.VITE_GOOGLE_MAPS_PLATFORM_KEY as string | undefined) || '';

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
  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-surface-50 p-6">
        <p className="text-xs text-surface-500 dark:text-surface-400 text-center leading-relaxed">
          3D map unavailable — the Google Maps platform key is not configured.
        </p>
      </div>
    );
  }
  return (
    <APIProvider apiKey={GOOGLE_MAPS_API_KEY}>
      <CoreMapViewerInner
        mapState={mapState}
        onMapStateChange={onMapStateChange}
        geoJsonData={geoJsonData}
      />
    </APIProvider>
  );
}

function CoreMapViewerInner({ mapState, onMapStateChange, geoJsonData }: CoreMapViewerProps) {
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
        center={mapState.center ? { lat: mapState.center.lat, lng: mapState.center.lng, altitude: (mapState.center as any).altitude ?? 0 } : undefined}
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
