/**
 * ============================================================
 * FILE: src/components/corridor/CorridorB2bUpsellCard.tsx
 * PURPOSE:
 *   Shared B2B Team & Enterprise workspace upsell card rendered on
 *   /wayleave-screener and inside CorridorWayleavePanel on /app/map.
 *   Displays PLAN_CATALOG.team and PLAN_CATALOG.enterprise pricing
 *   dynamically from src/services/billing/planCatalog.ts and routes
 *   to /pilot with prefilled, sanitized corridor context.
 *
 * RESPONSIBILITIES:
 *   - Read Team and Enterprise monthly ZAR prices, seat limits, and export
 *     quotas directly from PLAN_CATALOG (zero hardcoded ZAR figures)
 *   - Surface prepaid CREDIT_PACK_CATALOG summary for burst rollouts
 *   - Route B2B leads to /pilot with intent=team_workspace, source tag, and
 *     sanitized corridor summary query parameters
 *
 * ARCHITECTURE ROLE:
 *   Shared B2B acquisition panel for fibre network operators, civil
 *   contractors, and infrastructure planning teams.
 *
 * KEY ELEMENTS:
 *   - CorridorB2bUpsellCard (exported React component)
 *   - CorridorB2bUpsellCardProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link)
 *   - lucide-react (ArrowRight, Building2, Layers, Users)
 *   - @/services/billing/planCatalog (PLAN_CATALOG, listCreditPacks)
 *   - @/services/corridor/corridorWayleaveService (CorridorWayleaveScreeningResult)
 *   - @/services/corridor/corridorWayleaveExport (buildWayleavePilotHref, formatZarAmount)
 *
 * DATA FLOW:
 *   Input: optional CorridorWayleaveScreeningResult, suburb, source tag, variant
 *   Output: Links to /pilot with prefilled Team or Enterprise enquiry params
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial implementation for public /wayleave-screener and
 *     CorridorWayleavePanel B2B Team/Enterprise upsell funnel.
 *
 * AI AGENT NOTES:
 *   - Never hardcode ZAR prices; always read from PLAN_CATALOG / CREDIT_PACK_CATALOG.
 *   - Use semantic theme tokens exclusively (bg-canvas, bg-elevated, bg-muted,
 *     text-fg-primary, text-fg-secondary, border-border-default, primary-*).
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Building2, Layers, Users } from 'lucide-react';
import { PLAN_CATALOG, listCreditPacks } from '@/services/billing/planCatalog';
import type { CorridorWayleaveScreeningResult } from '@/services/corridor/corridorWayleaveService';
import {
  buildWayleavePilotHref,
  formatZarAmount,
} from '@/services/corridor/corridorWayleaveExport';

export interface CorridorB2bUpsellCardProps {
  source: string;
  result?: CorridorWayleaveScreeningResult | null;
  suburb?: string | null;
  variant?: 'full' | 'compact';
}

export const CorridorB2bUpsellCard: React.FC<CorridorB2bUpsellCardProps> = ({
  source,
  result = null,
  suburb = null,
  variant = 'full',
}) => {
  const teamPlan = PLAN_CATALOG.team;
  const enterprisePlan = PLAN_CATALOG.enterprise;
  const creditPacks = listCreditPacks();

  const teamPilotHref = buildWayleavePilotHref({
    source,
    planTier: 'team',
    suburb,
    result,
  });
  const enterprisePilotHref = buildWayleavePilotHref({
    source,
    planTier: 'enterprise',
    suburb,
    result,
  });

  if (variant === 'compact') {
    return (
      <div
        data-testid="corridor-b2b-upsell-compact"
        className="rounded-xl border border-border-default bg-canvas p-3 space-y-2.5"
      >
        <div className="flex items-start gap-2">
          <Users className="h-4 w-4 shrink-0 text-primary-500 mt-0.5" aria-hidden="true" />
          <div className="min-w-0">
            <p className="text-xs font-semibold text-fg-primary">
              Multi-seat FNO &amp; Civil Workspaces
            </p>
            <p className="text-[11px] text-fg-secondary leading-snug">
              {teamPlan.name} ({formatZarAmount(teamPlan.monthlyPriceZar)}/mo · {teamPlan.maxUsers}{' '}
              seats) or {enterprisePlan.name} ({formatZarAmount(enterprisePlan.monthlyPriceZar)}/mo
              · {enterprisePlan.maxUsers} seats) for regional rollouts.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <Link
            to={teamPilotHref}
            data-testid="corridor-b2b-team-cta"
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-border-control bg-elevated px-2.5 py-1.5 text-[11px] font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring text-center"
          >
            <span>Request {teamPlan.name}</span>
            <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </Link>
          <Link
            to={enterprisePilotHref}
            data-testid="corridor-b2b-enterprise-cta"
            className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-primary-500/40 bg-primary-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-primary-600 dark:text-primary-400 hover:bg-primary-500/20 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring text-center"
          >
            <span>Request {enterprisePlan.name}</span>
            <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="wayleave-b2b-upsell-heading"
      data-testid="corridor-b2b-upsell-full"
      className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
    >
      <div className="space-y-1.5">
        <p className="text-xs font-mono uppercase tracking-wider text-primary-500">
          B2B Fibre Operators &amp; Civil Engineering Teams
        </p>
        <h2
          id="wayleave-b2b-upsell-heading"
          className="text-lg sm:text-xl font-bold text-fg-primary flex items-center gap-2"
        >
          <Building2 className="h-5 w-5 text-primary-500 shrink-0" aria-hidden="true" />
          <span>Scale recurring corridor screening with Team or Enterprise</span>
        </h2>
        <p className="text-sm text-fg-secondary leading-relaxed">
          Equip planning leads, wayleave coordinators, and tender estimators with shared multi-seat
          workspaces, pooled dossier quotas, and prepaid credit packs. Submit your corridor scope
          in one step.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Team Plan */}
        <div className="rounded-xl border border-border-default bg-canvas p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-base font-bold text-fg-primary">{teamPlan.name}</h3>
              <p className="font-mono text-base font-bold text-primary-600 dark:text-primary-400">
                {formatZarAmount(teamPlan.monthlyPriceZar)}
                <span className="text-xs font-normal text-fg-secondary">/mo</span>
              </p>
            </div>
            <p className="text-xs text-fg-secondary leading-relaxed">{teamPlan.tagline}</p>
            <ul className="space-y-1 text-xs text-fg-primary pt-1">
              <li>Up to {teamPlan.maxUsers} workspace seats</li>
              <li>{teamPlan.exportQuota.toLocaleString('en-ZA')} monthly analytical &amp; dossier exports</li>
              <li>Shared role permissions &amp; audit trail</li>
            </ul>
          </div>
          <Link
            to={teamPilotHref}
            data-testid="wayleave-b2b-team-cta"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated px-4 py-2.5 text-sm font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span>Request {teamPlan.name} Workspace</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>

        {/* Enterprise Plan */}
        <div className="rounded-xl border border-primary-500/40 bg-canvas p-4 flex flex-col justify-between gap-4">
          <div className="space-y-2">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-base font-bold text-fg-primary">{enterprisePlan.name}</h3>
              <p className="font-mono text-base font-bold text-primary-600 dark:text-primary-400">
                {formatZarAmount(enterprisePlan.monthlyPriceZar)}
                <span className="text-xs font-normal text-fg-secondary">/mo</span>
              </p>
            </div>
            <p className="text-xs text-fg-secondary leading-relaxed">{enterprisePlan.tagline}</p>
            <ul className="space-y-1 text-xs text-fg-primary pt-1">
              <li>Up to {enterprisePlan.maxUsers} workspace seats</li>
              <li>
                {enterprisePlan.exportQuota.toLocaleString('en-ZA')} monthly analytical &amp; dossier
                exports
              </li>
              <li>Dedicated onboarding, API access &amp; VAT invoicing</li>
            </ul>
          </div>
          <Link
            to={enterprisePilotHref}
            data-testid="wayleave-b2b-enterprise-cta"
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary-fill hover:bg-primary-fill-hover px-4 py-2.5 text-sm font-bold text-fg-on-primary transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span>Request {enterprisePlan.name} Workspace</span>
            <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
          </Link>
        </div>
      </div>

      {/* Prepaid Credit Packs strip */}
      <div className="rounded-xl border border-border-subtle bg-canvas p-4 space-y-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-fg-primary">
          <Layers className="h-4 w-4 text-primary-500 shrink-0" aria-hidden="true" />
          <span>Prepaid Dossier Credit Packs (No recurring subscription)</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          {creditPacks.map((pack) => (
            <Link
              key={pack.id}
              to={buildWayleavePilotHref({
                source: `${source}_credit_pack`,
                suburb,
                result,
                creditPackName: `${pack.name} (${formatZarAmount(pack.priceZar)})`,
              })}
              className="flex items-center justify-between gap-2 rounded-lg border border-border-control bg-elevated px-3 py-2.5 min-h-[44px] text-xs hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span className="min-w-0 font-semibold text-fg-primary truncate">{pack.name}</span>
              <span className="shrink-0 font-mono font-bold text-primary-600 dark:text-primary-400">
                {formatZarAmount(pack.priceZar)}
              </span>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
};
