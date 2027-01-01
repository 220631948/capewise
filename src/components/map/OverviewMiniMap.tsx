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
 *   - 2026-12-30: Wrapped mini-map body in shared MapResilienceShell
 *     (surface="overview-mini-map", fallbackMode="compact"), replacing local
 *     tileError/retryKey state with classified critical error recovery.
 *   - 2026-12-30: Collapse mini-map on suitability-studio exclusive-expand events
 *     so it yields cleanly when SpatialSuitabilityStudioDrawer opens.
 *   - 2026-12-28: Collapse mini-map on basemap-flyout and viewpoints-3d-flyout
 *     exclusive-expand events.
 *   - 2026-12-27: Accept `isDarkSurface` to select `World_Dark_Gray_Base` tiles
 *     for dark basemaps as well as dark-intelligence themes, and switched the
 *     coordinate pill to semantic theme tokens (`bg-elevated`, `border-border-default`,
 *     `text-fg-secondary`) so it stays legible in both light and dark modes.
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
import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import Map, { Source, Layer } from 'react-map-gl/maplibre';
import '@/utils/maplibreConfig';
import { Minimize2, Maximize2, Compass } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  useOverlayRegistry,
  useHudExclusiveExpandSubscription,
} from '@/store/overlayRegistryStore';
import { AccessibleResizeHandle, ResizePresetMenu } from '@/components/ui/AccessibleResizeHandle';
import { resolveOverviewMiniMapTileUrl } from '@/pages/app/map/mapThemeSync';
import { MapResilienceShell } from './MapResilienceShell';
import type { MapLibreErrorReportResult } from '@/utils/maplibreErrorClassifier';

const MIN_MINIMAP_WIDTH = 160;
const MAX_MINIMAP_WIDTH = 400;
const MIN_MINIMAP_HEIGHT = 120;
const MAX_MINIMAP_HEIGHT = 300;

const MINIMAP_SIZE_PRESETS = [
  { label: 'Compact (160×120)', width: 160, height: 120 },
  { label: 'Default (240×180)', width: 240, height: 180 },
  { label: 'Large (360×270)', width: 360, height: 270 },
] as const;

interface OverviewMiniMapProps {
  mainViewState: {
    latitude: number;
    longitude: number;
    zoom: number;
  };
  viewportBBox: [number, number, number, number] | null;
  mapTheme: string;
  isDarkSurface?: boolean;
  getMapStyle: (theme: string) => any;
  onMiniMapClick?: (lng: number, lat: number) => void;
  className?: string;
  style?: React.CSSProperties;
}

interface OverviewMiniMapCanvasProps {
  attachCanvas: (nextCanvas: EventTarget | null) => void;
  reportMapError: (eventOrError: unknown) => MapLibreErrorReportResult;
  remountKey: number;
  isDegraded: boolean;
  isMiniMapReady: boolean;
  onMiniMapReadyChange: (ready: boolean) => void;
  mainViewState: OverviewMiniMapProps['mainViewState'];
  miniZoom: number;
  miniMapStyle: unknown;
  extentGeoJSON: unknown;
  onMapClick: (e: { lngLat: { lng: number; lat: number } }) => void;
}

const OverviewMiniMapCanvas: React.FC<OverviewMiniMapCanvasProps> = ({
  attachCanvas,
  reportMapError,
  remountKey,
  isDegraded,
  isMiniMapReady,
  onMiniMapReadyChange,
  mainViewState,
  miniZoom,
  miniMapStyle,
  extentGeoJSON,
  onMapClick,
}) => {
  useEffect(() => {
    onMiniMapReadyChange(false);
  }, [remountKey, onMiniMapReadyChange]);

  const handleMapRef = useCallback(
    (mapRef: unknown | null) => {
      const canvas =
        (mapRef as { getMap?: () => { getCanvas?: () => HTMLCanvasElement } } | null)
          ?.getMap?.()
          ?.getCanvas?.() ??
        (mapRef as { getCanvas?: () => HTMLCanvasElement } | null)?.getCanvas?.() ??
        null;
      attachCanvas(canvas);
    },
    [attachCanvas],
  );

  const handleLoad = useCallback(
    (e: { target?: { getCanvas?: () => HTMLCanvasElement } }) => {
      const canvas = e?.target?.getCanvas?.() ?? null;
      canvas?.setAttribute?.('aria-label', 'Overview mini-map');
      if (canvas) {
        attachCanvas(canvas);
      }
      onMiniMapReadyChange(true);
    },
    [attachCanvas, onMiniMapReadyChange],
  );

  const handleError = useCallback(
    (e: unknown) => {
      reportMapError(e);
    },
    [reportMapError],
  );

  return (
    <>
      {!isMiniMapReady && !isDegraded && (
        <div
          role="status"
          aria-live="polite"
          className="absolute inset-0 z-status flex items-center justify-center bg-muted/90 text-[11px] font-mono text-fg-secondary pointer-events-none"
        >
          Loading overview tiles…
        </div>
      )}
      <Map
        key={remountKey}
        ref={handleMapRef}
        id="overview-mini-canvas"
        latitude={mainViewState.latitude}
        longitude={mainViewState.longitude}
        zoom={miniZoom}
        attributionControl={false}
        locale={{ 'Map.Title': 'Overview mini-map' }}
        mapStyle={miniMapStyle as never}
        onLoad={handleLoad}
        onError={handleError}
        onClick={onMapClick}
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
          <Source id="overview-viewport-src" type="geojson" data={extentGeoJSON as never}>
            <Layer
              id="overview-viewport-fill"
              type="fill"
              filter={['==', ['get', 'type'], 'viewport']}
              paint={{
                'fill-color': '#ec4899',
                'fill-opacity': 0.12
              }}
            />
            <Layer
              id="overview-viewport-line"
              type="line"
              filter={['==', ['get', 'type'], 'viewport']}
              paint={{
                'line-color': '#db2777',
                'line-width': 2,
                'line-dasharray': [2, 2]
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
                'circle-stroke-width': 1.5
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
                'circle-stroke-width': 2
              }}
            />
          </Source>
        )}
      </Map>
    </>
  );
};

export const OverviewMiniMap: React.FC<OverviewMiniMapProps> = ({
  mainViewState,
  viewportBBox,
  mapTheme,
  isDarkSurface,
  getMapStyle,
  onMiniMapClick,
  className,
  style
}) => {
  const isOpen = useOverlayRegistry((s) => s.isMiniMapOpen);
  const setIsOpen = useOverlayRegistry((s) => s.setMiniMapOpen);
  const [isMiniMapReady, setIsMiniMapReady] = useState(false);
  const darkSurface = isDarkSurface ?? mapTheme === 'dark-intelligence';

  const miniMapStyle = useMemo(() => {
    const baseStyle = getMapStyle(mapTheme);
    const hasSources = baseStyle?.sources && Object.keys(baseStyle.sources).length > 0;
    if (hasSources) {
      return baseStyle;
    }
    const basemapTileUrl = resolveOverviewMiniMapTileUrl(darkSurface);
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
  }, [getMapStyle, mapTheme, darkSurface]);

  // Reset tile readiness when collapsed
  useEffect(() => {
    if (!isOpen) {
      setIsMiniMapReady(false);
    }
  }, [isOpen]);

  const handleMiniMapRetry = useCallback(() => {
    setIsMiniMapReady(false);
  }, []);
  
  // Resizing state
  const [size, setSize] = useState({ width: 240, height: 180 });
  const [isResizing, setIsResizing] = useState(false);
  const resizeRef = useRef<{ pointerId: number; target: HTMLDivElement | null; startX: number; startY: number; startW: number; startH: number } | null>(null);

  useHudExclusiveExpandSubscription((source) => {
    if (
      source === 'map-controller' ||
      source === 'fab-menu' ||
      source === 'time-series' ||
      source === 'basemap-flyout' ||
      source === 'viewpoints-3d-flyout' ||
      source === 'camera-pad-flyout' ||
      source === 'suitability-studio'
    ) {
      setIsOpen(false);
    }
  });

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
        features: [{
          type: 'Feature' as const,
          properties: { isFallback: true },
          geometry: {
            type: 'Point' as const,
            coordinates: [mainViewState.longitude, mainViewState.latitude]
          }
        }]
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
            coordinates: [[
              [minLng, minLat],
              [maxLng, minLat],
              [maxLng, maxLat],
              [minLng, maxLat],
              [minLng, minLat]
            ]]
          }
        },
        // Central marker point
        {
          type: 'Feature' as const,
          properties: { type: 'center' },
          geometry: {
            type: 'Point' as const,
            coordinates: [mainViewState.longitude, mainViewState.latitude]
          }
        }
      ]
    };
  }, [viewportBBox, mainViewState.latitude, mainViewState.longitude]);

  // Pointer drag resizing handlers (mouse, touch, and pen)
  const handleResizeStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Ignore if pointerId is not an active hardware pointer.
    }
    setIsResizing(true);
    resizeRef.current = {
      pointerId: e.pointerId,
      target: e.currentTarget,
      startX: e.clientX,
      startY: e.clientY,
      startW: size.width,
      startH: size.height
    };
  };

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      if (!isResizing || !resizeRef.current) return;
      
      const deltaX = resizeRef.current.startX - e.clientX; // Dragging left/up increases size when anchored to bottom-right
      const deltaY = resizeRef.current.startY - e.clientY;
      
      const newWidth = Math.max(MIN_MINIMAP_WIDTH, Math.min(MAX_MINIMAP_WIDTH, Math.round(resizeRef.current.startW + deltaX)));
      const newHeight = Math.max(MIN_MINIMAP_HEIGHT, Math.min(MAX_MINIMAP_HEIGHT, Math.round(resizeRef.current.startH + deltaY)));
      
      setSize({ width: newWidth, height: newHeight });
    };

    const handlePointerEnd = () => {
      if (resizeRef.current?.target) {
        try {
          resizeRef.current.target.releasePointerCapture?.(resizeRef.current.pointerId);
        } catch {
          // Ignore if capture was already released.
        }
      }
      setIsResizing(false);
      resizeRef.current = null;
    };

    if (isResizing) {
      window.addEventListener('pointermove', handlePointerMove);
      window.addEventListener('pointerup', handlePointerEnd);
      window.addEventListener('pointercancel', handlePointerEnd);
    }

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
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
        "bg-elevated/85 border border-border-default/70 shadow-xl rounded-xl backdrop-blur-md select-none flex flex-col overflow-hidden transition-[color,background-color,border-color,opacity,transform] duration-300 pointer-events-auto",
        "relative",
        className
      )}
      style={{
        width: isOpen ? `${size.width}px` : '150px',
        height: isOpen ? `${size.height}px` : '44px',
        ...style
      }}
    >
      {/* Resizing Handle - Top-Left Corner (relative to an absolute bottom-right placement on parent page) */}
      {isOpen && (
        <AccessibleResizeHandle
          label="Resize overview mini-map"
          orientation="vertical"
          value={size.width}
          min={MIN_MINIMAP_WIDTH}
          max={MAX_MINIMAP_WIDTH}
          valueText={`${size.width} by ${size.height} pixels`}
          step={20}
          largeStep={40}
          invertDirection={true}
          onResize={(nextWidth) =>
            setSize((prev) => ({
              width: nextWidth,
              height: Math.max(
                MIN_MINIMAP_HEIGHT,
                Math.min(MAX_MINIMAP_HEIGHT, Math.round((nextWidth / 4) * 3))
              ),
            }))
          }
          onSecondaryResize={(deltaY) =>
            setSize((prev) => ({
              ...prev,
              height: Math.max(MIN_MINIMAP_HEIGHT, Math.min(MAX_MINIMAP_HEIGHT, prev.height + deltaY)),
            }))
          }
          onPointerDown={handleResizeStart}
          title="Drag or use arrow keys to resize overview mini-map"
          className="absolute top-0 left-0 h-7 w-7 min-h-[24px] min-w-[24px] bg-muted/95 hover:bg-primary-500/20 border-r border-b border-border-default/70 hover:border-primary-400 cursor-nwse-resize z-[var(--z-drawer,50)] flex items-center justify-center rounded-br-lg rounded-tl-xl"
        >
          <div className="w-2 h-2 bg-surface-400 rounded-full" aria-hidden="true" />
        </AccessibleResizeHandle>
      )}

      {/* Title Bar */}
      <div className={cn(
        "flex items-center justify-between pr-2 py-1 bg-elevated/80 border-b border-border-default/70 shrink-0 select-none min-h-[44px]",
        isOpen ? "pl-8" : "pl-3"
      )}>
        <div className="flex items-center gap-1.5 min-w-0">
          <Compass className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
          <span className="text-[11px] font-medium tracking-normal text-surface-500 font-mono whitespace-normal break-words leading-tight">Overview Map</span>
        </div>
        <div className="flex items-center gap-0.5 shrink-0">
          {isOpen && (
            <ResizePresetMenu
              label="Overview mini-map size presets"
              menuHeading="Mini-map size"
              density="default"
              presets={MINIMAP_SIZE_PRESETS.map((preset) => ({
                label: preset.label,
                value: preset.width,
                onSelect: () => setSize({ width: preset.width, height: preset.height }),
              }))}
              className="text-surface-500 hover:text-fg-primary"
            />
          )}
          <button 
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            aria-label={isOpen ? "Minimize mini-map" : "Maximize mini-map"}
            className="min-w-[44px] min-h-[44px] inline-flex items-center justify-center p-2 hover:bg-muted rounded-lg text-surface-500 hover:text-fg-primary transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring cursor-pointer"
          >
            {isOpen ? <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" /> : <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {/* Mini-map Body */}
      {isOpen && (
        <MapResilienceShell
          surface="overview-mini-map"
          fallbackMode="compact"
          onRetry={handleMiniMapRetry}
          compactTitle="Overview basemap tiles unavailable"
          compactRetryLabel="Retry tiles"
          className="flex-1 bg-muted"
        >
          {({ attachCanvas, reportMapError, remountKey, snapshot }) => (
            <>
              <OverviewMiniMapCanvas
                attachCanvas={attachCanvas}
                reportMapError={reportMapError}
                remountKey={remountKey}
                isDegraded={snapshot.isDegraded}
                isMiniMapReady={isMiniMapReady}
                onMiniMapReadyChange={setIsMiniMapReady}
                mainViewState={mainViewState}
                miniZoom={miniZoom}
                miniMapStyle={miniMapStyle}
                extentGeoJSON={extentGeoJSON}
                onMapClick={handleMapClick}
              />

              {/* Compass / Center Overlay Badge on Map */}
              <div className="absolute bottom-2 left-2 z-[var(--z-status,10)] pointer-events-none bg-elevated/90 backdrop-blur px-2.5 py-1 rounded-full border border-border-default shadow-md">
                <span className="text-[11px] font-mono tabular-nums text-fg-secondary font-medium">
                  COCT • {mainViewState.latitude.toFixed(4)}, {mainViewState.longitude.toFixed(4)}
                </span>
              </div>
            </>
          )}
        </MapResilienceShell>
      )}
    </div>
  );
};
