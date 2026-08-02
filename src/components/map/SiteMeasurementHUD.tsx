import React, { useState } from 'react';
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

interface LiveMeasurementData {
  length?: number; // in meters
  area?: number;   // in sqm
  featureType?: string;
  segments?: number[]; // lengths of individual boundary segments in meters
}

interface SiteMeasurementHUDProps {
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

  const lengthMeters = measurement?.length;
  const areaSqm = measurement?.area;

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
      selectedErfArea && areaSqm ? `Parcel Coverage Ratio: ${((areaSqm / selectedErfArea) * 100).toFixed(1)}%` : null
    ].filter(Boolean).join('\n');

    navigator.clipboard.writeText(lines);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className={cn(
      "bg-slate-950/95 border border-slate-800 text-slate-100 rounded-2xl shadow-2xl backdrop-blur-md p-4 w-[320px] sm:w-[350px] transition-all animate-in fade-in slide-in-from-top-3 duration-250 pointer-events-auto",
      className
    )}>
      {/* HUD Header */}
      <div className="flex items-center justify-between border-b border-slate-800 pb-3 mb-3">
        <div className="flex items-center gap-2">
          <div className="p-2 bg-emerald-500/10 border border-emerald-500/30 rounded-xl">
            <Ruler className="w-4 h-4 text-emerald-400" />
          </div>
          <div>
            <h4 className="text-xs font-bold text-white flex items-center gap-1.5 leading-tight">
              Site Dimension Calculator
              <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[9px] font-mono font-medium bg-emerald-500/20 text-emerald-300 border border-emerald-500/30">
                LIVE GIS
              </span>
            </h4>
            <p className="text-[10px] text-slate-400">Draw on canvas to measure real-time site dimensions</p>
          </div>
        </div>
        <button
          onClick={onClose}
          className="text-slate-400 hover:text-white p-1 rounded-lg hover:bg-slate-800 transition-colors"
          title="Close Measurement Tool"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode Switcher Tabs */}
      <div className="grid grid-cols-3 gap-1 bg-slate-900/80 p-1 rounded-xl border border-slate-800/80 mb-3">
        <button
          onClick={() => onModeChange('line')}
          className={cn(
            "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[10px] font-semibold transition-all",
            activeMode === 'line'
              ? "bg-emerald-500 text-slate-950 shadow-md font-bold"
              : "text-slate-400 hover:text-white hover:bg-slate-800/50"
          )}
          title="Draw Line Distance"
        >
          <Route className="w-3.5 h-3.5" />
          Line
        </button>
        <button
          onClick={() => onModeChange('polygon')}
          className={cn(
            "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[10px] font-semibold transition-all",
            activeMode === 'polygon'
              ? "bg-emerald-500 text-slate-950 shadow-md font-bold"
              : "text-slate-400 hover:text-white hover:bg-slate-800/50"
          )}
          title="Draw Freeform Site Polygon"
        >
          <Hexagon className="w-3.5 h-3.5" />
          Polygon
        </button>
        <button
          onClick={() => onModeChange('square')}
          className={cn(
            "flex items-center justify-center gap-1.5 py-1.5 px-2 rounded-lg text-[10px] font-semibold transition-all",
            activeMode === 'square'
              ? "bg-emerald-500 text-slate-950 shadow-md font-bold"
              : "text-slate-400 hover:text-white hover:bg-slate-800/50"
          )}
          title="Draw Rectangular Site Boundary"
        >
          <Square className="w-3.5 h-3.5" />
          Rectangle
        </button>
      </div>

      {/* Units Switcher */}
      <div className="flex items-center justify-between text-[10px] text-slate-400 mb-2 px-1">
        <span className="uppercase font-mono font-semibold tracking-wider text-slate-500">Units</span>
        <div className="flex gap-1 bg-slate-900 rounded-md p-0.5 border border-slate-800">
          <button
            onClick={() => setUnitSystem('metric')}
            className={cn("px-2 py-0.5 rounded text-[9px] font-mono transition-colors", unitSystem === 'metric' ? "bg-slate-700 text-white font-bold" : "text-slate-400 hover:text-slate-200")}
          >
            Metric (m / m²)
          </button>
          <button
            onClick={() => setUnitSystem('imperial')}
            className={cn("px-2 py-0.5 rounded text-[9px] font-mono transition-colors", unitSystem === 'imperial' ? "bg-slate-700 text-white font-bold" : "text-slate-400 hover:text-slate-200")}
          >
            Imperial (ft / sq ft)
          </button>
        </div>
      </div>

      {/* Real-Time Measurement Results Display */}
      {measurement && (lengthMeters !== undefined || areaSqm !== undefined) ? (
        <div className="space-y-2 bg-slate-900/90 rounded-xl p-3 border border-slate-800">
          {/* Distance / Perimeter */}
          {lengthMeters !== undefined && (
            <div className="flex items-center justify-between text-xs py-1">
              <span className="text-slate-400 font-medium flex items-center gap-1.5">
                <Route className="w-3.5 h-3.5 text-emerald-400" />
                {activeMode === 'line' ? 'Total Line Distance:' : 'Perimeter Length:'}
              </span>
              <span className="font-mono font-bold text-emerald-300 text-sm">
                {formatLength(lengthMeters)}
              </span>
            </div>
          )}

          {/* Land Area */}
          {areaSqm !== undefined && (
            <div className="flex items-center justify-between text-xs py-1 border-t border-slate-800/80">
              <span className="text-slate-400 font-medium flex items-center gap-1.5">
                <Hexagon className="w-3.5 h-3.5 text-indigo-400" />
                Total Site Area:
              </span>
              <span className="font-mono font-bold text-indigo-300 text-sm">
                {formatArea(areaSqm)}
              </span>
            </div>
          )}

          {/* Coverage Ratio vs Erf */}
          {areaSqm !== undefined && selectedErfArea && selectedErfArea > 0 && (
            <div className="flex items-center justify-between text-xs py-1 border-t border-slate-800/80">
              <span className="text-slate-400 font-medium flex items-center gap-1.5">
                <Layers className="w-3.5 h-3.5 text-amber-400" />
                Erf Coverage Ratio:
              </span>
              <span className="font-mono font-bold text-amber-300">
                {((areaSqm / selectedErfArea) * 100).toFixed(1)}%
              </span>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-slate-900/40 rounded-xl p-4 text-center border border-slate-800/50 border-dashed">
          <p className="text-xs text-slate-400 leading-relaxed">
            Click on the map to start plotting vertices. Real-time site perimeter and land area metrics will compute automatically.
          </p>
        </div>
      )}

      {/* Action Footer */}
      <div className="flex items-center gap-2 mt-3 pt-3 border-t border-slate-800">
        <button
          onClick={handleCopy}
          disabled={!measurement}
          className="flex-1 flex items-center justify-center gap-1.5 bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-xs text-slate-200 font-medium py-2 rounded-xl border border-slate-700 transition-colors"
        >
          {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5 text-slate-400" />}
          {copied ? 'Copied!' : 'Copy Metrics'}
        </button>
        <button
          onClick={onClear}
          disabled={!measurement}
          className="flex items-center justify-center gap-1.5 bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 disabled:opacity-40 text-xs font-medium px-3 py-2 rounded-xl border border-rose-500/30 transition-colors"
          title="Clear current active drawing"
        >
          <Trash2 className="w-3.5 h-3.5" />
          Clear
        </button>
      </div>
    </div>
  );
};
