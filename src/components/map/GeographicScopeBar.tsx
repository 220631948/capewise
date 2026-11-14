/**
 * ============================================================
 * FILE: src/components/map/GeographicScopeBar.tsx
 * PURPOSE:
 *   Displays the active geographic scope as removable suburb chips,
 *   with a "Clear scope / citywide" reset action. The scope bar shows
 *   which suburbs are currently filtering the map, tables, and analysis.
 *   Clicking a chip removes that suburb from scope; clicking "Clear all"
 *   restores citywide scope.
 *
 * RESPONSIBILITIES:
 *   - Render active suburb chips (one per suburb in scope)
 *   - Allow removing individual suburbs from scope
 *   - Allow clearing all scope (citywide reset)
 *   - Show scope size / citywide state
 *   - Wire into useGeographicScope for state
 *
 * ARCHITECTURE ROLE:
 *   Part C.12 (Geographic scope propagation). The scope bar is the
 *   primary user affordance for managing geographic scope — users can
 *   see at a glance which suburbs are active and remove them
 *   individually or all at once.
 *
 * KEY ELEMENTS:
 *   - GeographicScopeBar component
 *   - Scope chips with remove buttons
 *   - Clear-all button
 *   - Empty state (citywide) indicator
 *
 * DATA FLOW:
 *   Input:
 *     activeSuburbs, scopeSize, isCitywide from useGeographicScope
 *   Output:
 *     removeSuburb(suburbName), clearScope() calls to useGeographicScope
 * ============================================================
 */

import React from 'react';
import { X, MapPin, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useGeographicScope } from '@/hooks/useGeographicScope';

export interface GeographicScopeBarProps {
  /** Whether to show the "citywide" indicator when scope is empty */
  showCitywideIndicator?: boolean;
  /** Maximum number of chips to show before collapsing (0 = no limit) */
  maxChips?: number;
}

export const GeographicScopeBar: React.FC<GeographicScopeBarProps> = ({
  showCitywideIndicator = true,
  maxChips = 0,
}) => {
  const {
    activeSuburbs,
    scopeSize,
    isCitywide,
    scopeSuburbs,
    removeSuburb,
    clearScope,
  } = useGeographicScope();

  const displaySuburbs = maxChips && scopeSuburbs.length > maxChips
    ? scopeSuburbs.slice(0, maxChips)
    : scopeSuburbs;
  const hasMore = maxChips && scopeSuburbs.length > maxChips;

  if (isCitywide) {
    if (!showCitywideIndicator) return null;
    return (
      <div className="flex items-center gap-2 bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-700 rounded-xl px-3 py-1.5 text-xs font-medium text-surface-600 dark:text-surface-400">
        <MapPin className="h-3.5 w-3.5 text-surface-400 shrink-0" />
        <span>Citywide scope — no geographic filter</span>
        <Button
          variant="outline"
          size="sm"
          onClick={() => { /* no-op: already citywide */ }}
          disabled
          className="text-xs px-2 py-1"
        >
          Already citywide
        </Button>
      </div>
    );
  }

  return (
    <div className="flex items-center gap-1 bg-surface-50 dark:bg-surface-100 border border-surface-200 dark:border-surface-700 rounded-xl px-2 py-1">
      <span className="text-[10px] font-bold text-surface-500 dark:text-surface-400 uppercase tracking-wider shrink-0">
        Scope: {scopeSize} suburb{scopeSize !== 1 ? 's' : ''}
      </span>

      {displaySuburbs.map((suburb) => (
        <button
          key={suburb}
          type="button"
          onClick={() => removeSuburb(suburb)}
          aria-label={`Remove ${suburb} from geographic scope`}
          title={`Remove ${suburb} from scope`}
          className="flex items-center gap-1 bg-surface-200 dark:bg-surface-700 text-surface-700 dark:text-surface-300 rounded-full px-2 py-0.5 text-xs font-medium hover:bg-surface-300 dark:hover:bg-surface-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 min-h-[24px] min-w-[24px]"
        >
          <span className="truncate mr-1">{suburb}</span>
          <X className="h-3 w-3 shrink-0" />
        </button>
      ))}

      {hasMore && (
        <span className="text-[10px] font-medium text-surface-500 dark:text-surface-400 shrink-0">
          +{hasMore} more
        </span>
      )}

      <Button
        variant="outline"
        size="sm"
        onClick={clearScope}
        aria-label="Clear geographic scope — restore citywide view"
        title="Clear scope — restore citywide"
        className="text-xs px-2 py-1 ml-1"
      >
        <RefreshCw className="h-3 w-3 mr-1" />
        Clear all
      </Button>
    </div>
  );
};

export default GeographicScopeBar;
