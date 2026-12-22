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
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *     Markup and classes unchanged; receives shared state as flat props.
 *
 * AI AGENT NOTES:
 *   - Keep item cards at min 44px touch targets
 * ============================================================
 */
import React from 'react';
import { Loader2, Layers } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { OpenDatasetItem } from '@/types/openData';

export interface LiveSearchTabProps {
  liveSearchResults: OpenDatasetItem[];
  isSearchingLive: boolean;
  handleInspect: (dataset: OpenDatasetItem) => void;
  handleAddToMap: (dataset: OpenDatasetItem) => void | Promise<void>;
  activeActionId: string | null;
  inspectingDataset: OpenDatasetItem | null;
}

export const LiveSearchTab: React.FC<LiveSearchTabProps> = ({
  liveSearchResults,
  isSearchingLive,
  handleInspect,
  handleAddToMap,
  activeActionId,
  inspectingDataset,
}) => {
  return (
    <div className="space-y-3">
      <div className="space-y-3">
        <div className="flex items-center justify-between text-xs text-surface-400">
          <span>
            Found {liveSearchResults.length} live FeatureServices from City of Cape Town ArcGIS
            Online Organization.
          </span>
          {isSearchingLive && (
            <span className="flex items-center gap-1">
              <Loader2 className="w-3 h-3 animate-spin" /> Querying remote REST...
            </span>
          )}
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {liveSearchResults.map((item) => (
            <article
              key={item.id}
              className={cn(
                'relative p-4 rounded-xl border transition-[color,background-color,border-color,opacity,transform] flex flex-col justify-between focus-within:ring-2 focus-within:ring-focus-ring',
                inspectingDataset?.id === item.id
                  ? 'bg-surface-800/90 border-primary-500 shadow-md'
                  : 'bg-surface-50/60 dark:bg-surface-100/60 border-surface-800 hover:border-surface-700'
              )}
            >
              <div>
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h3 className="font-bold text-sm text-white font-display">
                    <button
                      type="button"
                      onClick={() => handleInspect(item)}
                      className="text-left cursor-pointer after:absolute after:inset-0 focus-visible:outline-none"
                    >
                      {item.title}
                    </button>
                  </h3>
                  <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-surface-800 text-surface-400 border border-surface-700">
                    {item.geometryType.toUpperCase()}
                  </span>
                </div>
                <p className="text-xs text-surface-400 line-clamp-2 mb-3">{item.description}</p>
              </div>

              <div className="relative z-10 pt-3 border-t border-surface-800/60 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => handleAddToMap(item)}
                  disabled={activeActionId === item.id}
                  className="min-h-[36px] px-2.5 py-1 text-xs font-semibold bg-primary-600 hover:bg-primary-500 text-white rounded-lg flex items-center gap-1 cursor-pointer"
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
