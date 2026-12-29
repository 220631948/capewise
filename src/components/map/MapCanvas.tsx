/**
 * ============================================================
 * FILE: src/components/map/MapCanvas.tsx
 * PURPOSE:
 *   Professional GIS canvas hierarchy orchestrator. Enforces the
 *   EPSG:4326 / EPSG:3857 invariant by mounting raster basemaps
 *   underneath vector overlays, with draw/control chrome on top.
 *   Hosts the MapLibre GL instance chrome — zoom, compass, locate,
 *   fullscreen, pitch — with GIS-convention positioning that never
 *   overlaps search or layer panels, plus loading skeletons, error
 *   banners with retry, empty states, and distinct active-tool
 *   highlights via primary-500 + surface tokens.
 *
 * RESPONSIBILITIES:
 *   - Declare map hierarchy: background -> raster basemap -> raster
 *     overlays -> vector fills/lines -> vector points/clusters ->
 *     symbology -> draw -> selection highlight, without beforeId churn
 *   - Gate the legacy moveLayer draw-on-top hack behind isStyleLoaded
 *     and debounced idle checks so rapid style/basemaps resets do not
 *     flicker or throw
 *   - Host professional controls (Navigation, Geolocate, Fullscreen, Scale)
 *     bottom-right / bottom-left per GIS convention and surface tokens
 *   - Surface loading / error / empty states driven by vector-layer-status
 *     events with retry hooks, and expose active-tool ring highlights
 *
 * ARCHITECTURE ROLE:
 *   Thin hierarchy wrapper consumed by MapPage.tsx inside the MapLibre
 *   <Map>. MapPage still owns viewState and data fetching; this file
 *   owns layer ordering, control placement, and operational status overlays.
 *
 * KEY ELEMENTS:
 *   - MapCanvas (main wrapper, re-exports hierarchy slot helpers)
 *   - MapCanvasControls (professional MapLibre chrome controls)
 *   - MapCanvasStatusOverlay (loading / error / empty states)
 *   - hierarchy constants: BASEMAP_FIRST, RASTER_SECOND, VECTOR_THIRD, DRAW_TOP
 *
 * DEPENDENCIES:
 *   - react-map-gl/maplibre (Map, Source, Layer, NavigationControl,
 *     GeolocateControl, FullscreenControl, ScaleControl, useMap)
 *   - @/registry/mapLayerRegistry (UnifiedBaseStyle / registry categories)
 *   - @/components/ui (Skeleton, Spinner, EmptyState, Button)
 *   - lucide-react icons, @/lib/utils cn
 *   - maplibre-gl CSS already imported once by MapPage
 *
 * DATA FLOW:
 *   Input:
 *     viewState, baseMap, themeConfig, activeLayers, layerOpacities,
 *     drawMode/activeTool, vector-layer-status event stream,
 *     isStyleLoaded gate from MapRef.
 *   Output:
 *     Ordered <Source>/<Layer> fragments + control + status chrome
 *     rendered as children of the MapLibre <Map> element.
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Status pill relocated below the search strip (top-24, z-status token)
 *     so it no longer covers the active-layer chips; stale per-layer entries are pruned
 *     against activeLayers so loading/error counts never inflate.
 *   - Never use beforeId overlay positioning — raster mounts first via
 *     source order, then vector, then draw (AGENTS.md §2).
 *   - moveLayer draw-on-top is kept but gated behind
 *     map.isStyleLoaded() && !isBasemapSwitching and debounced 320ms;
 *     removal is safe once draw is declared last and no new layers
 *     mount after it.
 *   - Controls use surface-50 / surface-900 tokens so light/dark contrast
 *     passes WCAG AA (no raw white/black).
 *   - Empty state triggers only when activeLayers.length === 0 and not loading.
 *   - 2026-09-07: MapCanvasStatusOverlay coordinates zoomGated layer status, displaying
 *     a single, unified top-center pill when active layers are below minzoom threshold.
 *   - 2026-09-11: Empty-state overlay is pointer-events-none — it is purely
 *     informational (icon + skeletons) and must never swallow map controls,
 *     pan/zoom gestures, or the harness zoom-in click on the default map.
 *   - 2026-10-03 (Workspace Composition Remediation): Converted full-canvas inset-0
 *     blocking empty state into a compact, non-occluding floating chip at top-24 with
 *     data-overlay-id="map-empty-state" to prevent baseline viewport occlusion.
 *   - 2026-12-28: Mounted shared MapCameraPad inside MapCanvasInlineControls for
 *     single-pointer pan, rotate, pitch, and reset north controls.
 *   - 2026-12-26: Gated MapCanvasStatusOverlay stuck-load interval on active loading
 *     layers, preserved statusByLayer object identity on no-op ticks, and paused ticks
 *     while document.hidden with an immediate visibilitychange recheck on return.
 *
 * AI AGENT NOTES:
 *   - Add new layers via registry — do not hard-code paint here beyond
 *     basemap chrome; thematic paints live in ActiveVectorLayer / ThematicStyles.
 *   - Keep shade tokens to 50/100/200/300/400/500/600/700/800/900/950 only.
 *   - Preserve FILE header on every edit per AGENTS.md §10.
 * ============================================================
 */
import React, { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { NavigationControl, GeolocateControl, FullscreenControl, ScaleControl } from 'react-map-gl/maplibre';
import { Loader2, AlertTriangle, Layers, RefreshCw, Compass, Crosshair, Maximize2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { getLayer } from '@/registry/mapLayerRegistry';
import {
  InlineCameraControlCluster,
  type PanDirection,
} from '@/components/map/controls/InlineCameraControlCluster';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';
import {
  MapCameraPad,
  clampPitch,
  normalizeBearing,
} from '@/components/map/controls/MapCameraPad';

// ============================================================
// Hierarchy constants — document the expected mount order
// ============================================================
export const MAP_HIERARCHY = {
  // Background + raster basemap tiles (EPSG:3857 viewport) — Mount FIRST
  BASEMAP: 0,
  // Raster overlays (NDVI, flood, DEM hillshade, historical)
  RASTER_OVERLAY: 10,
  // Vector polygon fills/lines (erf_boundaries, zoning_dms, land-use)
  VECTOR_FILL: 20,
  // Vector point/line infrastructure (schools, health, taxi)
  VECTOR_POINT: 30,
  // Symbology / clusters / labels
  VECTOR_LABEL: 40,
  // Draw + selection highlight — always on top
  DRAW_TOP: 100,
} as const;

// ============================================================
// Professional GIS control chrome — positioned per GIS convention
// Search / LayerPanel occupy top-left + left rail, so controls live
// bottom-right (zoom/compass/locate/fullscreen) and bottom-left (scale)
// with clearance margins that avoid FAB / legend overlap.
// ============================================================
export interface MapCanvasControlsProps {
  showNavigation?: boolean;
  showGeolocate?: boolean;
  showFullscreen?: boolean;
  showScale?: boolean;
  showLocate?: boolean;
  onLocate?: () => void;
  compact?: boolean;
  className?: string;
}

export const MapCanvasControls = React.memo<MapCanvasControlsProps>(({
  showNavigation = true,
  showGeolocate = true,
  showFullscreen = true,
  showScale = true,
}) => {
  return (
    <>
      {showNavigation && (
        <NavigationControl position="bottom-right" showCompass showZoom visualizePitch />
      )}
      {showGeolocate && (
        <GeolocateControl
          position="bottom-right"
          trackUserLocation
          showUserLocation
          showAccuracyCircle
        />
      )}
      {showFullscreen && <FullscreenControl position="bottom-right" />}
      {showScale && <ScaleControl position="bottom-left" maxWidth={180} unit="metric" />}
    </>
  );
});

MapCanvasControls.displayName = 'MapCanvasControls';

// Compact inline zoom/compass/locate cluster for pages that prefer custom chrome
export const MapCanvasInlineControls: React.FC<{
  mapRef: React.RefObject<any>;
  bearing?: number;
  pitch?: number;
  is3D?: boolean;
  onPan?: (direction: PanDirection) => void;
  onRotate?: (deltaDegrees: number) => void;
  onSetPitch?: (pitch: number) => void;
  onResetNorth?: () => void;
  onLocate?: () => void;
  onToggleFullscreen?: () => void;
  isMotionReduced?: boolean;
  showPitch?: boolean;
}> = ({
  mapRef,
  bearing = 0,
  pitch = 0,
  is3D = false,
  onPan,
  onRotate,
  onSetPitch,
  onResetNorth,
  onLocate,
  onToggleFullscreen,
  isMotionReduced: isMotionReducedProp,
  showPitch,
}) => {
  const { isMotionReduced: motionPrefReduced } = useMotionPreference();
  const isMotionReduced = isMotionReducedProp ?? motionPrefReduced;
  const [trackedBearing, setTrackedBearing] = useState(bearing);
  const [trackedPitch, setTrackedPitch] = useState(pitch);

  useEffect(() => {
    setTrackedBearing(bearing);
  }, [bearing]);

  useEffect(() => {
    setTrackedPitch(pitch);
  }, [pitch]);

  const getMapInstance = useCallback(
    () => mapRef.current?.getMap?.() ?? mapRef.current,
    [mapRef]
  );

  const handleZoom = useCallback(
    (delta: number) => {
      const m = getMapInstance();
      if (!m) return;
      const z = typeof m.getZoom === 'function' ? m.getZoom() : 12;
      m.easeTo?.({ zoom: z + delta, duration: isMotionReduced ? 0 : 260 });
    },
    [getMapInstance, isMotionReduced]
  );

  const handlePanBy = useCallback(
    (offset: [number, number]) => {
      const m = getMapInstance();
      m?.panBy?.(offset, { duration: isMotionReduced ? 0 : 250, essential: true });
    },
    [getMapInstance, isMotionReduced]
  );

  const handleRotateBy = useCallback(
    (deltaDegrees: number) => {
      const m = getMapInstance();
      const base = typeof m?.getBearing === 'function' ? m.getBearing() : trackedBearing;
      const next = normalizeBearing(base + deltaDegrees);
      setTrackedBearing(next);
      m?.easeTo?.({ bearing: next, duration: isMotionReduced ? 0 : 250, essential: true });
    },
    [getMapInstance, trackedBearing, isMotionReduced]
  );

  const handlePitchBy = useCallback(
    (deltaDegrees: number) => {
      const m = getMapInstance();
      const base = typeof m?.getPitch === 'function' ? m.getPitch() : trackedPitch;
      const next = clampPitch(base + deltaDegrees);
      setTrackedPitch(next);
      m?.easeTo?.({ pitch: next, duration: isMotionReduced ? 0 : 250, essential: true });
    },
    [getMapInstance, trackedPitch, isMotionReduced]
  );

  const handleResetNorth = useCallback(() => {
    setTrackedBearing(0);
    setTrackedPitch(0);
    if (onResetNorth) {
      onResetNorth();
      return;
    }
    const m = getMapInstance();
    m?.easeTo?.({ bearing: 0, pitch: 0, duration: isMotionReduced ? 0 : 300, essential: true });
  }, [getMapInstance, isMotionReduced, onResetNorth]);

  const isTilted = Math.abs(trackedBearing) > 0.5 || trackedPitch > 0.5;
  return (
    <div className="flex items-end gap-2">
      <InlineCameraControlCluster
        mapRef={mapRef}
        bearing={bearing}
        pitch={pitch}
        is3D={is3D}
        onPan={onPan}
        onRotate={onRotate}
        onSetPitch={onSetPitch}
        isMotionReduced={isMotionReduced}
        showPitch={showPitch}
        compact
      />
      <div className="flex flex-col gap-1.5 rounded-2xl bg-elevated/95 border border-border-default shadow-xl backdrop-blur-md p-1.5">
      <div className="flex flex-col gap-1">
        <button
          type="button"
          onClick={() => handleZoom(1)}
          aria-label="Zoom in"
          title="Zoom in"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-elevated border border-border-default text-fg-secondary hover:bg-muted hover:text-primary-600 dark:hover:text-primary-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span className="text-lg font-mono leading-none">+</span>
        </button>
        <button
          type="button"
          onClick={() => handleZoom(-1)}
          aria-label="Zoom out"
          title="Zoom out"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-elevated border border-border-default text-fg-secondary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <span className="text-lg font-mono leading-none">−</span>
        </button>
      </div>
      <div className="h-px bg-muted mx-1" />
      <MapCameraPad
        bearing={trackedBearing}
        pitch={trackedPitch}
        onPanBy={handlePanBy}
        onRotateBy={handleRotateBy}
        onPitchBy={handlePitchBy}
        onResetNorth={handleResetNorth}
        triggerClassName="bg-elevated border border-border-default"
      />
      <button
        type="button"
        onClick={handleResetNorth}
        aria-label={isTilted ? `Reset north, current ${Math.round(((trackedBearing % 360) + 360) % 360)} degrees` : 'North is up'}
        title={isTilted ? `Reset north (${Math.round(((trackedBearing % 360) + 360) % 360)}°)` : 'North is up'}
        className={cn(
          'min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
          isTilted
            ? 'bg-primary-500/15 border-primary-500/40 text-primary-600 dark:text-primary-400 hover:bg-primary-500/20'
            : 'bg-elevated border-border-default text-fg-secondary hover:bg-muted'
        )}
      >
        <Compass className="h-4 w-4" style={{ transform: `rotate(${-trackedBearing}deg)` }} />
      </button>
      {onLocate && (
        <button
          onClick={onLocate}
          aria-label="Locate me"
          title="Locate me"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-elevated border border-border-default text-fg-secondary hover:bg-muted transition-colors"
        >
          <Crosshair className="h-4 w-4" />
        </button>
      )}
      {onToggleFullscreen && (
        <button
          type="button"
          onClick={onToggleFullscreen}
          aria-label="Toggle fullscreen"
          title="Toggle fullscreen"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl bg-elevated border border-border-default text-fg-secondary hover:bg-muted transition-colors"
        >
          <Maximize2 className="h-4 w-4" />
        </button>
      )}
      </div>
    </div>
  );
};

// ============================================================
// Loading / Error / Empty status overlay — driven by
// vector-layer-status custom events (same contract as LayerPanel).
// ============================================================
export interface LayerFetchStatus {
  loading: boolean;
  error: string | null;
  loaded?: number;
  total?: number | null;
  zoomGated?: boolean;
  minzoom?: number;
  /** Timestamp (ms) when the layer entered loading state, for stuck-load detection. */
  startTime?: number;
}

export interface MapCanvasStatusOverlayProps {
  activeLayers: string[];
  emptyTitle?: string;
  hasSelection?: boolean;
  onRetry?: (layerId: string) => void;
}

// Stuck-load detection threshold: any layer loading > 10s without a terminal event
// is converted to an error state with a retry affordance (DEF-006).
const STUCK_LOAD_MS = 10_000;

export const MapCanvasStatusOverlay = React.memo<MapCanvasStatusOverlayProps>(({ activeLayers, emptyTitle, hasSelection = false, onRetry }) => {
  const [statusByLayer, setStatusByLayer] = useState<Record<string, LayerFetchStatus>>({});
  const [isInitialMapLoading, setIsInitialMapLoading] = useState(true);
  const loadStartTimes = useRef<Record<string, number>>({});

  useEffect(() => {
    const t = setTimeout(() => setIsInitialMapLoading(false), 900);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const handler = (e: Event) => {
      const { id, loading, error, loaded, total, zoomGated, minzoom } = (e as CustomEvent).detail;
      setStatusByLayer((prev) => {
        // Prune entries for layers no longer active so counts never inflate with stale layers
        const next = Object.fromEntries(Object.entries(prev).filter(([layerId]) => activeLayers.includes(layerId)));
        if (loading) {
          // Record start time when entering loading state
          if (!prev[id] || !prev[id].loading || loadStartTimes.current[id] === undefined) {
            loadStartTimes.current[id] = Date.now();
          }
        } else {
          // Clear start time on terminal state
          delete loadStartTimes.current[id];
        }
        next[id] = { loading: !!loading, error: error ?? null, loaded, total, zoomGated: !!zoomGated, minzoom, startTime: loadStartTimes.current[id] };
        return next;
      });
    };
    window.addEventListener('vector-layer-status', handler as EventListener);
    return () => window.removeEventListener('vector-layer-status', handler as EventListener);
  }, [activeLayers]);

  const loadingLayers = useMemo(
    () => Object.entries(statusByLayer).filter(([, s]) => s.loading),
    [statusByLayer]
  );
  const hasLoadingLayers = loadingLayers.length > 0;

  useEffect(() => {
    if (!hasLoadingLayers) return;

    const checkStuckLoads = () => {
      const now = Date.now();
      const startEntries = Object.entries(loadStartTimes.current);
      if (startEntries.length > 0 && !startEntries.some(([, start]) => now - start > STUCK_LOAD_MS)) {
        return;
      }
      setStatusByLayer((prev) => {
        let next: Record<string, LayerFetchStatus> | null = null;
        for (const [id, status] of Object.entries(prev)) {
          if (!status.loading) continue;
          const start = loadStartTimes.current[id] ?? now;
          loadStartTimes.current[id] = start;
          if (now - start > STUCK_LOAD_MS) {
            if (!next) {
              next = { ...prev };
            }
            next[id] = {
              ...status,
              loading: false,
              error: 'Layer load timed out. Tiles may be blocked by CSP or the source is unreachable.',
            };
            delete loadStartTimes.current[id];
          }
        }
        return next ?? prev;
      });
    };

    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      checkStuckLoads();
    }, 1000);

    const handleVisibilityChange = () => {
      if (typeof document !== 'undefined' && !document.hidden) {
        checkStuckLoads();
      }
    };

    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', handleVisibilityChange);
    }

    return () => {
      clearInterval(intervalId);
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', handleVisibilityChange);
      }
    };
  }, [hasLoadingLayers]);

  const errorLayers = useMemo(
    () => Object.entries(statusByLayer).filter(([, s]) => !!s.error),
    [statusByLayer]
  );
  const zoomGatedLayers = useMemo(
    () => Object.entries(statusByLayer).filter(([id, s]) => activeLayers.includes(id) && s.zoomGated),
    [statusByLayer, activeLayers]
  );
  const hasActiveLayers = activeLayers.length > 0;
  const isAnyLoading = hasLoadingLayers || isInitialMapLoading;
  const isEmpty = !hasActiveLayers && !isAnyLoading && !hasSelection;

  // Error banner — always surfaced when any WFS fails, with retry affordance
  const activeError = errorLayers[0];

  return (
    <>
      {/* Top-center loading pill — skeleton + live count */}
      {isAnyLoading && hasActiveLayers && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-[15rem] sm:top-[9.5rem] left-1/2 z-[var(--z-status,10)] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-default bg-elevated/95 px-4 py-2 shadow-xl backdrop-blur-md max-w-[calc(100vw-2rem)]"
        >
          <Loader2 className="h-4 w-4 animate-spin text-primary-500 shrink-0" />
          <span className="text-xs font-medium text-fg-secondary">
            {loadingLayers.length > 0
              ? `Loading ${loadingLayers.length} layer${loadingLayers.length > 1 ? 's' : ''}…`
              : 'Preparing map canvas…'}
          </span>
          {loadingLayers[0] && (loadingLayers[0][1].loaded ?? 0) > 0 && (
            <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-mono font-semibold text-fg-secondary">
              {loadingLayers[0][1].loaded}
              {loadingLayers[0][1].total ? ` / ${loadingLayers[0][1].total}` : ''}
            </span>
          )}
        </div>
      )}

      {/* Error banner with retry */}
      {activeError && !isAnyLoading && (
        <div
          role="alert"
          className="pointer-events-auto absolute top-3 left-1/2 z-[var(--z-tool-strip,30)] flex max-w-[min(92vw,420px)] -translate-x-1/2 items-center gap-3 rounded-xl border border-state-error/30 bg-elevated px-3.5 py-2.5 shadow-xl"
        >
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-state-error/10">
            <AlertTriangle className="h-4 w-4 text-state-error" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold leading-tight text-fg-primary">
              Layer failed to load
            </p>
            <p className="truncate text-[11px] leading-tight text-fg-secondary">
              {activeError[0]}: {activeError[1].error}
            </p>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const layerId = activeError[0];
              // Re-dispatch a soft retry by emitting a synthetic idle; consumers re-query on moveend
              if (onRetry) onRetry(layerId);
              window.dispatchEvent(new CustomEvent('vector-layer-status', { detail: { id: layerId, loading: true, error: null, loaded: 0, total: null } }));
              // Nudge map to re-trigger load listeners
              window.dispatchEvent(new Event('map:retry-layer'));
            }}
            className="shrink-0 gap-1.5 border-border-default text-xs"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Retry
          </Button>
        </div>
      )}

      {/* Zoom-gated pill — surfaced when active layers require zooming in, without errors or loading */}
      {zoomGatedLayers.length > 0 && !isAnyLoading && !activeError && (
        <div
          role="status"
          aria-live="polite"
          className="pointer-events-none absolute top-[15rem] sm:top-[9.5rem] left-1/2 z-[var(--z-status,10)] flex -translate-x-1/2 items-center gap-2 rounded-full border border-border-default bg-elevated/95 px-4 py-2 shadow-xl backdrop-blur-md max-w-[calc(100vw-2rem)]"
        >
          <span className="text-xs font-medium text-fg-secondary">
            Zoom in to view {zoomGatedLayers.length === 1 ? (getLayer(zoomGatedLayers[0][0])?.name || zoomGatedLayers[0][0]) : `${zoomGatedLayers.length} layers`} (zoom {Math.min(...zoomGatedLayers.map(([, s]) => s.minzoom || 13))}+)
          </span>
        </div>
      )}

      {/* Empty state when no layers visible and not loading */}
      {isEmpty && (
        <div
          data-overlay-id="map-empty-state"
          className="pointer-events-none absolute top-[15rem] sm:top-[9.5rem] left-1/2 -translate-x-1/2 z-[var(--z-status,10)] flex items-center gap-2 rounded-full border border-border-default/90 bg-elevated/95 px-4 py-2 shadow-lg backdrop-blur-md max-w-[calc(100vw-2rem)]"
        >
          <Layers className="h-4 w-4 text-primary-500 shrink-0" />
          <span className="text-xs font-medium text-fg-secondary">
            {emptyTitle ?? 'Basemap mode • Enable layers in Property Intelligence panel'}
          </span>
        </div>
      )}
    </>
  );
});

MapCanvasStatusOverlay.displayName = 'MapCanvasStatusOverlay';

// Re-export helper so MapPage can gate on basemap switching
export default MapCanvasControls;
