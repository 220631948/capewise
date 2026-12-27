/**
 * ============================================================
 * FILE: src/components/suburb/SuburbCompare.tsx
 * PURPOSE:
 *   Side-by-side suburb comparison for 2-3 suburbs. Renders one
 *   column per suburb and one row per livability/valuation metric
 *   (safety index, GV2025 median, school count, healthcare access,
 *   civic responsiveness, property count, value change). Highlights
 *   the best value per metric so a reader can scan a winner at a
 *   glance. No values are fabricated: metrics not yet sourced from
 *   the CoCT valuation roll render as "—" with a data-availability
 *   note rather than invented scores.
 *
 * RESPONSIBILITIES:
 *   - Render 2-3 suburb columns side by side
 *   - Render one row per comparable metric with formatted values
 *   - Highlight the best value per metric (higher is better)
 *   - Offer per-column removal via onRemove
 *   - Degrade gracefully to an empty state when no suburbs are selected
 *
 * ARCHITECTURE ROLE:
 *   Presentational compare component consumed by SuburbRankingsPage
 *   (and reusable from any page that holds a suburb selection).
 *   Pure UI layer; no data fetching.
 *
 * KEY ELEMENTS:
 *   - SuburbCompare component (named export)
 *   - METRICS metric definitions (label, formatter, direction)
 *   - per-metric best-value highlighting
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (X, Shield, School, Building2, Hospital, Users, Award, TrendingUp, TrendingDown)
 *   - @/types/suburb (SuburbListItem)
 *   - @/components/ui/Button
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:
 *     suburbs (SuburbListItem[], capped at 3 by parent); optional onRemove
 *   Output:
 *     comparison table UI; onRemove callbacks
 *
 * CHANGE NOTES:
 *   - Livability metrics (safetyIndex, schoolCount, healthcareAccess,
 *     civicResponsiveness) are nullable and not yet populated by the
 *     CoCT valuation roll; they render as "—" and are never fabricated.
 *   - gv2025Median mirrors medianValueZar from GV2025_VAL, so the
 *     GV2025 Median column sorts/displays real valuation data.
 *
 * AI AGENT NOTES:
 *   - Cap comparisons at 3 suburbs (MAX_SUBURBS); the parent enforces
 *     the cap before calling this component.
 *   - Design tokens only: surface-*, primary-*, state-*, focus-ring.
 *   - Never raw hex, white/black/slate/zinc for surfaces or borders.
 *   - Min 44px touch targets on remove buttons.
 * ============================================================
 */

import React from 'react';
import {
  X,
  Shield,
  School,
  Building2,
  Hospital,
  Users,
  Award,
  TrendingUp,
} from 'lucide-react';
import { SuburbListItem } from '@/types/suburb';
import { cn } from '@/lib/utils';

export const MAX_COMPARE_SUBURBS = 3;

interface MetricDef {
  key: keyof SuburbListItem;
  label: string;
  icon: React.ElementType;
  format: (value: number | null) => string;
  higherIsBetter: boolean;
}

const METRICS: readonly MetricDef[] = [
  {
    key: 'safetyIndex',
    label: 'Safety Index',
    icon: Shield,
    format: (v) => (v != null ? `${v}/100` : '—'),
    higherIsBetter: true,
  },
  {
    key: 'gv2025Median',
    label: 'GV2025 Median (ZAR)',
    icon: Building2,
    format: (v) => (v != null ? `R ${v.toLocaleString()}` : '—'),
    higherIsBetter: true,
  },
  {
    key: 'schoolCount',
    label: 'Schools',
    icon: School,
    format: (v) => (v != null ? v.toLocaleString() : '—'),
    higherIsBetter: true,
  },
  {
    key: 'healthcareAccess',
    label: 'Healthcare Access',
    icon: Hospital,
    format: (v) => (v != null ? `${v}/100` : '—'),
    higherIsBetter: true,
  },
  {
    key: 'civicResponsiveness',
    label: 'Civic Responsiveness',
    icon: Users,
    format: (v) => (v != null ? `${v}/100` : '—'),
    higherIsBetter: true,
  },
  {
    key: 'propertyCount',
    label: 'Properties on Record',
    icon: Users,
    format: (v) => (v != null ? v.toLocaleString() : '—'),
    higherIsBetter: true,
  },
  {
    key: 'valueChangePct',
    label: 'GV2025 Value Change',
    icon: TrendingUp,
    format: (v) =>
      v != null ? `${Number.isFinite(v) && v >= 0 ? '+' : ''}${v}%` : '—',
    higherIsBetter: true,
  },
];

function bestIndex(suburbs: readonly SuburbListItem[], key: keyof SuburbListItem): number | null {
  let best: number | null = null;
  let bestVal: number | null = null;
  suburbs.forEach((s, i) => {
    const v = s[key];
    if (v == null || typeof v !== 'number') return;
    if (bestVal === null || v > bestVal) {
      bestVal = v;
      best = i;
    }
  });
  return best;
}

interface SuburbCompareProps {
  suburbs: SuburbListItem[];
  onRemove?: (suburb: SuburbListItem) => void;
}

export const SuburbCompare: React.FC<SuburbCompareProps> = ({
  suburbs,
  onRemove,
}) => {
  const hasData = suburbs.some(
    (s) =>
      s.safetyIndex != null ||
      s.gv2025Median != null ||
      s.schoolCount != null ||
      s.healthcareAccess != null ||
      s.civicResponsiveness != null ||
      s.propertyCount != null ||
      s.valueChangePct != null,
  );

  if (suburbs.length === 0) {
    return (
      <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 p-12 text-center">
        <p className="text-surface-500">No suburbs selected for comparison.</p>
        <p className="text-xs text-surface-400 mt-1">
          Select up to {MAX_COMPARE_SUBURBS} suburbs from the rankings table to compare them side by side.
        </p>
      </div>
    );
  }

  return (
    <div className="bg-surface-50 dark:bg-surface-900 rounded-xl border border-surface-200 dark:border-surface-800 overflow-hidden">
      <header className="border-b border-surface-200 dark:border-surface-800 bg-surface-100 dark:bg-surface-800/50 p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-5 h-5 text-primary-500" aria-hidden="true" />
            <span className="font-semibold text-surface-900 dark:text-surface-100">
              Side-by-side suburb comparison
            </span>
          </div>
          <span className="text-xs font-medium text-surface-500">
            {suburbs.length} of {MAX_COMPARE_SUBURBS}
          </span>
        </div>
      </header>

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="bg-surface-100 dark:bg-surface-800/50">
            <tr className="border-b border-surface-200 dark:border-surface-700">
              <th
                className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 sticky left-0 bg-surface-100 dark:bg-surface-800/50 z-10"
                scope="col"
              >
                Metric
              </th>
              {suburbs.map((suburb, idx) => (
                <th
                  key={suburb.suburb}
                  className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300"
                  scope="col"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-surface-900 dark:text-surface-100 truncate max-w-[200px]" title={suburb.suburb}>
                      {suburb.suburb}
                    </span>
                    {onRemove && (
                      <button
                        onClick={() => onRemove(suburb)}
                        aria-label={`Remove ${suburb.suburb} from comparison`}
                        className="p-1.5 text-surface-400 hover:text-state-error hover:bg-state-error/10 rounded min-h-[44px] min-w-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                      >
                        <X className="w-4 h-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-surface-200/60 dark:divide-surface-700/60">
            {METRICS.map((metric) => {
              const best = bestIndex(suburbs, metric.key);
              const Icon = metric.icon;
              return (
                <tr key={metric.key} className="hover:bg-surface-50/50 dark:hover:bg-surface-800/50 transition-colors">
                  <td className="py-3 px-4 font-medium text-surface-700 dark:text-surface-300 flex items-center gap-2">
                    <Icon className="w-4 h-4 text-surface-400" aria-hidden={true} />
                    {metric.label}
                  </td>
                  {suburbs.map((suburb, idx) => {
                    const rawValue = suburb[metric.key];
                    const value: number | null = typeof rawValue === 'number' ? rawValue : null;
                    const isBest = best === idx && value != null;
                    return (
                      <td
                        key={suburb.suburb}
                        className={cn(
                          'py-3 px-4 tabular-nums text-sm',
                          isBest
                            ? 'bg-primary-500/10 border-r border-primary-500/30 text-primary-700 dark:text-primary-300 font-bold'
                            : 'text-surface-700 dark:text-surface-300 border-r border-surface-200/60 dark:border-surface-700/60',
                        )}
                      >
                        <div className="flex items-center justify-between">
                          <span
                            className={cn(
                              value == null ? 'text-surface-400 italic' : '',
                              isBest ? 'font-bold' : '',
                            )}
                          >
                            {metric.format(value)}
                          </span>
                          {isBest && (
                            <Award className="w-3.5 h-3.5 text-fynbos-gold ml-1" aria-label="Best value" />
                          )}
                        </div>
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!hasData && (
        <div className="border-t border-surface-200 dark:border-surface-800 bg-surface-50/50 dark:bg-surface-800/30 p-4 text-center">
          <p className="text-xs text-surface-500">
            Livability metrics (safety index, schools, healthcare access, civic
            responsiveness) and value change are not yet sourced from the CoCT
            valuation roll and show as "—" until a source dataset is wired up.
            GV2025 median displays live valuation data.
          </p>
        </div>
      )}
    </div>
  );
};

export default SuburbCompare;
