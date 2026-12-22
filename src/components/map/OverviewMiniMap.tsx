/** * ============================================================
 * FILE: src/components/map/OverviewMiniMap.tsx
 * PURPOSE:
 *   Resizable minimap in the corner that shows the broader region around the
 *   current viewport with an extent indicator. Provides quick orientation and
 *   navigation context.
 *
 * RESPONSIBILITIES:
 *   - Render a small overview map locked to a coarse zoom
 *   - Display the current viewport bounding box (extent geojson)
 *   - Support resizing the minimap widget
 *
 * ARCHITECTURE ROLE:
 *   Navigation helper layered over the main map.
 *
 * KEY ELEMENTS:
 *   - OverviewMiniMap component
 *   - viewportBBox extent GeoJSON
 *   - Resize handle
 *
 * DEPENDENCIES:
 *   - React
 *   - MapLibre/react-map-gl
 *   - motion
 *
 * DATA FLOW:
 *   Input:
 *     Main map viewport state.
 *   Output:
 *     Overview map + extent box rendering.
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Removed the debug width×height telemetry span from the header
 *     (`size` state retained for the layout math).
 *   - 2026-11-07: Workstream 2 refactor: Refined Spatial Studio aesthetic (adaptive glassmorphism, surface tokens, 44px touch targets on minimize/maximize button), micro-labels, and font-mono tabular-nums telemetry coordinates.
 *   - 2026-09-08: Memoized miniMapStyle and gated viewport Source on isMiniMapReady onLoad to prevent MapLibre style diff failure warnings.
 *   - Locked to zoom ~5 to keep regional context.
 *   - Extent box derives from the main viewport bbox.
 *   - Accessibility: added aria-label to minimize/maximize button for WCAG AA compliance
 *   - Supports className and style props for responsive dynamic docking without collision.
 *   - 2026-09-14 landing perf: imports @/utils/maplibreConfig so worker URL
 *     + pmtiles protocol init regardless of mount context (entry config-free).
 *
 * AI AGENT NOTES:
 *   - Debounce extent updates during map pan.
 * ============================================================
 */
import React, { useState, useMemo, useRef, useEffect } from 'react';
import Map, { Source, Layer } from 'react-map-gl/maplibre';
import '@/utils/maplibreConfig';
import { Minimize2, Maximize2, Compass, AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';

interface OverviewMiniMapProps {
  mainViewState: {
    latitude: number;
    longitude: number;
    zoom: number;
  };
  viewportBBox: [number, number, number, number] | null;
  mapTheme: string;
  getMapStyle: (theme: string) => any;
  onMiniMapClick?: (lng: number, lat: number) => void;
  className?: string;
  style?: React.CSSProperties;
}

export const OverviewMiniMap: React.FC<OverviewMiniMapProps> = ({
  mainViewState,
  viewportBBox,
  mapTheme,
  getMapStyle,
  onMiniMapClick,
  className,
  style,
}) => {
  const isOpen = useOverlayRegistry((s) => s.isMiniMapOpen);
  const setIsOpen = useOverlayRegistry((s) => s.setMiniMapOpen);
  const [isMiniMapReady, setIsMiniMapReady] = useState(false);
  const [tileError, setTileError] = useState(false);
  const [retryKey, setRetryKey] = useState(0);

  const miniMapStyle = useMemo(() => {
    const baseStyle = getMapStyle(mapTheme);
    const hasSources = baseStyle?.sources && Object.keys(baseStyle.sources).length > 0;
    if (hasSources) {
      return baseStyle;
    }
    const basemapTileUrl =
      mapTheme === 'dark-intelligence'
        ? 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}'
        : 'https://services.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}';
    return {
      ...baseStyle,
      sources: {
        ...(baseStyle?.sources || {}),
        'overview-basemap': {
          type: 'raster' as const,
          tiles: [basemapTileUrl],
          tileSize: 256,
        },
      },
      layers: [
        ...(baseStyle?.layers || []),
        {
          id: 'overview-basemap-layer',
          type: 'raster' as const,
          source: 'overview-basemap',
        },
      ],
    };
  }, [getMapStyle, mapTheme]);

  // Reset tile readiness when collapsed, and guard against stuck blank tiles when expanded
  useEffect(() => {
    if (!isOpen) {
      setIsMiniMapReady(false);
      setTileError(false);
      return;
    }
    setTileError(false);
    const timeoutId = window.setTimeout(() => {
      setIsMiniMapReady((ready) => {
        if (!ready) {
          setTileError(true);
        }
        return ready;
      });
    }, 6000);
    return () => window.clearTimeout(timeoutId);
  }, [isOpen, retryKey]);

  // Resizing state
  const [size, setSize] = useState({ width: 220, height: 180 });
  const [isResizing, setIsResizing] = useState(false);
  const resizeRef = useRef<{
    startX: number;
    startY: number;
    startW: number;
    startH: number;
  } | null>(null);

  useEffect(() => {
    const handleExclusive = (e: any) => {
      if (
        e.detail?.source &&
        (e.detail.source === 'map-controller' ||
          e.detail.source === 'fab-menu' ||
          e.detail.source === 'time-series')
      ) {
        setIsOpen(false);
      }
    };
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    return () => {
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    };
  }, [setIsOpen]);

  // Compute a locked, zoomed-out zoom state for spatial context
  const miniZoom = useMemo(() => {
    // Keep zoom level of overview map locked at a wider context (~4.5 to 5.5 levels lower than main map)
    // Capped between 9 (regional view of Cape Peninsula) and 12.5 (local suburb overview)
    return Math.max(8.5, Math.min(12.5, mainViewState.zoom - 5));
  }, [mainViewState.zoom]);

  // Construct viewport bounding box feature to highlight main map extent in mini-map
  const extentGeoJSON = useMemo(() => {
    if (!viewportBBox) {
      // Fallback: Point feature at current center
      return {
        type: 'FeatureCollection' as const,
        features: [
          {
            type: 'Feature' as const,
            properties: { isFallback: true },
            geometry: {
              type: 'Point' as const,
              coordinates: [mainViewState.longitude, mainViewState.latitude],
            },
          },
        ],
      };
    }

    const [minLng, minLat, maxLng, maxLat] = viewportBBox;

    // Reject invalid or blank coordinates
    if (minLng === 0 && minLat === 0 && maxLng === 0 && maxLat === 0) {
      return null;
    }

    return {
      type: 'FeatureCollection' as const,
      features: [
        // Viewport bounding box polygon
        {
          type: 'Feature' as const,
          properties: { type: 'viewport' },
          geometry: {
            type: 'Polygon' as const,
            coordinates: [
              [
                [minLng, minLat],
                [maxLng, minLat],
                [maxLng, maxLat],
                [minLng, maxLat],
                [minLng, minLat],
              ],
            ],
          },
        },
        // Central marker point
        {
          type: 'Feature' as const,
          properties: { type: 'center' },
          geometry: {
            type: 'Point' as const,
            coordinates: [mainViewState.longitude, mainViewState.latitude],
          },
        },
      ],
    };
  }, [viewportBBox, mainViewState.latitude, mainViewState.longitude]);

  // Drag resizing handlers
  const handleResizeStart = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    setIsResizing(true);
    resizeRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startW: size.width,
      startH: size.height,
    };
  };

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isResizing || !resizeRef.current) return;

      const deltaX = resizeRef.current.startX - e.clientX; // Dragging left/up increases size when anchored to bottom-right
      const deltaY = resizeRef.current.startY - e.clientY;

      const newWidth = Math.max(160, Math.min(400, resizeRef.current.startW + deltaX));
      const newHeight = Math.max(120, Math.min(300, resizeRef.current.startH + deltaY));

      setSize({ width: newWidth, height: newHeight });
    };

    const handleMouseUp = () => {
      setIsResizing(false);
      resizeRef.current = null;
    };

    if (isResizing) {
      window.addEventListener('mousemove', handleMouseMove);
      window.addEventListener('mouseup', handleMouseUp);
    }

    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
    };
  }, [isResizing]);

  // Click on mini-map translates center back to main map page
  const handleMapClick = (e: any) => {
    if (!onMiniMapClick) return;
    const { lng, lat } = e.lngLat;
    onMiniMapClick(lng, lat);
  };

  return (
    <div
      className={cn(
        'bg-surface-50/85 dark:bg-surface-900/85 border border-surface-200/70 dark:border-surface-700/60 shadow-xl rounded-xl backdrop-blur-md select-none flex flex-col overflow-hidden transition-[color,background-color,border-color,opacity,transform] duration-300 pointer-events-auto',
        'relative',
        className
      )}
      style={{
        width: isOpen ? `${size.width}px` : '150px',
        height: isOpen ? `${size.height}px` : '44px',
        ...style,
      }}
    >
      {/* Resizing Handle - Top-Left Corner (relative to a absolute bottom-right placement on parent page) */}
      {isOpen && (
        <div
          className="absolute -top-1 -left-1 w-4 h-4 bg-surface-100 dark:bg-surface-800 hover:bg-primary-500/20 border-r border-b border-surface-200/70 dark:border-surface-700/60 hover:border-primary-400 cursor-nwse-resize z-[var(--z-drawer,50)] flex items-center justify-center rounded-br-lg rounded-tl-xl transition"
          onMouseDown={handleResizeStart}
          title="Drag to Resize"
        >
          <div className="w-1.5 h-1.5 bg-surface-400 rounded-full" />
        </div>
      )}

      {/* Title Bar */}
      <div className="flex items-center justify-between px-3 py-1 bg-surface-50/80 dark:bg-surface-900/80 border-b border-surface-200/70 dark:border-surface-700/60 shrink-0 select-none min-h-[44px]">
        <div className="flex items-center gap-1.5">
          <Compass className="h-3.5 w-3.5 text-primary-500" />
          <span className="text-[11px] font-medium tracking-normal text-surface-500 font-mono">
            Overview Map
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? 'Minimize mini-map' : 'Maximize mini-map'}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 hover:bg-surface-100 dark:hover:bg-surface-800 rounded-lg text-surface-500 hover:text-surface-900 dark:hover:text-surface-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            {isOpen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Mini-map Body */}
      {isOpen && (
        <div className="flex-1 relative bg-surface-100 dark:bg-surface-800">
          {tileError ? (
            <div
              role="status"
              aria-live="polite"
              data-testid="minimap-tile-error"
              className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-3 text-center bg-surface-100 dark:bg-surface-800 text-surface-600 dark:text-surface-300"
            >
              <AlertTriangle className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
              <p className="text-[11px] font-medium leading-tight">
                Overview basemap tiles unavailable
              </p>
              <button
                type="button"
                onClick={() => {
                  setTileError(false);
                  setIsMiniMapReady(false);
                  setRetryKey((k) => k + 1);
                }}
                className="inline-flex items-center gap-1.5 min-h-[44px] px-3 py-1 rounded-lg border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-[11px] font-semibold text-surface-700 dark:text-surface-200 hover:bg-surface-200/60 dark:hover:bg-surface-700 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              >
                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                <span>Retry tiles</span>
              </button>
            </div>
          ) : (
            <>
              {!isMiniMapReady && (
                <div
                  role="status"
                  aria-live="polite"
                  className="absolute inset-0 z-[1] flex items-center justify-center bg-surface-100/90 dark:bg-surface-800/90 text-[11px] font-mono text-surface-500 dark:text-surface-400 pointer-events-none"
                >
                  Loading overview tiles…
                </div>
              )}
              <Map
                key={retryKey}
                id="overview-mini-canvas"
                latitude={mainViewState.latitude}
                longitude={mainViewState.longitude}
                zoom={miniZoom}
                attributionControl={false}
                locale={{ 'Map.Title': 'Overview mini-map' }}
                mapStyle={miniMapStyle}
                onLoad={(e) => {
                  e.target?.getCanvas?.()?.setAttribute('aria-label', 'Overview mini-map');
                  setIsMiniMapReady(true);
                  setTileError(false);
                }}
                onError={() => {
                  setTileError(true);
                }}
                onClick={handleMapClick}
                // Ensure lightweight performance
                interactive={true}
                dragPan={true}
                scrollZoom={true}
                boxZoom={false}
                doubleClickZoom={false}
                keyboard={false}
              >
                {/* Outline of current viewport extent */}
                {isMiniMapReady && extentGeoJSON && (
                  <Source id="overview-viewport-src" type="geojson" data={extentGeoJSON}>
                    <Layer
                      id="overview-viewport-fill"
                      type="fill"
                      filter={['==', ['get', 'type'], 'viewport']}
                      paint={{
                        'fill-color': '#ec4899',
                        'fill-opacity': 0.12,
                      }}
                    />
                    <Layer
                      id="overview-viewport-line"
                      type="line"
                      filter={['==', ['get', 'type'], 'viewport']}
                      paint={{
                        'line-color': '#db2777',
                        'line-width': 2,
                        'line-dasharray': [2, 2],
                      }}
                    />

                    {/* fallback center or real center point marker */}
                    <Layer
                      id="overview-center-circle"
                      type="circle"
                      filter={['==', ['get', 'type'], 'center']}
                      paint={{
                        'circle-radius': 5,
                        'circle-color': '#ec4899',
                        'circle-stroke-color': '#ffffff',
                        'circle-stroke-width': 1.5,
                      }}
                    />

                    {/* Fallback point for when BBox is not active */}
                    <Layer
                      id="overview-fallback-circle"
                      type="circle"
                      filter={['has', 'isFallback']}
                      paint={{
                        'circle-radius': 6,
                        'circle-color': '#0e98d9',
                        'circle-stroke-color': '#ffffff',
                        'circle-stroke-width': 2,
                      }}
                    />
                  </Source>
                )}
              </Map>
            </>
          )}

          {/* Compass / Center Overlay Badge on Map */}
          <div className="absolute bottom-2 left-2 z-[var(--z-status,10)] pointer-events-none bg-surface-900/85 backdrop-blur px-2.5 py-1 rounded-full border border-surface-700/60 shadow-md">
            <span className="text-[11px] font-mono tabular-nums text-surface-300 font-medium">
              COCT • {mainViewState.latitude.toFixed(4)}, {mainViewState.longitude.toFixed(4)}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
