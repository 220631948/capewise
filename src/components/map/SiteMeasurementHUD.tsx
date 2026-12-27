/**
 * ============================================================
 * FILE: src/components/map/SiteMeasurementHUD.tsx
 * PURPOSE:
 *   Floating Heads-Up Display (HUD) that visualizes live site dimensions
 *   while an analyst draws on the map. Shows distance / perimeter and
 *   enclosed area in metric or imperial units, computes an erf coverage
 *   ratio when the parcel area is known, and can copy the metrics block
 *   to the clipboard or clear the current drawing.
 *
 * RESPONSIBILITIES:
 *   - Display live length (m/km/ft/mi) and area (m²/ha/sqft/acre)
 *   - Provide Line / Polygon / Rectangle mode-switcher tabs that call
 *     onModeChange to switch the DrawToolbar tool
 *   - Metric/imperial unit toggle with inline conversion math
 *   - Erf coverage ratio vs the selected parcel's known area
 *   - Copy a plain-text CapeWise measurement summary via the clipboard
 *   - Clear the active drawing and close the HUD
 *
 * ARCHITECTURE ROLE:
 *   Overlay panel mounted on the map page next to the DrawToolbar;
 *   DrawToolbar supplies the DrawMode enum and the parent computes the
 *   LiveMeasurementData passed in via `measurement`. Purely presentational
 *   - all geometry math lives upstream in the drawing/geometry layer.
 *
 * KEY ELEMENTS:
 *   - SiteMeasurementHUD (exported React.FC<SiteMeasurementHUDProps>)
 *   - LiveMeasurementData { length?, area?, featureType?, segments? }
 *   - SiteMeasurementHUDProps { activeMode, onModeChange, measurement,
 *     selectedErfArea, onClear, onClose, className }
 *
 * DEPENDENCIES:
 *   - ./DrawToolbar (DrawMode type)
 *   - @/lib/utils (cn)
 *   - lucide-react (Ruler, Square, Hexagon, Route, X, Copy, Check,
 *     Trash2, Layers)
 *
 * DATA FLOW:
 *   Input:
 *     measurement (meters / sqm), selectedErfArea (sqm) and the active
 *     draw mode from the parent.
 *   Output:
 *     onModeChange(mode), onClear(), onClose() callbacks; clipboard text;
 *     formatted display strings.
 *
 * CHANGE NOTES:
 *   - 2026-12-26: Rendered LiveMeasurementData.segments readouts in metric/imperial units and appended formatted segment lengths to handleCopy.
 *   - Hard-coded conversion factors (3.28084, 10.7639, 43560, 5280).
 *   - Empty state shows instructions until a measurement arrives.
 *   - Copy output only includes the coverage line when both values exist.
 *   - 2026-09-05 responsive: card width capped to 100vw-2rem (320px safe).
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-26: Normalized HUD container and active button text to dark technical tokens (neutral-900 / text-neutral-950) to prevent dark-mode white inversion.
 *   - 2026-11-07 (Workstream 3): Applied Refined Spatial Studio aesthetic (adaptive glassmorphic shell bg-surface-50/90 dark:bg-surface-900/90, text-[10px] uppercase micro-labels, tabular-nums font-mono text-xs font-semibold spatial metrics, min-44px touch targets with focus-ring, full token safety eliminating raw white/black).
 *
 * AI AGENT NOTES:
 *   - Units are display-only; the source measurement is always m / m².
 *   - Do not compute geometry here - consume upstream LiveMeasurementData.
 *   - Matches the dark HUD styling (surface-950/emerald) used across
 *     map overlays.
 * ============================================================
 */
import React, { useState, useRef, useEffect } from 'react';
import { 
  Ruler, 
  Square, 
  Hexagon, 
  Route, 
  X, 
  Copy, 
  Check, 
  Trash2, 
  Layers
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { DrawMode } from './DrawToolbar';

export interface LiveMeasurementData {
  length?: number; // in meters
  area?: number;   // in sqm
  featureType?: string;
  segments?: number[]; // lengths of individual boundary segments in meters
}

export interface SiteMeasurementHUDProps {
  activeMode: DrawMode;
  onModeChange: (mode: DrawMode) => void;
  measurement: LiveMeasurementData | null;
  selectedErfArea?: number;
  onClear: () => void;
  onClose: () => void;
  className?: string;
}

export const SiteMeasurementHUD: React.FC<SiteMeasurementHUDProps> = ({
  activeMode,
  onModeChange,
  measurement,
  selectedErfArea,
  onClear,
  onClose,
  className
}) => {
  const [copied, setCopied] = useState(false);
  const [unitSystem, setUnitSystem] = useState<'metric' | 'imperial'>('metric');
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  const lengthMeters = measurement?.length;
  const areaSqm = measurement?.area;
  const segments = measurement?.segments ?? [];

  // Unit conversions
  const formatLength = (meters?: number) => {
    if (meters === undefined || meters === null) return '—';
    if (unitSystem === 'metric') {
      if (meters >= 1000) {
        return `${(meters / 1000).toFixed(3)} km`;
      }
      return `${meters.toFixed(2)} m`;
    } else {
      const feet = meters * 3.28084;
      if (feet >= 5280) {
        return `${(feet / 5280).toFixed(3)} mi`;
      }
      return `${feet.toFixed(1)} ft`;
    }
  };

  const formatArea = (sqm?: number) => {
    if (sqm === undefined || sqm === null) return '—';
    if (unitSystem === 'metric') {
      if (sqm >= 10000) {
        return `${(sqm / 10000).toFixed(3)} ha`;
      }
      return `${sqm.toFixed(2)} m²`;
    } else {
      const sqft = sqm * 10.7639;
      if (sqft >= 43560) {
        return `${(sqft / 43560).toFixed(3)} acres`;
      }
      return `${sqft.toLocaleString(undefined, { maximumFractionDigits: 1 })} sq ft`;
    }
  };

  const handleCopy = () => {
    if (!measurement) return;
    const lines = [
      '--- CapeWise GIS Site Dimension Measurement ---',
      lengthMeters !== undefined ? `Distance / Perimeter: ${formatLength(lengthMeters)} (${lengthMeters.toFixed(2)} m)` : null,
      areaSqm !== undefined ? `Site Land Area: ${formatArea(areaSqm)} (${areaSqm.toFixed(2)} m²)` : null,
      selectedErfArea && areaSqm ? `Parcel Coverage Ratio: ${((areaSqm / selectedErfArea) * 100).toFixed(1)}%` : null,
      ...segments.map((seg, idx) => `Segment ${idx + 1}: ${formatLength(seg)} (${seg.toFixed(2)} m)`),
    ].filter(Boolean).join('\n');

    navigator.clipboard.writeText(lines);
    setCopied(true);
    if (copyTimerRef.current !== null) {
      clearTimeout(copyTimerRef.current);
    }
    copyTimerRef.current = setTimeout(() => {
      copyTimerRef.current = null;
      setCopied(false);
    }, 2000);
  };

  return (
    <div className={cn(
      // max-w cap: fixed 320px card must not overflow 320px viewports.
      "bg-surface-50/90 dark:bg-surface-900/90 backdrop-blur-md border border-surface-200/70 dark:border-surface-700/60 text-surface-900 dark:text-surface-100 rounded-2xl shadow-2xl p-4 w-[320px] sm:w-[350px] max-w-[calc(100vw-2rem)] transition-[color,background-color,border-color,opacity,transform] animate-in fade-in slide-in-from-top-3 duration-250 pointer-events-auto",
      className
    )}>
      {/* HUD Header */}
      <div className="flex items-center justify-between border-b border-surface-200/70 dark:border-surface-700/60 pb-3 mb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-state-success/10 border border-state-success/30 rounded-xl">
            <Ruler className="w-4 h-4 text-state-success" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-surface-900 dark:text-surface-100 flex items-center gap-1.5 leading-tight">
              Site Dimension Calculator
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-medium bg-state-success/20 text-state-success border border-state-success/30">
                LIVE GIS
              </span>
            </h4>
            <p className="text-[10px] text-surface-500">Draw on canvas to measure real-time site dimensions</p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close Site Dimension Calculator"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 rounded-xl hover:bg-surface-100 dark:hover:bg-surface-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          title="Close Measurement Tool"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="grid grid-cols-3 gap-1 bg-surface-100 dark:bg-surface-800/80 p-1 rounded-xl border border-surface-200/80 dark:border-surface-700/60 mb-3" role="toolbar" aria-label="Drawing mode selection">
        <button
          type="button"
          aria-pressed={activeMode === 'line'}
          onClick={() => onModeChange('line')}
          className={cn(
            "min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            activeMode === 'line'
              ? "bg-primary-600 text-surface-50 shadow-md font-bold"
              : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/60 dark:hover:bg-surface-700/60"
          )}
          title="Draw Line Distance"
        >
          <Route className="w-3.5 h-3.5" />
          Line
        </button>
        <button
          type="button"
          aria-pressed={activeMode === 'polygon'}
          onClick={() => onModeChange('polygon')}
          className={cn(
            "min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            activeMode === 'polygon'
              ? "bg-primary-600 text-surface-50 shadow-md font-bold"
              : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/60 dark:hover:bg-surface-700/60"
          )}
          title="Draw Freeform Site Polygon"
        >
          <Hexagon className="w-3.5 h-3.5" />
          Polygon
        </button>
        <button
          type="button"
          aria-pressed={activeMode === 'square'}
          onClick={() => onModeChange('square')}
          className={cn(
            "min-h-[44px] px-2.5 flex items-center justify-center gap-1.5 rounded-lg text-xs font-semibold transition-[color,background-color,border-color,opacity,transform] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
            activeMode === 'square'
              ? "bg-primary-600 text-surface-50 shadow-md font-bold"
              : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-100 hover:bg-surface-200/60 dark:hover:bg-surface-700/60"
          )}
          title="Draw Rectangular Site Boundary"
        >
          <Square className="w-3.5 h-3.5" />
          Rectangle
        </button>
      </div>

      {/* Units Switcher */}
      <div className="flex items-center justify-between mb-2 px-1">
        <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500">Units</span>
        <div className="flex gap-1 bg-surface-100 dark:bg-surface-800/80 rounded-xl p-1 border border-surface-200/80 dark:border-surface-700/60" role="toolbar" aria-label="Measurement units system">
          <button
            type="button"
            aria-pressed={unitSystem === 'metric'}
            onClick={() => setUnitSystem('metric')}
            className={cn(
              "min-h-[44px] px-3 flex items-center justify-center rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
              unitSystem === 'metric'
                ? "bg-surface-50 dark:bg-surface-700 text-surface-900 dark:text-surface-100 font-bold shadow-2xs"
                : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-200"
            )}
          >
            Metric (m / m²)
          </button>
          <button
            type="button"
            aria-pressed={unitSystem === 'imperial'}
            onClick={() => setUnitSystem('imperial')}
            className={cn(
              "min-h-[44px] px-3 flex items-center justify-center rounded-lg text-xs font-mono font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring",
              unitSystem === 'imperial'
                ? "bg-surface-50 dark:bg-surface-700 text-surface-900 dark:text-surface-100 font-bold shadow-2xs"
                : "text-surface-600 dark:text-surface-400 hover:text-surface-900 dark:hover:text-surface-200"
            )}
          >
            Imperial (ft / sq ft)
          </button>
        </div>
      </div>

      {/* Real-Time Measurement Results Display */}
      {measurement && (lengthMeters !== undefined || areaSqm !== undefined || segments.length > 0) ? (
        <div className="space-y-2 bg-surface-100/80 dark:bg-surface-800/80 rounded-xl p-3 border border-surface-200/80 dark:border-surface-700/60">
          {/* Distance / Perimeter */}
          {lengthMeters !== undefined && (
            <div className="flex items-center justify-between text-xs py-1">
              <span className="text-surface-600 dark:text-surface-400 font-medium flex items-center gap-1.5">
                <Route className="w-3.5 h-3.5 text-state-success" />
                {activeMode === 'line' ? 'Total Line Distance:' : 'Perimeter Length:'}
              </span>
              <span className="tabular-nums font-mono text-xs font-semibold text-state-success">
                {formatLength(lengthMeters)}
              </span>
            </div>
          )}

          {/* Land Area */}
          {areaSqm !== undefined && (
            <div className="flex items-center justify-between text-xs py-1 border-t border-surface-200/70 dark:border-surface-700/60">
              <span className="text-surface-600 dark:text-surface-400 font-medium flex items-center gap-1.5">
                <Hexagon className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" />
                Total Site Area:
              </span>
              <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400">
                {formatArea(areaSqm)}
              </span>
            </div>
          )}

          {/* Coverage Ratio vs Erf */}
          {areaSqm !== undefined && selectedErfArea && selectedErfArea > 0 && (
            <div className="flex items-center justify-between text-xs py-1 border-t border-surface-200/70 dark:border-surface-700/60">
              <span className="text-surface-600 dark:text-surface-400 font-medium flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-state-warning" />
                Erf Coverage Ratio:
              </span>
              <span className="tabular-nums font-mono text-xs font-semibold text-state-warning">
                {((areaSqm / selectedErfArea) * 100).toFixed(1)}%
              </span>
            </div>
          )}

          {/* Per-Segment Geodesic Lengths */}
          {segments.length > 0 && (
            <div className="pt-2 border-t border-surface-200/70 dark:border-surface-700/60">
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400">
                  Segments
                </span>
                <span className="tabular-nums font-mono text-[10px] font-semibold text-surface-500 dark:text-surface-400">
                  {segments.length}
                </span>
              </div>
              <ul
                aria-label="Measurement segment lengths"
                className="max-h-32 overflow-y-auto space-y-1 pr-0.5"
              >
                {segments.map((segmentMeters, index) => (
                  <li
                    key={`segment-${index}`}
                    className="flex items-center justify-between text-xs py-0.5 px-2 rounded-lg bg-surface-50/80 dark:bg-surface-900/60 border border-surface-200/60 dark:border-surface-700/50"
                  >
                    <span className="text-surface-600 dark:text-surface-400 font-medium">
                      Segment {index + 1}
                    </span>
                    <span className="tabular-nums font-mono text-xs font-semibold text-primary-600 dark:text-primary-400">
                      {formatLength(segmentMeters)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-surface-100/50 dark:bg-surface-800/40 rounded-xl p-4 text-center border border-surface-200/80 dark:border-surface-700/60 border-dashed">
          <p className="text-xs text-surface-600 dark:text-surface-400 leading-relaxed">
            Click on the map to start plotting vertices. Real-time site perimeter and land area metrics will compute automatically.
          </p>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-surface-200/70 dark:border-surface-700/60">
        <button
          type="button"
          onClick={handleCopy}
          disabled={!measurement}
          aria-label={copied ? "Copied! Site measurement metrics copied to clipboard" : "Copy Metrics — site measurement summary to clipboard"}
          className="flex-1 min-h-[44px] px-3 flex items-center justify-center gap-1.5 bg-surface-100 dark:bg-surface-800 hover:bg-surface-200 dark:hover:bg-surface-700 disabled:opacity-40 text-xs text-surface-700 dark:text-surface-200 font-semibold rounded-xl border border-surface-200 dark:border-surface-700 transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-state-success" /> : <Copy className="w-3.5 h-3.5 text-surface-400" />}
          {copied ? 'Copied!' : 'Copy Metrics'}
        </button>
        <button
          type="button"
          onClick={onClear}
          disabled={!measurement}
          aria-label="Clear active site drawing"
          className="min-h-[44px] px-3 flex items-center justify-center gap-1.5 bg-state-error/10 hover:bg-state-error/20 text-state-error disabled:opacity-40 text-xs font-semibold rounded-xl border border-state-error/30 transition-colors cursor-pointer disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
          title="Clear current active drawing"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear
        </button>
      </div>

      {/* Screen reader status announcement for clipboard operations */}
      <div className="sr-only" role="status" aria-live="polite">
        {copied ? "Measurement summary copied to clipboard" : ""}
      </div>
    </div>
  );
};
