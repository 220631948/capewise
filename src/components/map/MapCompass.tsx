/**
 * ============================================================
 * FILE: src/components/map/MapCompass.tsx
 * PURPOSE:
 *   Compass control that displays the map's current bearing and resets north,
 *   plus pitch controls for the 3D view. Overlays the map for orientation
 *   management.
 *
 * RESPONSIBILITIES:
 *   - Show current bearing/pitch state
 *   - Reset bearing to north on click
 *   - Adjust pitch via controls
 *
 * ARCHITECTURE ROLE:
 *   Map chrome navigation control bound to the map view state.
 *
 * KEY ELEMENTS:
 *   - MapCompass component
 *   - Bearing/pitch state + callbacks
 *
 * DEPENDENCIES:
 *   - React
 *   - lucide-react icons
 *   - Map view state/store
 *
 * DATA FLOW:
 *   Input:
 *     Current bearing/pitch.
 *   Output:
 *     Bearing reset / pitch change commands.
 *
 * CHANGE NOTES:
 *   - Bearing display rotates with the map; reset returns to 0.
 *   - 2026-09-05 a11y: labeled reset-north dial; made expand row keyboard-operable with aria-expanded.
 *
 * AI AGENT NOTES:
 *   - Coordinate rotation visuals with the map's transform.
 * ============================================================
 */
import React, { useState } from 'react';
import { RotateCcw, RotateCw, Box, Navigation, ChevronDown, ChevronUp } from 'lucide-react';
import { cn } from '@/lib/utils';

interface MapCompassProps {
  bearing: number;
  pitch: number;
  onResetNorth: () => void;
  onSetBearingPitch: (bearing: number, pitch: number) => void;
  className?: string;
}

export const MapCompass: React.FC<MapCompassProps> = ({
  bearing = 0,
  pitch = 0,
  onResetNorth,
  onSetBearingPitch,
  className
}) => {
  const [isExpanded, setIsExpanded] = useState(false);

  // Normalize bearing to 0-360 for display
  const normalizedBearing = ((bearing % 360) + 360) % 360;

  // Cardinal direction text
  const getCardinalDirection = (deg: number) => {
    if (deg >= 337.5 || deg < 22.5) return 'N';
    if (deg >= 22.5 && deg < 67.5) return 'NE';
    if (deg >= 67.5 && deg < 112.5) return 'E';
    if (deg >= 112.5 && deg < 157.5) return 'SE';
    if (deg >= 157.5 && deg < 202.5) return 'S';
    if (deg >= 202.5 && deg < 247.5) return 'SW';
    if (deg >= 247.5 && deg < 292.5) return 'W';
    return 'NW';
  };

  const cardinalText = getCardinalDirection(normalizedBearing);
  const isRotatedOrTilted = Math.abs(bearing) > 0.5 || pitch > 0.5;

  const handleRotate = (delta: number) => {
    const newBearing = (bearing + delta) % 360;
    onSetBearingPitch(newBearing, pitch);
  };

  const handleToggle3D = () => {
    if (pitch > 5) {
      onSetBearingPitch(bearing, 0);
    } else {
      onSetBearingPitch(bearing > 0 ? bearing : 30, 55);
    }
  };

  return (
    <div
      className={cn(
        "bg-surface-950/90 hover:bg-surface-950 border border-surface-800/80 rounded-2xl p-2.5 shadow-2xl backdrop-blur-md transition-all text-white flex flex-col items-center gap-2 group select-none",
        isExpanded ? "w-52" : "w-auto",
        className
      )}
      aria-label="Cape Town Spatial Orientation Compass"
    >
      {/* Top Header Row with Dial & Reset */}
      <div className="flex items-center gap-2.5 w-full justify-between">
        {/* Interactive 3D Compass Dial */}
        <div className="relative w-11 h-11 flex items-center justify-center shrink-0">
          <button
            type="button"
            onClick={onResetNorth}
            className="relative w-11 h-11 rounded-full bg-surface-900 border border-surface-700/80 hover:border-rose-500/60 flex items-center justify-center shrink-0 transition-all hover:scale-105 active:scale-95 group/dial shadow-inner focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            title="Click to Reset North (bearing: 0°, pitch: 0°)"
            aria-label="Reset map orientation to true north"
          >
            {/* Rotatable Compass Needle */}
            <div
              className="relative w-7 h-7 flex items-center justify-center transition-transform duration-200 ease-out"
              style={{
                transform: `rotate(${-bearing}deg) rotateX(${pitch * 0.5}deg)`,
                transformStyle: 'preserve-3d'
              }}
            >
              {/* North Red Arrowhead */}
              <div className="absolute top-0 w-0 h-0 border-x-[4px] border-x-transparent border-b-[12px] border-b-rose-500 drop-shadow-[0_0_6px_rgba(244,63,94,0.8)]" />
              {/* South Silver Arrowhead */}
              <div className="absolute bottom-0 w-0 h-0 border-x-[4px] border-x-transparent border-t-[12px] border-t-surface-300" />
              {/* Center Pivot Pin */}
              <div className="w-1.5 h-1.5 rounded-full bg-surface-50 shadow-md z-10 border border-surface-900" />
            </div>

            {/* Reset North Glow Indicator if non-zero */}
            {isRotatedOrTilted && (
              <span className="absolute -top-1 -right-1 flex h-2.5 w-2.5">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75"></span>
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500"></span>
              </span>
            )}
          </button>

          {/* Outer Degree Ticks Ring (Overlay placed outside button for WCAG 2.5.3 compliance) */}
          <div
            aria-hidden="true"
            className="absolute inset-0 rounded-full border border-dashed border-surface-700/60 transition-transform duration-300 pointer-events-none"
            style={{ transform: `rotate(${-bearing}deg)` }}
          >
            <span aria-hidden="true" className="absolute top-0.5 left-1/2 -translate-x-1/2 text-[7px] font-bold text-rose-500 font-mono">N</span>
            <span aria-hidden="true" className="absolute bottom-0.5 left-1/2 -translate-x-1/2 text-[7px] font-bold text-surface-400 font-mono">S</span>
            <span aria-hidden="true" className="absolute right-0.5 top-1/2 -translate-y-1/2 text-[7px] font-bold text-surface-400 font-mono">E</span>
            <span aria-hidden="true" className="absolute left-0.5 top-1/2 -translate-y-1/2 text-[7px] font-bold text-surface-400 font-mono">W</span>
          </div>
        </div>

        {/* Orientation Status Summary */}
        <div
          className="flex flex-col flex-1 min-w-0 cursor-pointer rounded-md p-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          onClick={() => setIsExpanded(!isExpanded)}
          role="button"
          tabIndex={0}
          aria-expanded={isExpanded}
          aria-label={isExpanded ? "Collapse orientation details" : "Expand orientation details"}
          title={isExpanded ? "Collapse orientation details" : "Expand orientation details"}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              setIsExpanded(!isExpanded);
            }
          }}
        >
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-white font-mono tracking-tight">
              {Math.round(normalizedBearing)}° {cardinalText}
            </span>
            {pitch > 0 && (
              <span className="text-[9px] bg-primary-500/20 text-primary-300 border border-primary-500/40 px-1 py-0.2 rounded font-mono font-bold">
                {Math.round(pitch)}° 3D
              </span>
            )}
          </div>
          <span className="text-[9px] text-surface-400 truncate font-sans">
            {pitch > 0 ? "3D Perspective View" : "Cape Town True North"}
          </span>
        </div>

        {/* Expand / Controls Toggle Button */}
        <button
          type="button"
          onClick={() => setIsExpanded(!isExpanded)}
          className="p-1 rounded-lg hover:bg-surface-800 text-surface-400 hover:text-white transition-colors shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          title={isExpanded ? "Collapse controls" : "Expand orientation controls"}
          aria-label={isExpanded ? "Collapse controls" : "Expand orientation controls"}
        >
          {isExpanded ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
        </button>
      </div>

      {/* Expanded Controls Drawer */}
      {isExpanded && (
        <div className="w-full pt-2 border-t border-surface-800/80 flex flex-col gap-2 animate-in fade-in duration-200">
          {/* Quick Rotation & Tilt Buttons */}
          <div className="grid grid-cols-3 gap-1 w-full">
            <button
              type="button"
              onClick={() => handleRotate(-45)}
              className="p-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 border border-surface-800 text-surface-300 hover:text-white text-[10px] font-mono flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Rotate 45° CCW"
              aria-label="-45° (Rotate 45 degrees counter-clockwise)"
            >
              <RotateCcw className="w-3 h-3 text-primary-400" />
              -45°
            </button>
            <button
              type="button"
              onClick={onResetNorth}
              className="p-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 border border-surface-800 text-surface-300 hover:text-rose-400 text-[10px] font-mono flex items-center justify-center gap-1 transition-colors font-bold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Reset View to True North"
              aria-label="North (Reset View to True North)"
            >
              <Navigation className="w-3 h-3 text-rose-500" />
              North
            </button>
            <button
              type="button"
              onClick={() => handleRotate(45)}
              className="p-1.5 rounded-lg bg-surface-900 hover:bg-surface-800 border border-surface-800 text-surface-300 hover:text-white text-[10px] font-mono flex items-center justify-center gap-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Rotate 45° CW"
              aria-label="+45° (Rotate 45 degrees clockwise)"
            >
              <RotateCw className="w-3 h-3 text-primary-400" />
              +45°
            </button>
          </div>

          {/* 2D / 3D Perspective Mode Toggle */}
          <button
            type="button"
            onClick={handleToggle3D}
            className={cn(
              "w-full p-1.5 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 border transition-all shadow-sm cursor-pointer font-mono focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
              pitch > 5
                ? "bg-primary-500/20 text-primary-200 border-primary-500/40 hover:bg-primary-500/30"
                : "bg-surface-900 hover:bg-surface-800 text-surface-300 border-surface-800"
            )}
          >
            <Box className={cn("w-3.5 h-3.5", pitch > 5 ? "text-primary-400 animate-pulse" : "text-surface-400")} />
            <span>{pitch > 5 ? "Switch to 2D Flat Plan" : "Enable 3D Urban Tilt (55°)"}</span>
          </button>

          {/* Cape Town Spatial Orientation Context Badges */}
          <div className="bg-surface-900/60 rounded-xl p-2 border border-surface-800/80 text-[9px] text-surface-400 space-y-1">
            <div className="text-[8px] font-bold text-surface-500 uppercase tracking-wider">Cape Town Landmarks</div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 font-sans">
              <span>🌊 <strong className="text-surface-300">W:</strong> Atlantic Ocean</span>
              <span>⛰️ <strong className="text-surface-300">S:</strong> Table Mountain</span>
              <span>🏖️ <strong className="text-surface-300">SE:</strong> False Bay</span>
              <span>🍷 <strong className="text-surface-300">NE:</strong> Winelands</span>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
