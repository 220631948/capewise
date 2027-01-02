/**
 * ============================================================
 * FILE: src/components/infrastructure/EnergyWheelingSummaryPanel.tsx
 * PURPOSE:
 *   Lazy-loaded municipal energy wheeling summary panel mounted inside
 *   ParcelDetailPage and SolarPage. Resolves City of Cape Town vs Eskom
 *   supply authority, substation headroom, Large User TOU tier, and AMI
 *   meter readiness, with a direct link to the full wheeling workbench.
 *
 * RESPONSIBILITIES:
 *   - Fetch live wheeling screening via fetchEnergyWheelingScreening
 *   - Handle Loading, Success, Unavailable, Unauthorized, Forbidden, Offline, and Error states
 *   - Explicitly flag Eskom direct-supply pockets as outside municipal wheeling rules
 *   - Provide a direct handoff link to /app/energy-wheeling with coordinates pre-populated
 *
 * ARCHITECTURE ROLE:
 *   Code-split summary card consumed via React.lazy in ParcelDetailPage and SolarPage.
 *
 * KEY ELEMENTS:
 *   - EnergyWheelingSummaryPanel
 *   - EnergyWheelingSummaryPanelProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/services/infrastructure/energyWheelingClient
 *   - @/types/energyWheeling
 *   - @/components/ui (Badge, Button, Card, Skeleton)
 *
 * DATA FLOW:
 *   Input: coordinates [lng, lat], optional erfNumber, suburb, parcelSg26
 *   Output: WCAG AA accessible wheeling readiness card using CapeWise tokens
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Removed fallback commercial coordinates in favour of a
 *     fail-closed missing-coordinate state, added pre-fetch auth guard, and
 *     replaced static unauthorized notice with ProgressiveAuthGateCard.
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Uses surface-50..900, primary-*, state-* tokens only; min-h-[44px] touch targets.
 *   - Never fabricate capacity or supply-authority values on upstream outage.
 * ============================================================
 */

import React, { useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  MapPin,
  RefreshCw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { AuthContext } from '@/contexts/AuthContext';
import { ProgressiveAuthGateCard } from '@/components/auth/ProgressiveAuthGateCard';
import { Badge, Button, Skeleton } from '@/components/ui';
import {
  fetchEnergyWheelingScreening,
  type EnergyWheelingClientDeps,
  type EnergyWheelingFetchOutcome,
} from '@/services/infrastructure/energyWheelingClient';
import type { EnergyWheelingScreeningResult } from '@/types/energyWheeling';
import { NULL_ISLAND_EPSILON_1E4, extractValidLngLat } from '@/utils/coordinateGuards';
import { cn } from '@/lib/utils';

export interface EnergyWheelingSummaryPanelProps {
  coordinates?: [number, number] | null;
  erfNumber?: string | null;
  suburb?: string | null;
  parcelSg26?: string | null;
  className?: string;
  isAuthenticated?: boolean;
  onSignIn?: () => void;
  onSignUp?: () => void;
  clientDeps?: EnergyWheelingClientDeps;
}

function statusBadgeTone(status: EnergyWheelingScreeningResult['eligibilityStatus']): string {
  switch (status) {
    case 'PASS':
      return 'bg-state-success/10 text-state-success border-state-success/30';
    case 'CONDITIONAL':
      return 'bg-state-warning/10 text-state-warning border-state-warning/30';
    case 'INELIGIBLE':
      return 'bg-state-error/10 text-state-error border-state-error/30';
    default:
      return 'bg-muted text-fg-secondary border-border-control';
  }
}

export const EnergyWheelingSummaryPanel: React.FC<EnergyWheelingSummaryPanelProps> = ({
  coordinates,
  erfNumber,
  suburb,
  parcelSg26,
  className = '',
  isAuthenticated,
  onSignIn,
  onSignUp,
  clientDeps,
}) => {
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authLoading = Boolean(authContext?.loading);
  const effectiveIsAuthenticated =
    typeof isAuthenticated === 'boolean'
      ? isAuthenticated
      : authContext !== undefined
        ? Boolean(authUser)
        : true;

  const validCoords = useMemo(
    () => extractValidLngLat(coordinates ?? null, NULL_ISLAND_EPSILON_1E4),
    [coordinates],
  );
  const effectiveLng = validCoords?.[0] ?? null;
  const effectiveLat = validCoords?.[1] ?? null;

  const [loading, setLoading] = useState<boolean>(
    Boolean(validCoords && effectiveIsAuthenticated),
  );
  const [outcome, setOutcome] = useState<EnergyWheelingFetchOutcome | null>(
    validCoords && !effectiveIsAuthenticated ? { kind: 'unauthorized' } : null,
  );

  const runScreening = useCallback(
    async (signal?: AbortSignal) => {
      if (effectiveLng === null || effectiveLat === null) {
        setOutcome(null);
        setLoading(false);
        return;
      }

      if (authLoading && !clientDeps?.getToken && typeof isAuthenticated !== 'boolean') {
        setLoading(true);
        return;
      }

      if (!effectiveIsAuthenticated && !clientDeps?.getToken) {
        setOutcome({ kind: 'unauthorized' });
        setLoading(false);
        return;
      }

      setLoading(true);
      const getToken =
        clientDeps?.getToken ??
        (authUser
          ? async () => (authUser.getIdToken ? await authUser.getIdToken() : null)
          : authContext !== undefined
            ? async () => null
            : undefined);

      const next = await fetchEnergyWheelingScreening(
        {
          coordinates: [effectiveLng, effectiveLat],
          parcelSg26: parcelSg26 ?? null,
        },
        { ...clientDeps, getToken, signal },
      );
      if (!signal?.aborted) {
        setOutcome(next);
        setLoading(false);
      }
    },
    [
      effectiveLng,
      effectiveLat,
      parcelSg26,
      authLoading,
      isAuthenticated,
      effectiveIsAuthenticated,
      authUser,
      authContext,
      clientDeps,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void runScreening(controller.signal);
    return () => controller.abort();
  }, [runScreening]);

  const workbenchUrl =
    effectiveLng !== null && effectiveLat !== null
      ? `/app/energy-wheeling?lng=${encodeURIComponent(
          effectiveLng.toFixed(5),
        )}&lat=${encodeURIComponent(effectiveLat.toFixed(5))}${
          erfNumber ? `&erf=${encodeURIComponent(erfNumber)}` : ''
        }${suburb ? `&suburb=${encodeURIComponent(suburb)}` : ''}`
      : '/app/energy-wheeling';

  return (
    <section
      aria-labelledby="wheeling-summary-heading"
      data-testid="energy-wheeling-summary-panel"
      className={cn(
        'rounded-xl border border-border-subtle bg-elevated p-5 shadow-sm space-y-4',
        className,
      )}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border-subtle pb-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-primary-500/10 text-primary-600">
              <Zap className="h-4 w-4" aria-hidden="true" />
            </span>
            <h3
              id="wheeling-summary-heading"
              className="text-base font-semibold text-fg-primary tracking-tight"
            >
              Municipal Energy Wheeling &amp; Supply Authority
            </h3>
          </div>
          <p className="text-xs text-fg-secondary">
            {effectiveLng === null || effectiveLat === null
              ? 'Valid parcel coordinates are required to screen municipal electricity supply boundaries and substation capacity.'
              : `Screening ${erfNumber ? `Erf ${erfNumber}` : 'parcel'} (${effectiveLng.toFixed(4)}, ${effectiveLat.toFixed(4)}) against municipal electricity supply boundaries and substation capacity.`}
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => void runScreening()}
            disabled={loading || effectiveLng === null || effectiveLat === null || !effectiveIsAuthenticated}
            className="min-h-[44px]"
          >
            <RefreshCw className={cn('h-4 w-4 mr-1.5', loading && 'animate-spin')} aria-hidden="true" />
            Refresh
          </Button>
          <Link
            to={workbenchUrl}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-600 px-3.5 py-2 text-xs font-semibold text-surface-50 hover:bg-primary-700 focus-ring transition-colors"
          >
            Open Wheeling Workbench
            <ArrowRight className="h-4 w-4 ml-1.5" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {(effectiveLng === null || effectiveLat === null) && (
        <div
          data-testid="energy-wheeling-missing-coords"
          className="rounded-lg border border-border-subtle bg-muted p-4 space-y-3"
        >
          <div className="flex items-start gap-2.5 text-sm text-fg-secondary">
            <MapPin className="h-4 w-4 mt-0.5 text-primary-600 shrink-0" aria-hidden="true" />
            <div className="space-y-1">
              <p className="font-semibold text-fg-primary">Parcel coordinates required</p>
              <p className="text-xs text-fg-secondary">
                Valid parcel coordinates are required before screening municipal electricity supply-authority boundaries and substation capacity. Open the Energy Wheeling workbench to select a parcel.
              </p>
            </div>
          </div>
          <div>
            <Link
              to="/app/energy-wheeling"
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-border-control bg-canvas px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-elevated focus-ring transition-colors"
            >
              Select a parcel in Energy Wheeling Workbench
              <ArrowRight className="h-4 w-4 ml-1.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      )}

      {effectiveLng !== null && effectiveLat !== null && loading && (
        <div className="space-y-3" aria-busy="true" aria-live="polite">
          <Skeleton className="h-6 w-2/3" />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
            <Skeleton className="h-20 w-full" />
          </div>
        </div>
      )}

      {effectiveLng !== null && effectiveLat !== null && !loading && outcome?.kind === 'unauthorized' && (
        <ProgressiveAuthGateCard
          title="Municipal Energy Wheeling & Supply Authority"
          description="Sign in to screen live municipal supply-authority boundaries and substation capacity."
          onSignIn={onSignIn}
          onSignUp={onSignUp}
          testId="energy-wheeling-gate"
        />
      )}

      {effectiveLng !== null && effectiveLat !== null && !loading && outcome?.kind === 'forbidden' && (
        <div
          data-testid="energy-wheeling-forbidden"
          className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary flex items-start gap-2.5"
        >
          <ShieldAlert className="h-4 w-4 mt-0.5 text-state-warning shrink-0" aria-hidden="true" />
          <span>Your current workspace role does not have access to municipal wheeling screening.</span>
        </div>
      )}

      {effectiveLng !== null && effectiveLat !== null && !loading && outcome?.kind === 'offline' && (
        <div className="rounded-lg border border-border-subtle bg-muted p-4 text-sm text-fg-secondary">
          You appear to be offline. Reconnect to verify municipal electricity supply boundaries.
        </div>
      )}

      {effectiveLng !== null && effectiveLat !== null && !loading && (outcome?.kind === 'unavailable' || outcome?.kind === 'error') && (
        <div className="rounded-lg border border-state-warning/40 bg-state-warning/10 p-4 text-sm text-fg-primary flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 mt-0.5 text-state-warning shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold text-fg-primary">Municipal supply-authority register unavailable</p>
            <p className="text-xs text-fg-secondary">
              {outcome.message} No supply authority, substation headroom, or tariff figures were fabricated.
            </p>
          </div>
        </div>
      )}

      {effectiveLng !== null && effectiveLat !== null && !loading && outcome?.kind === 'ok' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-fg-primary">
              {outcome.result.eligibilityHeadline}
            </p>
            <Badge
              variant="outline"
              className={cn('text-xs font-semibold', statusBadgeTone(outcome.result.eligibilityStatus))}
            >
              {outcome.result.eligibilityStatus}
            </Badge>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="rounded-lg border border-border-subtle bg-muted p-3">
              <p className="text-xs text-fg-secondary">Supply Authority</p>
              <p className="mt-1 text-sm font-semibold text-fg-primary">
                {outcome.result.supplyAuthority.supplyAuthority === 'CCT'
                  ? 'City of Cape Town'
                  : outcome.result.supplyAuthority.supplyAuthority === 'ESKOM'
                    ? 'Eskom Direct Supply'
                    : 'Unverified'}
              </p>
            </div>

            <div className="rounded-lg border border-border-subtle bg-muted p-3">
              <p className="text-xs text-fg-secondary">Nearest Substation Headroom</p>
              <p className="mt-1 text-sm font-semibold font-mono tabular-nums text-fg-primary">
                {outcome.result.substationHeadroom.nearestSubstationName
                  ? `${outcome.result.substationHeadroom.nearestSubstationName}${
                      outcome.result.substationHeadroom.estimatedHeadroomMva !== null
                        ? ` (${outcome.result.substationHeadroom.estimatedHeadroomMva} MVA)`
                        : ''
                    }`
                  : 'No mapped zone'}
              </p>
            </div>

            <div className="rounded-lg border border-border-subtle bg-muted p-3">
              <p className="text-xs text-fg-secondary">Large User TOU Tier</p>
              <p className="mt-1 text-sm font-semibold text-fg-primary">
                {outcome.result.recommendedTariffPlan
                  ? `${outcome.result.recommendedVoltageLevel} TOU (${outcome.result.recommendedTariffPlan.effectiveFiscalYear})`
                  : 'Outside municipal rules'}
              </p>
            </div>
          </div>

          {outcome.result.eligibilityStatus === 'INELIGIBLE' && (
            <div className="rounded-lg border border-state-error/30 bg-state-error/10 p-3 text-xs text-fg-primary flex items-start gap-2">
              <ShieldAlert className="h-4 w-4 text-state-error shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                This parcel sits inside an Eskom direct-supply pocket and is excluded from City of Cape Town municipal wheeling tariffs.
              </span>
            </div>
          )}

          {outcome.result.eligibilityStatus === 'PASS' && (
            <div className="rounded-lg border border-state-success/30 bg-state-success/10 p-3 text-xs text-fg-primary flex items-start gap-2">
              <CheckCircle2 className="h-4 w-4 text-state-success shrink-0 mt-0.5" aria-hidden="true" />
              <span>
                City of Cape Town distribution confirmed with mapped substation coverage. Open the workbench to model PPA wheeling savings and export a sealed qualification dossier.
              </span>
            </div>
          )}

          <p className="text-xs text-fg-secondary border-t border-border-subtle pt-3">
            {outcome.result.statutoryNotice}
          </p>
        </div>
      )}
    </section>
  );
};

export default EnergyWheelingSummaryPanel;
