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
  indexComputed?: boolean;
  sceneId?: string | null;
  sceneDate?: string | null;
  cloudCoverPct?: number | null;
  statusMessage?: string | null;
  isLayerActive?: boolean;
  onToggleLayer?: () => void;
  isLoading?: boolean;
  className?: string;
}

function formatNdviScore(val: number): string {
  if (val > 0) return `+${val.toFixed(2)}`;
  if (val < 0) return val.toFixed(2);
  return '0.00';
}

function formatSceneDate(raw: string | null | undefined): string | null {
  if (!raw || !raw.trim()) return null;
  const trimmed = raw.trim();
  return /^\d{4}-\d{2}-\d{2}/.test(trimmed) ? trimmed.slice(0, 10) : trimmed;
}

export const NdviVegetationCard: React.FC<NdviVegetationCardProps> = ({
  ndviScore = null,
  indexComputed,
  sceneId = null,
  sceneDate = null,
  cloudCoverPct = null,
  statusMessage = null,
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

  const hasNdviScore =
    typeof ndviScore === 'number' &&
    Number.isFinite(ndviScore) &&
    indexComputed !== false;

  const formattedDate = formatSceneDate(sceneDate);
  const hasCloudCover = typeof cloudCoverPct === 'number' && Number.isFinite(cloudCoverPct);
  const hasSceneMetadata = Boolean(sceneId || formattedDate || hasCloudCover);

  const getVegetationClass = (val: number) => {
    if (val >= 0.6) return { label: 'Dense Canopy / Lush Garden', color: 'text-state-success', bg: 'bg-state-success/10 border-state-success/20' };
    if (val >= 0.3) return { label: 'Moderate Greenery / Lawn', color: 'text-layer-landuse', bg: 'bg-layer-landuse/10 border-layer-landuse/20' };
    if (val >= 0.1) return { label: 'Sparse Fynbos / Shrubland', color: 'text-state-warning', bg: 'bg-state-warning/10 border-state-warning/20' };
    return { label: 'Built Surface / Bare Ground', color: 'text-fg-secondary', bg: 'bg-surface-500/10 border-surface-500/20' };
  };

  const vegInfo = hasNdviScore ? getVegetationClass(ndviScore) : null;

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

        <span
          className={cn(
            "text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0",
            hasNdviScore
              ? "bg-state-success/10 text-state-success border-state-success/20"
              : "bg-muted text-fg-secondary border-border-default"
          )}
        >
          {hasNdviScore ? 'STAC L2A' : 'NDVI Unavailable'}
        </span>
      </div>

      {/* Primary Metric Banner */}
      {hasNdviScore && vegInfo ? (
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
                {formatNdviScore(ndviScore)}
              </p>
            </div>
          </div>

          <div className="text-right">
            <span className="text-xs font-semibold block">{vegInfo.label}</span>
            <span className="text-[10px] opacity-75 font-mono">B08 NIR / B04 Red</span>
          </div>
        </div>
      ) : (
        <div
          data-testid="ndvi-unavailable-banner"
          className="p-3 rounded-xl border border-border-default bg-muted/60 flex items-start gap-3"
        >
          <div className="h-10 w-10 rounded-lg bg-elevated/80 flex items-center justify-center shrink-0">
            <Satellite className="h-5 w-5 text-surface-500" />
          </div>
          <div className="min-w-0">
            <span className="text-[10px] uppercase font-bold tracking-wider text-fg-secondary block">
              Parcel NDVI Unavailable
            </span>
            <p className="text-xs text-fg-secondary leading-relaxed mt-0.5">
              {statusMessage ||
                (hasSceneMetadata
                  ? 'Verified STAC scene metadata is shown below. Parcel-level NDVI band sampling is currently unavailable.'
                  : 'No recent Sentinel-2 scene or parcel NDVI measurement is currently available.')}
            </p>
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
            {formattedDate ?? 'Unavailable'}
          </span>
        </div>

        <div className="p-2.5 rounded-lg bg-muted/60 border border-border-default/50 flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-fg-secondary">
            <Cloud className="h-3.5 w-3.5 text-surface-500" />
            Cloud Cover
          </span>
          <span className="font-mono font-bold text-fg-primary">
            {hasCloudCover ? `${cloudCoverPct.toFixed(1)}%` : 'Unavailable'}
          </span>
        </div>
      </div>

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
          <span>Copernicus Sentinel-2 STAC Status</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Verified Copernicus Sentinel-2 L2A scene metadata is queried via public STAC catalogs. Parcel-level NDVI scores remain unavailable until live raster band sampling is enabled.
        </p>
      </div>
    </div>
  );
};
