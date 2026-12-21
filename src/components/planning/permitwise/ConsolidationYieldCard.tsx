/**
 * ============================================================
 * FILE: src/components/planning/permitwise/ConsolidationYieldCard.tsx
 * PURPOSE:
 *   Visual telemetry card for PBI-031 (Consolidation Yield & Unutilized Bulk Delta).
 *   Renders side-by-side baseline vs consolidated metrics, unutilized headroom,
 *   rezoning opportunity ladder (1,000m² threshold), and DC statutory advisories.
 *
 * DESIGN TOKENS:
 *   - Strictly uses surface-50..900 tokens and WCAG AA contrast.
 *
 * CHANGE NOTES:
 *   - 2026-11-29 Wave 3 token sweep (case 2): the card surface moved from
 *     bg-white to bg-surface-50, and the expanded ladder panel from bg-white to
 *     bg-surface-100 with divide-surface-200 so each level keeps a distinct step
 *     against the card. Classification artifact:
 *     .antigravity/waves/PALETTE-CLASSIFICATION-2026-11-29.md
 * ============================================================
 */

import React, { useState } from 'react';
import type { ConsolidationYieldResult } from '../../../types/consolidationYield';
import {
  TrendingUp,
  Maximize2,
  Building,
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  CheckCircle2,
  Scale,
} from 'lucide-react';

export interface ConsolidationYieldCardProps {
  data: ConsolidationYieldResult;
  onSelectRezoning?: (zoneCode: string) => void;
  className?: string;
}

export const ConsolidationYieldCard: React.FC<ConsolidationYieldCardProps> = ({
  data,
  onSelectRezoning,
  className = '',
}) => {
  const [ladderExpanded, setLadderExpanded] = useState(false);

  if (!data || !data.ok) {
    return (
      <div className={`p-4 rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 text-surface-700 dark:text-surface-200 ${className}`}>
        <div className="flex items-center gap-2 text-surface-600 dark:text-surface-300 font-medium text-sm">
          <Info className="w-4 h-4 text-surface-500" />
          <span>{data?.message || 'Select at least two adjacent parcels to compute consolidation yield uplift.'}</span>
        </div>
      </div>
    );
  }

  const { baseline, consolidated, lift, rezoningLadder, developmentCharges } = data;

  return (
    <div
      className={`rounded-xl border border-surface-200 dark:border-surface-700 bg-surface-50 dark:bg-surface-900 p-5 shadow-sm text-surface-900 dark:text-surface-50 transition-all ${className}`}
      data-testid="consolidation-yield-card"
    >
      {/* Header & Status Badges */}
      <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-surface-100 dark:border-surface-800">
        <div>
          <div className="flex items-center gap-2">
            <Scale className="w-5 h-5 text-state-success" />
            <h3 className="font-semibold text-base text-surface-900 dark:text-surface-50">Consolidation Yield Uplift</h3>
          </div>
          <p className="text-xs text-surface-500 mt-0.5">
            {data.totalParcels} Cadastral Parcels · {consolidated.consolidatedAreaSqm.toLocaleString()} m² Consolidated Extent
          </p>
        </div>

        <div className="flex items-center gap-1.5">
          {consolidated.isSplitZoned ? (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-state-warning-bg text-state-warning border border-state-warning-border">
              <AlertTriangle className="w-3.5 h-3.5 text-state-warning" />
              Split Zoned Site
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-medium bg-state-success-bg text-state-success border border-state-success-border">
              <CheckCircle2 className="w-3.5 h-3.5 text-state-success" />
              Unified {consolidated.primaryZoningCode}
            </span>
          )}

          {data.isContiguous && (
            <span className="px-2.5 py-1 rounded-full text-xs font-medium bg-primary-50 text-primary-800 border border-primary-200">
              Contiguous Site
            </span>
          )}
        </div>
      </div>

      {/* Primary Lift Telemetry Grid */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 my-4">
        {/* Bulk Lift */}
        <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200/60 dark:border-surface-700/60">
          <div className="flex items-center justify-between text-xs text-surface-500">
            <span>Permissible GFA</span>
            <TrendingUp className="w-3.5 h-3.5 text-state-success" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-bold text-surface-900 dark:text-surface-50">
              {consolidated.permissibleGfaSqm.toLocaleString()}
            </span>
            <span className="text-xs text-surface-500">m²</span>
          </div>
          <div className="mt-1 text-xs font-semibold text-state-success">
            +{lift.gfaLiftSqm.toLocaleString()} m² ({lift.gfaLiftPercent > 0 ? `+${lift.gfaLiftPercent}%` : '0%'})
          </div>
        </div>

        {/* Footprint Expansion */}
        <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200/60 dark:border-surface-700/60">
          <div className="flex items-center justify-between text-xs text-surface-500">
            <span>Setbacks Dissolved</span>
            <Maximize2 className="w-3.5 h-3.5 text-primary-600" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-bold text-surface-900 dark:text-surface-50">
              {consolidated.internalSetbackDissolvedMeters.toFixed(1)}
            </span>
            <span className="text-xs text-surface-500">m</span>
          </div>
          <div className="mt-1 text-xs font-medium text-primary-700">
            +{lift.footprintExpansionSqm.toFixed(0)} m² buildable ground
          </div>
        </div>

        {/* Dwelling Units */}
        <div className="p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200/60 dark:border-surface-700/60 col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs text-surface-500">
            <span>Max Dwelling Units</span>
            <Building className="w-3.5 h-3.5 text-primary-600" />
          </div>
          <div className="mt-1 flex items-baseline gap-1.5">
            <span className="text-lg font-bold text-surface-900 dark:text-surface-50">
              {consolidated.maxDwellingUnits}
            </span>
            <span className="text-xs text-surface-500">units</span>
          </div>
          <div className="mt-1 text-xs font-medium text-primary-700">
            {lift.dwellingUnitLift > 0 ? `+${lift.dwellingUnitLift} additional units` : 'Baseline capacity'}
          </div>
        </div>
      </div>

      {/* Zoning Headroom Gauge */}
      <div className="mb-4 p-3.5 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200/60 dark:border-surface-700/60">
        <div className="flex justify-between items-center text-xs mb-1.5">
          <span className="font-medium text-surface-700 dark:text-surface-200">Unutilized Zoning Headroom</span>
          <span className="font-semibold text-surface-900 dark:text-surface-50">
            {lift.unutilizedHeadroomSqm.toLocaleString()} m² ({lift.unutilizedHeadroomPercent}%)
          </span>
        </div>
        <div className="w-full bg-surface-200 dark:bg-surface-700 rounded-full h-2 overflow-hidden">
          <div
            className="bg-state-success-solid h-2 rounded-full transition-all duration-500"
            style={{ width: `${Math.min(100, Math.max(0, lift.unutilizedHeadroomPercent))}%` }}
          />
        </div>
        <div className="flex justify-between text-[11px] text-surface-500 mt-1">
          <span>Current Built: {baseline.totalEstimatedBuiltGfaSqm.toLocaleString()} m²</span>
          <span>Max Cap: {consolidated.permissibleGfaSqm.toLocaleString()} m²</span>
        </div>
      </div>

      {/* Advisories */}
      {lift.advisories && lift.advisories.length > 0 && (
        <div className="mb-4 space-y-1.5">
          {lift.advisories.map((adv, idx) => (
            <div
              key={idx}
              className="flex items-start gap-2 p-2.5 rounded-md bg-state-warning/80 border border-state-warning-border text-xs text-state-warning"
            >
              <AlertTriangle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" />
              <span>{adv}</span>
            </div>
          ))}
        </div>
      )}

      {/* Development Charges Statutory Notice */}
      {developmentCharges.applicable && (
        <div className="mb-4 p-3 rounded-lg bg-surface-50 dark:bg-surface-900 border border-surface-200 dark:border-surface-700 text-xs text-surface-700 dark:text-surface-200">
          <div className="flex items-center gap-1.5 font-semibold text-surface-900 dark:text-surface-50 mb-1">
            <Info className="w-3.5 h-3.5 text-primary-600" />
            <span>Development Charges Notice (MPBL Item 139)</span>
          </div>
          <p className="text-surface-600 dark:text-surface-300 text-[11px] leading-relaxed">
            Statutory civil engineering contributions will be assessed on the net increase of{' '}
            <strong className="text-surface-900 dark:text-surface-50 font-semibold">
              +{developmentCharges.assessmentBasis.netAdditionalGfaSqm} m² GFA
            </strong>{' '}
            and{' '}
            <strong className="text-surface-900 dark:text-surface-50 font-semibold">
              +{developmentCharges.assessmentBasis.netAdditionalDwellingUnits} dwelling units
            </strong>.
          </p>
        </div>
      )}

      {/* 1,000m² Rezoning Opportunity Ladder */}
      {rezoningLadder && rezoningLadder.length > 0 && (
        <div className="border border-surface-200 dark:border-surface-700 rounded-lg overflow-hidden">
          <button
            type="button"
            onClick={() => setLadderExpanded(!ladderExpanded)}
            className="w-full flex items-center justify-between px-3.5 py-2.5 bg-surface-50 dark:bg-surface-900 hover:bg-surface-100 dark:hover:bg-surface-800 text-left text-xs font-semibold text-surface-900 dark:text-surface-50 transition-colors"
          >
            <div className="flex items-center gap-2">
              <span>Rezoning Opportunity Ladder (1,000m² Threshold)</span>
              {consolidated.consolidatedAreaSqm >= 1000 && (
                <span className="px-1.5 py-0.5 text-[10px] rounded bg-state-success-bg text-state-success font-bold">
                  ELIGIBLE
                </span>
              )}
            </div>
            {ladderExpanded ? (
              <ChevronUp className="w-4 h-4 text-surface-500" />
            ) : (
              <ChevronDown className="w-4 h-4 text-surface-500" />
            )}
          </button>

          {ladderExpanded && (
            <div className="p-3 bg-surface-100 dark:bg-surface-800 divide-y divide-surface-200 dark:divide-surface-700">
              {rezoningLadder.map((opt) => (
                <div key={opt.zoneCode} className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-1.5">
                      <span className="font-bold text-xs text-surface-900 dark:text-surface-50">{opt.zoneCode}</span>
                      <span className="text-xs text-surface-600 dark:text-surface-300">— {opt.zoneTitle}</span>
                    </div>
                    <div className="text-[11px] text-surface-500 mt-0.5">
                      Height: {opt.maxHeightMeters}m · Floor Factor: {opt.typicalFloorFactor} · {opt.requiredApplicationType}
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <div className="text-xs font-bold text-state-success">
                      +{opt.incrementalGfaSqm.toLocaleString()} m²
                    </div>
                    {onSelectRezoning && (
                      <button
                        type="button"
                        onClick={() => onSelectRezoning(opt.zoneCode)}
                        className="mt-1 text-[11px] text-primary-600 hover:text-primary-800 font-medium"
                      >
                        Model Scenario
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
};
