/**
 * ============================================================
 * FILE: src/components/map/MapController.tsx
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
 *   - Quota warnings are informational, not blocking.
 *   - Supports className and style props for responsive dynamic docking without collision.
 *   - Default isMinimized set to true to preserve unobstructed map canvas.
 *
 * AI AGENT NOTES:
 *   - Delegate heavy logic to hooks; keep controller thin.
 * ============================================================
 */
import React from 'react';
import { MapRef } from 'react-map-gl/maplibre';
import { useQuotaMonitor } from '@/hooks/useQuotaMonitor';
import { MapPresetSelector } from './MapPresetSelector';
import { ZoomIn, ZoomOut, Maximize2, Minimize2, ShieldAlert, Sparkles, AlertTriangle, Target, Car, Compass } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

interface MapControllerProps {
  mapRef: React.RefObject<MapRef | null>;
  baseMap: "satellite" | "hybrid" | "terrain" | "roadmap";
  setBaseMap: (map: "satellite" | "hybrid" | "terrain" | "roadmap") => void;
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
  style
}) => {
  const [isMinimized, setIsMinimized] = React.useState(true);
  const { apiCallsCount, quotaLimit, isNearingLimit, isExceeded, recordApiCall } = useQuotaMonitor();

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

  const MAP_TYPES: Array<{ id: typeof baseMap; label: string }> = [
    { id: 'hybrid', label: 'Hybrid' },
    { id: 'satellite', label: 'Satellite' },
    { id: 'roadmap', label: 'Roadmap' },
    { id: 'terrain', label: 'Terrain' },
  ];

  if (isMinimized) {
    return (
      <div 
        style={style}
        className={cn(
          "absolute bottom-6 right-20 z-30 bg-surface-950/95 border border-surface-800 rounded-2xl shadow-2xl p-2 flex items-center gap-2 backdrop-blur-md font-sans pointer-events-auto transition-all duration-300",
          className
        )}
        aria-label="Map Controller Minimized"
      >
        <button
          onClick={() => {
            setIsMinimized(false);
            window.dispatchEvent(new CustomEvent('capewise:hud:exclusive-expand', { detail: { source: 'map-controller' } }));
          }}
          className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-surface-900 hover:bg-surface-800 text-xs font-bold text-surface-200 transition-colors cursor-pointer"
          title="Expand Map Controller Engine"
        >
          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
          <span className="font-mono text-[10px] uppercase text-primary-400">Controls</span>
        </button>
        <div className="flex items-center gap-1">
          <button
            onClick={handleZoomIn}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleZoomOut}
            className="w-7 h-7 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div 
      style={style}
      className={cn(
        "absolute bottom-16 right-4 z-40 bg-surface-950/95 border border-surface-800 rounded-2xl shadow-[0_10px_35px_-5px_rgba(0,0,0,0.85)] p-4 flex flex-col gap-3.5 backdrop-blur-md max-w-sm font-sans pointer-events-auto transition-all duration-300",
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
              <span className="relative flex h-2 w-2">
                <span className={cn(
                  "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                  isExceeded ? "bg-rose-400" : isNearingLimit ? "bg-amber-400" : "bg-emerald-400"
                )}></span>
                <span className={cn(
                  "relative inline-flex rounded-full h-2 w-2",
                  isExceeded ? "bg-rose-500" : isNearingLimit ? "bg-amber-500" : "bg-emerald-500"
                )}></span>
              </span>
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
              <Sparkles className="w-3.5 h-3.5 text-primary-400" /> API Requests Limit
            </span>
            <span>{apiCallsCount} / {quotaLimit}</span>
          </div>
          <div className="w-full bg-surface-950 rounded-full h-2 overflow-hidden border border-surface-900">
            <div 
              className={cn(
                "h-full rounded-full transition-all duration-300",
                isExceeded ? "bg-rose-500" : isNearingLimit ? "bg-amber-500" : "bg-primary-500"
              )}
              style={{ width: `${Math.min((apiCallsCount / quotaLimit) * 100, 100)}%` }}
            />
          </div>
          
          {/* warning notices */}
          {isExceeded ? (
            <div className="flex items-center gap-1.5 text-[9px] text-rose-400 font-medium mt-1">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span>Daily limits reached! Routing to local fallback cache.</span>
            </div>
          ) : isNearingLimit ? (
            <div className="flex items-center gap-1.5 text-[9px] text-amber-500 font-medium mt-1">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Warning: Approaching 80% limit thresholds.</span>
            </div>
          ) : (
            <span className="text-[9px] text-surface-500 font-mono">Standard enterprise allocation active</span>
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
                duration: 500
              });
            }
          }}
          currentViewport={currentViewport}
        />
      </div>

      {/* 3. Base Map Selection Grids */}
      <div className="flex flex-col gap-2 pt-1">
        <span className="text-[9px] uppercase font-bold tracking-widest text-surface-500 font-mono">
          Basemap Projection Layer
        </span>
        <div className="grid grid-cols-4 gap-1.5 bg-surface-900 p-1 rounded-xl border border-surface-900">
          {MAP_TYPES.map((type) => {
            const isSel = baseMap === type.id;
            return (
              <button
                key={type.id}
                onClick={() => {
                  setBaseMap(type.id);
                  recordApiCall(3); // BaseMap switch increments API tracking
                }}
                className={cn(
                  "py-1.5 px-0.5 rounded-lg text-[10px] font-bold text-center border transition-all cursor-pointer font-mono",
                  isSel
                    ? "bg-primary-500/20 border-primary-500/40 text-primary-300"
                    : "bg-transparent border-transparent text-surface-400 hover:text-white"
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
                setActiveLayers(activeLayers.filter(l => l !== 'google-traffic'));
              } else {
                setActiveLayers([...activeLayers, 'google-traffic']);
              }
            }}
            className={cn(
              "flex items-center gap-1.5 border-surface-800 font-medium shrink-0 cursor-pointer transition-all",
              activeLayers.includes('google-traffic')
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.3)]"
                : "bg-surface-950 text-surface-300 hover:text-white"
            )}
            title="Toggle Google Maps Live Traffic Overlay"
          >
            <Car className={cn("w-3.5 h-3.5", activeLayers.includes('google-traffic') ? "text-emerald-400" : "text-surface-400")} />
            <span className="text-xs leading-none">Traffic</span>
          </Button>

          {/* Fullscreen Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsMapFullscreen(!isMapFullscreen)}
            className="flex items-center gap-1.5 bg-surface-950 border-surface-800 text-surface-300 hover:text-white shrink-0 font-medium cursor-pointer"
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
              className={cn(
                "flex items-center gap-1.5 border-surface-800 font-medium shrink-0 cursor-pointer",
                showCrosshair
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/20"
                  : "bg-surface-950 text-surface-300 hover:text-white"
              )}
              title="Toggle Crosshair Overlay"
            >
              <Target className={cn("w-3.5 h-3.5", showCrosshair ? "text-rose-400" : "text-surface-400")} />
              <span className="text-xs leading-none">Crosshair</span>
            </Button>
          )}

          {/* Quick Compass Reset North Button */}
          {onSetBearingPitch && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => onSetBearingPitch(0, 0)}
              className={cn(
                "flex items-center gap-1.5 border-surface-800 font-medium shrink-0 transition-all cursor-pointer",
                (Math.abs(bearing) > 0.5 || pitch > 0.5)
                  ? "bg-rose-500/10 border-rose-500/40 text-rose-400 hover:bg-rose-500/20"
                  : "bg-surface-950 text-surface-300 hover:text-white"
              )}
              title={`Reset Orientation to North (Current: ${Math.round(((bearing % 360) + 360) % 360)}°, Pitch: ${Math.round(pitch)}°)`}
            >
              <Compass
                className="w-3.5 h-3.5 text-rose-400 transition-transform duration-200"
                style={{ transform: `rotate(${-bearing}deg)` }}
              />
              <span className="text-xs leading-none font-mono">
                {Math.abs(bearing) > 0.5 || pitch > 0.5 ? `${Math.round(((bearing % 360) + 360) % 360)}° N` : "North"}
              </span>
            </Button>
          )}
        </div>

        {/* Zoom Operators */}
        <div className="flex items-center gap-1 bg-surface-900 p-0.5 rounded-xl border border-surface-800 shrink-0">
          <button
            onClick={handleZoomIn}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-surface-800" />
          <button
            onClick={handleZoomOut}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-surface-400 hover:text-white hover:bg-surface-800 transition-colors cursor-pointer"
            title="Zoom Out"
            aria-label="Zoom Out"
          >
            <ZoomOut className="w-4 h-4" />
          </button>
        </div>
      </div>
    </div>
  );
};
