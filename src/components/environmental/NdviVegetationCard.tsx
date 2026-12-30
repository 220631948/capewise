/**
 * ============================================================
 * FILE: src/components/environmental/NdviVegetationCard.tsx
 * PURPOSE:
 *   Visual UI card for real Sentinel-2 L2A COG spectral metrics (NDVI, NDWI,
 *   NBR) and Scene Classification Layer (SCL) pixel-quality metadata.
 *   Never fabricates default scores, dates, or cloud-cover values when a
 * parcel measurement is unavailable.
 *
 * RESPONSIBILITIES:
 * - Format signed spectral indices (-1.0 to +1.0) without +- prefixes
 * - Display real NDVI, optional NDWI, NBR, valid/total pixels, and scene ID
 * - Render an honest unavailable state when no measured NDVI score exists
 * - Keep the optional map overlay toggle button visible in both states
 * - Display factual Copernicus Sentinel-2 (ESA) via Element84 STAC attribution
 *
 * ARCHITECTURE ROLE:
 *   Presentational earth-observation card rendered by SpectralVegetationSection
 * inside EnvironmentTab in RightDetailDrawer.
 *
 * KEY ELEMENTS:
 * - NdviVegetationCard (exported React.FC)
 * - NdviVegetationCardProps
 *
 * DEPENDENCIES:
 * - react, lucide-react
 * - @/components/ui/Button, @/lib/utils (cn)
 *
 * CHANGE NOTES:
 * - 2026-11-07: Initial authoring.
 * - 2026-12-26 (Beyond Limits Cycle 3): Removed fake hardcoded defaults,
 * fixed negative index sign bug, added NDWI/NBR/SCL quality fields, and
 * updated attribution copy to Element84 Sentinel-2 L2A COG sampling.
 * ============================================================
 */

import React from 'react';
import { Trees, Satellite, Sun, Cloud, Layers, Check, AlertCircle, Droplets, Flame } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';

export interface NdviVegetationCardProps {
 ndviScore?: number | null;
 ndwiScore?: number | null;
 nbrScore?: number | null;
 sceneDate?: string | null;
 cloudCoverPct?: number | null;
 validPixels?: number | null;
 totalPixels?: number | null;
 cloudMaskedPixels?: number | null;
 darkShadowPixels?: number | null;
 sceneId?: string | null;
  unavailableReason?: string | null;
  isProvincialFarm?: boolean;
  previousSceneDate?: string | null;
  previousCloudCoverPct?: number | null;
  sceneCount?: number | null;
  retrievedAt?: string | null;
  onRetry?: () => void;
  isLayerActive?: boolean;
  onToggleLayer?: () => void;
  isLoading?: boolean;
  className?: string;
}

function formatSignedIndex(val: number): string {
 const rounded = Number(val.toFixed(2));
 if (Object.is(rounded, -0)) return '0.00';
 return rounded >= 0 ? `+${rounded.toFixed(2)}` : rounded.toFixed(2);
}

function getVegetationClass(val: number, isProvincialFarm = false) {
 if (val >= 0.6) {
 return {
 label: isProvincialFarm ? 'High Crop / Orchard Vigor' : 'Dense Canopy / Lush Garden',
 bg: 'bg-state-success/10 border-state-success/20',
 text: 'text-state-success',
    };
  }
 if (val >= 0.3) {
 return {
 label: isProvincialFarm ? 'Moderate Crop / Pasture Vigor' : 'Moderate Greenery / Lawn',
 bg: 'bg-primary-500/10 border-primary-500/20',
 text: 'text-primary-600 dark:text-primary-400',
    };
  }
 if (val >= 0.1) {
 return {
 label: isProvincialFarm ? 'Sparse Grazing / Dry Veld' : 'Sparse Fynbos / Shrubland',
 bg: 'bg-state-warning/10 border-state-warning/20',
 text: 'text-state-warning',
    };
  }
 return {
 label: isProvincialFarm ? 'Fallow / Bare Soil' : 'Built Surface / Bare Ground',
 bg: 'bg-muted border-border-default',
 text: 'text-fg-primary',
  };
}

export const NdviVegetationCard: React.FC<NdviVegetationCardProps> = ({
 ndviScore = null,
 ndwiScore = null,
 nbrScore = null,
 sceneDate = null,
 cloudCoverPct = null,
 validPixels = null,
 totalPixels = null,
 cloudMaskedPixels = null,
 darkShadowPixels = null,
 sceneId = null,
 unavailableReason = null,
 isProvincialFarm = false,
 previousSceneDate = null,
 previousCloudCoverPct = null,
 sceneCount = null,
 retrievedAt = null,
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
 className={cn(
          'p-4 rounded-xl border border-border-default bg-elevated animate-pulse space-y-3',
 className,
        )}
      >
        <div className="h-5 w-48 bg-muted rounded-md" />
        <div className="h-12 w-full bg-muted rounded-lg" />
      </div>
    );
  }

 const hasMeasuredNdvi = typeof ndviScore === 'number' && Number.isFinite(ndviScore);
 const vegInfo = hasMeasuredNdvi ? getVegetationClass(ndviScore, isProvincialFarm) : null;
 const hasCloudPct = typeof cloudCoverPct === 'number' && Number.isFinite(cloudCoverPct);
 const hasPreviousCloudPct =
 typeof previousCloudCoverPct === 'number' && Number.isFinite(previousCloudCoverPct);
 const hasSceneCount = typeof sceneCount === 'number' && Number.isFinite(sceneCount);
 const hasPixelCounts =
 typeof validPixels === 'number' &&
    Number.isFinite(validPixels) &&
 typeof totalPixels === 'number' &&
    Number.isFinite(totalPixels);

 return (
    <div
 data-testid="ndvi-vegetation-card"
 className={cn(
        'p-4 rounded-xl border border-border-default bg-elevated space-y-3.5 transition-colors',
 className,
      )}
    >
      {/* Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="h-8 w-8 rounded-lg bg-state-success/10 text-state-success flex items-center justify-center shrink-0">
            <Trees className="h-4.5 w-4.5" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h5 className="text-sm font-semibold text-fg-primary">
              Sentinel-2 Spectral Vegetation Health
            </h5>
            <p className="text-[11px] text-fg-secondary">
              Copernicus L2A 10m / 20m multispectral COG sampling
            </p>
          </div>
        </div>

        <span
 className={cn(
            'text-[10px] font-bold uppercase tracking-wider px-2 py-0.5 rounded-full border shrink-0',
 hasMeasuredNdvi
              ? 'bg-state-success/10 text-state-success border-state-success/20'
 : 'bg-muted text-fg-secondary border-border-control',
          )}
        >
          {hasMeasuredNdvi ? 'STAC L2A' : 'Unmeasured'}
        </span>
      </div>

      {/* Primary Metric Banner or Honest Unmeasured State */}
      {hasMeasuredNdvi && vegInfo ? (
        <div className={cn('p-3 rounded-xl border flex items-center justify-between gap-3', vegInfo.bg)}>
          <div className="flex items-center gap-3 min-w-0">
            <div className="h-10 w-10 rounded-lg bg-elevated/90 flex items-center justify-center shrink-0">
              <Satellite className={cn('h-5 w-5', vegInfo.text)} aria-hidden="true" />
            </div>
            <div>
              <span className="text-[10px] uppercase font-bold tracking-wider text-fg-secondary">
                Mean NDVI Index
              </span>
              <p className={cn('text-xl font-mono tabular-nums font-bold leading-none mt-0.5', vegInfo.text)}>
                {formatSignedIndex(ndviScore)}
              </p>
            </div>
          </div>

          <div className="text-right min-w-0">
            <span className="text-xs font-semibold block text-fg-primary">
              {vegInfo.label}
            </span>
            <span className="text-[10px] text-fg-secondary font-mono">
              B08 NIR / B04 Red
            </span>
          </div>
        </div>
      ) : (
        <div className="p-3 rounded-xl border border-border-default bg-muted space-y-1">
          <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
            <Satellite className="h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
            <span>Spectral measurement unavailable</span>
          </div>
          <p className="text-[11px] text-fg-secondary leading-relaxed">
            {unavailableReason ?? 'No cloud-free Sentinel-2 L2A pixel sample is available for this parcel yet.'}
          </p>
        </div>
      )}

      {/* Secondary Spectral Indices (NDWI & NBR) */}
      {((typeof ndwiScore === 'number' && Number.isFinite(ndwiScore)) ||
        (typeof nbrScore === 'number' && Number.isFinite(nbrScore))) && (
        <div className="grid grid-cols-2 gap-2 text-xs">
          {typeof ndwiScore === 'number' && Number.isFinite(ndwiScore) && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-fg-primary">
                <Droplets className="h-3.5 w-3.5 text-primary-500 shrink-0" aria-hidden="true" />
                <span>NDWI</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-fg-primary">
                {formatSignedIndex(ndwiScore)}
              </span>
            </div>
          )}
          {typeof nbrScore === 'number' && Number.isFinite(nbrScore) && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-fg-primary">
                <Flame className="h-3.5 w-3.5 text-state-warning shrink-0" aria-hidden="true" />
                <span>NBR</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-fg-primary">
                {formatSignedIndex(nbrScore)}
              </span>
            </div>
          )}
        </div>
      )}

      {/* Scene Metadata Grid (rendered only when real values are present) */}
      {(sceneDate || hasCloudPct || hasPixelCounts || sceneId || previousSceneDate || hasSceneCount || retrievedAt) && (
        <div className="grid grid-cols-2 gap-2 text-xs">
          {sceneDate && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-fg-primary">
                <Sun className="h-3.5 w-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
                <span>Date</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-fg-primary">
                {sceneDate}
              </span>
            </div>
          )}

          {hasCloudPct && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-fg-primary">
                <Cloud className="h-3.5 w-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
                <span>Cloud</span>
              </span>
              <span className="font-mono tabular-nums font-bold text-fg-primary">
                {Number(cloudCoverPct.toFixed(1))}%
              </span>
            </div>
          )}

          {previousSceneDate && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default col-span-2 flex items-center justify-between gap-2 text-[11px] text-fg-secondary">
              <span>Prior Scene Comparison</span>
              <span className="font-mono tabular-nums text-fg-primary">
                {previousSceneDate}
                {hasPreviousCloudPct ? ` (${Number(previousCloudCoverPct.toFixed(1))}% cloud)` : ''}
              </span>
            </div>
          )}

          {(hasSceneCount || retrievedAt) && (
            <div className="px-2.5 py-2 rounded-lg bg-muted border border-border-default col-span-2 flex items-center justify-between gap-2 text-[10px] text-fg-secondary">
              <span>{hasSceneCount ? `${sceneCount} scene${sceneCount === 1 ? '' : 's'} checked` : 'STAC metadata'}</span>
              {retrievedAt && (
                <span className="font-mono tabular-nums truncate" title={retrievedAt}>
                  Retrieved {retrievedAt.slice(0, 10)}
                </span>
              )}
            </div>
          )}

          {hasPixelCounts && (
            <div className="p-2.5 rounded-lg bg-muted border border-border-default flex items-center justify-between gap-2 col-span-2">
              <span className="text-fg-primary">
                Valid SCL Pixels
              </span>
              <span className="font-mono tabular-nums font-bold text-fg-primary">
                {validPixels} / {totalPixels}
                {(cloudMaskedPixels ?? 0) > 0 || (darkShadowPixels ?? 0) > 0
                  ? ` (${cloudMaskedPixels ?? 0} cloud, ${darkShadowPixels ?? 0} shadow)`
 : ''}
              </span>
            </div>
          )}

          {sceneId && (
            <div className="p-2 rounded-lg bg-muted border border-border-default col-span-2 flex items-center justify-between gap-2">
              <span className="text-[10px] uppercase font-bold tracking-wider text-fg-secondary shrink-0">
                Scene
              </span>
              <span className="text-[10px] font-mono text-fg-primary truncate" title={sceneId}>
                {sceneId}
              </span>
            </div>
          )}
        </div>
      )}

      {onRetry && !hasMeasuredNdvi && (
        <Button
          variant="outline"
          size="sm"
          className="w-full min-h-[44px] text-xs font-semibold cursor-pointer"
          onClick={onRetry}
        >
          Retry Sentinel-2 Sampling
        </Button>
      )}

      {/* Layer Toggle Action — preserved in both measured and unmeasured states */}
      {onToggleLayer && (
        <Button
 variant={isLayerActive ? 'secondary' : 'outline'}
 size="sm"
 className="w-full min-h-[44px] text-xs font-semibold cursor-pointer border-state-success/30 text-state-success hover:bg-state-success/10"
 onClick={onToggleLayer}
        >
          {isLayerActive ? (
            <>
              <Check className="h-3.5 w-3.5 mr-1.5 text-state-success" aria-hidden="true" />
              NDVI Dynamic Tile Layer Active
            </>
          ) : (
            <>
              <Layers className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Toggle Sentinel-2 NDVI Overlay on Map
            </>
          )}
        </Button>
      )}

      {/* Attribution & Method Notice */}
      <div className="p-2.5 rounded-lg bg-muted border border-border-default text-[11px] text-fg-secondary space-y-1">
        <div className="flex items-center gap-1.5 font-medium text-fg-primary">
          <AlertCircle className="h-3.5 w-3.5 text-fg-secondary shrink-0" aria-hidden="true" />
          <span>Copernicus Sentinel-2 L2A COG Sampling</span>
        </div>
        <p className="leading-relaxed text-[10px] text-fg-secondary">
          Indices are sampled server-side via HTTP byte-range reads against Copernicus Sentinel-2 (ESA) Cloud Optimized GeoTIFFs discovered through Element84 Earth Search STAC, with Scene Classification cloud and shadow masking applied. Advisory Earth-observation context; no values are estimated when clear pixels are unavailable.
        </p>
      </div>
    </div>
  );
};
