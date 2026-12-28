/**
 * ============================================================
 * FILE: src/components/environmental/NdviVegetationCard.tsx
 * PURPOSE:
 *   Visual UI card for PBI-054 Sentinel-2 STAC Raster & Dynamic NDVI Engine.
 *   Displays satellite vegetation index (NDVI), canopy vitality, cloud cover %,
 *   scene acquisition date, and graceful TiTiler proxy fallback status.
 *
 * RESPONSIBILITIES:
 *   - Render NDVI index score (-1.0 to +1.0) with colorized vegetation category
 *   - Display STAC scene acquisition metadata (Copernicus Sentinel-2 L2A)
 *   - Render cloud cover percentage and atmospheric clarity rating
 *   - Provide map layer activation toggle button
 *   - Full WCAG AA contrast and surface-50..950 token compliance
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
  unavailableReason?: string | null;
  isLayerActive?: boolean;
  onToggleLayer?: () => void;
  isLoading?: boolean;
  className?: string;
}

export const NdviVegetationCard: React.FC<NdviVegetationCardProps> = ({
  ndviScore,
  sceneDate,
  cloudCoverPct,
  unavailableReason,
  isLayerActive = false,
  onToggleLayer,
  isLoading = false,
  className,
}) => {
  if (isLoading) {
    return (
      <div className={cn("p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3", className)}>
        <div className="h-5 w-48 bg-muted rounded-md" />
        <div className="h-12 w-full bg-muted rounded-lg" />
      </div>
    );
  }

  const hasNdviScore = typeof ndviScore === 'number' && Number.isFinite(ndviScore);
  const hasSceneDate = typeof sceneDate === 'string' && sceneDate.trim().length > 0;
  const hasCloudCover = typeof cloudCoverPct === 'number' && Number.isFinite(cloudCoverPct);
  const hasSceneMetadata = hasSceneDate || hasCloudCover;
  const isCompletelyUnavailable = !hasNdviScore && !hasSceneMetadata;

  const getVegetationClass = (val: number) => {
    if (val >= 0.6) return { label: 'Dense Canopy / Lush Garden', color: 'text-state-success', bg: 'bg-state-success/10 border-state-success/20' };
    if (val >= 0.3) return { label: 'Moderate Greenery / Lawn', color: 'text-layer-landuse', bg: 'bg-layer-landuse/10 border-layer-landuse/20' };
    if (val >= 0.1) return { label: 'Sparse Fynbos / Shrubland', color: 'text-state-warning', bg: 'bg-state-warning/10 border-state-warning/20' };
    return { label: 'Built Surface / Bare Ground', color: 'text-fg-secondary', bg: 'bg-surface-500/10 border-surface-500/20' };
  };

  const vegInfo = hasNdviScore ? getVegetationClass(ndviScore) : null;
  const formattedNdviScore = hasNdviScore
    ? `${ndviScore >= 0 ? '+' : ''}${ndviScore.toFixed(2)}`
    : null;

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
          <div className={cn(
            "h-8 w-8 rounded-lg flex items-center justify-center shrink-0",
            isCompletelyUnavailable
              ? "bg-surface-500/10 text-fg-secondary"
              : "bg-state-success/10 text-state-success"
          )}>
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

        {hasSceneMetadata || hasNdviScore ? (
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-state-success/10 text-state-success border border-state-success/20 shrink-0">
            STAC L2A
          </span>
        ) : (
          <span className="text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full bg-surface-500/15 text-fg-secondary border border-surface-500/30 shrink-0">
            Unavailable
          </span>
        )}
      </div>

      {isCompletelyUnavailable ? (
        <div className="p-3 rounded-xl border border-border-default bg-muted/50 space-y-1.5">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-fg-primary">
            <AlertCircle className="h-4 w-4 text-surface-500 shrink-0" />
            <span>Satellite vegetation data unavailable</span>
          </div>
          <p className="text-xs leading-relaxed text-fg-secondary">
            {unavailableReason?.trim() ||
              'Live Sentinel-2 vegetation telemetry and scene metadata are currently unavailable for this parcel.'}
          </p>
        </div>
      ) : (
        <>
          {/* Primary Metric Banner */}
          {hasNdviScore && vegInfo && formattedNdviScore ? (
            <div className={cn("p-3 rounded-xl border flex items-center justify-between", vegInfo.bg)}>
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
                  <Satellite className="h-5 w-5 text-state-success" />
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider opacity-80">
                    Mean NDVI Index
                  </span>
                  <p className="text-xl font-mono font-bold leading-none mt-0.5">
                    {formattedNdviScore}
                  </p>
                </div>
              </div>

              <div className="text-right">
                <span className="text-xs font-semibold block">{vegInfo.label}</span>
                <span className="text-[10px] opacity-75 font-mono">B08 NIR / B04 Red</span>
              </div>
            </div>
          ) : (
            <div className="p-3 rounded-xl border border-border-default bg-muted/50 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
                  <Satellite className="h-5 w-5 text-surface-500" />
                </div>
                <div>
                  <span className="text-[10px] uppercase font-bold tracking-wider text-fg-secondary">
                    Mean NDVI Index
                  </span>
                  <p className="text-sm font-semibold text-fg-primary leading-tight mt-0.5">
                    Unavailable
                  </p>
                </div>
              </div>

              <div className="text-right">
                <span className="text-[11px] font-medium text-fg-secondary block">
                  Zonal score not returned
                </span>
                <span className="text-[10px] text-fg-secondary font-mono">Scene metadata only</span>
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
              <span className="font-mono font-bold text-fg-primary">
                {hasSceneDate ? sceneDate.trim() : 'Unavailable'}
              </span>
            </div>

            <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
              <span className="flex items-center gap-1.5 text-fg-secondary">
                <Cloud className="h-3.5 w-3.5 text-surface-500" />
                Cloud Cover
              </span>
              <span className="font-mono font-bold text-fg-primary">
                {hasCloudCover ? `${cloudCoverPct}%` : 'Unavailable'}
              </span>
            </div>
          </div>
        </>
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
          <span>Sentinel-2 Dynamic Imagery Notice</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Satellite scene metadata is queried on demand from Copernicus Sentinel-2 L2A archives. When raster processing or imagery services are unavailable, metrics are marked unavailable rather than estimated.
        </p>
      </div>
    </div>
  );
};
