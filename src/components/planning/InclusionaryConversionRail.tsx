/**
 * ============================================================
 * FILE: src/components/planning/InclusionaryConversionRail.tsx
 * PURPOSE:
 *   Eddy-style commercial conversion rail shared by
 *   InclusionaryIncentiveCalculator (in ParcelDetailPage's inclusionary tab)
 *   and the public InclusionaryScreenerPage (/inclusionary-housing).
 *
 * RESPONSIBILITIES:
 *   - Render the primary Tier 2 Feasibility Dossier CTA reading authoritative
 *     pricing and copy from DOSSIER_TIERS.TIER_2_FEASIBILITY
 *   - Lazy-load CommercialSnapshotCheckoutModal pre-selected to
 *     TIER_2_FEASIBILITY, forwarding active erfNumber, suburb, user, and
 *     structured inclusionary scenario metadata
 *   - Render secondary conversion links for prepaid dossier credit packs
 *     (Starter 5-Pack, Sprint 15-Pack, Portfolio 50-Pack) and Team workspace
 *     plans sourced directly from src/services/billing/planCatalog.ts
 *   - Render getPopiaWarrantyNotice() gated by WD_STAT_01_NO_PI_CLEARED
 *
 * ARCHITECTURE ROLE:
 *   Shared commercial handoff rail mounted inside
 *   InclusionaryIncentiveCalculator.tsx (and thereby active on both
 *   /inclusionary-housing and /app/parcel/:parcelId?tab=inclusionary).
 *
 * KEY ELEMENTS:
 *   - InclusionaryCheckoutMetadata
 *   - InclusionaryConversionRail
 *
 * DEPENDENCIES:
 *   - react (lazy, Suspense, useState)
 *   - react-router (Link)
 *   - lucide-react
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS, getPopiaWarrantyNotice)
 *   - @/services/billing/planCatalog (PLAN_CATALOG, listCreditPacks)
 *   - @/utils/formatters (formatZar)
 *
 * DATA FLOW:
 *   Input: Active erfNumber, suburb, and structured inclusionary scenario metadata
 *   Output: Lazy-loaded CommercialSnapshotCheckoutModal handoff and plan/pack links
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for public inclusionary SHRZ screener &
 *     parcel inclusionary tab dossier checkout conversion funnel.
 *   - 2027-01-01: Replaced unverified boolean shrzEligible with structured
 *     statutory provenance fields (shrzVerificationStatus, shrzGazetteNotice,
 *     shrzBoundaryQuality, s13quatLowCostEligible, s13quatScheduleApplied,
 *     zoningEligible, zoningCode) and added a pre-checkout verification summary.
 *
 * AI AGENT NOTES:
 *   - Never hardcode dossier, credit pack, or Team plan prices; always read
 *     from DOSSIER_TIERS and planCatalog.ts.
 *   - Keep CommercialSnapshotCheckoutModal lazy-loaded to protect public bundle size.
 *   - Use semantic theme tokens from src/index.css only (no raw hex, slate/zinc,
 *     or legacy surface-* classes).
 * ============================================================
 */

import React, { lazy, Suspense, useState } from 'react';
import { Link } from 'react-router';
import { ArrowRight, FileCheck2, Layers, ShieldCheck, Users } from 'lucide-react';
import { useOptionalAuth } from '@/contexts/AuthContext';
import {
  DOSSIER_TIERS,
  getPopiaWarrantyNotice,
} from '@/components/commercial/DossierTierComparisonTable';
import { PLAN_CATALOG, listCreditPacks } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import type {
  InclusionaryParkingZone,
  InclusionaryUdzScheduleApplied,
} from '@/services/planning/InclusionaryIncentiveService';
import type { ShrzBoundaryQuality } from '@/data/coctShrzBoundaries';

const CommercialSnapshotCheckoutModal = lazy(() =>
  import('@/components/commercial/CommercialSnapshotCheckoutModal').then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

export type ShrzVerificationStatus =
  | 'gazetted_zone_match'
  | 'outside_gazetted_zones'
  | 'unverified_unavailable';

export interface InclusionaryCheckoutMetadata {
  sourceRoute: string;
  zoningCode: string | null;
  zoningEligible: boolean;
  shrzZoneId: string | null;
  shrzVerificationStatus: ShrzVerificationStatus;
  shrzGazetteNotice: string | null;
  shrzBoundaryQuality: ShrzBoundaryQuality | null;
  s13quatLowCostEligible: boolean;
  s13quatScheduleApplied: InclusionaryUdzScheduleApplied;
  setAsideSharePct: number;
  bonusFloorFactorPct: number;
  parkingZone: InclusionaryParkingZone;
}

export interface InclusionaryConversionRailProps {
  erfNumber: string;
  suburb: string;
  metadata: InclusionaryCheckoutMetadata;
}

const COMPACT_ZAR_OPTIONS = { spaceAfterSymbol: false } as const;

export const InclusionaryConversionRail: React.FC<InclusionaryConversionRailProps> = ({
  erfNumber,
  suburb,
  metadata,
}) => {
  const auth = useOptionalAuth();
  const user = auth?.user ?? null;
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);

  const tier2Spec = DOSSIER_TIERS.TIER_2_FEASIBILITY;
  const creditPacks = listCreditPacks();
  const teamPlan = PLAN_CATALOG.team;
  const popiaNotice = getPopiaWarrantyNotice();

  const checkoutMetadata: Record<string, unknown> = {
    sourceRoute: metadata.sourceRoute,
    zoningCode: metadata.zoningCode,
    zoningEligible: metadata.zoningEligible,
    shrzZoneId: metadata.shrzZoneId,
    shrzVerificationStatus: metadata.shrzVerificationStatus,
    shrzGazetteNotice: metadata.shrzGazetteNotice,
    shrzBoundaryQuality: metadata.shrzBoundaryQuality,
    s13quatLowCostEligible: metadata.s13quatLowCostEligible,
    s13quatScheduleApplied: metadata.s13quatScheduleApplied,
    setAsideSharePct: metadata.setAsideSharePct,
    bonusFloorFactorPct: metadata.bonusFloorFactorPct,
    parkingZone: metadata.parkingZone,
  };

  const shrzStatusLabel =
    metadata.shrzVerificationStatus === 'gazetted_zone_match'
      ? `Gazetted SHRZ Match (${metadata.shrzGazetteNotice ?? 'National Government Gazette'})`
      : metadata.shrzVerificationStatus === 'outside_gazetted_zones'
        ? 'Outside Gazetted Cape Town SHRZ Precincts'
        : 'Unverified (Missing or Ineligible Parcel Data)';

  const s13quatStatusLabel =
    metadata.s13quatScheduleApplied === 'low_cost_residential'
      ? 'Section 13quat(3A)(a) 7-Year Low-Cost Schedule'
      : metadata.s13quatScheduleApplied === 'new_erection'
        ? 'Section 13quat(3)(a) 11-Year New-Erection Schedule'
        : 'R 0 — No Section 13quat Schedule Applied';

  return (
    <>
      <section
        aria-labelledby="inclusionary-conversion-rail-heading"
        className="rounded-2xl border border-primary-500/40 bg-elevated p-5 sm:p-6 space-y-5"
      >
        {/* Primary CTA: Sealed Tier 2 Feasibility Dossier */}
        <div className="space-y-2">
          <p className="text-xs font-mono uppercase tracking-wider text-primary-600 dark:text-primary-400">
            Self-Serve Parcel Verification · {tier2Spec.shortLabel}
          </p>
          <h3
            id="inclusionary-conversion-rail-heading"
            className="text-lg font-bold text-fg-primary flex items-center gap-2"
          >
            <FileCheck2
              className="w-5 h-5 text-primary-600 dark:text-primary-400 shrink-0"
              aria-hidden="true"
            />
            {tier2Spec.title}
          </h3>
          <p className="text-sm text-fg-secondary leading-relaxed">{tier2Spec.summary}</p>
          <p className="text-xs text-fg-secondary">
            Statutory basis: {tier2Spec.statutoryBasis}. Prefills your active erf
            {erfNumber ? ` (Erf ${erfNumber}${suburb ? `, ${suburb}` : ''})` : ''} and verified
            inclusionary statutory provenance metadata into a sealed feasibility report.
          </p>
        </div>

        {/* Pre-Checkout Statutory Verification Summary */}
        <div
          data-testid="inclusionary-precheckout-summary"
          className="rounded-xl border border-border-default bg-canvas p-3.5 space-y-2 text-xs"
        >
          <p className="font-semibold uppercase tracking-wider text-fg-secondary">
            Pre-Checkout Statutory Verification Summary
          </p>
          <dl className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <div className="space-y-0.5 min-w-0">
              <dt className="text-fg-secondary">DMS 2015 Zoning Gate</dt>
              <dd className="font-semibold text-fg-primary break-words">
                {metadata.zoningEligible
                  ? `Eligible (${metadata.zoningCode ?? 'Multi-Unit'})`
                  : `Ineligible${metadata.zoningCode ? ` (${metadata.zoningCode})` : ''}`}
              </dd>
            </div>
            <div className="space-y-0.5 min-w-0">
              <dt className="text-fg-secondary">SHRZ Provenance</dt>
              <dd className="font-semibold text-fg-primary break-words">{shrzStatusLabel}</dd>
            </div>
            <div className="space-y-0.5 min-w-0">
              <dt className="text-fg-secondary">Section 13quat Tax Status</dt>
              <dd className="font-semibold text-fg-primary break-words">{s13quatStatusLabel}</dd>
            </div>
          </dl>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => setIsCheckoutOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-5 py-3 text-sm font-bold text-fg-on-primary shadow-sm transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Order {tier2Spec.shortLabel} Feasibility Dossier
            <ArrowRight className="w-4 h-4 shrink-0" aria-hidden="true" />
          </button>

          <Link
            to="/register-tenant?plan=team"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-border-control bg-canvas px-4 py-2.5 text-xs font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            Start {teamPlan.name} Workspace ({formatZar(teamPlan.monthlyPriceZar, COMPACT_ZAR_OPTIONS)}/month or{' '}
            {formatZar(teamPlan.annualPriceZar, COMPACT_ZAR_OPTIONS)}/year)
          </Link>
        </div>

        {/* Secondary CTA Rail: Prepaid Credit Packs & Team Plan */}
        <div className="border-t border-border-default pt-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-semibold uppercase tracking-wider text-fg-secondary flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-primary-600 dark:text-primary-400" aria-hidden="true" />
              Screening a Multi-Parcel Shortlist? Prepaid Dossier Credit Packs
            </p>
            <Link
              to="/#pricing"
              className="inline-flex min-h-[44px] items-center text-xs font-semibold text-primary-600 dark:text-primary-400 hover:underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Compare All Plans &amp; Packs
            </Link>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {creditPacks.map((pack) => (
              <Link
                key={pack.id}
                to={`/register-tenant?intent=credit_pack&pack=${encodeURIComponent(pack.id)}`}
                className="group rounded-xl border border-border-default bg-canvas p-3.5 space-y-1 hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-fg-primary group-hover:text-primary-600 dark:group-hover:text-primary-400">
                    {pack.name}
                  </span>
                  <span className="text-xs font-mono font-bold text-primary-600 dark:text-primary-400">
                    {formatZar(pack.priceZar, COMPACT_ZAR_OPTIONS)}
                  </span>
                </div>
                <p className="text-xs text-fg-secondary">
                  {pack.credits} credits ({formatZar(pack.pricePerCreditZar, COMPACT_ZAR_OPTIONS)} / dossier)
                </p>
              </Link>
            ))}
          </div>
        </div>

        {/* POPIA Warranty Boundary Notice */}
        <div className="rounded-lg border border-border-default bg-muted p-3 text-xs text-fg-secondary flex items-start gap-2">
          <ShieldCheck
            className="w-4 h-4 text-primary-600 dark:text-primary-400 shrink-0 mt-0.5"
            aria-hidden="true"
          />
          <p>{popiaNotice}</p>
        </div>
      </section>

      {isCheckoutOpen && (
        <Suspense fallback={null}>
          <CommercialSnapshotCheckoutModal
            isOpen={isCheckoutOpen}
            onClose={() => setIsCheckoutOpen(false)}
            erfNumber={erfNumber}
            suburb={suburb}
            user={user}
            initialProfile="TIER_2_FEASIBILITY"
            metadata={checkoutMetadata}
          />
        </Suspense>
      )}
    </>
  );
};

export default InclusionaryConversionRail;
