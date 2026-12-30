/**
 * ============================================================
 * FILE: src/components/map/openData/EarthEngineTab.tsx
 * PURPOSE:
 *   The Open STAC Satellite Studio tab for the Open Data Explorer modal.
 *   Displays live per-layer tile probe readiness, failover provider status,
 *   and mounts or removes satellite raster overlays in MapPage's unified
 *   raster layer registry.
 *
 * RESPONSIBILITIES:
 *   - Render the Open STAC service status header card reflecting live probe
 *     readiness (ready, degraded, unavailable) and failover status
 *   - Render per-layer live readiness badges and failure reasons
 *   - Mount or remove satellite raster overlays via onAddRasterLayer /
 *     onRemoveRasterLayer callbacks
 *
 * ARCHITECTURE ROLE:
 *   Presentational tab component inside OpenDataPortalExplorerModal.
 *
 * KEY ELEMENTS:
 *   - EarthEngineTab, EarthEngineTabProps
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (ProviderHealthStatus, DiscoveredGeospatialLayer)
 *   - lucide-react icons
 *   - @/lib/utils (cn)
 *   - @/components/ui/useToast (toast)
 *
 * DATA FLOW:
 *   Input: eeHealth, eeLayers, isLoadingEe, loadEarthEngineData,
 *          activeRasterLayerIds, onAddRasterLayer, onRemoveRasterLayer
 *   Output: Earth Engine studio markup and raster layer mount/remove actions
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Replaced no-op Add Raster Layer toast with real unified
 *     raster registry mounting/removal and added per-layer live probe badges.
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *
 * AI AGENT NOTES:
 *   - Never display a green active badge when a layer's live probe failed.
 * ============================================================
 */
import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ExternalLink,
  Layers,
  RefreshCw,
  Satellite,
  Trash2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/useToast';
import type {
  DiscoveredGeospatialLayer,
  ProviderHealthStatus,
} from '@/types/geospatialProvider';
import type { EarthEngineLayerReadiness } from '@/services/geospatialProviders/EarthEngineProvider';

export interface EarthEngineTabProps {
  eeHealth: ProviderHealthStatus | null;
  eeLayers: DiscoveredGeospatialLayer[];
  isLoadingEe: boolean;
  loadEarthEngineData: () => void | Promise<void>;
  activeRasterLayerIds?: string[];
  onAddRasterLayer?: (layer: DiscoveredGeospatialLayer) => void;
  onRemoveRasterLayer?: (layerId: string) => void;
}

export const EarthEngineTab: React.FC<EarthEngineTabProps> = ({
  eeHealth,
  eeLayers,
  isLoadingEe,
  loadEarthEngineData,
  activeRasterLayerIds = [],
  onAddRasterLayer,
  onRemoveRasterLayer,
}) => {
  const details = (eeHealth?.details ?? {}) as {
    failoverActive?: boolean;
    providerHost?: string | null;
    layers?: Record<string, EarthEngineLayerReadiness>;
  };
  const layerProbes = details.layers ?? {};
  const isReady = eeHealth?.status === 'ready';
  const isDegraded = eeHealth?.status === 'degraded';

  const statusBadgeText = isReady
    ? details.failoverActive
      ? 'Active (Fallback)'
      : 'Active (Open STAC)'
    : isDegraded
      ? 'Partial Availability'
      : 'Service Unavailable';

  return (
    <div className="col-span-12 p-6 overflow-y-auto max-h-[65vh] space-y-6">
      {/* Status Header Card */}
      <div
        className={cn(
          'p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4',
          isReady
            ? 'bg-state-success-bg border-state-success-border text-state-success'
            : isDegraded
              ? 'bg-state-warning-bg border-state-warning-border text-state-warning'
              : 'bg-state-warning-bg border-state-warning-border text-state-warning',
        )}
      >
        <div className="flex items-start gap-3">
          <div
            className={cn(
              'w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border',
              isReady
                ? 'bg-state-success/20 border-state-success/40 text-state-success'
                : 'bg-state-warning/20 border-state-warning/40 text-state-warning',
            )}
          >
            {isReady ? (
              <CheckCircle2 className="w-5 h-5" />
            ) : (
              <AlertTriangle className="w-5 h-5" />
            )}
          </div>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-sm text-fg-primary font-display">
                Open STAC &amp; COG Satellite Tile Service
              </h3>
              <span
                className={cn(
                  'text-[10px] font-mono px-2 py-0.5 rounded border uppercase font-bold',
                  isReady
                    ? 'bg-state-success-bg border-state-success-border text-state-success'
                    : 'bg-state-warning-bg border-state-warning-border text-state-warning',
                )}
              >
                {statusBadgeText}
              </span>
            </div>
            <p className="text-xs text-fg-secondary mt-1 max-w-2xl leading-relaxed">
              {eeHealth?.message || 'Checking Open STAC satellite tile service status...'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <a
            href="https://planetarycomputer.microsoft.com/docs/overview/about"
            target="_blank"
            rel="noreferrer"
            className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-elevated hover:bg-muted text-fg-primary rounded-lg flex items-center gap-1.5 border border-border-default transition-colors"
          >
            <span>Open STAC Docs</span>
            <ExternalLink className="w-3.5 h-3.5 text-fg-secondary" />
          </a>
          <button
            type="button"
            onClick={loadEarthEngineData}
            disabled={isLoadingEe}
            className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={cn('w-3.5 h-3.5', isLoadingEe && 'animate-spin')} />
            <span>Refresh</span>
          </button>
        </div>
      </div>

      {/* Satellite Dataset Catalog Grid */}
      <div>
        <div className="flex items-center justify-between mb-3">
          <div>
            <h3 className="text-sm font-bold text-fg-primary font-display flex items-center gap-2">
              <Satellite className="w-4 h-4 text-primary-600 dark:text-primary-400" />
              Multispectral &amp; Environmental Satellite Catalog
            </h3>
            <p className="text-xs text-fg-secondary">
              Standardized planetary datasets ready for Cape Peninsula vegetation and elevation analytics.
            </p>
          </div>
          <span className="text-xs font-mono text-fg-secondary">
            {eeLayers.length} Catalog Feeds
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {eeLayers.map((layer) => {
            const probe = layerProbes[layer.id];
            const isMounted = activeRasterLayerIds.includes(layer.id);
            const canMount = layer.isConfigured && Boolean(layer.tileUrlTemplate);

            return (
              <div
                key={layer.id}
                className="p-5 rounded-xl border border-border-default bg-elevated flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <h4 className="font-bold text-sm text-fg-primary font-display">
                      {layer.title}
                    </h4>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-fg-secondary border border-border-default shrink-0">
                      {layer.featureCountEstimate}
                    </span>
                  </div>
                  <p className="text-xs text-fg-secondary mb-4 leading-relaxed">
                    {layer.description}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-[11px] mb-4 bg-muted p-2.5 rounded-lg border border-border-default">
                    <div>
                      <span className="text-fg-secondary block font-mono text-[10px]">
                        Source &amp; Attribution
                      </span>
                      <span className="text-fg-primary font-medium truncate block">
                        {layer.metadata.attribution}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-secondary block font-mono text-[10px]">
                        Revisit / Cadence
                      </span>
                      <span className="text-fg-primary font-medium block">
                        {layer.metadata.updateFrequency}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-secondary block font-mono text-[10px]">
                        License
                      </span>
                      <span className="text-fg-primary font-medium truncate block">
                        {layer.metadata.license}
                      </span>
                    </div>
                    <div>
                      <span className="text-fg-secondary block font-mono text-[10px]">
                        Live Tile Status
                      </span>
                      <span
                        className={cn(
                          'font-mono font-medium block truncate',
                          layer.isConfigured ? 'text-state-success' : 'text-state-error',
                        )}
                      >
                        {layer.isConfigured
                          ? probe?.providerHost
                            ? `Verified (${probe.providerHost})`
                            : 'Verified Ready'
                          : 'Probe Failed'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-border-default flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-fg-secondary truncate">
                    {isMounted
                      ? 'Active on map canvas'
                      : layer.isConfigured
                        ? 'Open STAC tile stream ready'
                        : layer.unconfiguredReason || 'Tile service unavailable'}
                  </span>

                  {isMounted ? (
                    <button
                      type="button"
                      onClick={() => {
                        onRemoveRasterLayer?.(layer.id);
                        toast({
                          variant: 'default',
                          title: 'Raster Layer Removed',
                          description: `Removed ${layer.title} from the map.`,
                        });
                      }}
                      className="min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors bg-muted hover:bg-state-error/10 text-state-error border border-state-error/40 cursor-pointer shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Remove Layer</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canMount}
                      onClick={() => {
                        if (!canMount || !onAddRasterLayer) {
                          toast({
                            variant: 'destructive',
                            title: 'Service Unavailable',
                            description:
                              layer.unconfiguredReason ||
                              'Open STAC tile service is currently disabled or unreachable on the server.',
                          });
                          return;
                        }
                        onAddRasterLayer(layer);
                        toast({
                          variant: 'success',
                          title: 'Raster Layer Mounted',
                          description: `Mounted ${layer.title} onto the map raster registry.`,
                        });
                      }}
                      className={cn(
                        'min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors shrink-0',
                        canMount
                          ? 'bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary cursor-pointer'
                          : 'bg-muted text-fg-secondary border border-border-default cursor-not-allowed',
                      )}
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>{canMount ? 'Add Raster Layer' : 'Unavailable'}</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
