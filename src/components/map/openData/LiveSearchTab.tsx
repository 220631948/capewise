/**
 * ============================================================
 * FILE: src/components/map/openData/LiveSearchTab.tsx
 * PURPOSE:
 *   The live ArcGIS search results list for the Open Data Explorer modal.
 *   Renders live FeatureService results from the City of Cape Town
 *   ArcGIS Online organization with add-to-map actions.
 *
 * RESPONSIBILITIES:
 *   - Render live search results (count banner + item cards)
 *   - Show a loading spinner while querying remote REST
 *   - Wire inspect and add-to-map handlers
 *
 * ARCHITECTURE ROLE:
 *   Presentational tab component. All state and handlers live in the
 *   modal shell; this component only renders.
 *
 * KEY ELEMENTS:
 *   - LiveSearchTab
 *
 * DEPENDENCIES:
 *   - @/types/openData (OpenDatasetItem)
 *   - lucide-react icons (Layers, Loader2)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: liveSearchResults + handlers + inspectingDataset id
 *   Output: live search results markup
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Added liveSearchError banner with Retry button so proxy and network failures are surfaced instead of showing zero live FeatureServices.
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *     Markup and classes unchanged; receives shared state as flat props.
 *
 * AI AGENT NOTES:
 *   - Keep item cards at min 44px touch targets
 * ============================================================
 */
import React from 'react';
import { Loader2, Layers, AlertCircle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { OpenDatasetItem } from '@/types/openData';

export interface LiveSearchTabProps {
  liveSearchResults: OpenDatasetItem[];
  isSearchingLive: boolean;
  liveSearchError?: string | null;
  onRetryLiveSearch?: () => void;
  handleInspect: (dataset: OpenDatasetItem) => void;
  handleAddToMap: (dataset: OpenDatasetItem) => void | Promise<void>;
  activeActionId: string | null;
  inspectingDataset: OpenDatasetItem | null;
}

export const LiveSearchTab: React.FC<LiveSearchTabProps> = ({
  liveSearchResults,
  isSearchingLive,
  liveSearchError = null,
  onRetryLiveSearch,
  handleInspect,
  handleAddToMap,
  activeActionId,
  inspectingDataset,
}) => {
  return (
    <div className="space-y-3">
      <div className="space-y-3">
        {liveSearchError ? (
          <div
            role="alert"
            className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border border-state-error-border bg-state-error-bg text-fg-primary"
          >
            <div className="flex items-start gap-3 min-w-0">
              <AlertCircle className="w-5 h-5 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-semibold text-state-error">
                  Live ArcGIS catalog search unavailable
                </p>
                <p className="text-xs text-fg-secondary break-words">
                  {liveSearchError}
                </p>
              </div>
            </div>
            {onRetryLiveSearch && (
              <button
                type="button"
                onClick={onRetryLiveSearch}
                disabled={isSearchingLive}
                className="min-h-[44px] shrink-0 px-4 py-2 text-xs font-semibold rounded-lg bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary inline-flex items-center justify-center gap-1.5 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring disabled:opacity-50"
              >
                {isSearchingLive ? (
                  <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
                ) : (
                  <RefreshCw className="w-4 h-4" aria-hidden="true" />
                )}
                <span>Retry</span>
              </button>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between text-xs text-fg-secondary">
            <span>Found {liveSearchResults.length} live FeatureServices from City of Cape Town ArcGIS Online Organization.</span>
            {isSearchingLive && <span className="flex items-center gap-1"><Loader2 className="w-3 h-3 animate-spin" /> Querying remote catalog...</span>}
          </div>
        )}

  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
    {liveSearchResults.map(item => (
      <article
        key={item.id}
        className={cn(
          'relative p-4 rounded-xl border transition-[color,background-color,border-color,opacity,transform] flex flex-col justify-between focus-within:ring-2 focus-within:ring-focus-ring',
          inspectingDataset?.id === item.id
            ? 'bg-muted border-primary-500 shadow-md'
            : 'bg-elevated border-border-default hover:border-border-control'
        )}
      >
        <div>
          <div className="flex items-start justify-between gap-2 mb-2">
            <h3 className="font-bold text-sm text-fg-primary font-display">
              <button
                type="button"
                onClick={() => handleInspect(item)}
                className="text-left cursor-pointer after:absolute after:inset-0 focus-visible:outline-none"
              >
                {item.title}
              </button>
            </h3>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-fg-secondary border border-border-default">
              {item.geometryType.toUpperCase()}
            </span>
          </div>
          <p className="text-xs text-fg-secondary line-clamp-2 mb-3">
            {item.description}
          </p>
        </div>

        <div
          className="relative z-status pt-3 border-t border-border-default flex items-center justify-end gap-2"
        >
          <button
            type="button"
            onClick={() => handleAddToMap(item)}
            disabled={activeActionId === item.id}
            className="min-h-[36px] px-2.5 py-1 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary rounded-lg flex items-center gap-1 cursor-pointer"
          >
            <Layers className="w-3.5 h-3.5" />
            <span>Add to Map</span>
          </button>
        </div>
      </article>
    ))}
  </div>
</div>
    </div>
  );
};
