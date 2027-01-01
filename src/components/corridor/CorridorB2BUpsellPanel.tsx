/**
 * ============================================================
 * FILE: src/components/corridor/CorridorB2BUpsellPanel.tsx
 * PURPOSE:
 *   Secondary B2B workspace upsell panel displaying PLAN_CATALOG.team and
 *   PLAN_CATALOG.enterprise from src/services/billing/planCatalog.ts and
 *   routing to /pilot with prefilled query parameters. Shared between the
 *   public /wayleave-screener page and /app/map's CorridorWayleavePanel.
 *
 * RESPONSIBILITIES:
 *   - Read Team and Enterprise plan names, ZAR pricing, seat limits, export
 *     quotas, and taglines strictly from PLAN_CATALOG (never hardcode ZAR figures)
 *   - Support full and compact presentation variants using semantic theme tokens
 *   - Route CTAs to /pilot with prefilled intent=team_workspace, plan, source,
 *     and optional corridor query parameters
 *
 * ARCHITECTURE ROLE:
 *   Reusable commercial upsell component consumed by WayleaveScreenerPage and
 *   CorridorWayleavePanel.
 *
 * KEY ELEMENTS:
 *   - CorridorB2BUpsellPanel
 *   - buildCorridorPilotHref
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/services/billing/planCatalog (PLAN_CATALOG)
 *
 * DATA FLOW:
 *   Input: source identifier, optional corridorName, optional compact flag
 *   Output: Links to /pilot?intent=team_workspace&plan=<team|enterprise>&source=...
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Initial creation for /wayleave-screener and CorridorWayleavePanel.
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Building2, CheckCircle2, Users } from 'lucide-react';
import { PLAN_CATALOG } from '@/services/billing/planCatalog';

export interface CorridorB2BUpsellPanelProps {
  source: 'wayleave_screener' | 'map_corridor_panel';
  corridorName?: string | null;
  compact?: boolean;
}

export function buildCorridorPilotHref(
  planId: 'team' | 'enterprise',
  source: 'wayleave_screener' | 'map_corridor_panel',
  corridorName?: string | null,
): string {
  const params = new URLSearchParams({
    intent: 'team_workspace',
    plan: planId,
    source,
  });
  const trimmedCorridor = corridorName?.trim() ?? '';
  if (trimmedCorridor) {
    params.set('corridor', trimmedCorridor.slice(0, 120));
  }
  return `/pilot?${params.toString()}`;
}

function formatZarAmount(amount: number): string {
  return `R${amount.toLocaleString('en-ZA')}`;
}

export const CorridorB2BUpsellPanel: React.FC<CorridorB2BUpsellPanelProps> = ({
  source,
  corridorName,
  compact = false,
}) => {
  const b2bPlans = [PLAN_CATALOG.team, PLAN_CATALOG.enterprise] as const;

  if (compact) {
    return (
      <div
        data-testid="corridor-b2b-upsell-panel"
        className="rounded-xl border border-border-default bg-canvas p-3 space-y-2.5"
      >
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
          <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Multi-Corridor FNO &amp; Civil Teams</span>
        </div>
        <p className="text-[11px] leading-snug text-fg-secondary">
          Running city-wide trench rollouts? Unlock shared workspaces, team seats, and bulk dossier
          quotas.
        </p>
        <div className="space-y-2">
          {b2bPlans.map((plan) => (
            <div
              key={plan.id}
              className="rounded-lg border border-border-subtle bg-elevated p-2.5 flex items-center justify-between gap-2"
            >
              <div className="min-w-0">
                <div className="text-xs font-bold text-fg-primary">
                  {plan.name} · {formatZarAmount(plan.monthlyPriceZar)}/mo
                </div>
                <div className="text-[11px] text-fg-secondary truncate">
                  Up to {plan.maxUsers} seats · {plan.exportQuota.toLocaleString('en-ZA')} exports/mo
                </div>
              </div>
              <Link
                to={buildCorridorPilotHref(plan.id as 'team' | 'enterprise', source, corridorName)}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-lg border border-border-control bg-canvas px-2.5 py-1.5 text-[11px] font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span>Enquire</span>
                <ArrowRight className="h-3 w-3 shrink-0" aria-hidden="true" />
              </Link>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <section
      aria-labelledby="corridor-b2b-upsell-heading"
      data-testid="corridor-b2b-upsell-panel"
      className="rounded-2xl border border-border-default bg-elevated p-5 sm:p-6 space-y-5"
    >
      <div className="space-y-1.5">
        <div className="inline-flex items-center gap-1.5 text-xs font-mono font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
          <Users className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>B2B Fibre Network Operators &amp; Civil Engineering Teams</span>
        </div>
        <h2
          id="corridor-b2b-upsell-heading"
          className="text-lg sm:text-xl font-bold text-fg-primary"
        >
          Scale Corridor Wayleave Screening Across Your Rollout Team
        </h2>
        <p className="text-sm text-fg-secondary leading-relaxed max-w-3xl">
          Upgrade from single-corridor packs to a dedicated CapeWise tenant workspace with shared
          route libraries, monthly export quotas, and role-based audit trails.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {b2bPlans.map((plan) => (
          <div
            key={plan.id}
            className="rounded-xl border border-border-default bg-canvas p-4 sm:p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h3 className="text-base font-bold text-fg-primary">{plan.name} Workspace</h3>
                  <p className="text-xs text-fg-secondary mt-0.5">{plan.tagline}</p>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono text-lg font-bold text-fg-primary">
                    {formatZarAmount(plan.monthlyPriceZar)}
                    <span className="text-xs font-normal text-fg-secondary">/mo</span>
                  </div>
                  <div className="font-mono text-[11px] text-fg-secondary">
                    {formatZarAmount(plan.annualPriceZar)}/yr annual
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap gap-2 text-xs font-mono text-fg-secondary">
                <span className="rounded-md border border-border-subtle bg-elevated px-2 py-0.5">
                  Up to {plan.maxUsers} seats
                </span>
                <span className="rounded-md border border-border-subtle bg-elevated px-2 py-0.5">
                  {plan.exportQuota.toLocaleString('en-ZA')} exports/mo
                </span>
              </div>

              <ul className="space-y-1.5 text-xs text-fg-secondary">
                {plan.features.map((feat) => (
                  <li key={feat} className="flex items-start gap-2">
                    <CheckCircle2
                      className="h-3.5 w-3.5 text-state-success shrink-0 mt-0.5"
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </li>
                ))}
              </ul>
            </div>

            <Link
              to={buildCorridorPilotHref(plan.id as 'team' | 'enterprise', source, corridorName)}
              className="w-full inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-border-control bg-elevated px-4 py-2.5 text-xs sm:text-sm font-semibold text-fg-primary hover:border-primary-500 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span>Request {plan.name} Workspace</span>
              <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
            </Link>
          </div>
        ))}
      </div>
    </section>
  );
};
