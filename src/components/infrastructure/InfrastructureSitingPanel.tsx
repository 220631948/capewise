/**
 * ============================================================
 * FILE: src/components/infrastructure/InfrastructureSitingPanel.tsx
 * PURPOSE:
 *   Lazy-loaded Infrastructure Siting sub-tab panel for ParcelPlanningTab.
 *   Enables telecom tower operators, EV charge-point operators, and BESS
 *   developers to switch between 5G Mast, EV Charging Hub, and Grid-Scale BESS
 *   profiles, inspect live substation MVA & spare breakers, review DMS 2015
 *   Item 130 & ODP buffer flags, and trigger an optional PII-scrubbed AI brief.
 *
 * RESPONSIBILITIES:
 *   - Render profile switcher (5G Mast, EV Charging Hub, Grid-Scale BESS)
 *     with 44px minimum touch targets.
 *   - Handle Loading, Slow network, Success, Empty, Error, Unauthorized,
 *     Forbidden, Offline, Retry, and Partial failure states.
 *   - Display deterministic 0-100 scorecard & 4 sub-score bars.
 *   - Suppress any headroom-clear badge when grid is unmapped or unavailable.
 *   - Always render statutory disclaimer, grid capacity notice, and Eskom
 *     unmapped supply note when applicable.
 *   - Trigger optional AI siting brief via generateInfrastructureSitingBrief.
 *
 * ARCHITECTURE ROLE:
 *   Lazy-loaded sub-view inside ParcelPlanningTab.tsx.
 *
 * KEY ELEMENTS:
 *   - InfrastructureSitingPanel
 *   - InfrastructureSitingPanelProps
 *
 * DEPENDENCIES:
 *   - react, lucide-react, @/lib/utils, @/components/ui/Button
 *   - @/services/infrastructure/infrastructureSitingClient
 *   - @/types/infrastructureSiting, @/types/spatial
 *
 * DATA FLOW:
 *   Input: ErfRecord (+ optional injected clientDeps / briefDeps for testing)
 *   Output: Accessible siting scorecard & optional AI brief UI
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for parcel-level telecom, EV, and BESS siting screener.
 * ============================================================
 */

import React, { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useInRouterContext } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  BatteryCharging,
  Building2,
  CheckCircle2,
  FileText,
  Info,
  Key,
  Lock,
  RadioTower,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  WifiOff,
  Zap,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/Button';
import { AuthContext } from '@/contexts/AuthContext';
import { ProgressiveAuthGateCard } from '@/components/auth/ProgressiveAuthGateCard';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';
import {
  GRID_CAPACITY_STATUTORY_NOTICE,
  GRID_UNMAPPED_SUPPLY_NOTE,
} from '@/services/infrastructure/gridCapacityService';
import { STATUTORY_DISCLAIMER } from '@/services/permitwise/dms2015Registry';
import type { ErfRecord } from '@/types/spatial';
import type {
  InfrastructureAssetProfile,
  InfrastructureSitingResult,
  SitingSubScore,
  SitingVerdict,
} from '@/types/infrastructureSiting';
import {
  extractSitingParcelIdentity,
  fetchInfrastructureSiting,
  generateInfrastructureSitingBrief,
  type InfrastructureSitingClientDeps,
  type SitingBriefGeneratorDeps,
} from '@/services/infrastructure/infrastructureSitingClient';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  })),
);

export interface InfrastructureSitingPanelProps {
  feature: ErfRecord;
  initialProfile?: InfrastructureAssetProfile;
  onSignIn?: () => void;
  onSignUp?: () => void;
  onExportDossier?: () => void;
  clientDeps?: InfrastructureSitingClientDeps;
  briefDeps?: SitingBriefGeneratorDeps;
}

type PanelState =
  | { kind: 'loading'; slow: boolean }
  | { kind: 'ready'; result: InfrastructureSitingResult }
  | { kind: 'empty' }
  | { kind: 'unauthorized' }
  | { kind: 'forbidden' }
  | { kind: 'offline' }
  | { kind: 'error'; message: string };

const SLOW_NETWORK_MS = 6_000;

const PROFILE_OPTIONS: ReadonlyArray<{
  id: InfrastructureAssetProfile;
  label: string;
  shortLabel: string;
  icon: React.FC<{ className?: string }>;
}> = [
  { id: '5g_mast', label: '5G Mast', shortLabel: '5G Mast', icon: RadioTower },
  { id: 'ev_charging_hub', label: 'EV Charging Hub', shortLabel: 'EV Hub', icon: Zap },
  { id: 'grid_scale_bess', label: 'Grid-Scale BESS', shortLabel: 'BESS', icon: BatteryCharging },
];

function fmtMva(value: number | null): string {
  return value === null ? 'Not recorded' : `${value} MVA`;
}

function fmtCount(value: number | null): string {
  return value === null ? 'Not recorded' : String(value);
}

function verdictVisuals(verdict: SitingVerdict): {
  label: string;
  badgeClass: string;
  icon: React.FC<{ className?: string }>;
} {
  switch (verdict) {
    case 'PASS':
      return {
        label: 'Pass (Indicative)',
        badgeClass: 'bg-state-success/15 text-state-success border-state-success/40',
        icon: CheckCircle2,
      };
    case 'CONSENT_REQUIRED':
      return {
        label: 'Consent Required',
        badgeClass: 'bg-state-warning/15 text-state-warning border-state-warning/40',
        icon: AlertTriangle,
      };
    case 'BLOCKED':
      return {
        label: 'Blocked (Rezoning Required)',
        badgeClass: 'bg-state-error/15 text-state-error border-state-error/40',
        icon: ShieldAlert,
      };
    case 'INCOMPLETE_DATA':
    default:
      return {
        label: 'Incomplete Data (Fail-Closed)',
        badgeClass: 'bg-muted text-fg-primary border-border-default',
        icon: Info,
      };
  }
}

function subScoreBarClass(status: SitingSubScore['status']): string {
  switch (status) {
    case 'CLEAR':
      return 'bg-state-success';
    case 'CONDITIONAL':
      return 'bg-state-warning';
    case 'CONSTRAINED':
      return 'bg-state-error';
    case 'UNKNOWN':
    default:
      return 'bg-muted';
  }
}

export const InfrastructureSitingPanel: React.FC<InfrastructureSitingPanelProps> = ({
  feature,
  initialProfile = '5g_mast',
  onSignIn,
  onSignUp,
  onExportDossier,
  clientDeps,
  briefDeps,
}) => {
  const inRouter = useInRouterContext();
  const authContext = useContext(AuthContext);
  const authUser = authContext?.user ?? null;
  const authUid = authUser?.uid ?? null;
  const authLoading = Boolean(authContext?.loading);

  const identity = useMemo(() => extractSitingParcelIdentity(feature), [feature]);
  const parcelLabels = useMemo(() => {
    const anyFeat = feature as unknown as Record<string, unknown>;
    const props = (feature.properties ?? {}) as Record<string, unknown>;
    const clean = (v: unknown): string =>
      typeof v === 'string' && v.trim() !== '' ? v.trim() : typeof v === 'number' ? String(v) : '';
    return {
      erfNumber:
        clean(anyFeat.erfNumber) ||
        clean(props.erfNumber) ||
        clean(props.ERF_NO) ||
        clean(feature.id) ||
        '',
      suburb:
        clean(anyFeat.suburb) ||
        clean(props.suburb) ||
        clean(props.SUBURB) ||
        clean(props.OFC_SBRB_NAME) ||
        'Cape Town',
    };
  }, [feature]);

  const [profile, setProfile] = useState<InfrastructureAssetProfile>(initialProfile);
  const [state, setState] = useState<PanelState>({ kind: 'loading', slow: false });
  const [reloadTick, setReloadTick] = useState(0);
  const [aiBrief, setAiBrief] = useState<string | null>(null);
  const [aiBriefLoading, setAiBriefLoading] = useState(false);
  const [aiBriefError, setAiBriefError] = useState<string | null>(null);
  const [qualificationModalOpen, setQualificationModalOpen] = useState(false);
  const runIdRef = useRef(0);

  const qualificationTier = DOSSIER_TIERS.SITE_SITING_QUALIFICATION;
  const enterprisePlan = PLAN_CATALOG.enterprise;

  const renderNavLink = (to: string, label: React.ReactNode, linkClassName: string, testId?: string) =>
    inRouter ? (
      <Link to={to} className={linkClassName} data-testid={testId}>
        {label}
      </Link>
    ) : (
      <a href={to} className={linkClassName} data-testid={testId}>
        {label}
      </a>
    );

  const retry = useCallback(() => {
    setReloadTick((t) => t + 1);
  }, []);

  const lng = identity.center?.[0] ?? null;
  const lat = identity.center?.[1] ?? null;

  useEffect(() => {
    setAiBrief(null);
    setAiBriefError(null);

    if (lng === null || lat === null) {
      setState({ kind: 'empty' });
      return;
    }

    if (authLoading && !clientDeps?.getToken) {
      setState({ kind: 'loading', slow: false });
      return;
    }

    const runId = ++runIdRef.current;
    const controller = new AbortController();
    setState({ kind: 'loading', slow: false });

    const slowTimer = setTimeout(() => {
      if (runIdRef.current === runId) {
        setState({ kind: 'loading', slow: true });
      }
    }, SLOW_NETWORK_MS);

    const getToken =
      clientDeps?.getToken ??
      (authUser
        ? async () => (authUser.getIdToken ? await authUser.getIdToken() : null)
        : authContext !== undefined
          ? async () => null
          : undefined);

    fetchInfrastructureSiting(
      {
        sg26: identity.sg26,
        center: [lng, lat],
        zoningCode: identity.zoningCode,
        erfAreaSqm: identity.erfAreaSqm,
      },
      profile,
      { ...clientDeps, getToken, signal: controller.signal },
    )
      .then((outcome) => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        switch (outcome.kind) {
          case 'ok':
            setState({ kind: 'ready', result: outcome.result });
            break;
          case 'unauthorized':
            setState({ kind: 'unauthorized' });
            break;
          case 'forbidden':
            setState({ kind: 'forbidden' });
            break;
          case 'offline':
            setState({ kind: 'offline' });
            break;
          case 'error':
            setState({ kind: 'error', message: outcome.message });
            break;
        }
      })
      .catch(() => {
        clearTimeout(slowTimer);
        if (controller.signal.aborted || runIdRef.current !== runId) return;
        setState({
          kind: 'error',
          message: 'Infrastructure siting screen could not be completed.',
        });
      });

    return () => {
      clearTimeout(slowTimer);
      controller.abort();
    };
  }, [identity.sg26, identity.zoningCode, identity.erfAreaSqm, lng, lat, profile, reloadTick, authUid, authLoading, authUser, authContext, clientDeps]);

  const handleGenerateBrief = async (result: InfrastructureSitingResult) => {
    setAiBriefLoading(true);
    setAiBriefError(null);
    try {
      const text = await generateInfrastructureSitingBrief(feature, result, briefDeps);
      if (text) {
        setAiBrief(text);
      } else {
        setAiBriefError('Sign in to generate an AI siting brief for this parcel.');
      }
    } catch {
      setAiBriefError('AI siting brief could not be generated right now.');
    } finally {
      setAiBriefLoading(false);
    }
  };

  return (
    <section
      aria-labelledby="infrastructure-siting-heading"
      data-testid="infrastructure-siting-panel"
      className="rounded-xl border border-border-default bg-elevated p-4 shadow-sm space-y-4"
    >
      {/* Header & Asset Profile Switcher */}
      <div className="space-y-3 border-b border-border-default pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3
            id="infrastructure-siting-heading"
            className="text-base font-semibold text-fg-primary tracking-tight"
          >
            Infrastructure Siting Screener
          </h3>
          <span className="text-xs font-mono text-fg-secondary">
            {identity.zoningCode ? `Zone ${identity.zoningCode}` : 'Zone unmapped'}
          </span>
        </div>

        <div
          role="group"
          aria-label="Infrastructure asset profile"
          className="grid grid-cols-3 gap-2"
        >
          {PROFILE_OPTIONS.map((opt) => {
            const Icon = opt.icon;
            const active = profile === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                aria-pressed={active}
                data-testid={`siting-profile-${opt.id}`}
                onClick={() => setProfile(opt.id)}
                className={cn(
                  'min-h-[44px] flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
                  active
                    ? 'bg-primary-600 text-fg-inverse border-primary-600'
                    : 'bg-muted text-fg-primary border-border-control hover:border-primary-500/50',
                )}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span className="min-w-0 whitespace-normal break-words">{opt.shortLabel}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* State Views */}
      {state.kind === 'empty' && (
        <div className="rounded-lg border border-border-default bg-muted p-3 text-sm text-fg-secondary">
          Infrastructure siting requires valid parcel coordinates in Cape Town.
        </div>
      )}

      {state.kind === 'loading' && (
        <div
          className="rounded-lg border border-border-default bg-muted p-4 space-y-2"
          role="status"
          aria-busy="true"
          aria-live="polite"
        >
          <div className="h-4 w-2/5 rounded bg-elevated" />
          <div className="h-3 w-4/5 rounded bg-elevated" />
          <div className="h-3 w-3/5 rounded bg-elevated" />
          {state.slow && (
            <p className="pt-1 text-xs text-fg-secondary">
              Municipal grid and spatial buffer registers are responding slowly — still working…
            </p>
          )}
        </div>
      )}

      {state.kind === 'unauthorized' && (
        <div className="space-y-2.5" data-testid="infrastructure-siting-guest-preview">
          <ProgressiveAuthGateCard
            testId="infrastructure-siting-auth-gate"
            title="Telecom 5G, EV Hub & BESS Siting Screener"
            description="Sign in to run full parcel-level substation MVA, spare breaker, DMS 2015 Item 130, and spatial buffer screening for this erf."
            teaserMetrics={[
              {
                label: 'Active Profile',
                value: PROFILE_OPTIONS.find((opt) => opt.id === profile)?.shortLabel ?? '5G Mast',
                tone: 'info',
              },
              {
                label: 'DMS Zoning',
                value: identity.zoningCode ?? 'Unmapped',
                tone: 'neutral',
              },
              {
                label: 'MVA & Buffers',
                value: 'Sign in to view',
                tone: 'warning',
              },
            ]}
            teaserNotice={`${STATUTORY_DISCLAIMER} ${GRID_CAPACITY_STATUTORY_NOTICE} ${GRID_UNMAPPED_SUPPLY_NOTE}`}
            onSignIn={onSignIn}
            onSignUp={onSignUp}
            onExportDossier={onExportDossier}
            exportDossierLabel="Order Siting Pack"
          />
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border-default bg-muted px-3 py-2.5">
            <p className="text-xs text-fg-secondary">
              Run an instant guest teaser across all 5 B2B verticals without signing in.
            </p>
            {renderNavLink(
              `/infrastructure-siting?vertical=${encodeURIComponent(profile)}`,
              <>
                <span>Open Public Siting Screener</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </>,
              'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated hover:bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
              'siting-public-screener-link',
            )}
          </div>
        </div>
      )}

      {state.kind === 'forbidden' && (
        <div className="rounded-lg border border-border-default bg-muted p-4 flex items-start gap-3">
          <Lock className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
          <p className="text-sm text-fg-secondary">
            Your account does not have access to infrastructure siting screening.
          </p>
        </div>
      )}

      {state.kind === 'offline' && (
        <div className="rounded-lg border border-border-default bg-muted p-4 space-y-3">
          <div className="flex items-start gap-3">
            <WifiOff className="mt-0.5 h-4 w-4 text-fg-secondary shrink-0" aria-hidden="true" />
            <p className="text-sm text-fg-secondary">
              You appear to be offline. Siting screening will resume once your connection returns.
            </p>
          </div>
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        </div>
      )}

      {state.kind === 'error' && (
        <div className="rounded-lg border border-state-error/40 bg-muted p-4 space-y-3" role="alert">
          <p className="text-sm text-state-error">{state.message}</p>
          <Button variant="secondary" size="sm" className="min-h-[44px]" onClick={retry}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" /> Retry
          </Button>
        </div>
      )}

      {state.kind === 'ready' && (() => {
        const { result } = state;
        const vInfo = verdictVisuals(result.scorecard.verdict);
        const VerdictIcon = vInfo.icon;
        const subScoreEntries: Array<{ key: string; label: string; sub: SitingSubScore }> = [
          { key: 'gridHeadroom', label: 'Grid Headroom', sub: result.scorecard.subScores.gridHeadroom },
          { key: 'statutoryConsent', label: 'Statutory Consent', sub: result.scorecard.subScores.statutoryConsent },
          { key: 'roadAccess', label: 'Road Access', sub: result.scorecard.subScores.roadAccess },
          { key: 'bufferClearance', label: 'Buffer Clearance', sub: result.scorecard.subScores.bufferClearance },
        ];

        return (
          <div className="space-y-4" data-evidence-tier={result.substationSummary.evidenceTier}>
            {/* Verdict & Composite Score */}
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span
                  data-testid="siting-verdict-badge"
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold',
                    vInfo.badgeClass,
                  )}
                >
                  <VerdictIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  {vInfo.label}
                </span>

                <div className="text-right">
                  <span
                    data-testid="siting-composite-score"
                    className="text-2xl font-bold font-mono tabular-nums text-primary-600 dark:text-primary-400"
                  >
                    {result.scorecard.compositeScore}
                  </span>
                  <span className="text-xs font-mono text-fg-secondary">/100</span>
                </div>
              </div>

              {result.scorecard.headroomClearBadgeAllowed && (
                <div
                  data-testid="headroom-clear-badge"
                  className="inline-flex items-center gap-1.5 rounded-full border border-state-success/40 bg-state-success/10 px-2.5 py-0.5 text-[11px] font-semibold text-state-success"
                >
                  <Zap className="h-3 w-3" aria-hidden="true" />
                  Indicative substation headroom mapped
                </div>
              )}

              {/* Sub-scores */}
              <div className="space-y-2 pt-2 border-t border-border-default">
                {subScoreEntries.map(({ key, label, sub }) => (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-fg-primary">{label}</span>
                      <span className="font-mono tabular-nums text-fg-secondary">
                        {sub.score === null ? 'Unknown' : `${sub.score}/100`}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-elevated overflow-hidden">
                      <div
                        className={cn('h-full rounded-full', subScoreBarClass(sub.status))}
                        style={{ width: `${sub.score ?? 0}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-fg-secondary">{sub.rationale}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* Live Substation MVA & Spare Breakers */}
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Substation Headroom ({result.substationSummary.evidenceTier.replace(/_/g, ' ')})
                </h4>
                <span className="text-xs font-mono text-fg-primary">
                  {result.substationSummary.primarySubstationName ?? 'Unmapped'}
                </span>
              </div>
              <dl className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                <div>
                  <dt className="text-fg-secondary">Voltage</dt>
                  <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                    {result.substationSummary.voltageLabel ?? 'Not recorded'}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-secondary">Installed</dt>
                  <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                    {fmtMva(result.substationSummary.installedMva)}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-secondary">Firm MVA</dt>
                  <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                    {fmtMva(result.substationSummary.firmMva)}
                  </dd>
                </div>
                <div>
                  <dt className="text-fg-secondary">Spare Breakers</dt>
                  <dd className="font-mono tabular-nums font-semibold text-fg-primary">
                    {fmtCount(result.substationSummary.spareBreakers)}
                  </dd>
                </div>
              </dl>
              {result.notices.unmappedSupplyNoteApplied && (
                <p
                  data-testid="grid-unmapped-supply-note"
                  className="rounded-md border border-state-warning/40 bg-state-warning/10 px-2.5 py-2 text-xs text-fg-primary"
                >
                  {result.notices.gridSupplyNote}
                </p>
              )}
            </div>

            {/* Statutory DMS 2015 & Item 130 */}
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  DMS 2015 Land-Use Consent
                </h4>
                <span className="text-xs font-mono font-semibold text-fg-primary">
                  {result.statutory.regulatoryStatus.replace(/_/g, ' ')}
                </span>
              </div>
              <p className="text-xs text-fg-primary">
                <span className="font-semibold">{result.statutory.statutoryUseName}</span> ({result.statutory.zoneCode} — {result.statutory.zoneName}): {result.statutory.explanation}
              </p>
              {result.statutory.dmsItem130.applicable && (
                <div className="pt-2 border-t border-border-default space-y-1">
                  <p className="text-[11px] font-semibold text-fg-primary">
                    {result.statutory.dmsItem130.bylawReference}
                  </p>
                  <ul className="list-disc pl-4 space-y-1 text-[11px] text-fg-secondary">
                    {result.statutory.dmsItem130.flags.map((flag, idx) => (
                      <li key={idx}>{flag}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            {/* Spatial Buffer Checks */}
            <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-2">
              <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                Spatial Buffer Checks (CoCT ODP)
              </h4>
              <ul className="space-y-1.5 text-xs">
                {result.buffers.map((buf) => (
                  <li
                    key={buf.layerKey}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border-default bg-elevated px-2.5 py-2"
                  >
                    <div className="min-w-0">
                      <p className="font-semibold text-fg-primary">
                        {buf.label} ({buf.radiusMeters}m)
                      </p>
                      <p className="text-[11px] text-fg-secondary">{buf.note}</p>
                    </div>
                    <span className="font-mono text-[11px] font-semibold text-fg-primary shrink-0">
                      {buf.status}
                      {buf.nearestDistanceM !== null ? ` · ${buf.nearestDistanceM}m` : ''}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Optional AI Siting Brief */}
            <div className="space-y-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={aiBriefLoading}
                onClick={() => {
                  void handleGenerateBrief(result);
                }}
                data-testid="generate-siting-brief-btn"
                className="w-full min-h-[44px] flex items-center justify-center gap-2 text-xs font-semibold"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{aiBriefLoading ? 'Generating AI Siting Brief…' : 'Generate AI Siting Brief'}</span>
              </Button>
              {aiBriefError && (
                <p role="alert" className="text-xs text-state-error">
                  {aiBriefError}
                </p>
              )}
              {aiBrief && (
                <div
                  data-testid="ai-siting-brief-output"
                  className="rounded-lg border border-primary-500/30 bg-muted p-3 text-xs text-fg-primary whitespace-pre-wrap"
                >
                  {aiBrief}
                </div>
              )}
            </div>

            {/* B2B Conversion Hooks: Site Siting Qualification Pack, Enterprise Seats & API Access */}
            <div
              data-testid="siting-panel-conversion-bar"
              className="rounded-lg border border-border-default bg-muted p-3.5 space-y-2.5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4 className="text-xs font-bold uppercase tracking-wider text-fg-secondary">
                  Export Pack, Enterprise Seats &amp; API
                </h4>
                <span className="text-[11px] font-mono text-fg-secondary">
                  {qualificationTier.shortLabel} · Enterprise R{enterprisePlan.monthlyPriceZar.toLocaleString('en-ZA')}/mo
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="primary"
                  onClick={() => setQualificationModalOpen(true)}
                  data-testid="siting-order-qualification-pack"
                  className="min-h-[44px] text-xs font-semibold cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                  Order {qualificationTier.title} ({qualificationTier.shortLabel})
                </Button>
                {renderNavLink(
                  '/app/settings?tab=billing',
                  <>
                    <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Enterprise Seats ({enterprisePlan.maxUsers} seats)</span>
                  </>,
                  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-elevated hover:bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
                  'siting-enterprise-upgrade-link',
                )}
                {renderNavLink(
                  '/developers',
                  <>
                    <Key className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>cw_live_* API Access</span>
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </>,
                  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated hover:bg-canvas px-3 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
                  'siting-developers-api-link',
                )}
              </div>
            </div>

            {qualificationModalOpen && (
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={qualificationModalOpen}
                  onClose={() => setQualificationModalOpen(false)}
                  user={authUser}
                  erfNumber={parcelLabels.erfNumber || 'Selected Parcel'}
                  suburb={parcelLabels.suburb}
                  sg26={identity.sg26 ?? undefined}
                  initialProfile="SITE_SITING_QUALIFICATION"
                  metadata={{ sitingVertical: profile }}
                />
              </Suspense>
            )}

            {/* Mandatory Fail-Closed Statutory & Grid Disclaimers */}
            <div className="border-t border-border-default pt-3 space-y-1.5 text-[11px] text-fg-secondary">
              <p className="flex items-start gap-2" data-testid="grid-statutory-notice">
                <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{result.notices.gridCapacityNotice}</span>
              </p>
              <p data-testid="dms-statutory-disclaimer">{result.notices.statutoryDisclaimer}</p>
            </div>
          </div>
        );
      })()}
    </section>
  );
};
