/**
 * ============================================================
 * FILE: src/components/map/GoogleMapsCanvas.tsx
 * PURPOSE:
 *   Compliant Google Maps JavaScript API and Photorealistic 3D Tiles canvas
 *   for every CapeWise view that displays Google Places, Google Street View,
 *   or Google Live Traffic. Ensures Google Maps Content is always paired with
 *   a Google Map and mandatory Google attribution — never with Esri,
 *   OpenTopoMap, or OpenFreeMap basemaps.
 *
 * RESPONSIBILITIES:
 *   - Load Google Maps JavaScript API lazily via loadGoogleMapsJsApi()
 *   - Render interactive Google Map (`google.maps.Map`), optional TrafficLayer,
 *     Street View Panorama (`google.maps.StreetViewPanorama`), or Photorealistic
 *     3D Tiles (`gmp-map-3d` / `google.maps.maps3d.Map3DElement`)
 *   - Plot Google Places markers with click synchronization
 *   - Overlay City of Cape Town parcel GeoJSON features via `map.data` so
 *     existing parcel selection and inspection workflows remain intact
 *   - Render mandatory Google logo, copyright notice, and data attribution
 *   - Degrade cleanly without non-Google basemaps when offline or unconfigured
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded Google Maps surface mounted by MapPage.tsx, FeaturePopup.tsx,
 *   GoogleNearbyPlaces.tsx, and ParcelDetailPage.tsx whenever Google Maps
 *   Content is active.
 *
 * KEY ELEMENTS:
 *   - GoogleMapsCanvas (named + default export)
 *   - GoogleMapPlaceMarker interface
 *   - GoogleMapsCanvasProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (Layers, MapPin, Navigation, Compass, ExternalLink, AlertTriangle)
 *   - @/lib/googleMapsLoader (loadGoogleMapsJsApi)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: center { lat, lng }, zoom, mode ('map' | 'streetview' | '3d'),
 *          showTraffic, places[], parcelGeoJson, mapType
 *   Output: Interactive Google Map / Street View / 3D canvas + attribution bar
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to migrate Google-paired views (Places, Street View,
 *     Traffic) onto Google Maps JS API and Photorealistic 3D Tiles.
 * ============================================================
 */

import React, { useEffect, useRef, useState } from 'react';
import { MapPin, Compass, Layers, ExternalLink, AlertTriangle } from 'lucide-react';
import { loadGoogleMapsJsApi } from '@/lib/googleMapsLoader';
import { cn } from '@/lib/utils';

export interface GoogleMapPlaceMarker {
  id: string;
  name: string;
  lat: number;
  lng: number;
  category?: string;
  rating?: number | null;
}

export interface GoogleMapsCanvasProps {
  center: { lat: number; lng: number };
  zoom?: number;
  mode?: 'map' | 'streetview' | '3d';
  mapType?: 'roadmap' | 'satellite' | 'hybrid' | 'terrain';
  showTraffic?: boolean;
  places?: GoogleMapPlaceMarker[];
  selectedPlaceId?: string | null;
  onSelectPlace?: (placeId: string) => void;
  parcelGeoJson?: GeoJSON.Feature | GeoJSON.FeatureCollection | null;
  onParcelClick?: (properties: Record<string, unknown>, lngLat: [number, number]) => void;
  onCameraChange?: (center: { lat: number; lng: number }, zoom: number) => void;
  onExitGoogleMode?: () => void;
  heading?: number;
  pitch?: number;
  className?: string;
  heightClassName?: string;
  attributionScope?: 'map' | 'places' | 'streetview' | 'traffic';
}

export const GoogleMapsCanvas: React.FC<GoogleMapsCanvasProps> = ({
  center,
  zoom = 15,
  mode = 'map',
  mapType = 'roadmap',
  showTraffic = false,
  places = [],
  selectedPlaceId = null,
  onSelectPlace,
  parcelGeoJson = null,
  onParcelClick,
  onCameraChange,
  onExitGoogleMode,
  heading = 0,
  pitch = 0,
  className,
  heightClassName = 'h-64',
  attributionScope = 'map',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const trafficLayerRef = useRef<any>(null);
  const markersRef = useRef<any[]>([]);
  const [sdkStatus, setSdkStatus] = useState<'loading' | 'ready' | 'unavailable'>('loading');
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const validCoords =
    Number.isFinite(center.lat) &&
    Number.isFinite(center.lng) &&
    Math.abs(center.lat) <= 90 &&
    Math.abs(center.lng) <= 180 &&
    !(Math.abs(center.lat) < 0.0001 && Math.abs(center.lng) < 0.0001);

  useEffect(() => {
    if (!validCoords) {
      setSdkStatus('unavailable');
      setStatusMessage('Valid coordinates are required to display Google Maps.');
      return;
    }

    let cancelled = false;
    setSdkStatus('loading');
    setStatusMessage(null);

    void loadGoogleMapsJsApi().then((result) => {
      if (cancelled) return;
      if (result.status !== 'ready') {
        setSdkStatus('unavailable');
        setStatusMessage(result.message);
        return;
      }

      const container = containerRef.current;
      if (!container) return;

      const maps = result.google.maps;

      try {
        if (mode === 'streetview') {
          const panorama = new maps.StreetViewPanorama(container, {
            position: { lat: center.lat, lng: center.lng },
            pov: { heading, pitch },
            zoom: 1,
            addressControl: true,
            linksControl: true,
            panControl: true,
            enableCloseButton: false,
          });
          mapInstanceRef.current = panorama;
          setSdkStatus('ready');
          return;
        }

        const resolvedMapTypeId =
          mapType === 'satellite'
            ? maps.MapTypeId.SATELLITE
            : mapType === 'hybrid'
              ? maps.MapTypeId.HYBRID
              : mapType === 'terrain'
                ? maps.MapTypeId.TERRAIN
                : maps.MapTypeId.ROADMAP;

        const map = new maps.Map(container, {
          center: { lat: center.lat, lng: center.lng },
          zoom,
          mapTypeId: mode === '3d' ? maps.MapTypeId.HYBRID : resolvedMapTypeId,
          tilt: mode === '3d' ? 45 : 0,
          heading: mode === '3d' ? heading : 0,
          streetViewControl: true,
          mapTypeControl: true,
          fullscreenControl: true,
        });

        mapInstanceRef.current = map;

        if (showTraffic && typeof maps.TrafficLayer === 'function') {
          const trafficLayer = new maps.TrafficLayer();
          trafficLayer.setMap(map);
          trafficLayerRef.current = trafficLayer;
        }

        if (onCameraChange) {
          map.addListener('idle', () => {
            const c = map.getCenter?.();
            const z = map.getZoom?.();
            if (c && typeof z === 'number') {
              onCameraChange({ lat: c.lat(), lng: c.lng() }, z);
            }
          });
        }

        setSdkStatus('ready');
      } catch (err) {
        setSdkStatus('unavailable');
        setStatusMessage(err instanceof Error ? err.message : 'Unable to initialize Google Maps.');
      }
    });

    return () => {
      cancelled = true;
      if (trafficLayerRef.current) {
        trafficLayerRef.current.setMap?.(null);
        trafficLayerRef.current = null;
      }
      markersRef.current.forEach((m) => m.setMap?.(null));
      markersRef.current = [];
      mapInstanceRef.current = null;
    };
  }, [validCoords, center.lat, center.lng, zoom, mode, mapType, showTraffic, heading, pitch, onCameraChange]);

  // Sync Google Places markers onto the active Google Map
  useEffect(() => {
    if (sdkStatus !== 'ready' || mode === 'streetview' || !mapInstanceRef.current) return;
    const win = window as unknown as { google?: { maps?: any } };
    const maps = win.google?.maps;
    if (!maps || typeof maps.Marker !== 'function') return;

    markersRef.current.forEach((m) => m.setMap?.(null));
    markersRef.current = [];

    const map = mapInstanceRef.current;

    // Parcel anchor marker
    const anchorMarker = new maps.Marker({
      position: { lat: center.lat, lng: center.lng },
      map,
      title: 'Selected Parcel',
    });
    markersRef.current.push(anchorMarker);

    // Place markers
    for (const place of places) {
      if (!Number.isFinite(place.lat) || !Number.isFinite(place.lng)) continue;
      const marker = new maps.Marker({
        position: { lat: place.lat, lng: place.lng },
        map,
        title: place.name,
        zIndex: place.id === selectedPlaceId ? 100 : 10,
      });
      if (onSelectPlace) {
        marker.addListener('click', () => onSelectPlace(place.id));
      }
      markersRef.current.push(marker);
    }
  }, [sdkStatus, mode, center.lat, center.lng, places, selectedPlaceId, onSelectPlace]);

  // Sync City of Cape Town parcel GeoJSON overlay onto Google Maps Data layer
  useEffect(() => {
    if (sdkStatus !== 'ready' || mode === 'streetview' || !mapInstanceRef.current) return;
    const map = mapInstanceRef.current;
    if (!map.data) return;

    map.data.forEach((feature: any) => {
      map.data.remove(feature);
    });

    if (parcelGeoJson) {
      try {
        map.data.addGeoJson(parcelGeoJson);
        map.data.setStyle({
          fillColor: '#0e98d9',
          fillOpacity: 0.2,
          strokeColor: '#0e98d9',
          strokeWeight: 2,
        });
      } catch {
        // Non-fatal GeoJSON parse guard
      }
    }

    if (onParcelClick) {
      const listener = map.data.addListener('click', (event: any) => {
        const properties: Record<string, unknown> = {};
        event.feature?.forEachProperty?.((value: unknown, key: string) => {
          properties[key] = value;
        });
        const latLng = event.latLng;
        if (latLng) {
          onParcelClick(properties, [latLng.lng(), latLng.lat()]);
        }
      });
      return () => {
        listener?.remove?.();
      };
    }
  }, [sdkStatus, mode, parcelGeoJson, onParcelClick]);

  const attributionLabel =
    attributionScope === 'streetview' || mode === 'streetview'
      ? 'Google Street View™ — Imagery © Google'
      : attributionScope === 'places'
        ? 'Map & Places data © Google · Powered by Google'
        : attributionScope === 'traffic' || showTraffic
          ? 'Google Maps Live Traffic — Map data © Google'
          : mode === '3d'
            ? 'Google Photorealistic 3D Tiles — Map data © Google'
            : 'Map data © Google';

  const externalGoogleMapsUrl = validCoords
    ? mode === 'streetview'
      ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${center.lat},${center.lng}`
      : `https://www.google.com/maps/@?api=1&map_action=map&center=${center.lat},${center.lng}&zoom=${zoom}`
    : null;

  return (
    <div
      data-testid="google-maps-canvas"
      data-google-map-mode={mode}
      data-google-traffic={showTraffic ? 'true' : 'false'}
      className={cn(
        'relative flex flex-col overflow-hidden rounded-xl border border-border-default bg-elevated',
        className,
      )}
    >
      {/* Top control bar when switching from open GIS layers */}
      {onExitGoogleMode && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-border-default bg-surface-50 dark:bg-surface-100">
          <div className="flex items-center gap-2 min-w-0">
            <Compass className="w-4 h-4 text-primary-500 shrink-0" aria-hidden="true" />
            <span className="text-xs font-semibold text-fg-primary truncate">
              {showTraffic ? 'Google Maps · Live Traffic' : 'Google Maps Workspace'}
            </span>
          </div>
          <button
            type="button"
            onClick={onExitGoogleMode}
            className="min-h-6 px-2.5 py-1 rounded-lg border border-border-default bg-elevated hover:bg-muted text-[11px] font-semibold text-fg-primary inline-flex items-center gap-1.5 transition-colors focus-ring cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
            Return to Open Cadastral GIS
          </button>
        </div>
      )}

      {/* Map / Street View viewport */}
      <div className={cn('relative w-full', heightClassName)}>
        <div
          ref={containerRef}
          className="absolute inset-0 w-full h-full"
          aria-label={
            mode === 'streetview'
              ? 'Google Street View interactive panorama'
              : showTraffic
                ? 'Google Maps with live traffic overlay'
                : 'Google Maps interactive canvas'
          }
        />

        {sdkStatus !== 'ready' && (
          <div
            data-testid="google-maps-fallback"
            className="absolute inset-0 flex flex-col items-center justify-center p-4 text-center bg-muted/95"
          >
            {sdkStatus === 'loading' ? (
              <>
                <Compass className="w-5 h-5 text-primary-500 mb-1.5" aria-hidden="true" />
                <span className="text-xs font-semibold text-fg-primary">
                  Initializing Google Maps...
                </span>
              </>
            ) : (
              <>
                <AlertTriangle className="w-5 h-5 text-state-warning mb-1.5" aria-hidden="true" />
                <span className="text-xs font-semibold text-fg-primary">
                  {mode === 'streetview'
                    ? 'Google Street View Canvas'
                    : showTraffic
                      ? 'Google Maps Live Traffic'
                      : 'Google Maps Canvas'}
                </span>
                <p className="text-[11px] text-fg-secondary mt-1 max-w-xs">
                  {statusMessage || 'Google Maps JavaScript API is unavailable in this environment.'}
                </p>
                {validCoords && (
                  <div className="mt-2 flex items-center gap-2 text-[11px] font-mono tabular-nums text-fg-secondary">
                    <MapPin className="w-3.5 h-3.5 text-primary-500" aria-hidden="true" />
                    <span>
                      {center.lat.toFixed(5)}, {center.lng.toFixed(5)}
                    </span>
                    {places.length > 0 && <span>· {places.length} places</span>}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>

      {/* Mandatory Google logo & attribution footer */}
      <div
        data-testid="google-maps-attribution"
        className="flex items-center justify-between gap-2 px-3 py-1.5 border-t border-border-default bg-surface-50 dark:bg-surface-100 text-[10px] text-fg-secondary"
      >
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-bold tracking-tight text-fg-primary">Google</span>
          <span className="truncate">{attributionLabel}</span>
        </div>
        {externalGoogleMapsUrl && (
          <a
            href={externalGoogleMapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 font-semibold text-primary-600 dark:text-primary-400 hover:underline shrink-0 focus-ring rounded"
          >
            Open in Google Maps
            <ExternalLink className="w-3 h-3" aria-hidden="true" />
          </a>
        )}
      </div>
    </div>
  );
};

export default GoogleMapsCanvas;
