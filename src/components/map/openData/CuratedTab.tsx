/**
 * ============================================================
 * FILE: src/components/map/openData/CuratedTab.tsx
 * PURPOSE:
 *   The curated dataset grid for the Open Data Explorer modal.
 *   Renders a catalogue of curated geospatial datasets with tags,
 *   record estimates, attribution, and add-to-map / spreadsheet actions.
 *
 * RESPONSIBILITIES:
 *   - Render the curated dataset grid (empty state or item cards)
 *   - Wire inspect, add-to-map, and open-in-spreadsheet handlers
 *   - Highlight the currently inspecting dataset
 *
 * ARCHITECTURE ROLE:
 *   Presentational tab component. All state and handlers live in the
 *   modal shell; this component only renders.
 *
 * KEY ELEMENTS:
 *   - CuratedTab
 *
 * DEPENDENCIES:
 *   - @/components/ui/Button (none used directly; inline buttons)
 *   - @/types/openData (OpenDatasetItem)
 *   - lucide-react icons (Layers, TableIcon)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: filteredCurated datasets + handlers + inspectingDataset id
 *   Output: curated dataset grid markup
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Disabled Map action button for non-spatial table datasets with explanatory tooltip.
 *   - 2026-11-17: Extracted verbatim from OpenDataPortalExplorerModal.
 *     Markup and classes unchanged; receives shared state as flat props.
 *
 * AI AGENT NOTES:
 *   - Keep item cards at min 44px touch targets
 * ============================================================
 */
import React from 'react';
import { Layers, Loader2, TableIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { OpenDatasetItem } from '@/types/openData';

export interface CuratedTabProps {
  filteredCurated: OpenDatasetItem[];
  handleInspect: (dataset: OpenDatasetItem) => void;
  handleAddToMap: (dataset: OpenDatasetItem) => void | Promise<void>;
  handleOpenSpreadsheet: (dataset: OpenDatasetItem) => void | Promise<void>;
  activeActionId: string | null;
  inspectingDataset: OpenDatasetItem | null;
}

export const CuratedTab: React.FC<CuratedTabProps> = ({
  filteredCurated,
  handleInspect,
  handleAddToMap,
  handleOpenSpreadsheet,
  activeActionId,
  inspectingDataset,
}) => {
  return (
    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
<div className="grid grid-cols-1 md:grid-cols-2 gap-4">
  {filteredCurated.length === 0 ? (
    <div className="col-span-full py-12 text-center text-fg-secondary font-mono text-xs">
      No datasets match your search criteria. Try a different search term or category.
    </div>
  ) : (
    filteredCurated.map(item => (
      <article
        key={item.id}
        className={cn(
          'group p-4 rounded-xl border transition-[color,background-color,border-color,opacity,transform] flex flex-col justify-between relative focus-within:ring-2 focus-within:ring-focus-ring',
          inspectingDataset?.id === item.id
            ? 'bg-muted border-primary-500 shadow-md ring-1 ring-primary-500/30'
            : 'bg-elevated border-border-default hover:border-border-control hover:bg-muted/70'
        )}
      >
        <div>
          <div className="flex items-start justify-between gap-2 mb-2">
            <div className="flex items-center gap-2">
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: item.color }}
                aria-hidden="true"
              />
              <h3 className="font-bold text-sm text-fg-primary font-display group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors">
                <button
                  type="button"
                  onClick={() => handleInspect(item)}
                  className="text-left cursor-pointer after:absolute after:inset-0 focus-visible:outline-none"
                >
                  {item.title}
                </button>
              </h3>
            </div>
            <span className="shrink-0 text-[10px] font-mono px-2 py-0.5 rounded bg-muted text-fg-secondary border border-border-default">
              {item.geometryType.toUpperCase()}
            </span>
          </div>

          <p className="text-xs text-fg-secondary line-clamp-2 mb-3">
            {item.description}
          </p>

          <div className="flex flex-wrap gap-1.5 mb-3">
            {item.tags.slice(0, 3).map(tag => (
              <span
                key={tag}
                className="text-[10px] font-mono text-fg-secondary bg-muted px-1.5 py-0.5 rounded border border-border-default"
              >
                #{tag}
              </span>
            ))}
            <span className="text-[10px] font-mono text-fg-secondary self-center">
              • {item.recordCountEstimate}
            </span>
          </div>
        </div>

        {/* Card Action Toolbar */}
        <div
          className="relative z-status pt-3 border-t border-border-default flex items-center justify-between gap-2"
        >
          <span className="text-[10px] text-fg-secondary truncate max-w-[150px]">
            {item.attribution.split('—')[0]}
          </span>
          <div className="flex items-center gap-1.5">
            {(() => {
              const isTableDataset = item.geometryType === 'table';
              return (
                <>
                  <button
                    type="button"
                    onClick={() => handleAddToMap(item)}
                    disabled={activeActionId === item.id || isTableDataset}
                    aria-disabled={isTableDataset || undefined}
                    className={cn(
                      'min-h-[36px] px-2.5 py-1 text-xs font-semibold rounded-lg flex items-center gap-1 transition-colors',
                      isTableDataset
                        ? 'bg-muted text-fg-secondary border border-border-default cursor-not-allowed opacity-60'
                        : 'bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary cursor-pointer disabled:opacity-50'
                    )}
                    title={
                      isTableDataset
                        ? 'Tabular dataset — open in Spreadsheet or export CSV instead'
                        : 'Add as interactive layer to MapLibre'
                    }
                  >
                    {activeActionId === item.id ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Layers className="w-3.5 h-3.5" />
                    )}
                    <span>Map</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleOpenSpreadsheet(item)}
                    disabled={activeActionId === item.id}
                    className="min-h-[36px] px-2.5 py-1 text-xs font-semibold bg-muted hover:bg-canvas text-fg-primary rounded-lg flex items-center gap-1 transition-colors cursor-pointer border border-border-default disabled:opacity-50"
                    title="Open in Cadastre Spreadsheet Workbench"
                  >
                    <TableIcon className="w-3.5 h-3.5 text-state-success" />
                    <span>Table</span>
                  </button>
                </>
              );
            })()}
          </div>
        </div>
      </article>
    ))
  )}
</div>
    </div>
  );
};
