/**
 * ============================================================
 * FILE: src/components/map/RadiusResultsPanel.tsx
 * PURPOSE:
 *   Side panel presenting the results of a spatial radius/buffer
 *   analysis: the matched parcels (SpatialQueryResult[]), the active
 *   radius, and an AI-generated area summary. Lets the analyst adjust
 *   the radius live and close the analysis.
 *
 * RESPONSIBILITIES:
 *   - List radius results with parcel identity and valuation info
 *   - Render the active radius with an optional radius re-selection
 *   - Request an AI area summary by posting the buffered bbox to the
 *     analytics proxy (POST /api/analytics/area-summary)
 *   - Handle close and per-row drill-in callbacks
 *
 * ARCHITECTURE ROLE:
 *   Consumed by MapPage.tsx to surface buffer-query output produced by
 *   the SpatialAnalysisBus. Coordinates flow through as EPSG:4326
 *   [lng, lat] pairs.
 *
 * KEY ELEMENTS:
 *   - RadiusResultsPanel (default component)
 *   - Props: results (SpatialQueryResult[]), radius, center
 *     ([number, number]), onClose, onRadiusChange?, isLoading?
 *
 * DEPENDENCIES:
 *   - SpatialQueryResult from '@/services/spatialAnalysisBus'
 *   - @turf/circle + @turf/bbox (aliased turfCircle/turfBbox) to derive the
 *     summary geometry
 *   - lucide-react icons (X, MapPin, Layers, Info, ChevronRight,
 *     Activity, Bot)
 *
 * DATA FLOW:
 *   Input:
 *     Buffer results + radius + center from MapPage buffer state.
 *   Output:
 *     AI summary via server POST; onClose/onRadiusChange/row clicks
 *     notify MapPage.
 *
 * CHANGE NOTES:
 *   - 2026-11-01 (PERF-005): off the `@turf/turf` barrel onto `@turf/circle` +
 *     `@turf/bbox`, imported under aliases so the `circle`/`bbox` locals (and the
 *     `{ bbox }` request key they feed) are untouched.
 *   - AI summary is best-effort; failures should not break the list.
 *   - Radius changes are pushed up, not applied locally.
 *   - 2026-09-05 responsive/a11y: width capped to 100vw-2rem (320px safe);
 *     close button labelled.
 *
 * AI AGENT NOTES:
 *   - center must remain [lng, lat] WGS84 (AGENTS.md §2).
 *   - Guard against [0,0] buffers (Null-Island guardrail).
 * ============================================================
 */
import React, { useState } from 'react';
import { X, MapPin, Layers, Info, ChevronRight, Activity, Bot } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SpatialQueryResult } from '@/services/spatialAnalysisBus';
import { cn } from '@/lib/utils';
// Aliased: the locals below are named `circle` and `bbox`, and `bbox` is the
// `{ bbox }` request key, so neither local can be renamed.
import turfBbox from '@turf/bbox';
import turfCircle from '@turf/circle';

interface RadiusResultsPanelProps {
  results: SpatialQueryResult[];
  radius: number;
  center: [number, number];
  onClose: () => void;
  onRadiusChange?: (radius: number) => void;
  isLoading?: boolean;
}

export const RadiusResultsPanel: React.FC<RadiusResultsPanelProps> = ({
  results,
  radius,
  center,
  onClose,
  onRadiusChange,
  isLoading,
}) => {
  const [aiSummary, setAiSummary] = useState<string | null>(null);
  const [isSummarizing, setIsSummarizing] = useState(false);
  const totalFeatures = results.reduce((acc, curr) => acc + curr.count, 0);

  const handleGenerateSummary = async () => {
    try {
      setIsSummarizing(true);
      const circle = turfCircle(center, radius, { units: 'meters' });
      const bbox = turfBbox(circle);

      const response = await fetch('/api/analytics/area-summary', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bbox }),
      });
      const data = await response.json();
      if (data.success) {
        setAiSummary(data.summary);
      } else {
        setAiSummary('Analysis failed: ' + data.error);
      }
    } catch (e: any) {
      setAiSummary('Analysis error: ' + e.message);
    } finally {
      setIsSummarizing(false);
    }
  };

  return (
    <div className="absolute top-4 right-4 w-[360px] max-w-[calc(100vw-2rem)] bg-surface-50/95 dark:bg-surface-900/95 backdrop-blur-md border border-surface-200 dark:border-surface-800 rounded-2xl shadow-2xl flex flex-col max-h-[85vh] z-[var(--z-drawer,50)] animate-in slide-in-from-right-4">
      {/* max-w cap: fixed 360px overflows 320px viewports */}
      {/* Header */}
      <div className="p-4 border-b border-surface-100 dark:border-surface-800 flex items-center justify-between">
        <div>
          <h3 className="font-bold text-surface-900 dark:text-surface-100 flex items-center gap-2">
            <Layers className="h-4 w-4 text-primary-500" />
            Nearby Analysis
          </h3>
          <div className="flex gap-1.5 mt-1">
            {[100, 250, 500, 1000].map((r) => (
              <button
                key={r}
                onClick={() => onRadiusChange?.(r)}
                aria-pressed={radius === r}
                className={cn(
                  'text-[9px] font-bold px-1.5 py-0.5 rounded border transition-[color,background-color,border-color,opacity,transform] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  radius === r
                    ? 'bg-primary-500 border-primary-500 text-white shadow-sm'
                    : 'bg-surface-50 border-surface-200 text-surface-500 hover:border-primary-400'
                )}
              >
                {r}m
              </button>
            ))}
          </div>
        </div>
        <button
          onClick={onClose}
          aria-label="Close radius results"
          className="min-h-[44px] min-w-[44px] flex items-center justify-center hover:bg-surface-100 rounded-lg text-surface-400 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Content */}
      <div className="flex-1 overflow-auto p-4 space-y-4">
        {isLoading ? (
          <div className="py-12 flex flex-col items-center justify-center text-surface-400 gap-3">
            <Activity className="h-8 w-8 animate-spin text-primary-500" />
            <span className="text-xs font-medium">Analyzing spatial context...</span>
          </div>
        ) : totalFeatures === 0 ? (
          <div className="py-8 text-center">
            <div className="h-12 w-12 bg-surface-50 dark:bg-surface-800 rounded-full flex items-center justify-center mx-auto mb-3">
              <Info className="h-6 w-6 text-surface-300" />
            </div>
            <p className="text-sm font-medium text-surface-900 dark:text-surface-100">
              No features found
            </p>
            <p className="text-xs text-surface-500 mt-1">
              Try expanding the search radius or selecting a different center point.
            </p>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2 pb-2">
              <div className="bg-primary-500/10 p-3 rounded-xl border border-primary-500/20">
                <span className="block text-[10px] font-bold text-primary-400 uppercase tracking-wider mb-1">
                  Total Found
                </span>
                <span className="text-2xl font-bold text-primary-500">{totalFeatures}</span>
              </div>
              <div className="bg-state-success/10 p-3 rounded-xl border border-state-success/20">
                <span className="block text-[10px] font-bold text-state-success uppercase tracking-wider mb-1">
                  Categories
                </span>
                <span className="text-2xl font-bold text-state-success">{results.length}</span>
              </div>
            </div>

            {/* AI Summary Section */}
            <div className="border border-primary-500/20 bg-primary-500/5 rounded-xl p-3">
              {aiSummary ? (
                <div className="text-[11px] text-surface-700 dark:text-surface-300 leading-relaxed max-h-32 overflow-y-auto pr-1 custom-scrollbar">
                  {aiSummary}
                </div>
              ) : (
                <Button
                  variant="default"
                  className="w-full bg-primary-500 hover:bg-primary-600 text-white text-[10px] uppercase font-bold tracking-widest py-1.5 h-auto flex items-center justify-center gap-2"
                  onClick={handleGenerateSummary}
                  disabled={isSummarizing || totalFeatures === 0}
                >
                  {isSummarizing ? (
                    <Activity className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Bot className="h-3.5 w-3.5" />
                  )}
                  {isSummarizing ? 'Analyzing Area...' : 'Generate AI Summary'}
                </Button>
              )}
            </div>

            <div className="space-y-2">
              <p className="text-[10px] font-bold text-surface-500 uppercase tracking-widest px-1">
                Detailed Breakdown
              </p>
              {results.map((group, idx) => (
                <div
                  key={`${group.category}-${idx}`}
                  className="group p-3 bg-surface-50 border border-surface-100 rounded-xl transition-[color,background-color,border-color,opacity,transform]"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-3">
                      <div className="h-8 w-8 bg-surface-50 rounded-lg flex items-center justify-center text-surface-400 group-hover:text-primary-500 transition-colors">
                        <MapPin className="h-4 w-4" />
                      </div>
                      <div>
                        <h4 className="text-xs font-bold text-surface-900 capitalize">
                          {group.category.replace(/-/g, ' ')}
                        </h4>
                        <p className="text-[10px] text-surface-500">{group.count} occurrences</p>
                      </div>
                    </div>
                    <ChevronRight className="h-4 w-4 text-surface-300 group-hover:text-primary-400 transition-colors" />
                  </div>
                </div>
              ))}
            </div>
          </>
        )}
      </div>

      <div className="p-4 border-t border-surface-100 bg-surface-50/50 rounded-b-2xl">
        <Button
          variant="outline"
          size="sm"
          className="w-full text-[10px] font-bold uppercase tracking-wider py-5"
          onClick={onClose}
        >
          Clear Analysis
        </Button>
      </div>
    </div>
  );
};
