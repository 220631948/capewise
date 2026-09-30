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
import { APIProvider, Map, Map3D, useMap } from '@vis.gl/react-google-maps';
import { AlertTriangle } from 'lucide-react';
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

const GOOGLE_MAPS_API_KEY = import.meta.env.VITE_GOOGLE_MAPS_PLATFORM_KEY || '';

function InnerCoreMapViewer({ mapState, onMapStateChange, geoJsonData, webglAvailable }: CoreMapViewerProps & { webglAvailable: boolean }) {
  const map = useMap();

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

export function CoreMapViewer({ mapState, onMapStateChange, geoJsonData }: CoreMapViewerProps) {
  const [webglAvailable] = useState(() => isWebGL2Available());

  if (!GOOGLE_MAPS_API_KEY) {
    return (
      <div className="absolute inset-0 flex items-center justify-center bg-surface-950/90 backdrop-blur-md p-6 z-20 text-white">
        <div className="text-center max-w-md bg-surface-900 border border-surface-800 p-8 rounded-2xl shadow-2xl">
          <div className="h-12 w-12 bg-amber-500/10 border border-amber-500/20 text-amber-500 rounded-full flex items-center justify-center mx-auto mb-4">
            <AlertTriangle className="h-5 w-5" />
          </div>
          <h3 className="text-sm font-bold text-white mb-2">Google Maps Platform Key Required</h3>
          <p className="text-[11px] text-surface-400 mb-6 leading-relaxed">
            Photorealistic Google 3D mode requires a configured <code className="text-amber-400 font-mono">VITE_GOOGLE_MAPS_PLATFORM_KEY</code>.
            Toggle 3D mode off in the Layer Panel or use MapLibre statutory 3D massing envelopes.
          </p>
          <button
            type="button"
            onClick={() => onMapStateChange({ ...mapState, is3D: false })}
            className="px-4 py-2 bg-primary-600 hover:bg-primary-500 text-white text-xs font-semibold rounded-xl transition-colors shadow-lg"
          >
            Return to Standard 2D/3D Map
          </button>
        </div>
      </div>
    );
  }

  return (
    <APIProvider apiKey={GOOGLE_MAPS_API_KEY}>
      <InnerCoreMapViewer
        mapState={mapState}
        onMapStateChange={onMapStateChange}
        geoJsonData={geoJsonData}
        webglAvailable={webglAvailable}
      />
    </APIProvider>
  );
}
