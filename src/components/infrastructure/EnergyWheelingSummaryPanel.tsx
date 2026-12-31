/**
 * ============================================================
 * FILE: src/components/infrastructure/EnergyWheelingSummaryPanel.tsx
 * PURPOSE:
 *   Lazy-loaded municipal energy wheeling summary panel mounted inside
 *   ParcelDetailPage (/app/parcel/:parcelId) and SolarPage (/app/solar).
 *   Provides quick supply-authority verification (CoCT vs Eskom), Large User
 *   LV/MV/HV TOU tariff preview, illustrative wheeling savings, and a direct
 *   handoff into the full /app/wheeling workbench.
 *
 * RESPONSIBILITIES:
 *   - Run live /api/infrastructure/wheeling/screen lookup when coordinates exist
 *   - Display explicit Eskom direct-supply block when outside CoCT boundaries
 *   - Preview CoCT Large User LV/MV/HV TOU wheeling net savings via calculateWheelingSavings()
 *   - Link cleanly to /app/wheeling with parcel query parameters preserved
 *   - Surface explicit statutory planning caveat without fabricating capacity
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded summary widget shared by ParcelDetailPage and SolarPage.
 *
 * KEY ELEMENTS:
 *   - EnergyWheelingSummaryPanel (named React.FC export)
 *   - EnergyWheelingSummaryPanelProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/components/ui (Button, Badge)
 *   - @/services/infrastructure/energyWheelingClient
 *   - @/services/infrastructure/energyWheelingService
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: optional parcel coordinates [lng, lat], erfNumber, suburb, parcelSg26
 *   Output: Compact wheeling eligibility, tariff preview, and /app/wheeling deep link
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created for Municipal Energy Wheeling & IPP Offtaker Workbench.
 *
 * AI AGENT NOTES:
 *   - Uses semantic CapeWise design tokens only (bg-canvas, bg-muted, text-fg-*, primary-*, state-*).
 *   - Minimum 44px touch targets on interactive controls.
 * ============================================================
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router';
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  Info,
  RefreshCw,
  ShieldAlert,
  Zap,
} from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import {
  fetchEnergyWheelingScreen,
  type EnergyWheelingFetchOutcome,
} from '@/services/infrastructure/energyWheelingClient';
import {
  WHEELING_STATUTORY_NOTICE,
  calculateWheelingSavings,
} from '@/services/infrastructure/energyWheelingService';
import type { LargeUserVoltageTier } from '@/types/solarDispatch';
import { formatZar } from '@/utils/formatters';

export interface EnergyWheelingSummaryPanelProps {
  coordinates?: [number, number] | null;
  erfNumber?: string | null;
  suburb?: string | null;
  parcelSg26?: string | null;
  compact?: boolean;
}

const VOLTAGE_OPTIONS: readonly LargeUserVoltageTier[] = ['LV', 'MV', 'HV'];

export const EnergyWheelingSummaryPanel: React.FC<EnergyWheelingSummaryPanelProps> = ({
  coordinates = null,
  erfNumber = null,
  suburb = null,
  parcelSg26 = null,
  compact = false,
}) => {
  const [voltageTier, setVoltageTier] = useState<LargeUserVoltageTier>('MV');
  const [outcome, setOutcome] = useState<EnergyWheelingFetchOutcome | null>(null);
  const [loading, setLoading] = useState(false);
  const [reloadTick, setReloadTick] = useState(0);

  const lng = coordinates?.[0] ?? null;
  const lat = coordinates?.[1] ?? null;

  useEffect(() => {
    if (lng === null || lat === null) {
      setOutcome(null);
      setLoading(false);
      return;
    }
    const controller = new AbortController();
    setLoading(true);
    fetchEnergyWheelingScreen(
      {
        coordinates: [lng, lat],
        parcelSg26,
        voltageTier,
      },
      { signal: controller.signal },
    )
      .then((res) => {
        if (!controller.signal.aborted) {
          setOutcome(res);
          setLoading(false);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setOutcome({
            kind: 'error',
            status: null,
            message: 'Energy wheeling screen could not be loaded.',
          });
          setLoading(false);
        }
      });

    return () => controller.abort();
  }, [lng, lat, parcelSg26, voltageTier, reloadTick]);

  const sampleSavings = useMemo(
    () =>
      calculateWheelingSavings({
        voltageTier,
        annualConsumptionKwh: 1_200_000,
        monthlyMaxDemandKva: 320,
        wheeledEnergySharePercent: 60,
        ippPpaRateZarPerKwh: 1.45,
      }),
    [voltageTier],
  );

  const workbenchUrl = useMemo(() => {
    const params = new URLSearchParams();
    if (lng !== null && lat !== null) {
      params.set('lng', lng.toFixed(5));
      params.set('lat', lat.toFixed(5));
    }
    if (suburb) params.set('suburb', suburb);
    if (erfNumber) params.set('erf', erfNumber);
    params.set('tier', voltageTier);
    const qs = params.toString();
    return qs ? `/app/wheeling?${qs}` : '/app/wheeling';
  }, [lng, lat, suburb, erfNumber, voltageTier]);

  const screenResult =
    outcome && (outcome.kind === 'ok' || outcome.kind === 'unavailable')
      ? outcome.result
      : null;

  const isEskomBlocked = screenResult?.supplyAuthority.supplyAuthority === 'Eskom';

  return (
    <section
      aria-label="Municipal energy wheeling summary"
      className="rounded-xl border border-border-default bg-canvas overflow-hidden"
    >
      <div className="px-4 py-3 border-b border-border-default bg-muted flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-fg-primary flex items-center gap-2">
            <Zap className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
            Municipal Energy Wheeling &amp; Large User TOU
          </h2>
          <p className="text-xs text-fg-secondary mt-0.5">
            CoCT vs Eskom supply-authority check, substation headroom, and Large User LV/MV/HV wheeling economics.
          </p>
        </div>
        <Link
          to={workbenchUrl}
          className="inline-flex items-center gap-1.5 rounded-lg border border-primary-500/40 bg-primary-500/10 px-3 py-2 text-xs font-semibold text-primary-500 hover:bg-primary-500/20 transition-colors min-h-[44px]"
        >
          Open Wheeling Workbench
          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      </div>

      <div className="p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-medium text-fg-secondary">Large User TOU Tier</span>
          <div className="inline-flex rounded-lg border border-border-default bg-muted p-0.5 gap-1">
            {VOLTAGE_OPTIONS.map((tier) => (
              <Button
                key={tier}
                type="button"
                size="sm"
                variant={voltageTier === tier ? 'default' : 'ghost'}
                className="min-h-[44px] px-3 text-xs font-semibold"
                onClick={() => setVoltageTier(tier)}
              >
                {tier} TOU
              </Button>
            ))}
          </div>
        </div>

        {lng !== null && lat !== null && (
          <div className="rounded-lg border border-border-default bg-elevated p-3 space-y-2">
            {loading && (
              <p className="text-xs text-fg-secondary" aria-live="polite">
                Querying CoCT supply-authority boundary and substation headroom…
              </p>
            )}

            {!loading && screenResult && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {isEskomBlocked ? (
                      <ShieldAlert className="h-4 w-4 text-state-error shrink-0" aria-hidden="true" />
                    ) : screenResult.eligibilityStatus === 'ELIGIBLE' ? (
                      <CheckCircle2 className="h-4 w-4 text-state-success shrink-0" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 text-state-warning shrink-0" aria-hidden="true" />
                    )}
                    <span className="text-xs font-bold text-fg-primary break-words">
                      {screenResult.eligibilityHeadline}
                    </span>
                  </div>
                  <Badge
                    variant="outline"
                    className={
                      isEskomBlocked
                        ? 'border-state-error/40 bg-state-error/10 text-state-error'
                        : screenResult.eligibilityStatus === 'ELIGIBLE'
                          ? 'border-state-success/40 bg-state-success/10 text-state-success'
                          : 'border-state-warning/40 bg-state-warning/10 text-state-warning'
                    }
                  >
                    {screenResult.supplyAuthority.supplyAuthority}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                  <div>
                    <span className="text-fg-secondary block">Distributor (D-24)</span>
                    <span className="font-mono font-medium text-fg-primary">
                      {screenResult.supplyAuthority.applicableDistributor ?? 'Unconfirmed (null)'}
                    </span>
                  </div>
                  <div>
                    <span className="text-fg-secondary block">Nearest Substation</span>
                    <span className="font-medium text-fg-primary">
                      {screenResult.substationHeadroom.nearestSubstationName ?? 'Unmapped zone'}
                    </span>
                  </div>
                  <div>
                    <span className="text-fg-secondary block">Firm / Installed MVA</span>
                    <span className="font-mono font-medium text-fg-primary">
                      {screenResult.substationHeadroom.firmMva ?? '—'} /{' '}
                      {screenResult.substationHeadroom.installedMva ?? '—'} MVA
                    </span>
                  </div>
                </div>
              </>
            )}

            {!loading && outcome && outcome.kind === 'unauthorized' && (
              <p className="text-xs text-fg-secondary">
                Sign in to run live CoCT vs Eskom supply-authority and substation headroom checks for this parcel.
              </p>
            )}

            {!loading && outcome && (outcome.kind === 'error' || outcome.kind === 'offline') && (
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-xs text-state-warning">
                  {outcome.kind === 'offline'
                    ? 'Offline — live supply-authority screening paused.'
                    : outcome.message}
                </p>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  className="min-h-[44px] text-xs"
                  onClick={() => setReloadTick((t) => t + 1)}
                >
                  <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Retry
                </Button>
              </div>
            )}
          </div>
        )}

        {!isEskomBlocked && (
          <div className={`grid grid-cols-1 ${compact ? 'sm:grid-cols-2' : 'sm:grid-cols-3'} gap-3`}>
            <div className="rounded-lg border border-border-default bg-muted p-3">
              <span className="text-xs text-fg-secondary block">Selected Tariff ({sampleSavings.tariffPlan.effectiveFiscalYear})</span>
              <span className="text-xs font-bold text-fg-primary block mt-0.5">
                {sampleSavings.tariffPlan.tariffName}
              </span>
              <span className="text-xs font-mono text-fg-secondary block mt-1">
                UoS R {sampleSavings.useOfSystemRateZarPerKwh.toFixed(2)}/kWh ex-VAT
              </span>
            </div>
            <div className="rounded-lg border border-border-default bg-muted p-3">
              <span className="text-xs text-fg-secondary block">Illustrative Net Savings (1.2 GWh, 60% PPA)</span>
              <span className="text-sm font-mono font-bold text-state-success block mt-0.5">
                {formatZar(sampleSavings.netAnnualSavingsExVatZar)} / yr ex-VAT
              </span>
              <span className="text-xs font-mono text-fg-secondary block">
                {formatZar(sampleSavings.netAnnualSavingsInclVatZar)} incl-VAT ({sampleSavings.savingsPercent.toFixed(1)}%)
              </span>
            </div>
            {!compact && (
              <div className="rounded-lg border border-border-default bg-muted p-3">
                <span className="text-xs text-fg-secondary block">D-25 VAT &amp; AMI Readiness</span>
                <span className="text-xs font-semibold text-fg-primary block mt-0.5">
                  {sampleSavings.vatReconciliation.discrepancyFlagged ? 'VAT Discrepancy Flagged' : '15% VAT Reconciled'}
                </span>
                <span className="text-xs text-fg-secondary block mt-1">
                  AMI bidirectional meter required
                </span>
              </div>
            )}
          </div>
        )}

        <div className="flex items-start gap-2 rounded-lg border border-border-default bg-muted p-2.5 text-xs text-fg-secondary">
          <Info className="h-4 w-4 text-primary-500 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="min-w-0 whitespace-normal break-words">{WHEELING_STATUTORY_NOTICE}</p>
        </div>
      </div>
    </section>
  );
};
