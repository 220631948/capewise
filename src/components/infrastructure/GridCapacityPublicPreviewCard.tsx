/**
 * ============================================================
 * FILE: src/components/infrastructure/GridCapacityPublicPreviewCard.tsx
 * PURPOSE:
 *   Pure presentation card for bounded public City of Cape Town electrical
 *   grid capacity previews (GET /api/public/infrastructure/grid-capacity, DATA-032).
 *
 * RESPONSIBILITIES:
 *   - Render ENERGIZABLE, CONSTRAINED, ESKOM_OR_UNMAPPED, and UPSTREAM_UNAVAILABLE
 *     indicative status badges without exposing raw MVA, breaker, or fault telemetry.
 *   - Display primary main substation name, voltage band label, supplyAreaNote
 *     (including Eskom direct-supply caveat), statutoryNotice, and DATA-032 provenance.
 *   - Render locked telemetry upsell cards and conversion CTAs for R450 TIER_2_FEASIBILITY
 *     Feasibility Dossier checkout and Pro/Team workspace signup.
 *
 * ARCHITECTURE ROLE:
 *   Shared presenter consumed by GridCapacityScreenerPage (/grid-capacity) and
 *   GridCapacitySection (guest fallback inside ParcelPlanningTab).
 *
 * KEY ELEMENTS:
 *   - GridCapacityPublicPreviewCard
 *   - GridCapacityPublicPreviewCardProps
 *
 * DEPENDENCIES:
 *   - react, react-router, lucide-react
 *   - @/components/ui/Button, @/lib/utils
 *   - @/types/gridCapacity
 *
 * DATA FLOW:
 *   Input: PublicGridCapacityPreview + optional erf/suburb context & callbacks
 *   Output: Accessible semantic-token card with locked telemetry upsell & CTAs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created for public /grid-capacity screener and guest map preview.
 *
 * AI AGENT NOTES:
 *   - Never display guaranteed-capacity, cleared, or connection-approval badges.
 *   - Always preserve DATA-032 attribution and GRID_CAPACITY_STATUTORY_NOTICE.
 * ============================================================
 */

import React from 'react';
import { Link, useInRouterContext } from 'react-router';
import {
  AlertTriangle,
  ArrowRight,
  FileText,
  Info,
  Lock,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { cn } from '@/lib/utils';
import type { GridEnergizabilityTier, PublicGridCapacityPreview } from '@/types/gridCapacity';

export interface GridCapacityPublicPreviewCardProps {
  preview: PublicGridCapacityPreview;
  erfNumber?: string;
  suburb?: string;
  screenerHref?: string;
  showSignInLink?: boolean;
  onOrderFeasibilityDossier?: () => void;
  className?: string;
}

const LOCKED_TELEMETRY_ITEMS = [
  {
    id: 'mva',
    label: 'Installed & Firm MVA',
    detail: 'Substation installed capacity, firm N-1 rating, and spare headroom bands.',
  },
  {
    id: 'breakers',
    label: 'Spare Breakers & Transformers',
    detail: 'Available feeder breaker bays, transformer count, and assessment year.',
  },
  {
    id: 'faults',
    label: '3-Phase Fault Currents',
    detail: 'Existing and future 3-phase fault levels (kA) for protection & PV design.',
  },
  {
    id: 'pipeline',
    label: 'Competing Development Pipeline',
    detail: 'Live nearby City BDM & LUM submissions competing for local feeder load.',
  },
] as const;

interface TierPresentation {
  badgeText: string;
  badgeClass: string;
  icon: React.ComponentType<{ className?: string }>;
  iconColor: string;
  headline: string;
  description: string;
}

function getTierPresentation(
  tier: GridEnergizabilityTier,
  supplyAreaNote: string,
): TierPresentation {
  switch (tier) {
    case 'ENERGIZABLE':
      return {
        badgeText: 'ENERGIZABLE (Indicative)',
        badgeClass:
          'bg-state-success/15 text-state-success border-state-success/40',
        icon: Zap,
        iconColor: 'text-state-success',
        headline: 'Indicative capacity zone detected',
        description:
          'This location intersects a published City of Cape Town electricity capacity zone with indicative headroom above the 5 MVA screening band. Full substation telemetry and feeder commitment checks require a dossier or workspace account.',
      };
    case 'CONSTRAINED':
      return {
        badgeText: 'CONSTRAINED (Indicative)',
        badgeClass:
          'bg-state-warning/15 text-state-warning border-state-warning/40',
        icon: AlertTriangle,
        iconColor: 'text-state-warning',
        headline: 'Indicative capacity constraint detected',
        description:
          'This location intersects a City of Cape Town capacity zone showing constrained indicative capacity below the 5 MVA screening band. Confirm firm MVA, spare breakers, and competing pipeline applications before committing.',
      };
    case 'ESKOM_OR_UNMAPPED':
      return {
        badgeText: 'ESKOM_OR_UNMAPPED',
        badgeClass: 'bg-muted text-fg-primary border-border-default',
        icon: Info,
        iconColor: 'text-fg-secondary',
        headline: 'Outside published City switching-station footprints',
        description: supplyAreaNote,
      };
    case 'UPSTREAM_UNAVAILABLE':
    default:
      return {
        badgeText: 'UPSTREAM_UNAVAILABLE',
        badgeClass: 'bg-muted text-fg-primary border-border-default',
        icon: Info,
        iconColor: 'text-fg-secondary',
        headline: 'Grid capacity register unavailable',
        description:
          'The City of Cape Town electricity capacity register could not be reached. No substation or feeder capacity was inferred.',
      };
  }
}

export const GridCapacityPublicPreviewCard: React.FC<GridCapacityPublicPreviewCardProps> = ({
  preview,
  erfNumber = '',
  suburb = '',
  screenerHref,
  showSignInLink = false,
  onOrderFeasibilityDossier,
  className = '',
}) => {
  const inRouter = useInRouterContext();
  const tierConfig = getTierPresentation(preview.energizabilityTier, preview.supplyAreaNote);
  const TierIcon = tierConfig.icon;
  const trimmedErf = erfNumber.trim();
  const trimmedSuburb = suburb.trim();

  const renderNavLink = (to: string, label: React.ReactNode, linkClassName: string) =>
    inRouter ? (
      <Link to={to} className={linkClassName}>
        {label}
      </Link>
    ) : (
      <a href={to} className={linkClassName}>
        {label}
      </a>
    );

  return (
    <section
      aria-labelledby="grid-capacity-preview-heading"
      data-testid="grid-capacity-public-preview-card"
      data-energizability-tier={preview.energizabilityTier}
      data-telemetry-locked={String(preview.telemetryLocked)}
      className={cn(
        'rounded-xl border border-border-default bg-elevated p-5 shadow-sm space-y-5',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border-default pb-3">
        <div className="flex items-center gap-2 min-w-0">
          <TierIcon className={cn('h-5 w-5 shrink-0', tierConfig.iconColor)} aria-hidden="true" />
          <h2
            id="grid-capacity-preview-heading"
            className="text-base font-semibold text-fg-primary tracking-tight min-w-0 whitespace-normal break-words"
          >
            Electrical Grid Capacity Preview
          </h2>
        </div>
        <span
          data-testid="grid-capacity-tier-badge"
          className={cn(
            'inline-flex items-center rounded-full border px-3 py-1 text-xs font-semibold tracking-wide',
            tierConfig.badgeClass,
          )}
        >
          {tierConfig.badgeText}
        </span>
      </div>

      <div className="space-y-1.5">
        <p className="text-sm font-semibold text-fg-primary">{tierConfig.headline}</p>
        <p className="text-sm text-fg-secondary leading-relaxed">{tierConfig.description}</p>
      </div>

      {preview.provenance.partialWarning && (
        <p className="rounded-lg border border-state-warning/40 bg-state-warning/10 px-3 py-2 text-xs text-fg-primary">
          {preview.provenance.partialWarning}
        </p>
      )}

      <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
          <dt className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            Serving Main Substation
          </dt>
          <dd
            data-testid="grid-preview-substation"
            className="text-sm font-semibold text-fg-primary min-w-0 whitespace-normal break-words"
          >
            {preview.primaryMainSubstation ?? 'Not mapped in published City footprints'}
          </dd>
        </div>
        <div className="rounded-lg border border-border-default bg-muted p-3.5 space-y-1">
          <dt className="text-xs font-semibold uppercase tracking-wider text-fg-secondary">
            Voltage Band
          </dt>
          <dd
            data-testid="grid-preview-voltage"
            className="text-sm font-mono font-semibold text-fg-primary"
          >
            {preview.voltageBandLabel ?? 'Not recorded'}
          </dd>
        </div>
      </dl>

      {preview.energizabilityTier !== 'ESKOM_OR_UNMAPPED' &&
        preview.energizabilityTier !== 'UPSTREAM_UNAVAILABLE' && (
          <p className="text-xs text-fg-secondary leading-relaxed">{preview.supplyAreaNote}</p>
        )}

      {preview.telemetryLocked && (
        <div
          data-testid="grid-locked-telemetry-upsell"
          className="rounded-xl border border-border-default bg-canvas/60 p-4 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-primary-600 dark:text-primary-400 shrink-0" aria-hidden="true" />
              <h3 className="text-sm font-semibold text-fg-primary">
                Full Engineering Telemetry Locked in Guest Preview
              </h3>
            </div>
            <span className="text-xs font-mono text-fg-secondary">
              R450 Feasibility Dossier · Pro / Team Workspace
            </span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            {LOCKED_TELEMETRY_ITEMS.map((item) => (
              <div
                key={item.id}
                className="rounded-lg border border-border-subtle bg-elevated p-3 space-y-1"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-fg-primary">{item.label}</span>
                  <span className="inline-flex items-center gap-1 rounded bg-muted px-2 py-0.5 text-[11px] font-mono text-fg-secondary">
                    <Lock className="h-3 w-3" aria-hidden="true" /> Locked
                  </span>
                </div>
                <p className="text-xs text-fg-secondary leading-relaxed">{item.detail}</p>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            {onOrderFeasibilityDossier ? (
              <Button
                type="button"
                size="sm"
                variant="default"
                disabled={!trimmedErf}
                onClick={onOrderFeasibilityDossier}
                className="min-h-[44px] px-4 text-xs font-semibold bg-primary-fill hover:bg-primary-fill-hover text-fg-on-primary disabled:opacity-50 cursor-pointer"
              >
                <FileText className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
                Order R450 Feasibility Dossier
                {trimmedErf ? ` (Erf ${trimmedErf})` : ''}
              </Button>
            ) : screenerHref ? (
              renderNavLink(
                screenerHref,
                <>
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  Order R450 Feasibility Dossier
                </>,
                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-primary-fill hover:bg-primary-fill-hover px-4 py-2 text-xs font-semibold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
              )
            ) : null}

            {renderNavLink(
              '/sign-up',
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                Unlock Live Telemetry in Pro / Team
              </>,
              'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-control bg-muted hover:bg-elevated px-4 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
            )}

            {showSignInLink &&
              renderNavLink(
                '/sign-in',
                <>
                  Sign In
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </>,
                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated hover:bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
              )}

            {screenerHref &&
              onOrderFeasibilityDossier &&
              renderNavLink(
                screenerHref,
                <>
                  Open Grid Screener
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </>,
                'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-border-default bg-elevated hover:bg-muted px-3.5 py-2 text-xs font-semibold text-fg-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]',
              )}
          </div>

          {onOrderFeasibilityDossier && !trimmedErf && (
            <p className="text-xs text-fg-secondary">
              Enter a Cape Town Erf number or select an address above to launch R450 Tier 2
              Feasibility Dossier checkout with your parcel prefilled
              {trimmedSuburb ? ` (${trimmedSuburb})` : ''}.
            </p>
          )}
        </div>
      )}

      <div className="border-t border-border-default pt-3 space-y-1.5">
        <p className="flex items-start gap-2 text-xs text-fg-secondary">
          <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>{preview.statutoryNotice}</span>
        </p>
        <p className="text-xs text-fg-secondary">
          Source ({preview.provenance.datasetId}): {preview.provenance.dataset} —{' '}
          {preview.provenance.attribution}. Retrieved {preview.provenance.retrievedAt}.
        </p>
      </div>
    </section>
  );
};
