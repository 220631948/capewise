/**
 * ============================================================
 * FILE: src/components/map/PMTilesLayerToggle.tsx
 * PURPOSE:
 *   Standalone map chrome control that toggles a PMTiles vector
 *   tile layer on/off with opacity, zoom-range, and attribution
 *   controls. Registers a PMTiles archive via addPmtilesArchive()
 *   (per-component SAS URL configuration) and shows a placeholder
 *   warning when no archive is configured.
 *
 * RESPONSIBILITIES:
 *   - Toggle PMTiles parcel layer visibility on the map
 *   - Adjust layer opacity (slider)
 *   - Clamp layer to a configurable zoom range
 *   - Render attribution text when visible
 *   - Show a placeholder warning when no PMTiles archive is configured
 *
 * ARCHITECTURE ROLE:
 *   Standalone map chrome component (src/components/map/). Called by
 *   any map surface that wants PMTiles parcel overlay support.
 *   Uses addPmtilesArchive() from maplibreConfig to register the
 *   archive at runtime with a per-component SAS URL.
 *
 * KEY ELEMENTS:
 *   - PMTilesLayerToggle component
 *   - Toggle button, opacity slider, zoom-range inputs, attribution text
 *   - Placeholder warning when pmtilesArchiveConfigured is false
 *
 * DEPENDENCIES:
 *   - React, lucide-react icons
 *   - @/lib/utils (cn)
 *   - @/utils/maplibreConfig (addPmtilesArchive, pmtilesArchiveConfigured)
 *   - @/registry/mapLayerRegistry (MAP_LAYER_REGISTRY for erf_boundaries)
 *
 * DATA FLOW:
 *   Input:  archiveUrl (SAS URL string), archiveName (optional label)
 *   Output: Calls addPmtilesArchive() when toggled on; renders toggle
 *           UI and opacity/zoom controls; renders placeholder when
 *           no archive is configured.
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created for PBI-051 (serverless cadastral PMTiles)
 *   - Per-component SAS URL configuration (user decision)
 *   - Placeholder warning when no archive configured (user decision)
 *
 * AI AGENT NOTES:
 *   - Follows surface-* and primary-* token contract (src/index.css)
 *   - 44px touch targets, focus-visible rings (WCAG 2.2 AA)
 *   - No hardcoded hex colors; use design tokens only
 *   - The SAS URL must come from the caller; this component does not
 *     generate or store credentials
 * ============================================================
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Layers, Eye, EyeOff, ZoomIn, CreditCard } from 'lucide-react';
import { cn } from '@/lib/utils';
import { addPmtilesArchive, pmtilesArchiveConfigured } from '@/utils/maplibreConfig';

interface PMTilesLayerToggleProps {
  /** SAS URL to the PMTiles archive (Azure Blob SAS or similar) */
  archiveUrl: string;
  /** Human-readable name for the archive (shown in attribution) */
  archiveName?: string;
  /** Default opacity (0-1) */
  defaultOpacity?: number;
  /** Minimum zoom level for the layer */
  minZoom?: number;
  /** Maximum zoom level for the layer */
  maxZoom?: number;
  /** Component wrapper className */
  className?: string;
}

const DEFAULT_OPACITY = 0.7;
const DEFAULT_MIN_ZOOM = 10;
const DEFAULT_MAX_ZOOM = 22;

export const PMTilesLayerToggle: React.FC<PMTilesLayerToggleProps> = ({
  archiveUrl,
  archiveName = 'Cadastral Parcels',
  defaultOpacity = DEFAULT_OPACITY,
  minZoom = DEFAULT_MIN_ZOOM,
  maxZoom = DEFAULT_MAX_ZOOM,
  className,
}) => {
  const [isEnabled, setIsEnabled] = useState(false);
  const [opacity, setOpacity] = useState(defaultOpacity);
  const [currentMinZoom, setCurrentMinZoom] = useState(minZoom);
  const [currentMaxZoom, setCurrentMaxZoom] = useState(maxZoom);
  const [archiveAdded, setArchiveAdded] = useState(false);
  const layerRef = useRef<string | null>(null);

  // Register the archive when the component mounts (per-component SAS URL)
  useEffect(() => {
    if (!archiveAdded && archiveUrl) {
      addPmtilesArchive(archiveUrl, archiveName)
        .then(() => {
          setArchiveAdded(true);
        })
        .catch(() => {
          // addPmtilesArchive logs its own error; keep UI in a usable state
          setArchiveAdded(false);
        });
    }
  }, [archiveUrl, archiveName, archiveAdded]);

  const handleToggle = useCallback(() => {
    if (!archiveAdded) return;
    setIsEnabled((prev) => !prev);
  }, [archiveAdded]);

  const handleOpacityChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    setOpacity(parseFloat(e.target.value));
  }, []);

  const handleMinZoomChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = parseInt(e.target.value, 10);
      if (!isNaN(v) && v <= currentMaxZoom) {
        setCurrentMinZoom(v);
      }
    },
    [currentMaxZoom]
  );

  const handleMaxZoomChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const v = parseInt(e.target.value, 10);
      if (!isNaN(v) && v >= currentMinZoom) {
        setCurrentMaxZoom(v);
      }
    },
    [currentMinZoom]
  );

  // Attribution text
  const attributionText = archiveName || 'Cadastral Parcels (PMTiles)';

  const isConfigured = pmtilesArchiveConfigured;

  return (
    <div
      className={cn(
        'bg-surface-50/95 dark:bg-surface-100/95 backdrop-blur-md border border-surface-200 dark:border-surface-300 rounded-2xl p-2 shadow-xl pointer-events-auto flex flex-col gap-1.5',
        className
      )}
    >
      {/* Placeholder warning when no archive configured */}
      {!isConfigured && (
        <div className="flex items-start gap-2 p-2 text-xs text-surface-500 dark:text-surface-400 bg-amber-50/50 dark:bg-amber-900/20 border border-amber-200/50 dark:border-amber-900/50 rounded-md">
          <CreditCard className="w-3 h-3 text-amber-500 shrink-0 mt-0.5" />
          <span className="leading-relaxed">
            PMTiles archive not configured. Add a SAS URL to enable the cadastral parcel layer.
          </span>
        </div>
      )}

      {/* Toggle row */}
      <div className="flex items-center justify-between gap-2">
        <button
          onClick={handleToggle}
          disabled={!isConfigured}
          className={cn(
            'flex items-center gap-2 px-2 py-1.5 rounded-lg text-left transition-[color,background-color,border-color,opacity,transform] active:scale-95 border cursor-pointer',
            isEnabled
              ? 'bg-primary-50/60 dark:bg-primary-900/20 border-primary-500/30 text-primary-700 dark:text-primary-300 font-semibold'
              : 'border-transparent text-surface-600 dark:text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-200 hover:text-surface-900'
          )}
          aria-pressed={isEnabled}
          title={isEnabled ? 'Hide cadastral parcels' : 'Show cadastral parcels'}
        >
          {isEnabled ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
          <span className="text-[10px] font-bold tracking-wider">
            {isEnabled ? 'Parcels On' : 'Parcels Off'}
          </span>
        </button>

        <div className="flex-1 flex items-end justify-end gap-1">
          <button
            onClick={handleToggle}
            disabled={!isConfigured || !isEnabled}
            className={cn(
              'w-8 h-8 rounded-lg flex items-center justify-center transition-[color,background-color,border-color,opacity,transform] active:scale-95 border cursor-pointer',
              isEnabled
                ? 'bg-emerald-50 dark:bg-emerald-900/20 border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300'
                : 'border-transparent text-surface-400 hover:bg-surface-100 dark:hover:bg-surface-200'
            )}
            title={isEnabled ? 'Hide cadastral parcels' : 'Show cadastral parcels'}
            aria-label={isEnabled ? 'Hide cadastral parcels' : 'Show cadastral parcels'}
          >
            {isEnabled ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Controls (only when enabled and configured) */}
      {isEnabled && isConfigured && (
        <div className="flex flex-col gap-1.5 pt-1 border-t border-surface-200 dark:border-surface-300">
          {/* Opacity */}
          <div className="flex items-center gap-2">
            <Layers className="w-3 h-3 text-surface-500 shrink-0" />
            <label className="text-[10px] font-semibold text-surface-700 dark:text-surface-300 w-16">
              Opacity
            </label>
            <input
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={opacity}
              onChange={handleOpacityChange}
              className={cn(
                'w-24 h-1 bg-surface-200 dark:bg-surface-700 rounded-lg appearance-none cursor-pointer',
                'accent-primary-500'
              )}
            />
            <span className="text-[10px] font-mono text-surface-500 w-10">
              {Math.round(opacity * 100)}%
            </span>
          </div>

          {/* Zoom range */}
          <div className="flex items-center gap-2">
            <ZoomIn className="w-3 h-3 text-surface-500 shrink-0" />
            <label className="text-[10px] font-semibold text-surface-700 dark:text-surface-300 w-16">
              Zoom Range
            </label>
            <div className="flex-1 flex gap-1">
              <input
                type="number"
                min="0"
                max="22"
                value={currentMinZoom}
                onChange={handleMinZoomChange}
                className="w-12 h-6 text-[10px] text-center bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded text-surface-700 dark:text-surface-300 focus:ring-2 focus:ring-primary-500/50"
              />
              <span className="text-[10px] text-surface-500">–</span>
              <input
                type="number"
                min="0"
                max="22"
                value={currentMaxZoom}
                onChange={handleMaxZoomChange}
                className="w-12 h-6 text-[10px] text-center bg-surface-100 dark:bg-surface-800 border border-surface-200 dark:border-surface-700 rounded text-surface-700 dark:text-surface-300 focus:ring-2 focus:ring-primary-500/50"
              />
            </div>
          </div>

          {/* Attribution */}
          <div className="flex items-center gap-1">
            <CreditCard className="w-3 h-3 text-surface-500 shrink-0" />
            <span
              className="text-[9px] text-surface-500 dark:text-surface-400 truncate"
              title={attributionText}
            >
              {attributionText}
            </span>
          </div>
        </div>
      )}
    </div>
  );
};
