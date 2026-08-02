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
  onSetBearingPitch
}) => {
  const { apiCallsCount, quotaLimit, isNearingLimit, isExceeded, recordApiCall } = useQuotaMonitor();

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

  return (
    <div 
      className="absolute bottom-6 right-6 z-40 bg-slate-950/95 border border-slate-900 rounded-2xl shadow-[0_10px_35px_-5px_rgba(0,0,0,0.85)] p-4 flex flex-col gap-3.5 backdrop-blur-md max-w-sm font-sans"
      aria-label="Map Controls Overlay"
    >
      {/* 1. Header & Quota Monitor Indicator */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between border-b border-slate-900 pb-2">
          <span className="text-[10px] uppercase font-bold tracking-widest text-slate-500 font-mono">
            Map Controller Engine
          </span>
          <div className="flex items-center gap-1">
            <span className="relative flex h-2 w-2">
              <span className={cn(
                "animate-ping absolute inline-flex h-full w-full rounded-full opacity-75",
                isExceeded ? "bg-red-400" : isNearingLimit ? "bg-amber-400" : "bg-emerald-400"
              )}></span>
              <span className={cn(
                "relative inline-flex rounded-full h-2 w-2",
                isExceeded ? "bg-red-500" : isNearingLimit ? "bg-amber-500" : "bg-emerald-500"
              )}></span>
            </span>
            <span className="text-[10px] text-slate-400 font-medium font-mono">
              Live GIS Session
            </span>
          </div>
        </div>

        {/* Quota Gauge */}
        <div className="flex flex-col gap-1.5 bg-slate-900/40 border border-slate-900 rounded-xl p-2.5">
          <div className="flex items-center justify-between text-[10px] text-slate-400 font-mono">
            <span className="flex items-center gap-1 font-semibold text-slate-300">
              <Sparkles className="w-3.5 h-3.5 text-teal-400" /> API Requests Limit
            </span>
            <span>{apiCallsCount} / {quotaLimit}</span>
          </div>
          <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-900">
            <div 
              className={cn(
                "h-full rounded-full transition-all duration-300",
                isExceeded ? "bg-rose-500" : isNearingLimit ? "bg-amber-500" : "bg-teal-500"
              )}
              style={{ width: `${Math.min((apiCallsCount / quotaLimit) * 100, 100)}%` }}
            />
          </div>
          
          {/* warning notices */}
          {isExceeded ? (
            <div className="flex items-center gap-1.5 text-[9px] text-red-400 font-medium mt-1">
              <ShieldAlert className="w-3.5 h-3.5 text-rose-500 shrink-0" />
              <span>Daily limits reached! Routing to local fallback cache.</span>
            </div>
          ) : isNearingLimit ? (
            <div className="flex items-center gap-1.5 text-[9px] text-amber-500 font-medium mt-1">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-500 shrink-0" />
              <span>Warning: Approaching 80% limit thresholds.</span>
            </div>
          ) : (
            <span className="text-[9px] text-slate-500 font-mono">Standard enterprise allocation active</span>
          )}
        </div>
      </div>

      {/* 2. Layer Preset Selectors & Presets */}
      <div className="flex items-center justify-between gap-3 bg-slate-900/20 border-t border-slate-900 pt-3">
        <span className="text-xs text-slate-400 font-semibold font-sans">Active Preset:</span>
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
        <span className="text-[9px] uppercase font-bold tracking-widest text-slate-500 font-mono">
          Basemap Projection Layer
        </span>
        <div className="grid grid-cols-4 gap-1.5 bg-slate-900 p-1 rounded-xl border border-slate-900">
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
                  "py-1.5 px-0.5 rounded-lg text-[10px] font-bold text-center border transition-all cursor-pointer",
                  isSel
                    ? "bg-teal-500/10 border-teal-500/30 text-teal-400"
                    : "bg-transparent border-transparent text-slate-400 hover:text-white"
                )}
              >
                {type.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. Action Utility Row (Zoom, Crosshair & Fullscreen) */}
      <div className="flex items-center justify-between gap-3 border-t border-slate-900 pt-3.5">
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
              "flex items-center gap-1.5 border-slate-800 font-medium shrink-0 cursor-pointer transition-all",
              activeLayers.includes('google-traffic')
                ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 hover:bg-emerald-500/30 shadow-[0_0_10px_rgba(16,185,129,0.3)]"
                : "bg-slate-950 text-slate-300 hover:text-white"
            )}
            title="Toggle Google Maps Live Traffic Overlay"
          >
            <Car className={cn("w-3.5 h-3.5", activeLayers.includes('google-traffic') ? "text-emerald-400" : "text-slate-400")} />
            <span className="text-xs leading-none">Traffic</span>
          </Button>

          {/* Fullscreen Toggle */}
          <Button
            variant="outline"
            size="sm"
            onClick={() => setIsMapFullscreen(!isMapFullscreen)}
            className="flex items-center gap-1.5 bg-slate-950 border-slate-800 text-slate-300 hover:text-white shrink-0 font-medium"
          >
            {isMapFullscreen ? (
              <>
                <Minimize2 className="w-3.5 h-3.5 text-[#ca8a04]" />
                <span className="text-xs leading-none">Compact</span>
              </>
            ) : (
              <>
                <Maximize2 className="w-3.5 h-3.5 text-teal-400" />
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
                "flex items-center gap-1.5 border-slate-800 font-medium shrink-0",
                showCrosshair
                  ? "bg-rose-500/10 border-rose-500/30 text-rose-400 hover:bg-rose-500/20"
                  : "bg-slate-950 text-slate-300 hover:text-white"
              )}
              title="Toggle Crosshair Overlay"
            >
              <Target className={cn("w-3.5 h-3.5", showCrosshair ? "text-rose-400" : "text-slate-400")} />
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
                "flex items-center gap-1.5 border-slate-800 font-medium shrink-0 transition-all",
                (Math.abs(bearing) > 0.5 || pitch > 0.5)
                  ? "bg-rose-500/10 border-rose-500/40 text-rose-400 hover:bg-rose-500/20"
                  : "bg-slate-950 text-slate-300 hover:text-white"
              )}
              title={`Reset Orientation to North (Current: ${Math.round(((bearing % 360) + 360) % 360)}°, Pitch: ${Math.round(pitch)}°)`}
            >
              <Compass
                className="w-3.5 h-3.5 text-rose-400 transition-transform duration-200"
                style={{ transform: `rotate(${-bearing}deg)` }}
              />
              <span className="text-xs leading-none">
                {Math.abs(bearing) > 0.5 || pitch > 0.5 ? `${Math.round(((bearing % 360) + 360) % 360)}° N` : "North"}
              </span>
            </Button>
          )}
        </div>

        {/* Zoom Operators */}
        <div className="flex items-center gap-1 bg-slate-900 p-0.5 rounded-xl border border-slate-900 shrink-0">
          <button
            onClick={handleZoomIn}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
            title="Zoom In"
            aria-label="Zoom In"
          >
            <ZoomIn className="w-4 h-4" />
          </button>
          <div className="w-px h-4 bg-slate-800" />
          <button
            onClick={handleZoomOut}
            className="w-8 h-8 rounded-lg flex items-center justify-center text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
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
