/**
 * ============================================================
 * FILE: src/components/map/openData/EarthEngineTab.tsx
 * PURPOSE:
 *   The Google Earth Engine satellite studio tab for the Open Data
 *   Explorer modal. Shows provider health status and a setup guide.
 *
 * RESPONSIBILITIES:
 *   - Render the Earth Engine status header card
 *   - Offer a service-account setup guide link and refresh action
 *   - Reflect loading state while health check is in progress
 *
 * ARCHITECTURE ROLE:
 *   Presentational tab component. Health state and the refresh handler
 *   live in the modal shell; this component only renders.
 *
 * KEY ELEMENTS:
 *   - EarthEngineTab
 *
 * DEPENDENCIES:
 *   - @/types/geospatialProvider (ProviderHealthStatus)
 *   - lucide-react icons (CheckCircle2, AlertTriangle, ExternalLink, RefreshCw)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: eeHealth, eeLayers, isLoadingEe, loadEarthEngineData
 *   Output: Earth Engine studio markup
 *
 * CHANGE NOTES:
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *     Markup and classes unchanged; receives shared state as flat props.
 *
 * AI AGENT NOTES:
 *   - eeLayers is passed through for forward compatibility even though
 *     the current markup only reads eeHealth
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
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { toast } from '@/components/ui/useToast';
import type { ProviderHealthStatus } from '@/types/geospatialProvider';

export interface EarthEngineTabProps {
  eeHealth: ProviderHealthStatus | null;
  eeLayers: import('@/types/geospatialProvider').DiscoveredGeospatialLayer[];
  isLoadingEe: boolean;
  loadEarthEngineData: () => void | Promise<void>;
}

export const EarthEngineTab: React.FC<EarthEngineTabProps> = ({
  eeHealth,
  eeLayers,
  isLoadingEe,
  loadEarthEngineData,
}) => {
  return (
    <div className="col-span-12 p-6 overflow-y-auto max-h-[65vh] space-y-6">
      <div className="col-span-12 p-6 overflow-y-auto max-h-[65vh] space-y-6">
        {/* Status Header Card */}
        <div
          className={cn(
            'p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4',
            eeHealth?.status === 'ready'
              ? 'bg-state-success-bg border-state-success-border text-state-success'
              : 'bg-state-warning-bg border-state-warning-border text-state-warning'
          )}
        >
          <div className="flex items-start gap-3">
            <div
              className={cn(
                'w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border',
                eeHealth?.status === 'ready'
                  ? 'bg-state-success/20 border-state-success/40 text-state-success'
                  : 'bg-state-warning/20 border-state-warning/40 text-state-warning'
              )}
            >
              {eeHealth?.status === 'ready' ? (
                <CheckCircle2 className="w-5 h-5" />
              ) : (
                <AlertTriangle className="w-5 h-5" />
              )}
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-sm text-white font-display">
                  Google Earth Engine Server-Side Boundary
                </h3>
                <span
                  className={cn(
                    'text-[10px] font-mono px-2 py-0.5 rounded border uppercase font-bold',
                    eeHealth?.status === 'ready'
                      ? 'bg-state-success/10 border-state-success/30 text-state-success'
                      : 'bg-state-warning/10 border-state-warning/30 text-state-warning'
                  )}
                >
                  {eeHealth?.status === 'ready'
                    ? 'Configured & Active'
                    : 'Service Account Unconfigured'}
                </span>
              </div>
              <p className="text-xs text-surface-300 mt-1 max-w-2xl leading-relaxed">
                {eeHealth?.message || 'Inspecting server-side Google Earth Engine configuration...'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <a
              href="https://developers.google.com/earth-engine/guides/service_account"
              target="_blank"
              rel="noreferrer"
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-surface-800 hover:bg-surface-700 text-surface-200 rounded-lg flex items-center gap-1.5 border border-surface-700 transition-colors"
            >
              <span>GEE Setup Guide</span>
              <ExternalLink className="w-3.5 h-3.5 text-surface-400" />
            </a>
            <button
              type="button"
              onClick={loadEarthEngineData}
              disabled={isLoadingEe}
              className="min-h-[36px] px-3 py-1.5 text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-white rounded-lg flex items-center gap-1.5 transition-colors disabled:opacity-50 cursor-pointer"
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
              <h3 className="text-sm font-bold text-white font-display flex items-center gap-2">
                <Satellite className="w-4 h-4 text-primary-400" />
                Multispectral & Environmental Satellite Catalog
              </h3>
              <p className="text-xs text-surface-400">
                Standardized planetary datasets ready for Cape Peninsula vegetation and elevation
                analytics.
              </p>
            </div>
            <span className="text-xs font-mono text-surface-400">
              {eeLayers.length} Catalog Feeds
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {eeLayers.map((layer) => (
              <div
                key={layer.id}
                className="p-5 rounded-xl border border-surface-800 bg-surface-50/60 dark:bg-surface-100/60 flex flex-col justify-between"
              >
                <div>
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <h4 className="font-bold text-sm text-white font-display">{layer.title}</h4>
                    <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-surface-800 text-surface-300 border border-surface-700">
                      {layer.featureCountEstimate}
                    </span>
                  </div>
                  <p className="text-xs text-surface-300 mb-4 leading-relaxed">
                    {layer.description}
                  </p>

                  <div className="grid grid-cols-2 gap-2 text-[11px] mb-4 bg-surface-900/60 p-2.5 rounded-lg border border-surface-800">
                    <div>
                      <span className="text-surface-500 block font-mono text-[10px]">
                        Source & Attribution
                      </span>
                      <span className="text-surface-200 font-medium truncate block">
                        {layer.metadata.attribution}
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block font-mono text-[10px]">
                        Revisit / Cadence
                      </span>
                      <span className="text-surface-200 font-medium block">
                        {layer.metadata.updateFrequency}
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block font-mono text-[10px]">License</span>
                      <span className="text-surface-200 font-medium truncate block">
                        {layer.metadata.license}
                      </span>
                    </div>
                    <div>
                      <span className="text-surface-500 block font-mono text-[10px]">
                        Projection
                      </span>
                      <span className="text-state-success font-mono font-medium block">
                        EPSG:4326 / EPSG:3857
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-surface-800/80 flex items-center justify-between gap-2">
                  <span className="text-[11px] font-mono text-surface-400">
                    {layer.isConfigured ? 'Tile stream ready' : 'Requires .env key'}
                  </span>
                  <button
                    type="button"
                    disabled={!layer.isConfigured}
                    onClick={() => {
                      toast({
                        variant: layer.isConfigured ? 'success' : 'destructive',
                        title: layer.isConfigured ? 'Layer Injected' : 'Credentials Missing',
                        description: layer.isConfigured
                          ? `Added ${layer.title} to MapLibre raster pipeline.`
                          : 'Set GOOGLE_EARTH_ENGINE_API in backend .env to stream this layer.',
                      });
                    }}
                    className={cn(
                      'min-h-[36px] px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 transition-colors',
                      layer.isConfigured
                        ? 'bg-primary-600 hover:bg-primary-500 text-white cursor-pointer'
                        : 'bg-surface-800 text-surface-500 border border-surface-700 cursor-not-allowed'
                    )}
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>{layer.isConfigured ? 'Inject Raster' : 'Key Required'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
