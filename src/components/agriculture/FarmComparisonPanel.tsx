/**
 * ============================================================
 * FILE: src/components/agriculture/FarmComparisonPanel.tsx
 * PURPOSE:
 *   Side-by-side multi-farm comparison table allowing rural brokers and
 *   institutional buyers to evaluate up to 4 candidate Western Cape farms
 *   across soil capability, 3-year NDVI vigor, CapeNature WUI distance,
 *   DWS quaternary catchment water stress, and SALA/WARMS readiness.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible comparison table with caption and column headers
 *   - Allow removing individual farms or focusing a farm in the workbench
 *
 * ARCHITECTURE ROLE:
 *   Comparison panel mounted inside AgriculturePage.
 *
 * KEY ELEMENTS:
 *   - FarmComparisonPanel
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/services/agriculture/types (FarmComparisonRow)
 * ============================================================
 */

import React from 'react';
import { GitCompareArrows, X } from 'lucide-react';
import type { FarmComparisonRow } from '@/services/agriculture/types';

export interface FarmComparisonPanelProps {
  rows: readonly FarmComparisonRow[];
  isLoading: boolean;
  onSelectFarm: (prclKey: string) => void;
  onRemoveFarm: (prclKey: string) => void;
}

function formatStatus(value: string): string {
  return value.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function FarmComparisonPanel({
  rows,
  isLoading,
  onSelectFarm,
  onRemoveFarm,
}: FarmComparisonPanelProps) {
  return (
    <section
      aria-labelledby="agri-compare-heading"
      className="rounded-2xl border border-border-default bg-elevated p-5"
    >
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2
          id="agri-compare-heading"
          className="flex items-center gap-2 text-base font-semibold text-fg-primary"
        >
          <GitCompareArrows className="h-4 w-4 text-primary-600" aria-hidden="true" />
          Multi-Farm Candidate Comparison ({rows.length}/4)
        </h2>
        <span className="text-xs text-fg-secondary">
          Compare soil capability, NDVI vigor, WUI distance, and water stress side-by-side
        </span>
      </div>

      {isLoading ? (
        <div role="status" className="py-6 text-center text-sm text-fg-secondary">
          Computing multi-farm agro-climatic comparison...
        </div>
      ) : rows.length === 0 ? (
        <p className="rounded-xl border border-border-default bg-muted p-4 text-sm text-fg-secondary">
          Add up to 4 candidate farms from the search list to compare soil capability, 3-year NDVI
          vigor, CapeNature wildfire buffer distance, and DWS catchment risk.
        </p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">
              Side-by-side comparison of candidate Western Cape farms
            </caption>
            <thead>
              <tr className="border-b border-border-default text-fg-secondary">
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  Farm / Portion
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  Extent (ha)
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  Soil Class
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  DWS Catchment
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  WUI Distance
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  3-Yr NDVI
                </th>
                <th scope="col" className="py-2.5 pr-3 font-semibold">
                  SALA / WARMS
                </th>
                <th scope="col" className="py-2.5 font-semibold">
                  Actions
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border-default">
              {rows.map((row) => (
                <tr key={row.prclKey} className="text-fg-primary">
                  <td className="py-2.5 pr-3">
                    <button
                      type="button"
                      onClick={() => onSelectFarm(row.prclKey)}
                      className="min-h-11 text-left font-semibold text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      {row.farmName}
                    </button>
                    <div className="font-mono text-[11px] text-fg-secondary">
                      {row.portionNo} • {row.rdName}
                    </div>
                  </td>
                  <td className="py-2.5 pr-3 font-mono">{row.areaHa.toFixed(2)} ha</td>
                  <td className="py-2.5 pr-3">{row.soilCapabilityClass ?? 'Unverified'}</td>
                  <td className="py-2.5 pr-3">
                    <span className="font-mono font-medium">
                      {row.quaternaryCode ?? 'Unmapped'}
                    </span>
                    {row.waterStressTier ? (
                      <span className="ml-1.5 text-fg-secondary">({row.waterStressTier})</span>
                    ) : null}
                  </td>
                  <td className="py-2.5 pr-3 font-mono">
                    {row.wuiDistanceMeters !== null
                      ? `${row.wuiDistanceMeters.toLocaleString('en-ZA')} m`
                      : 'Unavailable'}
                  </td>
                  <td className="py-2.5 pr-3 font-mono">
                    {row.averageNdvi !== null ? row.averageNdvi.toFixed(3) : 'Unavailable'}
                  </td>
                  <td className="py-2.5 pr-3">
                    <div>SALA: {formatStatus(row.salaStatus)}</div>
                    <div className="text-fg-secondary">
                      WARMS: {formatStatus(row.warmsStatus)} ({row.evidenceCount} files)
                    </div>
                  </td>
                  <td className="py-2.5">
                    <button
                      type="button"
                      onClick={() => onRemoveFarm(row.prclKey)}
                      aria-label={`Remove ${row.farmName} from comparison`}
                      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg border border-border-control bg-muted text-fg-secondary hover:bg-canvas focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    >
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
