/**
 * ============================================================
 * FILE: src/components/dealRooms/DealRoomMap.tsx
 * PURPOSE:
 *   Interactive read-only spatial map for tokenized external client deal
 *   rooms (/share/room/:token). Renders saved camera bounds, parcel
 *   markers, and included GeoJSON drawings in EPSG:4326 [lng, lat] with
 *   layer toggles and an accessible non-WebGL fallback.
 *
 * RESPONSIBILITIES:
 *   - Validate camera center and parcel coordinates in EPSG:4326 (reject [0, 0])
 *   - Lazy-load MapLibre GL JS and render read-only basemap, parcel pins,
 *     and GeoJSON drawing layers (Point, LineString, Polygon, MultiPolygon)
 *   - Allow external viewers to toggle Parcels and Drawings layers, click
 *     parcels to inspect details, and jump directly to scoped parcel Q&A
 *   - Fall back cleanly to an interactive coordinate & parcel spatial panel
 *     when WebGL is unavailable
 *
 * ARCHITECTURE ROLE:
 *   Read-only spatial viewer embedded inside src/pages/SharedDealRoomPage.tsx.
 *
 * KEY ELEMENTS:
 *   - DealRoomMap
 *   - DealRoomMapProps
 *
 * DEPENDENCIES:
 *   - react
 *   - maplibre-gl (dynamically imported so non-WebGL environments never crash)
 *   - lucide-react
 *   - @/types/dealRoom
 *   - @/utils/formatters (formatZar)
 * ============================================================
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Compass,
  Layers,
  MapPin,
  MessageSquare,
  RotateCcw,
  Shapes,
} from 'lucide-react';
import type {
  DealRoomCameraBounds,
  DealRoomDrawingSnapshot,
  DealRoomParcelSnapshot,
} from '@/types/dealRoom';
import { formatZar } from '@/utils/formatters';
import { cn } from '@/lib/utils';

export interface DealRoomMapProps {
  camera: DealRoomCameraBounds;
  parcels: DealRoomParcelSnapshot[];
  drawings: DealRoomDrawingSnapshot[];
  selectedParcelId: string | null;
  onSelectParcel: (parcelId: string) => void;
  onAskAboutParcel?: (parcel: DealRoomParcelSnapshot) => void;
  accentColor?: string;
}

const DEFAULT_CENTER: [number, number] = [18.4241, -33.9249];

function isValidLngLat(coords: unknown): coords is [number, number] {
  if (!Array.isArray(coords) || coords.length !== 2) return false;
  const lng = Number(coords[0]);
  const lat = Number(coords[1]);
  if (!Number.isFinite(lng) || !Number.isFinite(lat)) return false;
  if (lng === 0 && lat === 0) return false;
  return lng >= -180 && lng <= 180 && lat >= -90 && lat <= 90;
}

export const DealRoomMap: React.FC<DealRoomMapProps> = ({
  camera,
  parcels,
  drawings,
  selectedParcelId,
  onSelectParcel,
  onAskAboutParcel,
  accentColor,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapInstanceRef = useRef<any>(null);
  const [mapReady, setMapReady] = useState(false);
  const [mapUnavailable, setMapUnavailable] = useState(false);
  const [showParcels, setShowParcels] = useState(
    !camera.activeLayers || camera.activeLayers.includes('parcels'),
  );
  const [showDrawings, setShowDrawings] = useState(
    !camera.activeLayers || camera.activeLayers.includes('drawings'),
  );

  const safeCenter = useMemo<[number, number]>(() => {
    if (isValidLngLat(camera.center)) return camera.center;
    const firstParcel = parcels.find((p) => isValidLngLat(p.coordinates));
    return firstParcel?.coordinates ?? DEFAULT_CENTER;
  }, [camera.center, parcels]);

  const safeZoom = useMemo(() => {
    const z = Number(camera.zoom);
    return Number.isFinite(z) && z >= 5 && z <= 20 ? z : 13;
  }, [camera.zoom]);

  const mappableParcels = useMemo(
    () => parcels.filter((p) => isValidLngLat(p.coordinates)),
    [parcels],
  );

  const selectedParcel = useMemo(
    () => parcels.find((p) => p.parcelId === selectedParcelId) ?? parcels[0] ?? null,
    [parcels, selectedParcelId],
  );

  const parcelFeatureCollection = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: mappableParcels.map((parcel) => ({
        type: 'Feature' as const,
        id: parcel.parcelId,
        geometry: {
          type: 'Point' as const,
          coordinates: parcel.coordinates as [number, number],
        },
        properties: {
          parcelId: parcel.parcelId,
          title: parcel.title,
          erfNumber: parcel.erfNumber,
          isSelected: parcel.parcelId === (selectedParcel?.parcelId ?? ''),
        },
      })),
    }),
    [mappableParcels, selectedParcel?.parcelId],
  );

  const drawingFeatureCollection = useMemo(
    () => ({
      type: 'FeatureCollection' as const,
      features: drawings.map((drawing) => ({
        type: 'Feature' as const,
        id: drawing.id,
        geometry: drawing.geometry,
        properties: {
          id: drawing.id,
          title: drawing.title,
          strokeColor: drawing.style?.strokeColor || accentColor || '#0e98d9',
          fillColor: drawing.style?.fillColor || accentColor || '#0e98d9',
          fillOpacity: drawing.style?.fillOpacity ?? 0.2,
        },
      })),
    }),
    [drawings, accentColor],
  );

  useEffect(() => {
    if (typeof window === 'undefined' || !mapContainerRef.current) return;
    let cancelled = false;
    let localMap: any = null;

    const initMap = async () => {
      try {
        const maplibreModule = await import('maplibre-gl');
        await import('maplibre-gl/dist/maplibre-gl.css');
        if (cancelled || !mapContainerRef.current) return;

        const maplibregl = (maplibreModule as any).default ?? maplibreModule;
        localMap = new maplibregl.Map({
          container: mapContainerRef.current,
          style: {
            version: 8,
            sources: {
              'osm-tiles': {
                type: 'raster',
                tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
                tileSize: 256,
                attribution: '&copy; OpenStreetMap contributors',
              },
            },
            layers: [
              {
                id: 'osm-basemap',
                type: 'raster',
                source: 'osm-tiles',
              },
            ],
          },
          center: safeCenter,
          zoom: safeZoom,
          attributionControl: false,
        });

        localMap.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');

        localMap.on('load', () => {
          if (cancelled) return;
          localMap.addSource('deal-room-drawings', {
            type: 'geojson',
            data: drawingFeatureCollection,
          });
          localMap.addLayer({
            id: 'deal-room-drawings-fill',
            type: 'fill',
            source: 'deal-room-drawings',
            filter: ['in', ['geometry-type'], ['literal', ['Polygon', 'MultiPolygon']]],
            paint: {
              'fill-color': ['coalesce', ['get', 'fillColor'], '#0e98d9'],
              'fill-opacity': ['coalesce', ['get', 'fillOpacity'], 0.2],
            },
          });
          localMap.addLayer({
            id: 'deal-room-drawings-line',
            type: 'line',
            source: 'deal-room-drawings',
            paint: {
              'line-color': ['coalesce', ['get', 'strokeColor'], '#0e98d9'],
              'line-width': 2.5,
            },
          });

          localMap.addSource('deal-room-parcels', {
            type: 'geojson',
            data: parcelFeatureCollection,
          });
          localMap.addLayer({
            id: 'deal-room-parcels-circle',
            type: 'circle',
            source: 'deal-room-parcels',
            paint: {
              'circle-radius': ['case', ['get', 'isSelected'], 10, 7],
              'circle-color': accentColor || '#0e98d9',
              'circle-stroke-width': 2,
              'circle-stroke-color': '#f8fafc',
            },
          });

          localMap.on('click', 'deal-room-parcels-circle', (event: any) => {
            const feature = event?.features?.[0];
            const pid = feature?.properties?.parcelId;
            if (typeof pid === 'string' && pid) {
              onSelectParcel(pid);
            }
          });

          localMap.on('mouseenter', 'deal-room-parcels-circle', () => {
            localMap.getCanvas().style.cursor = 'pointer';
          });
          localMap.on('mouseleave', 'deal-room-parcels-circle', () => {
            localMap.getCanvas().style.cursor = '';
          });

          mapInstanceRef.current = localMap;
          setMapReady(true);
        });

        localMap.on('error', () => {
          // Tile or WebGL errors are non-fatal; interactive parcel list remains usable
        });
      } catch {
        if (!cancelled) {
          setMapUnavailable(true);
        }
      }
    };

    void initMap();

    return () => {
      cancelled = true;
      if (localMap && typeof localMap.remove === 'function') {
        try {
          localMap.remove();
        } catch {
          // Ignore teardown errors
        }
      }
      mapInstanceRef.current = null;
      setMapReady(false);
    };
    // Initialize map once for the room camera; sources update in dedicated effects below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [safeCenter[0], safeCenter[1], safeZoom]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const parcelSource = map.getSource('deal-room-parcels');
    if (parcelSource && typeof parcelSource.setData === 'function') {
      parcelSource.setData(parcelFeatureCollection);
    }
    const drawingSource = map.getSource('deal-room-drawings');
    if (drawingSource && typeof drawingSource.setData === 'function') {
      drawingSource.setData(drawingFeatureCollection);
    }
  }, [mapReady, parcelFeatureCollection, drawingFeatureCollection]);

  useEffect(() => {
    const map = mapInstanceRef.current;
    if (!map || !mapReady) return;
    const parcelVisibility = showParcels ? 'visible' : 'none';
    const drawingVisibility = showDrawings ? 'visible' : 'none';
    if (map.getLayer('deal-room-parcels-circle')) {
      map.setLayoutProperty('deal-room-parcels-circle', 'visibility', parcelVisibility);
    }
    if (map.getLayer('deal-room-drawings-fill')) {
      map.setLayoutProperty('deal-room-drawings-fill', 'visibility', drawingVisibility);
    }
    if (map.getLayer('deal-room-drawings-line')) {
      map.setLayoutProperty('deal-room-drawings-line', 'visibility', drawingVisibility);
    }
  }, [mapReady, showParcels, showDrawings]);

  const handleResetView = () => {
    const map = mapInstanceRef.current;
    if (map && typeof map.flyTo === 'function') {
      map.flyTo({ center: safeCenter, zoom: safeZoom, duration: 500 });
    }
  };

  const handleFocusParcel = (parcel: DealRoomParcelSnapshot) => {
    onSelectParcel(parcel.parcelId);
    const map = mapInstanceRef.current;
    if (map && isValidLngLat(parcel.coordinates) && typeof map.flyTo === 'function') {
      map.flyTo({ center: parcel.coordinates, zoom: Math.max(safeZoom, 15), duration: 500 });
    }
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
      <div className="lg:col-span-2 rounded-2xl border border-surface-200 bg-surface-100 overflow-hidden flex flex-col">
        <div className="px-4 py-3 border-b border-surface-200 bg-surface-50 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-surface-700">
            <Layers className="w-4 h-4 text-primary-500" aria-hidden="true" />
            <span>Interactive Read-Only Spatial View</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              aria-pressed={showParcels}
              onClick={() => setShowParcels((prev) => !prev)}
              className={cn(
                'min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring inline-flex items-center gap-1.5',
                showParcels
                  ? 'bg-primary-500/15 border-primary-500/40 text-primary-600'
                  : 'bg-surface-100 border-surface-200 text-surface-600',
              )}
            >
              <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
              Parcels ({mappableParcels.length})
            </button>
            <button
              type="button"
              aria-pressed={showDrawings}
              onClick={() => setShowDrawings((prev) => !prev)}
              className={cn(
                'min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring inline-flex items-center gap-1.5',
                showDrawings
                  ? 'bg-primary-500/15 border-primary-500/40 text-primary-600'
                  : 'bg-surface-100 border-surface-200 text-surface-600',
              )}
            >
              <Shapes className="w-3.5 h-3.5" aria-hidden="true" />
              Drawings ({drawings.length})
            </button>
            <button
              type="button"
              onClick={handleResetView}
              className="min-h-[44px] px-3 py-1.5 rounded-lg text-xs font-semibold border border-surface-200 bg-surface-100 text-surface-700 hover:bg-surface-200 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring inline-flex items-center gap-1.5"
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              Reset View
            </button>
          </div>
        </div>

        <div className="relative h-[380px] sm:h-[440px] w-full bg-surface-200">
          {!mapUnavailable ? (
            <div
              ref={mapContainerRef}
              className="h-full w-full"
              role="region"
              aria-label="Interactive read-only parcel and drawings map"
            />
          ) : (
            <div className="h-full w-full flex flex-col items-center justify-center p-6 text-center bg-surface-100">
              <Compass className="w-8 h-8 text-primary-500 mb-2" aria-hidden="true" />
              <p className="text-sm font-semibold text-surface-900">
                Interactive WebGL Map Unavailable
              </p>
              <p className="text-xs text-surface-600 max-w-md mt-1">
                Your browser environment does not support WebGL map rendering. Use the parcel list
                and side-by-side comparison matrix to inspect every property and coordinate.
              </p>
            </div>
          )}

          <div className="absolute bottom-3 left-3 rounded-lg bg-surface-50/95 border border-surface-200 px-3 py-1.5 text-[11px] font-mono text-surface-700 shadow-sm pointer-events-none">
            Center: {safeCenter[0].toFixed(4)}°E, {safeCenter[1].toFixed(4)}°S · Zoom {safeZoom.toFixed(1)}
          </div>
        </div>
      </div>

      {/* Parcel & Drawing Inspector Sidebar */}
      <div className="rounded-2xl border border-surface-200 bg-surface-50 p-4 flex flex-col gap-4">
        <div>
          <h3 className="text-sm font-bold text-surface-900">Included Properties</h3>
          <p className="text-xs text-surface-600 mt-0.5">
            Select a parcel to center the map and inspect its statutory profile.
          </p>
        </div>

        <ul className="space-y-2 max-h-[220px] overflow-y-auto pr-1">
          {parcels.map((parcel) => {
            const isSelected = parcel.parcelId === selectedParcel?.parcelId;
            return (
              <li key={parcel.parcelId}>
                <button
                  type="button"
                  onClick={() => handleFocusParcel(parcel)}
                  className={cn(
                    'w-full text-left rounded-xl border p-3 transition-colors cursor-pointer min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                    isSelected
                      ? 'border-primary-500 bg-primary-500/10'
                      : 'border-surface-200 bg-surface-100 hover:bg-surface-200/70',
                  )}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-surface-900 truncate">{parcel.title}</span>
                    <span className="text-[11px] font-mono text-primary-600 shrink-0">
                      Erf {parcel.erfNumber}
                    </span>
                  </div>
                  <p className="text-xs text-surface-600 truncate mt-0.5">
                    {parcel.address || parcel.suburb || 'Cape Town'}
                  </p>
                </button>
              </li>
            );
          })}
        </ul>

        {selectedParcel && (
          <div className="rounded-xl border border-surface-200 bg-surface-100 p-3.5 space-y-2.5">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="text-xs font-mono text-primary-600 font-semibold">
                  Erf {selectedParcel.erfNumber}
                </p>
                <p className="text-sm font-bold text-surface-900 truncate">{selectedParcel.title}</p>
              </div>
              {selectedParcel.zoning && (
                <span className="px-2 py-0.5 rounded-md bg-surface-200 text-surface-800 text-[11px] font-mono shrink-0">
                  {selectedParcel.zoning}
                </span>
              )}
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs">
              <div>
                <dt className="text-surface-500">Valuation</dt>
                <dd className="font-mono font-semibold text-surface-900 tabular-nums">
                  {selectedParcel.valuationZar ? formatZar(selectedParcel.valuationZar) : 'Not listed'}
                </dd>
              </div>
              <div>
                <dt className="text-surface-500">Extent</dt>
                <dd className="font-mono font-semibold text-surface-900 tabular-nums">
                  {selectedParcel.areaSqm ? `${selectedParcel.areaSqm.toLocaleString()} m²` : 'Not listed'}
                </dd>
              </div>
            </dl>

            {onAskAboutParcel && (
              <button
                type="button"
                onClick={() => onAskAboutParcel(selectedParcel)}
                className="w-full min-h-[44px] px-3 py-2 rounded-lg bg-primary-600 hover:bg-primary-500 text-surface-50 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <MessageSquare className="w-3.5 h-3.5" aria-hidden="true" />
                Ask a Question About This Parcel
              </button>
            )}
          </div>
        )}

        {drawings.length > 0 && (
          <div className="border-t border-surface-200 pt-3 space-y-1.5">
            <h4 className="text-xs font-semibold text-surface-700">Included Drawings ({drawings.length})</h4>
            <ul className="space-y-1">
              {drawings.map((drawing) => (
                <li
                  key={drawing.id}
                  className="flex items-center justify-between text-xs text-surface-700 bg-surface-100 rounded-lg px-2.5 py-1.5 border border-surface-200"
                >
                  <span className="truncate">{drawing.title}</span>
                  <span className="text-[11px] font-mono text-surface-500 shrink-0 ml-2">
                    {drawing.geometryType}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
};
