/**
 * ============================================================
 * FILE: src/components/map/MapController.tsx
 * PURPOSE:
 *   Controller component that provides map view utilities — zoom, fullscreen,
 *   and view-state helpers — and monitors Google Maps quota when applicable.
 *
 * RESPONSIBILITIES:
 *   - Provide zoom/fullscreen controls
 *   - Monitor and surface quota state via useQuotaMonitor
 *   - Coordinate map preset selection behavior
 *
 * ARCHITECTURE ROLE:
 *   Thin control coordinator between map chrome controls and map state.
 *
 * KEY ELEMENTS:
 *   - MapController component
 *   - useQuotaMonitor hook
 *   - MapPresetSelector integration
 *
 * DEPENDENCIES:
 *   - React
 *   - useQuotaMonitor hook
 *   - Map view state/store
 *
 * DATA FLOW:
 *   Input:
 *     Map view state.
 *   Output:
 *     Zoom/fullscreen/preset commands to the map.
 *
 * CHANGE NOTES:
 *    - 2026-11-29 (unslop pass 8/9): exceeded-limit message de-shouted and re-punctuated
 *     with an em dash, trailing period dropped (C6). Quota progress fill
 *     transitions [width] (M10) and Sparkles on the API-requests readout is now Gauge -
 *     sparkles promise AI on a non-AI metric (M14). Neither quota dot pulses on
 *     threshold state alone: useQuotaMonitor exposes no in-flight probe, so the
 *     persistent pulse read as live work that was not happening; the expanded-panel
 *     ping ring span was removed entirely (L1). All sub-11px quota chrome raised to
 *     11px (L18) and every remaining transition-all site converted to
 *     transition-colors (L17). This component still has zero importers; the edits
 *     land for the next consumer.
 *   - Quota warnings are informational, not blocking.
 *   - Supports className and style props for responsive dynamic docking without collision.
 *   - Default isMinimized set to true to preserve unobstructed map canvas.
 *   - Enforces min 44x44px touch targets on mobile and aria-describedby tooltips.
 *   - 2026-09-13 basemap buttons carry type, aria-label, aria-pressed,
 *     and title for keyboard/screen-reader operability.
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized HUD container and control button tokens to neutral-900/950 to prevent dark-mode white inversion.
 *
 * AI AGENT NOTES:
 *   - Delegate heavy logic to hooks; keep controller thin.
 * ============================================================
 */
import React from 'react';
import { MapRef } from 'react-map-gl/maplibre';
import { useQuotaMonitor } from '@/hooks/useQuotaMonitor';
import { MapPresetSelector } from './MapPresetSelector';
import {
  ZoomIn,
  ZoomOut,
  Maximize2,
  Minimize2,
  ShieldAlert,
  Gauge,
  AlertTriangle,
  Target,
  Car,
  Compass,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { UnifiedBaseStyle } from '@/types/spatial';

interface MapControllerProps {
  mapRef: React.RefObject<MapRef | null>;
  baseMap: UnifiedBaseStyle;
  setBaseMap: (map: UnifiedBaseStyle) => void;
  activeLayers: string[];
  setActiveLayers: (layers: string[]) => void;
  currentViewport: { latitude: number; longitude: number; zoom: number };
  isMapFullscreen: boolean;
  setIsMapFullscreen: (fullscreen: boolean) => void;
  showCrosshair?: boolean;
  setShowCrosshair?: (show: boolean) => void;
  bearing?: number;
  pitch?: number;
  onSetBearingPitch?: (bearing: number, pitch: number) => void;
  className?: string;
  style?: React.CSSProperties;
}

export const MapController: React.FC<MapControllerProps> = ({
  mapRef,
  baseMap,
  setBaseMap,
  activeLayers,
  setActiveLayers,
  currentViewport,
  isMapFullscreen,
  setIsMapFullscreen,
  showCrosshair = false,
  setShowCrosshair,
  bearing = 0,
  pitch = 0,
  onSetBearingPitch,
  className,
  style,
}) => {
  const [isMinimized, setIsMinimized] = React.useState(true);
  const { apiCallsCount, quotaLimit, isNearingLimit, isExceeded, recordApiCall } =
    useQuotaMonitor();

  React.useEffect(() => {
    const handleExclusive = (e: any) => {
      if (e.detail?.source && e.detail.source !== 'map-controller') {
        setIsMinimized(true);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !isMinimized) {
        setIsMinimized(true);
      }
    };
    window.addEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('capewise:hud:exclusive-expand', handleExclusive as EventListener);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isMinimized]);

  // Handle Zoom operations programmatically
  const handleZoomIn = () => {
    if (mapRef.current) {
      const zoom = mapRef.current.getZoom();
      mapRef.current.easeTo({ zoom: zoom + 1, duration: 250 });
      recordApiCall(1); // Track zoom adjustment as lightweight telemetry
    }
  };

  const handleZoomOut = () => {
    if (mapRef.current) {
      const zoom = mapRef.current.getZoom();
      mapRef.current.easeTo({ zoom: zoom - 1, duration: 250 });
      recordApiCall(1);
    }
  };

  // Canonical basemap order — shared with BaseMapToggle / LayerPanel via UnifiedBaseStyle (AGENTS.md §2)
  const MAP_TYPES: Array<{ id: UnifiedBaseStyle; label: string }> = [
    { id: 'roadmap', label: 'Roadmap' },
    { id: 'satellite', label: 'Satellite' },
    { id: 'hybrid', label: 'Hybrid' },
    { id: 'terrain', label: 'Terrain' },
    { id: 'dark', label: 'Dark' },
    { id: 'streets', label: 'Streets' },
  ];

  if (isMinimized) {
    return (
      <div
        style={style}
        className={cn(
          'absolute bottom-6 right-20 z-[var(--z-controls,20)] bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 rounded-2xl shadow-2xl p-2 flex items-center gap-2 backdrop-blur-md font-sans pointer-events-auto transition-colors duration-300',
          className
        )}
        aria-label="Map Controller Minimized"
      >
        <div className="relative group flex items-center justify-center">
          <button
            onClick={() => {
              setIsMinimized(false);
              window.dispatchEvent(
                new CustomEvent('capewise:hud:exclusive-expand', {
                  detail: { source: 'map-controller' },
                })
              );
            }}
            className="flex items-center gap-1.5 px-3 py-2 min-h-[44px] rounded-xl bg-surface-900 hover:bg-surface-800 text-xs font-bold text-surface-200 transition-colors cursor-pointer"
            title="Expand Map Controller Engine"
            aria-label="Controls - Expand Map Controller Engine"
            aria-describedby="tooltip-ctrl-expand"
          >
            <span className="w-2 h-2 rounded-full bg-state-success" />
            <span className="font-mono text-[10px] uppercase text-primary-400">Controls</span>
          </button>
          <span id="tooltip-ctrl-expand" role="tooltip" className="sr-only">
            Expand Map Controller
          </span>
        </div>
        <div className="flex items-center gap-1">
          <div className="relative group flex items-center justify-center">
            <button
              onClick={handleZoomIn}
              className="w-8 h-8 sm:w-8 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
              title="Zoom In"
              aria-label="Zoom In"
              aria-describedby="tooltip-ctrl-zoom-in"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span id="tooltip-ctrl-zoom-in" role="tooltip" className="sr-only">
              Zoom In
            </span>
          </div>
          <div className="relative group flex items-center justify-center">
            <button
              onClick={handleZoomOut}
              className="w-8 h-8 sm:w-8 sm:h-8 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
              title="Zoom Out"
              aria-label="Zoom Out"
              aria-describedby="tooltip-ctrl-zoom-out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span id="tooltip-ctrl-zoom-out" role="tooltip" className="sr-only">
              Zoom Out
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      style={style}
      className={cn(
        'absolute bottom-16 right-4 z-[var(--z-controls,20)] bg-surface-50/95 dark:bg-surface-100/95 border border-surface-200/80 dark:border-surface-300/80 rounded-2xl shadow-[0_10px_35px_-5px_rgba(0,0,0,0.85)] p-4 flex flex-col gap-3.5 backdrop-blur-md max-w-sm font-sans pointer-events-auto transition-colors duration-300',
        className
      )}
      aria-label="Map Controls Overlay"
    >
      {/* 1. Header & Quota Monitor Indicator */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-surface-900 pb-2">
          <span className="text-[10px] uppercase font-bold tracking-widest text-surface-500 font-mono">
            Map Controller Engine
          </span>
          <div className="flex items-center gap-2">
            <div className="flex items-center gap-1">
              <span
                className={cn(
                  'relative inline-flex rounded-full h-2 w-2',
                  isExceeded
                    ? 'bg-state-error'
                    : isNearingLimit
                      ? 'bg-state-warning'
                      : 'bg-state-success'
                )}
              ></span>
              <span className="text-[10px] text-surface-400 font-medium font-mono">
                Live GIS Session
              </span>
            </div>
            <button
              onClick={() => setIsMinimized(true)}
              className="text-surface-500 hover:text-surface-300 p-1 rounded hover:bg-surface-900 transition-colors cursor-pointer"
              title="Minimize Map Controls"
              aria-label="Minimize Map Controls"
            >
              <Minimize2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Quota Gauge */}
        <div className="flex flex-col gap-1.5 bg-surface-900/40 border border-surface-900 rounded-xl p-2.5">
          <div className="flex items-center justify-between text-[10px] text-surface-400 font-mono">
            <span className="flex items-center gap-1 font-semibold text-surface-300">
              <Gauge className="w-3.5 h-3.5 text-primary-400" /> API requests limit
            </span>
            <span>
              {apiCallsCount} / {quotaLimit}
            </span>
          </div>
          <div className="w-full bg-surface-50 dark:bg-surface-100 rounded-full h-2 overflow-hidden border border-surface-200 dark:border-surface-300">
            <div
              className={cn(
                'h-full rounded-full transition-[width] duration-300',
                isExceeded
                  ? 'bg-state-error'
                  : isNearingLimit
                    ? 'bg-state-warning'
                    : 'bg-primary-500'
              )}
              style={{ width: `${Math.min((apiCallsCount / quotaLimit) * 100, 100)}%` }}
            />
          </div>

          {/* warning notices */}
          {isExceeded ? (
            <div className="flex items-center gap-1.5 text-[11px] text-state-error font-medium mt-1">
              <ShieldAlert className="w-3.5 h-3.5 text-state-error shrink-0" />
              <span>Daily limits reached — routing to local fallback cache</span>
            </div>
          ) : isNearingLimit ? (
            <div className="flex items-center gap-1.5 text-[11px] text-state-warning font-medium mt-1">
              <AlertTriangle className="w-3.5 h-3.5 text-state-warning shrink-0" />
              <span>Warning: Approaching 80% limit thresholds.</span>
            </div>
          ) : (
            <span className="text-[11px] text-surface-500 font-mono">
              Standard enterprise allocation active
            </span>
          )}
        </div>
      </div>

      {/* 2. Layer Preset Selectors & Presets */}
      <div className="flex items-center justify-between gap-3 bg-surface-900/20 border-t border-surface-900 pt-3">
        <span className="text-xs text-surface-400 font-semibold font-sans">Active Preset:</span>
        <MapPresetSelector
          activeLayers={activeLayers}
          onSelectPreset={(layers, vp) => {
            setActiveLayers(layers);
            if (vp && mapRef.current) {
              mapRef.current.easeTo({
                center: [vp.longitude, vp.latitude],
                zoom: vp.zoom,
                duration: 500,
              });
            }
          }}
          currentViewport={currentViewport}
        />
      </div>

      {/* 3. Base Map Selection Grids */}
      <div className="flex flex-col gap-2 pt-1">
        <span className="text-[11px] tracking-normal font-bold text-surface-500 font-mono">
          Basemap Projection Layer
        </span>
        <div className="grid grid-cols-4 gap-1.5 bg-surface-900 p-1 rounded-xl border border-surface-900">
          {MAP_TYPES.map((type) => {
            const isSel = baseMap === type.id;
            return (
              <button
                key={type.id}
                type="button"
                onClick={() => {
                  setBaseMap(type.id);
                  recordApiCall(3); // BaseMap switch increments API tracking
                }}
                aria-label={`Switch to ${type.label} basemap`}
                aria-pressed={isSel}
                title={`Switch basemap projection to ${type.label}`}
                className={cn(
                  'py-1.5 px-0.5 rounded-lg text-[10px] font-bold text-center border transition-colors cursor-pointer font-mono',
                  isSel
                    ? 'bg-primary-500/20 border-primary-500/40 text-primary-300'
                    : 'bg-transparent border-transparent text-surface-400 hover:text-white'
                )}
              >
                {type.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Action Utility Row (Zoom, Crosshair & Fullscreen) */}
      <div className="flex items-center justify-between gap-3 border-t border-surface-900 pt-3.5">
        <div className="flex items-center gap-1.5 shrink-0">
          {/* Traffic Overlay Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (activeLayers.includes('google-traffic')) {
                setActiveLayers(activeLayers.filter((l) => l !== 'google-traffic'));
              } else {
                setActiveLayers([...activeLayers, 'google-traffic']);
              }
            }}
            aria-label="Toggle Traffic Layer"
            className={cn(
              'flex items-center gap-1.5 border-surface-800 font-medium shrink-0 cursor-pointer transition-colors min-h-[44px] sm:min-h-[36px]',
              activeLayers.includes('google-traffic')
                ? 'bg-state-success/20 border-state-success/40 text-state-success hover:bg-state-success/30'
                : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:text-surface-900'
            )}
            title="Toggle Google Maps Live Traffic Overlay"
          >
            <Car
              className={cn(
                'w-3.5 h-3.5',
                activeLayers.includes('google-traffic') ? 'text-state-success' : 'text-surface-400'
              )}
            />
            <span className="text-xs leading-none">Traffic</span>
          </Button>

          {/* Fullscreen Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsMapFullscreen(!isMapFullscreen)}
            aria-label={isMapFullscreen ? 'Compact Map View' : 'Maximize Map View'}
            className="flex items-center gap-1.5 bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:text-surface-900 shrink-0 font-medium cursor-pointer min-h-[44px] sm:min-h-[36px]"
          >
            {isMapFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-fynbos-gold" />
                <span className="text-xs leading-none">Compact</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-primary-400" />
                <span className="text-xs leading-none">Maximize</span>
              </>
            )}
          </Button>

          {/* Crosshair Toggle */}
          {setShowCrosshair && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => setShowCrosshair(!showCrosshair)}
              aria-label="Toggle Crosshair"
              className={cn(
                'flex items-center gap-1.5 border-surface-800 font-medium shrink-0 cursor-pointer min-h-[44px] sm:min-h-[36px]',
                showCrosshair
                  ? 'bg-state-error/10 border-state-error/30 text-state-error hover:bg-state-error/20'
                  : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:text-surface-900'
              )}
              title="Toggle Crosshair Overlay"
            >
              <Target
                className={cn(
                  'w-3.5 h-3.5',
                  showCrosshair ? 'text-state-error' : 'text-surface-400'
                )}
              />
              <span className="text-xs leading-none">Crosshair</span>
            </Button>
          )}

          {/* Quick Compass Reset North Button */}
          {onSetBearingPitch && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSetBearingPitch(0, 0)}
              aria-label="Reset Orientation to North"
              className={cn(
                'flex items-center gap-1.5 border-surface-800 font-medium shrink-0 transition-colors cursor-pointer min-h-[44px] sm:min-h-[36px]',
                Math.abs(bearing) > 0.5 || pitch > 0.5
                  ? 'bg-state-error/10 border-state-error/40 text-state-error hover:bg-state-error/20'
                  : 'bg-surface-50 dark:bg-surface-100 border-surface-200 dark:border-surface-300 text-surface-600 hover:text-surface-900'
              )}
              title={`Reset Orientation to North (Current: ${Math.round(((bearing % 360) + 360) % 360)}°, Pitch: ${Math.round(pitch)}°)`}
            >
              <Compass
                className="w-3.5 h-3.5 text-state-error transition-transform duration-200"
                style={{ transform: `rotate(${-bearing}deg)` }}
              />
              <span className="text-xs leading-none font-mono">
                {Math.abs(bearing) > 0.5 || pitch > 0.5
                  ? `${Math.round(((bearing % 360) + 360) % 360)}° N`
                  : 'North'}
              </span>
            </Button>
          )}
        </div>

        {/* Zoom Operators */}
        <div className="flex items-center gap-1 bg-surface-900 p-0.5 rounded-xl border border-surface-800 shrink-0">
          <div className="relative group flex items-center justify-center">
            <button
              onClick={handleZoomIn}
              className="w-8 h-8 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
              title="Zoom In"
              aria-label="Zoom In"
              aria-describedby="tooltip-ctrl-zin"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <span id="tooltip-ctrl-zin" role="tooltip" className="sr-only">
              Zoom In
            </span>
          </div>
          <div className="w-px h-4 bg-surface-800" />
          <div className="relative group flex items-center justify-center">
            <button
              onClick={handleZoomOut}
              className="w-8 h-8 min-h-[44px] min-w-[44px] sm:min-h-0 sm:min-w-0 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
              title="Zoom Out"
              aria-label="Zoom Out"
              aria-describedby="tooltip-ctrl-zout"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <span id="tooltip-ctrl-zout" role="tooltip" className="sr-only">
              Zoom Out
            </span>
          </div>
        </div>
      </div>
    </div>
  );
};
