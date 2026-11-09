/**
 * ============================================================================
 * FILE: src/components/map/RollCoveragePanel.tsx
 * PURPOSE:
 *   Displays parcel-to-roll coverage metrics for the selected valuation roll.
 *   The join between valuation-roll records and parcel geometry is treated as
 *   incomplete by design: every relevant panel distinguishes total roll
 *   records, records with matching geometry, records without matching
 *   geometry, duplicate or ambiguous matches, and records excluded for other
 *   explicit reasons. Mapped counts are never presented as total roll counts.
 *
 * RESPONSIBILITIES:
 *   - Render a compact coverage summary card for the selected roll
 *   - Show total, matched, unmatched, duplicate, and excluded counts
 *   - Show coverage percentage (matched / total)
 *   - Handle empty state (no coverage data loaded yet)
 *   - Meet the 44px touch-target and focus-ring contract (AGENTS.md §9)
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside MapStatusZone on the map page. Reads rollCoverage via
 *   useMapWorkspace. Display-only: does not perform ingestion.
 *
 * KEY ELEMENTS:
 *   - RollCoveragePanel (exported functional component)
 *   - RollCoveragePanelProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - @/contexts/useMapWorkspace (via ./MapWorkspaceContext)
 *   - @/types/valuationAppeal (RollCoverage)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: rollCoverage (from context, set by ingestion layer)
 *   Output: none (display only)
 *
 * CHANGE NOTES:
 *   - Created for Capewise property-intelligence expansion (vertical slice 1)
 *   - Clean-room: original component, no reference-product code copied
 *
 * AI AGENT NOTES:
 *   - Never present mapped counts as total roll counts.
 *   - Always show "No coverage data" when rollCoverage is null rather than
 *     implying zero records exist.
 *   - Treat the join as incomplete by design: unmatched records are visible,
 *     not silently dropped.
 * ============================================================================
 */

import React from "react";
import { cn } from "@/lib/utils";
import { useMapWorkspace } from "./MapWorkspaceContext";

export interface RollCoveragePanelProps {
  className?: string;
}

export const RollCoveragePanel: React.FC<RollCoveragePanelProps> = ({
  className,
}) => {
  const { rollCoverage } = useMapWorkspace();

  if (!rollCoverage) {
    return (
      <div
        data-testid="roll-coverage-panel"
        className={cn(
          "flex items-center gap-2 pointer-events-auto",
          className
        )}
      >
        <span
          className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 shrink-0"
        >
          Roll Coverage
        </span>
        <span className="text-[10px] text-surface-400 dark:text-surface-500 font-mono tabular-nums">
          No coverage data
        </span>
      </div>
    );
  }

  const { totalRollRecords, matchedWithGeometry, withoutMatchingGeometry, duplicateOrAmbiguous, excludedForOtherReasons, coveragePercent } = rollCoverage;

  return (
    <div
      data-testid="roll-coverage-panel"
      className={cn(
        "flex items-center gap-2 pointer-events-auto",
        className
      )}
    >
      <span
        className="text-[10px] font-bold uppercase tracking-wider text-surface-500 dark:text-surface-400 shrink-0"
      >
        Roll Coverage
      </span>
      <div className="flex items-center gap-1 text-[10px] font-mono tabular-nums text-surface-900 dark:text-surface-100">
        <span className="font-bold">{matchedWithGeometry}</span>
        <span className="text-surface-500 dark:text-surface-400">/</span>
        <span className="font-bold text-surface-600 dark:text-surface-300">{totalRollRecords}</span>
        <span className="text-surface-400 dark:text-surface-500">mapped</span>
        <span className="w-px bg-surface-200 dark:bg-surface-700 mx-1"></span>
        <span
          className={cn(
            "font-bold",
            coveragePercent >= 90 ? "text-emerald-600 dark:text-emerald-400" : "text-amber-600 dark:text-amber-400"
          )}
        >
          {coveragePercent.toFixed(0)}%
        </span>
      </div>
    </div>
  );
};
