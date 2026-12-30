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
 *   - 2026-11-07: Authored for PBI-054 feature completion (DEC-FEAT-05).
 *   - 2026-12-28: Removed fabricated NDVI/date/cloud-cover defaults, gated score
 *     and STAC L2A badge on live prop presence, and added explicit unavailable
 *     state, provincial farm labels, and live scene metadata display.
 * ============================================================
 */

import React from 'react';
import { Trees, Satellite, Sun, Cloud, Layers, Check, AlertCircle, Info, RefreshCw, CalendarRange } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export interface NdviVegetationCardProps {
  ndviScore?: number | null;
  sceneDate?: string | null;
  cloudCoverPct?: number | null;
  sceneId?: string | null;
  isUnavailable?: boolean;
  unavailableMessage?: string | null;
  sceneCount?: number | null;
  previousSceneDate?: string | null;
  previousCloudCoverPct?: number | null;
  retrievedAt?: string | null;
  isProvincialFarm?: boolean;
  unavailableReason?: string | null;
  onRetry?: () => void;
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
  sceneCount = null,
  previousSceneDate = null,
  previousCloudCoverPct = null,
  retrievedAt = null,
  isProvincialFarm = false,
  unavailableReason = null,
  onRetry,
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

  const hasLiveScore = !isUnavailable && typeof ndviScore === 'number' && Number.isFinite(ndviScore);
  const hasSceneDate = typeof sceneDate === 'string' && sceneDate.trim().length > 0;
  const hasCloudCover = typeof cloudCoverPct === 'number' && Number.isFinite(cloudCoverPct);

  const getVegetationClass = (val: number) => {
    if (isProvincialFarm) {
      if (val >= 0.6) return { label: 'High Crop / Orchard Vigor', color: 'text-state-success', bg: 'bg-state-success/10 border-state-success/20' };
      if (val >= 0.3) return { label: 'Moderate Agricultural Canopy', color: 'text-layer-landuse', bg: 'bg-layer-landuse/10 border-layer-landuse/20' };
      if (val >= 0.1) return { label: 'Sparse Pasture / Fallow Ground', color: 'text-state-warning', bg: 'bg-state-warning/10 border-state-warning/20' };
      return { label: 'Bare Soil / Ploughed Land', color: 'text-fg-secondary', bg: 'bg-surface-500/10 border-surface-500/20' };
    }
    if (val >= 0.6) return { label: 'Dense Canopy / Lush Garden', color: 'text-state-success', bg: 'bg-state-success/10 border-state-success/20' };
    if (val >= 0.3) return { label: 'Moderate Greenery / Lawn', color: 'text-layer-landuse', bg: 'bg-layer-landuse/10 border-layer-landuse/20' };
    if (val >= 0.1) return { label: 'Sparse Fynbos / Shrubland', color: 'text-state-warning', bg: 'bg-state-warning/10 border-state-warning/20' };
    return { label: 'Built Surface / Bare Ground', color: 'text-fg-secondary', bg: 'bg-surface-500/10 border-surface-500/20' };
  };

  const vegInfo = hasLiveScore ? getVegetationClass(ndviScore) : null;
  const formattedScore = hasLiveScore
    ? `${ndviScore >= 0 ? '+' : ''}${ndviScore.toFixed(2)}`
    : null;
  const formattedDate = hasSceneDate ? sceneDate.slice(0, 10) : '—';
  const formattedCloud = hasCloudCover ? `${cloudCoverPct.toFixed(1)}%` : '—';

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
              {isProvincialFarm
                ? 'Sentinel-2 Agricultural Vigor (NDVI)'
                : 'Sentinel-2 NDVI Vegetation Health'}
            </h5>
            <p className="text-[11px] text-fg-secondary">
              {isProvincialFarm
                ? 'Copernicus 10m multispectral crop & veld vigor telemetry'
                : 'Copernicus 10m multispectral Earth observation'}
            </p>
          </div>
        </div>

        {hasLiveScore ? (
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-state-success/10 text-state-success border border-state-success/20 shrink-0">
            STAC L2A
          </span>
        ) : (
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-surface-500/15 text-fg-secondary border border-surface-500/30 flex items-center gap-1 shrink-0">
            <Info className="h-3 w-3" aria-hidden="true" />
            <span>Data unavailable</span>
          </span>
        )}
      </div>

      {hasLiveScore && vegInfo && formattedScore ? (
        <>
          {/* Primary Metric Banner */}
          <div className={cn("p-3 rounded-xl border flex items-center justify-between gap-3", vegInfo.bg)}>
            <div className="flex items-center gap-3">
              <div className="h-10 w-10 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
                <Satellite className="h-5 w-5 text-state-success" />
              </div>
              <div>
                <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
                  {isProvincialFarm ? 'Agricultural Vigor Index' : 'Mean NDVI Index'}
                </span>
                <p className="text-xl font-mono font-bold leading-none mt-0.5">
                  {formattedScore}
                </p>
              </div>
            </div>

            <div className="text-right">
              <span className="text-xs font-semibold block">{vegInfo.label}</span>
              <span className="text-[10px] opacity-75 font-mono">B08 NIR / B04 Red</span>
            </div>
          </div>
        </>
      ) : (
        <div
          data-testid="ndvi-unavailable-notice"
          className="p-3 rounded-lg bg-muted/50 border border-border-default/60 text-xs text-fg-secondary flex items-center justify-between gap-2"
        >
          <div className="space-y-1">
            <p className="font-medium text-fg-primary">
              Vegetation index data unavailable for this parcel
            </p>
            <p className="text-[11px] leading-relaxed text-fg-secondary">
              {unavailableMessage ||
                unavailableReason ||
                'Status: Unavailable — Live NDVI measurement unavailable for this parcel. Live Sentinel-2 multispectral scene telemetry is not currently connected, and no estimated score is substituted.'}
            </p>
            {retrievedAt && (
              <p className="text-[10px] font-mono text-fg-secondary">
                Checked: {retrievedAt.slice(0, 19).replace('T', ' ')} UTC
              </p>
            )}
          </div>
          {onRetry && (
            <Button
              variant="outline"
              size="sm"
              className="min-h-[44px] px-3 text-xs font-semibold shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              onClick={onRetry}
            >
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Retry
            </Button>
          )}
        </div>
      )}

      {/* Scene Metadata Grid */}
      {(hasSceneDate || hasCloudCover) && (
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
      )}

      {/* Multi-Date Comparison Metadata */}
      {(previousSceneDate || (typeof sceneCount === 'number' && sceneCount > 0)) && (
        <div className="p-2.5 rounded-lg bg-muted/50 border border-border-default/50 text-[11px] flex items-center justify-between gap-2">
          <span className="flex items-center gap-1.5 text-fg-secondary">
            <CalendarRange className="h-3.5 w-3.5 text-primary-500 shrink-0" />
            <span>
              {previousSceneDate
                ? `Prior scene: ${previousSceneDate.slice(0, 10)}${
                    typeof previousCloudCoverPct === 'number'
                      ? ` (${previousCloudCoverPct.toFixed(1)}% cloud)`
                      : ''
                  }`
                : 'Single scene in query window'}
            </span>
          </span>
          {typeof sceneCount === 'number' && sceneCount > 0 && (
            <span className="font-mono font-semibold text-fg-primary shrink-0">
              {sceneCount} {sceneCount === 1 ? 'scene' : 'scenes'}
            </span>
          )}
        </div>
      )}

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
          className="w-full min-h-[44px] text-xs font-semibold cursor-pointer border-state-success/30 text-state-success hover:bg-state-success/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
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

      {/* Licensing & Telemetry Notice */}
      {hasLiveScore && (
        <div className="p-2.5 rounded-lg bg-muted/40 border border-border-default/40 text-[11px] text-fg-secondary space-y-1">
          <div className="flex items-center justify-between gap-1.5 font-medium text-fg-secondary">
            <span className="flex items-center gap-1.5">
              <AlertCircle className="h-3.5 w-3.5 text-surface-500 shrink-0" />
              <span>Copernicus Sentinel-2 L2A Multispectral Notice</span>
            </span>
            {sceneId && (
              <span className="font-mono text-[10px] truncate max-w-[140px]" title={sceneId}>
                {sceneId}
              </span>
            )}
          </div>
          <p className="leading-relaxed text-[10px] text-fg-secondary">
            Vegetation index values are derived from live Sentinel-2 Level-2A reflectance scenes (B08 NIR and B04 Red bands). When remote raster or STAC feeds are unavailable, no synthetic vegetation index is substituted.
          </p>
        </div>
      )}
    </div>
  );
};
