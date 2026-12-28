/**
 * ============================================================
 * FILE: src/components/map/CoreMapViewer.tsx
 * PURPOSE:
 *   MapLibre GL 2D/3D viewport used for MapPage 3D alternative view and
 *   Map3DPage. Provides map canvas with camera controls, GeoJSON layer
 *   support, and view state management.
 *
 * RESPONSIBILITIES:
 *   - Provide MapLibre GL map instance with view state management
 *   - Drive view state (center, zoom, pitch, bearing) and user navigation
 *   - Load dynamic GeoJSON into map layers with emerald/cyan styling
 *
 * ARCHITECTURE ROLE:
 *   3D-alternative host composed by MapCanvasZone (is3DMap) and Map3DPage;
 *   the MapLibre GL 2D canvas lives elsewhere.
 *
 * KEY ELEMENTS:
 *   - CoreMapViewer component (provider wrapper + key gate)
 *   - CoreMapViewerInner (map content; uses MapLibre GL map instance)
 *   - MapLibre GL map instance
 *   - View state model
 *   - Basemap source configuration
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Map, NavigationControl, useMap)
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
 *   - Migrated from @vis.gl/react-google-maps to react-map-gl/maplibre
 *   - Single shared instance; avoid re-initialization on re-render.
 *   - Layer ordering must keep raster basemaps under vector overlays.
 *   - 2026-12-27: Replaced native NavigationControl and default attribution
 *     chrome with semantic-token React HUD controls inside ViewportHudShell.
 *
 * AI AGENT NOTES:
 *   - Use the map context to access the instance rather than re-creating it.
 * ============================================================
 */
import React, { useEffect, useState } from 'react';
import Map from 'react-map-gl/maplibre';
import 'maplibre-gl/dist/maplibre-gl.css';
import { isWebGL2Available } from '@/utils/webgl';
import { ViewportHudShell, ViewportHudSlot } from '@/components/ui/ViewportHudShell';
import { MapAttributionHud, MapNavigationHud } from './MapHudControls';

const CORE_MAP_FALLBACK_ATTRIBUTIONS: readonly string[] = ['© CARTO', '© OpenStreetMap contributors'];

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
  return (
    <CoreMapViewerInner
      mapState={mapState}
      onMapStateChange={onMapStateChange}
      geoJsonData={geoJsonData}
    />
  );
}

function CoreMapViewerInner({ mapState, onMapStateChange, geoJsonData }: CoreMapViewerProps) {
  const [webglAvailable] = useState(() => isWebGL2Available());

  useEffect(() => {
    if (!mapState.center || !mapState.zoom) return;
  }, [mapState.center, mapState.zoom]);

  if (mapState.is3D && webglAvailable) {
    return (
      <Map
        attributionControl={false}
        initialViewState={{
          latitude: mapState.center.lat,
          longitude: mapState.center.lng,
          zoom: mapState.zoom,
          pitch: mapState.pitch || 45,
          bearing: mapState.bearing,
        }}
        style={{ width: '100%', height: '100%' }}
        mapStyle={
          mapState.mapType === 'SATELLITE'
            ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style.json'
            : 'https://basemaps.cartocdn.com/gl/positron-gl-style.json'
        }
        onLoad={({ target: map }) => {
          if (geoJsonData) {
            map.addSource('geoJsonData', {
              type: 'geojson',
              data: geoJsonData,
            });
            map.addLayer({
              id: 'geoJsonLayer',
              type: 'fill',
              source: 'geoJsonData',
              paint: {
                'fill-color': '#10b981',
                'fill-opacity': 0.3,
              },
            });
          }
        }}
      >
        <ViewportHudShell ariaLabel="3D map navigation and attribution HUD">
          <ViewportHudSlot zone="bottom-right">
            <MapNavigationHud showZoom showCompass />
            <MapAttributionHud
              compact
              fallbackAttributions={CORE_MAP_FALLBACK_ATTRIBUTIONS}
              styleVersion={mapState.mapType}
            />
          </ViewportHudSlot>
        </ViewportHudShell>
      </Map>
    );
  }

  return (
    <Map
      attributionControl={false}
      initialViewState={{
        latitude: mapState.center.lat,
        longitude: mapState.center.lng,
        zoom: mapState.zoom,
        pitch: mapState.pitch || 0,
        bearing: mapState.bearing,
      }}
      style={{ width: '100%', height: '100%' }}
      mapStyle={
        mapState.mapType === 'SATELLITE'
          ? 'https://basemaps.cartocdn.com/gl/dark-matter-gl-style.json'
          : 'https://basemaps.cartocdn.com/gl/positron-gl-style.json'
      }
      onLoad={({ target: map }) => {
        if (geoJsonData) {
          map.addSource('geoJsonData', {
            type: 'geojson',
            data: geoJsonData,
          });
          map.addLayer({
            id: 'geoJsonLayer',
            type: 'fill',
            source: 'geoJsonData',
            paint: {
              'fill-color': '#10b981',
              'fill-opacity': 0.3,
            },
          });
        }
      }}
    >
      <ViewportHudShell ariaLabel="Map navigation and attribution HUD">
        <ViewportHudSlot zone="bottom-right">
          <MapNavigationHud showZoom showCompass />
          <MapAttributionHud
            compact
            fallbackAttributions={CORE_MAP_FALLBACK_ATTRIBUTIONS}
            styleVersion={mapState.mapType}
          />
        </ViewportHudSlot>
      </ViewportHudShell>
    </Map>
  );
}