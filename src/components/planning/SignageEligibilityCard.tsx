/**
 * ============================================================
 * FILE: src/components/planning/SignageEligibilityCard.tsx
 * PURPOSE:
 *   Lazy-loaded Signage By-law Eligibility card mounted in the Zoning
 *   tab of ParcelDetailPage.tsx. Displays the parcel's Area of Control
 *   (Maximum, Partial, Minimum, or Unknown Coverage), statutory
 *   prohibition blockers (HPOZ, coastal setback, Scenic Drives/Routes,
 *   SANRAL road frontage), nearest road metadata, overlay verification
 *   provenance, and the mandatory statutory safe-harbor disclaimer.
 *
 * RESPONSIBILITIES:
 *   - Run parcel-scoped signage screening via useParcelAsyncFetch with
 *     AbortController cancellation and clean parcel-switch resets.
 *   - Handle Loading, Slow Network, Offline, Error/Retry, Partial
 *     Coverage (UNKNOWN_COVERAGE / static HPOZ fallback), and Success states.
 *   - Never claim a parcel is cleared for signage; fail closed on missing
 *     zoning or unreachable municipal GIS layers.
 *   - Adhere strictly to surface-*, primary-*, state-*, elevated/muted/fg-*
 *     design tokens and WCAG AA contrast / 44px touch targets.
 *
 * ARCHITECTURE ROLE:
 *   Secondary Zoning-tab panel lazy-loaded by ParcelDetailPage.tsx so
 *   initial summary-tab bundle weight remains unchanged.
 *
 * KEY ELEMENTS:
 *   - SignageEligibilityCard (named export)
 *   - controlAreaBadgeMeta() helper
 *
 * DEPENDENCIES:
 *   - react, lucide-react
 *   - @/hooks/useParcelAsyncFetch
 *   - @/services/planning/ParcelSignageScreenerService
 *   - @/components/ui/Button, @/components/ui/SkeletonBlock
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input:  parcelId, erfNumber, zoningCode, lngLat, optional evaluateFn
 *   Output: Interactive signage compliance screening card
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial release for parcel-level signage control screener.
 *
 * AI AGENT NOTES:
 *   - Keep zero static imports from ParcelDetailPage.tsx; always load via React.lazy.
 *   - Never use raw hex, white/black/slate/zinc/indigo classes, or surface-950.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  HelpCircle,
  Info,
  RefreshCw,
  Route,
  ShieldAlert,
  ShieldCheck,
  WifiOff,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { useParcelAsyncFetch } from '@/hooks/useParcelAsyncFetch';
import { cn } from '@/lib/utils';
import {
  evaluateParcelSignageControl,
  SIGNAGE_STATUTORY_DISCLAIMER,
  type SignageControlArea,
  type SignageControlEvaluationResult,
  type SignageEvaluationDeps,
  type SignageEvaluationInput,
  type SignageOverlayCheckStatus,
} from '@/services/planning/ParcelSignageScreenerService';

export interface SignageEligibilityCardProps {
  parcelId?: string | null;
  erfNumber?: string | null;
  zoningCode?: string | null;
  lngLat?: [number, number] | { lat: number; lng: number } | null;
  className?: string;
  /** Injectable evaluator for deterministic testing. */
  evaluateFn?: (
    input: SignageEvaluationInput,
    deps?: SignageEvaluationDeps,
  ) => Promise<SignageControlEvaluationResult>;
}

const SLOW_NETWORK_MS = 4_500;

export function getControlAreaPresentation(controlArea: SignageControlArea): {
  label: string;
  shortLabel: string;
  badgeClass: string;
  description: string;
} {
  switch (controlArea) {
    case 'MAXIMUM':
      return {
        label: 'Area of Maximum Control',
        shortLabel: 'Maximum Control',
        badgeClass: 'bg-state-error-bg text-state-error border-state-error-border',
        description:
          'Strictest outdoor advertising tier. Third-party billboards and illuminated commercial signs are generally prohibited.',
      };
    case 'PARTIAL':
      return {
        label: 'Area of Partial Control',
        shortLabel: 'Partial Control',
        badgeClass: 'bg-state-warning-bg text-state-warning border-state-warning-border',
        description:
          'Intermediate control tier for suburban business and mixed-use zones. Strict size, illumination, and third-party sign limits apply.',
      };
    case 'MINIMUM':
      return {
        label: 'Area of Minimum Control',
        shortLabel: 'Minimum Control',
        badgeClass: 'bg-primary-50 text-primary-800 dark:bg-primary-950/40 dark:text-primary-300 border-primary-200 dark:border-primary-800',
        description:
          'High-intensity commercial or industrial tier where broader sign classes may be considered, subject to formal municipal approval and overlay rules.',
      };
    default:
      return {
        label: 'UNKNOWN_COVERAGE',
        shortLabel: 'Unknown Coverage',
        badgeClass: 'bg-muted text-fg-secondary border-border-default',
        description:
          'Area of Control could not be verified due to missing zoning, invalid coordinates, or unreachable municipal overlays.',
      };
  }
}

function overlayStatusBadge(status: SignageOverlayCheckStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'TRIGGERED':
      return {
        label: 'Blocker Triggered',
        className: 'bg-state-error-bg text-state-error border-state-error-border',
      };
    case 'STATIC_FALLBACK':
      return {
        label: 'Static Fallback',
        className: 'bg-state-warning-bg text-state-warning border-state-warning-border',
      };
    case 'UNKNOWN_COVERAGE':
      return {
        label: 'UNKNOWN_COVERAGE',
        className: 'bg-muted text-fg-secondary border-border-default',
      };
    default:
      return {
        label: 'No Mapped Overlap',
        className: 'bg-state-success-bg text-state-success border-state-success-border',
      };
  }
}

export const SignageEligibilityCard: React.FC<SignageEligibilityCardProps> = ({
  parcelId,
  erfNumber,
  zoningCode,
  lngLat,
  className,
  evaluateFn = evaluateParcelSignageControl,
}) => {
  const [isSlow, setIsSlow] = useState(false);
  const [showOverlayDetails, setShowOverlayDetails] = useState(false);

  const coordKey = useMemo(() => {
    if (!lngLat) return 'none';
    if (Array.isArray(lngLat)) return `${lngLat[0]},${lngLat[1]}`;
    return `${lngLat.lng},${lngLat.lat}`;
  }, [lngLat]);

  const parcelKey = useMemo(
    () => `${parcelId ?? erfNumber ?? 'parcel'}|${zoningCode ?? ''}|${coordKey}`,
    [parcelId, erfNumber, zoningCode, coordKey],
  );

  const { data: result, isLoading, error, refetch } = useParcelAsyncFetch<SignageControlEvaluationResult>({
    parcelKey,
    deps: [zoningCode ?? '', coordKey],
    fetcher: (signal) =>
      evaluateFn(
        {
          lngLat,
          zoningCode,
          erfNumber,
          parcelId,
        },
        { signal },
      ),
  });

  useEffect(() => {
    setShowOverlayDetails(false);
  }, [parcelKey]);

  useEffect(() => {
    if (!isLoading) {
      setIsSlow(false);
      return;
    }
    const timer = setTimeout(() => setIsSlow(true), SLOW_NETWORK_MS);
    return () => clearTimeout(timer);
  }, [isLoading]);

  const isOffline =
    typeof navigator !== 'undefined' && navigator.onLine === false;

  if (isLoading) {
    return (
      <section
        aria-labelledby="signage-eligibility-heading"
        aria-busy="true"
        data-testid="signage-eligibility-card"
        className={cn(
          'bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-4 shadow-sm',
          className,
        )}
      >
        <div className="flex items-center justify-between gap-2">
          <h2
            id="signage-eligibility-heading"
            className="text-lg font-semibold text-surface-900 flex items-center gap-2"
          >
            <ShieldAlert className="w-5 h-5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Signage By-law Eligibility
          </h2>
          <span className="text-xs font-mono text-surface-500">Screening overlays…</span>
        </div>
        <SkeletonBlock className="h-12 w-full rounded-lg" />
        <SkeletonBlock className="h-20 w-full rounded-lg" />
        {isSlow && (
          <p className="text-xs text-surface-600">
            Municipal GIS overlay servers are responding slowly — still checking Scenic Drives, HPOZ, and Road Centerlines…
          </p>
        )}
      </section>
    );
  }

  if (error || !result) {
    return (
      <section
        aria-labelledby="signage-eligibility-heading"
        data-testid="signage-eligibility-card"
        className={cn(
          'bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-4 shadow-sm',
          className,
        )}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2
            id="signage-eligibility-heading"
            className="text-lg font-semibold text-surface-900 flex items-center gap-2"
          >
            {isOffline ? (
              <WifiOff className="w-5 h-5 text-state-warning" aria-hidden="true" />
            ) : (
              <HelpCircle className="w-5 h-5 text-state-warning" aria-hidden="true" />
            )}
            Signage By-law Eligibility
          </h2>
          <span className="inline-flex items-center rounded-full border border-border-default bg-muted px-3 py-1 text-xs font-mono font-semibold text-fg-secondary">
            UNKNOWN_COVERAGE
          </span>
        </div>
        <p className="text-sm text-surface-700" role="alert">
          {isOffline
            ? 'You appear to be offline. Signage eligibility overlays cannot be verified until your connection returns.'
            : `Signage screening could not complete (${error?.message ?? 'unexpected error'}). Coverage is marked UNKNOWN_COVERAGE — do not treat this parcel as cleared.`}
        </p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="min-h-[44px]"
          onClick={refetch}
        >
          <RefreshCw className="w-4 h-4 mr-2" aria-hidden="true" />
          Retry Screening
        </Button>
        <p className="text-xs text-surface-600 border-t border-surface-200 pt-3 leading-relaxed">
          {SIGNAGE_STATUTORY_DISCLAIMER}
        </p>
      </section>
    );
  }

  const areaMeta = getControlAreaPresentation(result.controlArea);
  const hardBlockers = result.blockers.filter((b) => b.severity === 'HARD_BLOCKER');
  const advisoryBlockers = result.blockers.filter((b) => b.severity === 'ADVISORY');

  return (
    <section
      aria-labelledby="signage-eligibility-heading"
      data-testid="signage-eligibility-card"
      data-control-area={result.controlArea}
      data-overall-verdict={result.overallVerdict}
      className={cn(
        'bg-surface-50 rounded-lg border border-surface-200 p-6 space-y-5 shadow-sm',
        className,
      )}
    >
      {/* Header row */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-surface-200 pb-4">
        <div className="space-y-1">
          <h2
            id="signage-eligibility-heading"
            className="text-lg font-semibold text-surface-900 flex items-center gap-2"
          >
            <ShieldAlert className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
            Signage By-law Eligibility
          </h2>
          <p className="text-xs text-surface-600">
            City of Cape Town Outdoor Advertising &amp; Signage By-law screening
            {erfNumber ? ` · ERF ${erfNumber}` : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span
            data-testid="signage-control-area-badge"
            className={cn(
              'inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold',
              areaMeta.badgeClass,
            )}
          >
            {areaMeta.label}
          </span>
          {result.hasUnverifiedOverlays && (
            <span
              data-testid="signage-unknown-coverage-pill"
              className="inline-flex items-center rounded-full border border-state-warning-border bg-state-warning-bg px-2.5 py-1 text-[11px] font-mono font-semibold text-state-warning"
            >
              UNKNOWN_COVERAGE
            </span>
          )}
        </div>
      </div>

      {/* Verdict & Area of Control summary */}
      <div className="rounded-lg border border-surface-200 bg-elevated p-4 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wider text-surface-600">
            Classification Summary
          </span>
          <span className="text-xs font-mono text-surface-600">
            Base Zone: {result.baseZoning.resolvedZoneCode ?? result.baseZoning.rawZoningCode ?? 'Unverified'}
            {result.escalatedByOverlay ? ' · Escalated by Overlay' : ''}
          </span>
        </div>
        <p className="text-sm text-surface-800 leading-relaxed">{areaMeta.description}</p>
        <p className="text-xs text-surface-600 leading-relaxed">{result.baseZoning.rationale}</p>
      </div>

      {/* Degraded / Static HPOZ fallback banner */}
      {result.hasUnverifiedOverlays && (
        <div
          role="status"
          className="rounded-lg border border-state-warning-border bg-state-warning-bg p-3.5 flex items-start gap-2.5 text-xs text-state-warning"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">
              Partial or unverified spatial coverage (UNKNOWN_COVERAGE)
            </p>
            <p className="leading-relaxed">
              One or more municipal GIS layers could not be verified live. Do not treat this parcel as cleared for outdoor advertising until missing overlays are confirmed directly with the City of Cape Town.
            </p>
            {result.hpozDataSource === 'cct-hpoz-static-seed' && (
              <p className="font-mono text-[11px]">
                HPOZ Provenance: Static fallback seed used
                {result.hpozFallbackReason ? ` (${result.hpozFallbackReason})` : ''}.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Statutory Prohibition Blockers */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600">
            Statutory Prohibition &amp; Escalation Checklist
          </h3>
          <span className="text-xs font-mono text-surface-600">
            {hardBlockers.length} hard {hardBlockers.length === 1 ? 'blocker' : 'blockers'}
            {advisoryBlockers.length > 0 ? ` · ${advisoryBlockers.length} advisory` : ''}
          </span>
        </div>

        {result.blockers.length > 0 ? (
          <ul className="space-y-2" data-testid="signage-blocker-list">
            {result.blockers.map((blocker) => (
              <li
                key={blocker.code}
                className={cn(
                  'rounded-lg border p-3.5 space-y-1',
                  blocker.severity === 'HARD_BLOCKER'
                    ? 'border-state-error-border bg-state-error-bg/50'
                    : 'border-state-warning-border bg-state-warning-bg/50',
                )}
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span
                    className={cn(
                      'text-sm font-semibold',
                      blocker.severity === 'HARD_BLOCKER'
                        ? 'text-state-error'
                        : 'text-state-warning',
                    )}
                  >
                    {blocker.title}
                  </span>
                  <span className="text-[11px] font-mono text-surface-600">
                    {blocker.statutoryRef}
                  </span>
                </div>
                <p className="text-xs text-surface-700 leading-relaxed">{blocker.detail}</p>
                <p className="text-[11px] font-mono text-surface-600">
                  Provenance: {blocker.provenance}
                </p>
              </li>
            ))}
          </ul>
        ) : (
          <div className="rounded-lg border border-surface-200 bg-elevated p-3.5 flex items-start gap-2.5 text-xs text-surface-700">
            {result.hasUnverifiedOverlays ? (
              <HelpCircle className="w-4 h-4 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
            )}
            <p className="leading-relaxed">
              {result.hasUnverifiedOverlays
                ? 'No prohibition blockers detected in the layers that responded, but unverified overlays remain (UNKNOWN_COVERAGE). Conditional eligibility cannot be confirmed.'
                : 'No HPOZ, coastal setback, Scenic Drive/Route, or SANRAL frontage prohibition detected in queried layers. Municipal signage application and site-specific approval remain mandatory.'}
            </p>
          </div>
        )}
      </div>

      {/* Road Frontage & SANRAL Jurisdiction */}
      <div className="rounded-lg border border-surface-200 bg-elevated p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-bold uppercase tracking-wider text-surface-600 flex items-center gap-1.5">
            <Route className="w-4 h-4 text-primary-600 dark:text-primary-400" aria-hidden="true" />
            Nearest Road Frontage &amp; Authority
          </h3>
          <span
            data-testid="signage-road-authority-badge"
            className={cn(
              'inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11px] font-semibold',
              result.roadFrontage.status === 'UNKNOWN_COVERAGE'
                ? 'bg-muted text-fg-secondary border-border-default font-mono'
                : result.roadFrontage.isSanral
                  ? 'bg-state-error-bg text-state-error border-state-error-border'
                  : 'bg-state-success-bg text-state-success border-state-success-border',
            )}
          >
            {result.roadFrontage.status === 'UNKNOWN_COVERAGE'
              ? 'UNKNOWN_COVERAGE'
              : result.roadFrontage.isSanral
                ? 'SANRAL Controlled'
                : 'Municipal Road Frontage'}
          </span>
        </div>

        <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
          <div className="rounded-md bg-muted/60 border border-border-default/60 p-2.5">
            <dt className="text-[11px] text-fg-secondary">Road Name</dt>
            <dd className="mt-0.5 font-semibold text-fg-primary truncate">
              {result.roadFrontage.roadName ?? 'Not recorded'}
            </dd>
          </div>
          <div className="rounded-md bg-muted/60 border border-border-default/60 p-2.5">
            <dt className="text-[11px] text-fg-secondary">Road Class</dt>
            <dd className="mt-0.5 font-mono font-semibold text-fg-primary">
              {result.roadFrontage.roadClassCode ?? '—'}
            </dd>
          </div>
          <div className="rounded-md bg-muted/60 border border-border-default/60 p-2.5">
            <dt className="text-[11px] text-fg-secondary">Speed Limit</dt>
            <dd className="mt-0.5 font-mono font-semibold text-fg-primary">
              {result.roadFrontage.speedLimitKmh != null
                ? `${result.roadFrontage.speedLimitKmh} km/h`
                : '—'}
            </dd>
          </div>
          <div className="rounded-md bg-muted/60 border border-border-default/60 p-2.5">
            <dt className="text-[11px] text-fg-secondary">Authority</dt>
            <dd className="mt-0.5 font-semibold text-fg-primary truncate">
              {result.roadFrontage.maintenanceAuthority ??
                result.roadFrontage.ownership ??
                (result.roadFrontage.status === 'UNKNOWN_COVERAGE' ? 'Unverified' : 'City of Cape Town')}
            </dd>
          </div>
        </dl>

        <p className="text-[11px] text-fg-secondary leading-relaxed">
          {result.roadFrontage.provenanceNote}
        </p>
      </div>

      {/* Overlay Provenance Disclosure */}
      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setShowOverlayDetails((prev) => !prev)}
            aria-expanded={showOverlayDetails}
            className="inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-primary-700 dark:text-primary-400 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring rounded px-1"
          >
            <ShieldCheck className="w-4 h-4" aria-hidden="true" />
            {showOverlayDetails ? 'Hide overlay verification details' : 'View overlay verification & provenance'}
          </button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-[44px] text-xs"
            onClick={refetch}
          >
            <RefreshCw className="w-3.5 h-3.5 mr-1.5" aria-hidden="true" />
            Re-check
          </Button>
        </div>

        {showOverlayDetails && (
          <ul className="space-y-1.5 border-t border-surface-200 pt-3">
            {result.overlayChecks.map((check) => {
              const badge = overlayStatusBadge(check.status);
              return (
                <li
                  key={check.id}
                  className="flex flex-col sm:flex-row sm:items-center justify-between gap-1.5 rounded-md border border-border-default/60 bg-muted/40 px-3 py-2 text-xs"
                >
                  <div className="min-w-0">
                    <span className="font-semibold text-fg-primary">{check.label}</span>
                    <p className="text-[11px] text-fg-secondary">{check.detail}</p>
                    <p className="text-[10px] font-mono text-surface-500">Source: {check.source}</p>
                  </div>
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center rounded-full border px-2 py-0.5 text-[10px] font-mono font-semibold self-start sm:self-center',
                      badge.className,
                    )}
                  >
                    {badge.label}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {/* Statutory Safe-Harbor Disclaimer */}
      <div className="border-t border-surface-200 pt-3 flex items-start gap-2 text-[11px] text-surface-600 leading-relaxed">
        <Info className="w-3.5 h-3.5 text-state-warning shrink-0 mt-0.5" aria-hidden="true" />
        <p data-testid="signage-statutory-disclaimer">{result.statutoryDisclaimer}</p>
      </div>
    </section>
  );
};
