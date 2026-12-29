/**
 * ============================================================
 * FILE: src/components/partners/PartnerPlanComparisonBand.tsx
 * PURPOSE:
 *   Client-billable value and plan comparison band rendered on /partners
 *   and /partners/* pages. Sources all subscription prices, seat caps,
 *   and export quotas exclusively from listPublicPlans() in planCatalog.ts
 *   and guest one-off prices from DOSSIER_TIERS in DossierTierComparisonTable.tsx.
 *
 * RESPONSIBILITIES:
 *   - Compare Team and Enterprise workspace unit economics (effective ZAR
 *     per export) against one-off guest Tier 1 and Tier 2 dossier pricing
 *   - Frame unit economics as a client-billable workflow multiplier without
 *     hardcoded prices or invented ROI guarantees
 *   - Route workspace CTAs cleanly to /app/settings?tab=billing for billing
 *     admins or /sign-up for guests, plus /pilot with vertical pre-fill
 *
 * ARCHITECTURE ROLE:
 *   Shared commercial comparison band for public B2B partner pages.
 *
 * KEY ELEMENTS:
 *   - formatZarCurrency, formatCostPerExport
 *   - PartnerPlanComparisonBand (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react (ArrowRight, Check, Building2)
 *   - @/services/billing/planCatalog (listPublicPlans)
 *   - @/components/commercial/DossierTierComparisonTable (DOSSIER_TIERS)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *   - @/lib/roles (canManageBilling)
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial canonical plan comparison band for partner pages.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Building2, Check } from 'lucide-react';
import { listPublicPlans } from '@/services/billing/planCatalog';
import { DOSSIER_TIERS } from '@/components/commercial/DossierTierComparisonTable';
import { useOptionalAuth } from '@/contexts/AuthContext';
import { canManageBilling } from '@/lib/roles';

export function formatZarWhole(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `R${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

export function formatZarPerExport(monthlyPriceZar: number, exportQuota: number): string {
  if (!Number.isFinite(monthlyPriceZar) || !Number.isFinite(exportQuota) || exportQuota <= 0) {
    return 'R0.00';
  }
  return `R${(monthlyPriceZar / exportQuota).toFixed(2)}`;
}

export interface PartnerPlanComparisonBandProps {
  verticalSlug?: string;
  pilotHref: string;
  pilotCtaLabel?: string;
}

export const PartnerPlanComparisonBand: React.FC<PartnerPlanComparisonBandProps> = ({
  pilotHref,
  pilotCtaLabel = 'Request a partner pilot',
}) => {
  const authContext = useOptionalAuth();
  const isAuthenticated = Boolean(authContext?.user);
  const isBillingAdmin =
    isAuthenticated &&
    canManageBilling(authContext?.role ?? null) &&
    typeof authContext?.hasPermission === 'function' &&
    authContext.hasPermission('manage_billing');

  const plans = listPublicPlans();
  const teamPlan = plans.find((plan) => plan.id === 'team');
  const enterprisePlan = plans.find((plan) => plan.id === 'enterprise');
  const b2bPlans = [teamPlan, enterprisePlan].filter(
    (plan): plan is NonNullable<typeof plan> => Boolean(plan)
  );

  const tier1 = DOSSIER_TIERS.TIER_1_FACTUAL;
  const tier2 = DOSSIER_TIERS.TIER_2_FEASIBILITY;

  const workspaceCtaTo = isBillingAdmin ? '/app/settings?tab=billing' : '/sign-up';
  const workspaceCtaLabel = isBillingAdmin
    ? 'Manage plan in Billing'
    : 'Create workspace & activate PayFast';

  return (
    <section
      aria-labelledby="partner-plan-comparison-heading"
      className="space-y-6 rounded-3xl border border-surface-800 bg-surface-900/70 p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="max-w-3xl space-y-2">
          <p className="inline-flex items-center gap-1.5 font-mono text-xs font-bold uppercase tracking-wider text-primary-300">
            <Building2 className="h-3.5 w-3.5" aria-hidden="true" />
            Client-Billable Unit Economics
          </p>
          <h2
            id="partner-plan-comparison-heading"
            className="font-display text-2xl font-bold text-surface-50 sm:text-3xl"
          >
            Scale from one-off dossiers to a multi-seat firm workspace
          </h2>
          <p className="text-sm leading-relaxed text-surface-300">
            Buy single parcels on demand as a guest ({formatZarWhole(tier1.priceZar)} for{' '}
            {tier1.shortLabel} or {formatZarWhole(tier2.priceZar)} for {tier2.shortLabel}), or move
            your firm onto a monthly ZAR workspace subscription to lower effective per-export cost
            across client-billable mandates. All subscription prices include 15% SA VAT.
          </p>
        </div>
        <Link
          to={pilotHref}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-surface-700 bg-canvas px-4 py-2.5 text-xs font-bold text-surface-100 transition-colors hover:border-primary-500/60 hover:text-surface-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          {pilotCtaLabel}
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
        </Link>
      </div>

      {/* One-off guest reference bar */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {[tier1, tier2].map((tier) => (
          <div
            key={tier.id}
            className="flex items-center justify-between gap-4 rounded-2xl border border-surface-800 bg-canvas/80 p-4"
          >
            <div className="min-w-0">
              <p className="text-xs font-bold text-surface-100">{tier.title}</p>
              <p className="mt-0.5 text-xs text-surface-300">{tier.statutoryBasis}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-mono text-lg font-extrabold text-primary-300">
                {formatZarWhole(tier.priceZar)}
              </p>
              <p className="font-mono text-[10px] uppercase text-surface-400">One-off guest</p>
            </div>
          </div>
        ))}
      </div>

      {/* Canonical Team & Enterprise Plan Cards */}
      <div
        className="grid grid-cols-1 gap-6 lg:grid-cols-2"
        data-testid="partner-b2b-plan-grid"
      >
        {b2bPlans.map((plan) => {
          const effectivePerExport = formatZarPerExport(plan.monthlyPriceZar, plan.exportQuota);
          const isEnterprise = plan.id === 'enterprise';

          return (
            <div
              key={plan.id}
              data-testid={`partner-plan-${plan.id}`}
              className={`flex flex-col justify-between rounded-2xl border p-6 ${
                isEnterprise
                  ? 'border-primary-500/60 bg-canvas shadow-xl shadow-primary-500/10'
                  : 'border-surface-800 bg-canvas/90'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="font-display text-xl font-bold text-surface-50">{plan.name}</h3>
                  <span
                    className={`rounded-full border px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase ${
                      isEnterprise
                        ? 'border-primary-500/50 bg-primary-500/15 text-primary-300'
                        : 'border-surface-700 bg-surface-900 text-surface-200'
                    }`}
                  >
                    {isEnterprise ? 'Includes White-Label' : 'Multi-Seat Firm'}
                  </span>
                </div>

                <div className="mt-3 flex items-baseline gap-1.5">
                  <span className="font-display text-3xl font-extrabold text-surface-50">
                    {formatZarWhole(plan.monthlyPriceZar)}
                  </span>
                  <span className="font-mono text-xs text-surface-300">/mo · incl. 15% VAT</span>
                </div>

                <p className="mt-2 text-xs leading-relaxed text-surface-300">{plan.tagline}</p>

                {/* Unit Economics Strip */}
                <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-surface-800 bg-surface-900/70 p-3">
                  <div>
                    <p className="font-mono text-[10px] uppercase text-surface-400">Seats</p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-surface-100">
                      Up to {plan.maxUsers}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase text-surface-400">Exports / mo</p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-surface-100">
                      {plan.exportQuota.toLocaleString('en-US')}
                    </p>
                  </div>
                  <div>
                    <p className="font-mono text-[10px] uppercase text-surface-400">At full quota</p>
                    <p className="mt-0.5 font-mono text-sm font-bold text-primary-300">
                      {effectivePerExport} / export
                    </p>
                  </div>
                </div>

                <ul className="mt-5 space-y-2.5">
                  {plan.features.map((feature) => (
                    <li
                      key={feature}
                      className="flex items-start gap-2 text-xs text-surface-200"
                    >
                      <Check
                        className="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
                        aria-hidden="true"
                      />
                      <span>{feature}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-6 flex flex-wrap gap-3 border-t border-surface-800 pt-5">
                <Link
                  to={workspaceCtaTo}
                  className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    isEnterprise
                      ? 'bg-primary-600 text-surface-50 hover:bg-primary-500'
                      : 'border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-surface-50'
                  }`}
                >
                  {workspaceCtaLabel}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      <p className="text-xs leading-relaxed text-surface-300">
        Effective per-export figures are calculated directly from the published monthly subscription
        price divided by the monthly export quota at full utilisation. Actual client billing and
        disbursement recovery depend on your firm&apos;s own mandate terms.
      </p>
    </section>
  );
};
