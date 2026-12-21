/**
 * ============================================================
 * FILE: src/components/map/3d/MassingMetricsHUD.tsx
 * PURPOSE:
 *   Floating HUD overlay displaying DMS 2015 statutory massing
 *   metrics (permissible bulk, height ceiling, storeys, site coverage)
 *   with scenario simulation switching and WebGL context loss notice.
 * ============================================================
 */

import React from 'react';
import { X, AlertTriangle } from 'lucide-react';

export interface MassingMetricsHUDProps {
  zoningCode: string;
  maxBulkM2: number;
  maxHeightMeters: number;
  maxStoreys: number;
  coverageRatio: number;
  onScenarioChange: (newZoning: string) => void;
  onClose?: () => void;
  isWebGlFallback?: boolean;
}

export const MassingMetricsHUD: React.FC<MassingMetricsHUDProps> = ({
  zoningCode,
  maxBulkM2,
  maxHeightMeters,
  maxStoreys,
  coverageRatio,
  onScenarioChange,
  onClose,
  isWebGlFallback = false,
}) => {
  return (
    <div
      data-testid="massing-metrics-hud"
      className="absolute top-20 right-4 z-20 w-80 bg-surface-900/90 backdrop-blur-md border border-surface-700/60 rounded-xl p-4 text-surface-50 shadow-2xl transition-[color,background-color,border-color,opacity,transform]"
    >
      <div className="flex items-center justify-between pb-3 border-b border-surface-800">
        <div>
          <span className="text-[10px] font-semibold tracking-wider text-primary-400 uppercase">
            DMS 2015 3D Envelope
          </span>
          <h3 className="text-sm font-bold text-surface-100">{zoningCode}</h3>
        </div>
        {onClose && (
          <button
            onClick={onClose}
            aria-label="Close HUD"
            className="text-surface-400 hover:text-surface-50 text-xs px-2 py-1 rounded bg-surface-800 hover:bg-surface-700 transition-colors"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        )}
      </div>

      {isWebGlFallback && (
        <div className="mt-2 p-2 bg-state-warning/10 border border-state-warning/30 rounded-lg text-[11px] text-state-warning">
          <span className="flex items-center gap-1.5">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            3D acceleration unavailable. Displaying 2D statutory setback & footprint metrics.
          </span>
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 my-3">
        <div className="bg-surface-800/60 rounded-lg p-2.5 border border-surface-700/40">
          <span className="text-[10px] text-surface-400 block font-medium">Permissible Bulk</span>
          <span className="text-base font-bold text-state-success">
            {maxBulkM2.toLocaleString()} m²
          </span>
        </div>
        <div className="bg-surface-800/60 rounded-lg p-2.5 border border-surface-700/40">
          <span className="text-[10px] text-surface-400 block font-medium">Height Ceiling</span>
          <span className="text-base font-bold text-primary-400">
            {maxHeightMeters.toFixed(1)} m
          </span>
        </div>
        <div className="bg-surface-800/60 rounded-lg p-2.5 border border-surface-700/40">
          <span className="text-[10px] text-surface-400 block font-medium">Max Storeys</span>
          <span className="text-sm font-semibold text-surface-200">{maxStoreys} Floors</span>
        </div>
        <div className="bg-surface-800/60 rounded-lg p-2.5 border border-surface-700/40">
          <span className="text-[10px] text-surface-400 block font-medium">Site Coverage</span>
          <span className="text-sm font-semibold text-surface-200">
            {(coverageRatio * 100).toFixed(0)}%
          </span>
        </div>
      </div>

      <div className="pt-2 border-t border-surface-800">
        <label htmlFor="scenario-zoning-select" className="text-[10px] text-surface-400 block mb-1">
          Simulate Rezoning Scenario
        </label>
        <select
          id="scenario-zoning-select"
          value={zoningCode}
          onChange={(e) => onScenarioChange(e.target.value)}
          className="w-full bg-surface-800 border border-surface-700 text-xs rounded-lg px-2.5 py-1.5 text-surface-200 focus:outline-none focus:ring-1 focus:ring-primary-500"
        >
          <option value="Single Residential 1">Single Residential 1 (SR1)</option>
          <option value="General Residential 2">General Residential 2 (GR2)</option>
          <option value="General Residential 4">General Residential 4 (GR4)</option>
          <option value="General Business 1">General Business 1 (GB1)</option>
          <option value="Mixed Use 2">Mixed Use 2 (MU2)</option>
        </select>
      </div>
    </div>
  );
};
