/**
 * ============================================================
 * FILE: src/components/map/assembly/ContiguityStatusBanner.tsx
 * PURPOSE:
 *   Renders Rook-contiguity evaluation verdicts, cluster breakdowns,
 *   zoning slices, and structured statutory advisories inside
 *   SiteAssemblyStudio, with a clear fallback indicator when running
 *   in local client estimate mode.
 *
 * RESPONSIBILITIES:
 *   - Display authoritative Rook-contiguity badge vs Local Client Estimate badge
 *   - Surface cluster counts, primary cluster area, and dissolved boundary length
 *   - Render AssemblyAdvisoryNotice cards (NON_CONTIGUOUS_ASSEMBLY,
 *     SPLIT_ZONING_APPLICATION_REQUIRED, DIAGONAL_CORNER_TOUCH_REJECTED,
 *     CADASTRAL_SLIVER_GAP_HEALED, SERVITUDE_INVESTIGATION_ADVISORY)
 *   - Display non-blocking notice when remote evaluation falls back locally
 *
 * ARCHITECTURE ROLE:
 *   Presentational subcomponent mounted inside SiteAssemblyStudio.
 *
 * KEY ELEMENTS:
 *   - ContiguityStatusBanner
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react
 *   - @/types/siteAssembly
 *
 * DATA FLOW:
 *   Input:  evaluation, source, isLoading, fallbackNotice, localIsContiguous, parcelCount
 *   Output: Accessible semantic-token status & advisory cards
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created for PBI-030 Rook-contiguity studio UI.
 * ============================================================
 */

import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Info,
  Layers,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import type {
  AssemblyAdvisoryNotice,
  AssemblyEvaluationResult,
  ContiguityEvaluationSource,
} from '@/types/siteAssembly';

export interface ContiguityStatusBannerProps {
  evaluation: AssemblyEvaluationResult | null;
  source: ContiguityEvaluationSource;
  isLoading: boolean;
  fallbackNotice: string | null;
  localIsContiguous: boolean;
  parcelCount: number;
}

function getAdvisoryBadgeStyle(severity: AssemblyAdvisoryNotice['severity']): string {
  if (severity === 'BLOCKER') {
    return 'bg-state-error-bg text-state-error border border-state-error/30';
  }
  if (severity === 'WARNING') {
    return 'bg-state-warning/15 dark:bg-state-warning/20 text-state-warning border border-state-warning/30';
  }
  return 'bg-primary-100 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400 border border-primary-200 dark:border-primary-800';
}

export const ContiguityStatusBanner: React.FC<ContiguityStatusBannerProps> = ({
  evaluation,
  source,
  isLoading,
  fallbackNotice,
  localIsContiguous,
  parcelCount,
}) => {
  if (parcelCount < 2) {
    return null;
  }

  const isAuthoritative = source === 'server_rook' && evaluation !== null;
  const isContiguous = isAuthoritative ? evaluation.isContiguous : localIsContiguous;

  return (
    <section
      aria-label="Cadastral contiguity evaluation"
      className="p-3 bg-surface-100/80 rounded-xl border border-surface-200 space-y-2.5"
    >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isLoading ? (
            <RefreshCw className="w-4 h-4 text-primary-500 animate-spin shrink-0" aria-hidden="true" />
          ) : isContiguous ? (
            <CheckCircle2 className="w-4 h-4 text-state-success shrink-0" aria-hidden="true" />
          ) : (
            <AlertTriangle className="w-4 h-4 text-state-warning shrink-0" aria-hidden="true" />
          )}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs font-bold text-surface-900">
                {isLoading
                  ? 'Evaluating Rook Contiguity...'
                  : isContiguous
                    ? 'Contiguous Assemblage'
                    : 'Non-Contiguous Assemblage'}
              </span>
              <span
                className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
                  isAuthoritative
                    ? 'bg-state-success/15 dark:bg-state-success/20 text-state-success'
                    : 'bg-state-warning/15 dark:bg-state-warning/20 text-state-warning'
                }`}
              >
                {isAuthoritative ? 'Rook Verified' : 'Local Client Estimate'}
              </span>
            </div>
            {isAuthoritative && (
              <p className="text-[11px] text-surface-500 mt-0.5">
                {evaluation.clusterCount} cluster{evaluation.clusterCount === 1 ? '' : 's'} •{' '}
                {evaluation.internalCommonBoundaryLengthMeters.toFixed(1)} m shared boundary
                {evaluation.disconnectedParcels.length > 0
                  ? ` • ${evaluation.disconnectedParcels.length} disconnected`
                  : ''}
              </p>
            )}
          </div>
        </div>
      </div>

      {!isAuthoritative && fallbackNotice && (
        <div
          role="status"
          className="flex items-start gap-1.5 p-2 rounded-lg bg-surface-50 border border-surface-200 text-[11px] text-surface-600"
        >
          <Info className="w-3.5 h-3.5 text-surface-500 shrink-0 mt-0.5" aria-hidden="true" />
          <span>{fallbackNotice}</span>
        </div>
      )}

      {isAuthoritative && evaluation.clusters.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-surface-500">
            <Layers className="w-3 h-3" aria-hidden="true" />
            <span>Cluster Breakdown ({evaluation.clusters.length})</span>
          </div>
          <div className="space-y-1">
            {evaluation.clusters.map((cluster) => (
              <div
                key={cluster.clusterId}
                className="p-2 rounded-lg bg-surface-50 border border-surface-200 text-[11px] space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-surface-900">
                      {cluster.isPrimary ? 'Primary Cluster' : cluster.clusterId}
                    </span>
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-surface-200 text-surface-700 font-medium">
                      {cluster.parcelSg26s.length} parcel{cluster.parcelSg26s.length === 1 ? '' : 's'}
                    </span>
                    {cluster.sliverGapHealed && (
                      <span className="text-[10px] px-1.5 py-0.5 rounded bg-primary-100 dark:bg-primary-950/60 text-primary-600 dark:text-primary-400 font-medium">
                        Sliver Healed
                      </span>
                    )}
                  </div>
                  <span className="font-mono text-surface-700">
                    {Math.round(cluster.totalAreaSqm).toLocaleString()} m²
                  </span>
                </div>
                {cluster.zoningBreakdown.length > 0 && (
                  <div className="flex flex-wrap gap-1">
                    {cluster.zoningBreakdown.map((slice) => (
                      <span
                        key={`${cluster.clusterId}-${slice.zoningCode}`}
                        className="text-[10px] px-1.5 py-0.5 rounded bg-surface-100 border border-surface-200 text-surface-600"
                      >
                        {slice.zoningCode}: {slice.percentage.toFixed(0)}%
                      </span>
                    ))}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {isAuthoritative && evaluation.advisories.length > 0 && (
        <div className="space-y-1.5">
          <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wider text-surface-500">
            <ShieldAlert className="w-3 h-3" aria-hidden="true" />
            <span>Statutory Advisories ({evaluation.advisories.length})</span>
          </div>
          <ul className="space-y-1.5">
            {evaluation.advisories.map((advisory, idx) => (
              <li
                key={`${advisory.code}-${idx}`}
                className="p-2 rounded-lg bg-surface-50 border border-surface-200 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-surface-900">
                    {advisory.title}
                  </span>
                  <span
                    className={`text-[10px] px-1.5 py-0.5 rounded font-semibold shrink-0 ${getAdvisoryBadgeStyle(advisory.severity)}`}
                  >
                    {advisory.severity}
                  </span>
                </div>
                <p className="text-[10px] font-mono text-surface-500">{advisory.code}</p>
                <p className="text-[11px] text-surface-600 leading-snug">{advisory.message}</p>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
};
