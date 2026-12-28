/**
 * ============================================================
 * FILE: src/components/segments/MarketSegmentsPanel.tsx
 * PURPOSE:
 *   Displays the market segment classification for a property from
 *   a computed MarketSegmentResult. Shows the assigned segment,
 *   top comparable cluster, drivers, confidence, and evaluation time.
 *
 * RESPONSIBILITIES:
 *   - Render segment name, cluster, and confidence badge
 *   - List segment drivers (feature + impact pairs)
 *   - Show evaluation timestamp and explanatory note
 *
 * ARCHITECTURE ROLE:
 *   Presentational panel in the property insight stack; renders
 *   market segmentation results computed upstream.
 *
 * KEY ELEMENTS:
 *   - MarketSegmentsPanel component (props: segmentation, className)
 *   - ConfidenceScoreBadge child component
 *
 * DEPENDENCIES:
 *   - MarketSegmentResult type (../../types/segment)
 *   - ConfidenceScoreBadge (../valuation/ConfidenceScoreBadge)
 *   - lucide-react icons, cn utility
 *
 * DATA FLOW:
 *   Input:
 *     MarketSegmentResult (segment, cluster, drivers, confidence, evaluatedAt)
 *   Output:
 *     Rendered segmentation card
 *
 * CHANGE NOTES:
 *   - Segments are algorithmically assigned from cadastral
 *     characteristics
 * ============================================================
 */
import React from 'react';
import { MarketSegmentResult } from '../../types/segment';
import { PieChart, Info } from 'lucide-react';
import { cn } from '../../lib/utils';
import { ConfidenceScoreBadge } from '../valuation/ConfidenceScoreBadge';

interface Props {
  segmentation: MarketSegmentResult;
  className?: string;
}

export const MarketSegmentsPanel: React.FC<Props> = ({ segmentation, className }) => {
  return (
    <div className={cn("bg-elevated p-4 rounded-lg border border-border-default mt-4", className)}>
      <div className="flex items-start justify-between mb-3">
        <span className="text-[10px] uppercase font-bold text-fg-secondary tracking-wider flex items-center gap-1.5">
          <PieChart className="h-3 w-3" /> Market Segmentation
        </span>
        <ConfidenceScoreBadge 
          score={segmentation.confidence} 
          category={segmentation.confidence >= 80 ? 'High' : segmentation.confidence >= 50 ? 'Moderate' : 'Low'} 
        />
      </div>

      <div className="mb-4">
        <div className="text-xl font-bold text-fg-primary leading-tight">
          {segmentation.segment}
        </div>
        <p className="text-[10px] text-fg-secondary mt-1 uppercase font-semibold">
           Cluster: {segmentation.topComparableCluster}
        </p>
      </div>

      <div className="space-y-2 mb-3">
        {segmentation.drivers.map((d, i) => (
          <div key={i} className="bg-elevated border border-border-default rounded px-2.5 py-1.5 flex flex-col gap-0.5">
             <span className="text-[10px] font-bold text-fg-primary">{d.feature}</span>
             <span className="text-[10px] text-fg-secondary leading-tight">{d.impact}</span>
          </div>
        ))}
      </div>

      <div className="mt-3 p-2 bg-elevated border border-border-default rounded flex gap-2">
        <Info className="w-3.5 h-3.5 text-fg-secondary mt-0.5 shrink-0" />
        <p className="text-caption text-fg-secondary leading-relaxed">
          Segments are algorithmically assigned using cadastral characteristics. Filtering the map or reports by this segment will yield highly comparable properties.
        </p>
      </div>
      
      <div className="mt-3 pt-2 pl-1 border-t border-border-default flex justify-end items-center">
         <span className="text-caption text-fg-secondary">{new Date(segmentation.evaluatedAt).toLocaleString()}</span>
      </div>
    </div>
  );
};
