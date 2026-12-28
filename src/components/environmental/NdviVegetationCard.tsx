/**
 * ============================================================
 * FILE: src/components/environmental/NdviVegetationCard.tsx
 * PURPOSE:
 *   Visual UI card for Sentinel-2 Dynamic NDVI Vegetation Health.
 *   Displays live parcel-level satellite vegetation index (NDVI),
 *   canopy vitality, cloud cover %, scene acquisition date, and
 *   map raster overlay toggle without fabricated default metrics.
 *
 * RESPONSIBILITIES:
 *   - Render live NDVI index score (-1.0 to +1.0) with colorized vegetation category
 *   - Display live STAC scene acquisition metadata (Copernicus Sentinel-2 L2A)
 *   - Render explicit unavailable state when parcel NDVI or STAC scenes are missing
 *   - Provide map layer activation toggle button for `sentinel2_ndvi`
 *   - Full WCAG AA contrast and surface-50..900 token compliance
 *
 * ARCHITECTURE ROLE:
 *   Earth observation card embedded inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 *   - NdviVegetationCard (exported React.FC)
 *   - NdviVegetationCardProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react (Trees, Satellite, Sun, Cloud, Layers, Check, AlertCircle)
 *   - @/components/ui/Button, @/lib/utils (cn)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Removed hardcoded 0.42/0.38 NDVI and static 2026-10-28/2.4%
 *     defaults; added explicit unavailable state and live scene metadata display.
 * ============================================================
 */

import React from 'react';
import { Trees, Satellite, Sun, Cloud, Layers, Check, AlertCircle } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export interface NdviVegetationCardProps {
  ndviScore?: number | null;
  sceneDate?: string | null;
  cloudCoverPct?: number | null;
  sceneId?: string | null;
  isUnavailable?: boolean;
  unavailableMessage?: string | null;
  isLayerActive?: boolean;
  onToggleLayer?: () => void;
  isLoading?: boolean;
  className?: string;
}

export const NdviVegetationCard: React.FC<NdviVegetationCardProps> = ({
  ndviScore = null,
  sceneDate = null,
  cloudCoverPct = null,
  sceneId = null,
  isUnavailable = false,
  unavailableMessage = null,
  isLayerActive = false,
  onToggleLayer,
  isLoading = false,
  className,
}) => {
  if (isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading Sentinel-2 NDVI vegetation health"
        className={cn("p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3", className)}
      >
        <div className="h-5 w-48 bg-muted rounded-md" />
        <div className="h-12 w-full bg-muted rounded-lg" />
      </div>
    );
  }

  const hasValidScore = typeof ndviScore === 'number' && Number.isFinite(ndviScore);
  const showUnavailable = isUnavailable || !hasValidScore;

  const getVegetationClass = (val: number) => {
    if (val >= 0.6) return { label: 'Dense Canopy / Lush Garden', color: 'text-state-success', bg: 'bg-state-success/10 border-state-success/20' };
    if (val >= 0.3) return { label: 'Moderate Greenery / Lawn', color: 'text-layer-landuse', bg: 'bg-layer-landuse/10 border-layer-landuse/20' };
    if (val >= 0.1) return { label: 'Sparse Fynbos / Shrubland', color: 'text-state-warning', bg: 'bg-state-warning/10 border-state-warning/20' };
    return { label: 'Built Surface / Bare Ground', color: 'text-fg-secondary', bg: 'bg-surface-500/10 border-surface-500/20' };
  };

  const vegInfo = hasValidScore ? getVegetationClass(ndviScore) : null;
  const formattedScore = hasValidScore
    ? `${ndviScore >= 0 ? '+' : ''}${ndviScore.toFixed(2)}`
    : '—';
  const formattedDate = sceneDate ? sceneDate.slice(0, 10) : 'Unavailable';
  const formattedCloud =
    typeof cloudCoverPct === 'number' && Number.isFinite(cloudCoverPct)
      ? `${cloudCoverPct.toFixed(1)}%`
      : '—';

  return (
    <div
      data-testid="ndvi-vegetation-card"
      className={cn(
        "p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors",
        className
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-state-success/10 text-state-success flex items-center justify-center shrink-0">
            <Trees className="h-4.5 w-4.5" />
          </div>
          <div>
            <h5 className="text-sm font-semibold text-fg-primary flex items-center gap-1.5">
              Sentinel-2 NDVI Vegetation Health
            </h5>
            <p className="text-[11px] text-fg-secondary">
              Copernicus 10m multispectral Earth observation
            </p>
          </div>
        </div>

        <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-state-success/10 text-state-success border border-state-success/20 shrink-0">
          Sentinel-2 L2A
        </span>
      </div>

      {/* Primary Metric Banner or Explicit Unavailable State */}
      {showUnavailable ? (
        <div
          data-testid="ndvi-unavailable-notice"
          className="p-3 rounded-xl border border-border-default bg-muted/60 flex items-start gap-3"
        >
          <div className="h-9 w-9 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Satellite className="h-4.5 w-4.5 text-fg-secondary" />
          </div>
          <div className="space-y-0.5">
            <span className="text-xs font-semibold text-fg-primary block">
              Live NDVI measurement unavailable
            </span>
            <p className="text-[11px] text-fg-secondary leading-relaxed">
              {unavailableMessage ||
                'No cloud-free Sentinel-2 scene metrics are currently available for this parcel. No estimated score is shown.'}
            </p>
          </div>
        </div>
      ) : (
        <div className={cn("p-3 rounded-xl border flex items-center justify-between", vegInfo?.bg)}>
          <div className="flex items-center gap-3">
            <div className="h-10 w-10 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
              <Satellite className="h-5 w-5 text-state-success" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
                Mean NDVI Index
              </span>
              <p className="text-xl font-mono font-bold leading-none mt-0.5">
                {formattedScore}
              </p>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs font-semibold block">{vegInfo?.label}</span>
            <span className="text-[10px] opacity-75 font-mono">B08 NIR / B04 Red</span>
          </div>
        </div>
      )}

      {/* Scene Metadata Grid */}
      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-fg-secondary">
            <Sun className="h-3.5 w-3.5 text-surface-500" />
            Acquisition Date
          </span>
          <span className="font-mono font-bold text-fg-primary">{formattedDate}</span>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-fg-secondary">
            <Cloud className="h-3.5 w-3.5 text-surface-500" />
            Cloud Cover
          </span>
          <span className="font-mono font-bold text-fg-primary">{formattedCloud}</span>
        </div>
      </div>

      {sceneId && (
        <p className="text-[10px] font-mono text-fg-secondary truncate" title={sceneId}>
          Scene: {sceneId}
        </p>
      )}

      {/* Layer Toggle Action */}
      {onToggleLayer && (
        <Button
          variant={isLayerActive ? "secondary" : "outline"}
          size="sm"
          className="w-full min-h-[44px] text-xs font-semibold cursor-pointer border-state-success/30 text-state-success hover:bg-state-success/10"
          onClick={onToggleLayer}
        >
          {isLayerActive ? (
            <>
              <Check className="h-3.5 w-3.5 mr-1.5 text-state-success" />
              NDVI Dynamic Tile Layer Active
            </>
          ) : (
            <>
              <Layers className="h-3.5 w-3.5 mr-1.5" />
              Toggle Sentinel-2 NDVI Overlay on Map
            </>
          )}
        </Button>
      )}

      {/* Fallback & Licensing Notice */}
      <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-fg-secondary">
          <AlertCircle className="h-3.5 w-3.5 text-surface-500 shrink-0" />
          <span>Sentinel-2 Dynamic Raster Overlay</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Vegetation index tiles are computed on demand from Copernicus Sentinel-2 L2A imagery. If the raster tile worker is temporarily offline, tiles degrade gracefully without synthetic imagery.
        </p>
      </div>
    </div>
  );
};
