/**
 * ============================================================
 * FILE: src/components/map/corridor/CorridorB2BUpgradeCard.tsx
 * PURPOSE:
 *   Shared B2B workspace and prepaid credit-pack upgrade card for corridor
 *   wayleave screening workflows. Displays Team, Enterprise, and prepaid
 *   credit packs (pack_5, pack_15, pack_50) read directly from
 *   src/services/billing/planCatalog.ts and links to /pilot (with prefilled
 *   corridor context) and /pricing.
 *
 * RESPONSIBILITIES:
 *   - Read Team, Enterprise, and credit-pack names, seat limits, credits, and
 *     ZAR prices exclusively from PLAN_CATALOG and CREDIT_PACK_CATALOG
 *   - Format all ZAR amounts via formatZar() with zero hardcoded ZAR figures
 *   - Render prefilled /pilot CTAs and /pricing links in both compact (in-map
 *     CorridorWayleavePanel) and full (/wayleave-screener) variants
 *
 * ARCHITECTURE ROLE:
 *   Shared B2B funnel component mounted inside CorridorWayleavePanel (/app/map)
 *   and WayleaveScreenerPage (/wayleave-screener).
 *
 * KEY ELEMENTS:
 *   - CorridorB2BUpgradeCard
 *   - CorridorB2BUpgradeCardProps
 *
 * DEPENDENCIES:
 *   - react, react-router (Link), lucide-react
 *   - @/services/billing/planCatalog (PLAN_CATALOG, listCreditPacks)
 *   - @/utils/formatters (formatZar)
 *   - @/utils/wayleaveScreenerHelpers (buildCorridorPilotUrl)
 *   - @/lib/utils (cn)
 *
 * DATA FLOW:
 *   Input: source identifier, optional corridor context, display variant
 *   Output: Navigation links to /pilot?... and /pricing
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Created shared B2B upgrade card for corridor wayleave workflows.
 *
 * AI AGENT NOTES:
 *   - Never hardcode ZAR prices; always derive from PLAN_CATALOG / listCreditPacks().
 *   - Use semantic theme tokens exclusively (no raw hex, white/black, or surface-950).
 * ============================================================
 */

import React from 'react';
import { Link } from 'react-router';
import { ArrowRight, Building2, Layers, Sparkles } from 'lucide-react';
import { PLAN_CATALOG, listCreditPacks } from '@/services/billing/planCatalog';
import { formatZar } from '@/utils/formatters';
import { buildCorridorPilotUrl } from '@/utils/wayleaveScreenerHelpers';
import { cn } from '@/lib/utils';

export interface CorridorB2BUpgradeCardProps {
  /** Sanitized attribution source passed to /pilot query params. */
  source: string;
  /** Optional corridor name for /pilot prefill. */
  corridorName?: string | null;
  /** Optional trench length in meters for /pilot prefill. */
  trenchLengthMeters?: number | null;
  /** Optional conflict layer count for /pilot prefill. */
  conflictCount?: number | null;
  /** Compact fits the 23rem /app/map panel; full fits the /wayleave-screener page. */
  variant?: 'compact' | 'full';
  className?: string;
}

const ZAR_COMPACT_OPTIONS = { spaceAfterSymbol: false } as const;

export const CorridorB2BUpgradeCard: React.FC<CorridorB2BUpgradeCardProps> = ({
  source,
  corridorName,
  trenchLengthMeters,
  conflictCount,
  variant = 'full',
  className,
}) => {
  const teamPlan = PLAN_CATALOG.team;
  const enterprisePlan = PLAN_CATALOG.enterprise;
  const creditPacks = listCreditPacks();

  const teamPilotHref = buildCorridorPilotUrl({
    source,
    intent: 'team_workspace',
    corridorName,
    trenchLengthMeters,
    conflictCount,
  });

  const compact = variant === 'compact';

  return (
    <div
      data-testid="corridor-b2b-upgrade-card"
      className={cn(
        'rounded-xl border border-primary-500/30 bg-canvas text-fg-primary',
        compact ? 'p-3 space-y-2.5' : 'rounded-2xl p-5 sm:p-6 space-y-5',
        className,
      )}
    >
      <div className="flex items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary-600 dark:text-primary-400">
            <Building2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>B2B Fibre &amp; Civil Plans</span>
          </div>
          <h3
            className={cn(
              'font-bold text-fg-primary tracking-tight',
              compact ? 'text-xs' : 'text-lg',
            )}
          >
            Scale multi-corridor wayleave screening for your engineering team
          </h3>
          <p className={cn('text-fg-secondary leading-relaxed', compact ? 'text-[11px]' : 'text-sm')}>
            Onboard a collaborative workspace or use prepaid dossier credit packs for shortlisted
            erven along your trench corridor.
          </p>
        </div>
      </div>

      {/* Team & Enterprise Workspace Tiers */}
      <div className={cn('grid gap-2', compact ? 'grid-cols-1' : 'sm:grid-cols-2 gap-3')}>
        {[teamPlan, enterprisePlan].map((plan) => (
          <div
            key={plan.id}
            className={cn(
              'rounded-xl border bg-elevated flex flex-col justify-between gap-2',
              plan.popular ? 'border-primary-500/50' : 'border-border-default',
              compact ? 'p-2.5' : 'p-4',
            )}
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span className={cn('font-bold text-fg-primary', compact ? 'text-xs' : 'text-sm')}>
                  {plan.name}
                </span>
                <span className="font-mono text-xs font-bold tabular-nums text-primary-600 dark:text-primary-400">
                  {formatZar(plan.monthlyPriceZar, ZAR_COMPACT_OPTIONS)}/mo
                </span>
              </div>
              <p className="text-[11px] text-fg-secondary">
                Up to {plan.maxUsers} seats · {plan.exportQuota.toLocaleString()} monthly exports
              </p>
              {!compact && <p className="text-xs text-fg-secondary pt-1">{plan.tagline}</p>}
            </div>
          </div>
        ))}
      </div>

      {/* Prepaid Credit Packs (pack_5, pack_15, pack_50) */}
      <div className="space-y-1.5">
        <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-fg-secondary">
          <Layers className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Prepaid Dossier Credit Packs</span>
        </div>
        <div className={cn('grid gap-1.5', compact ? 'grid-cols-1' : 'sm:grid-cols-3 gap-2.5')}>
          {creditPacks.map((pack) => (
            <div
              key={pack.id}
              data-pack-id={pack.id}
              className={cn(
                'rounded-lg border border-border-default bg-elevated',
                compact
                  ? 'flex items-center justify-between gap-2 px-2.5 py-1.5 text-[11px]'
                  : 'p-3 space-y-1',
              )}
            >
              <div className="min-w-0">
                <div className="font-semibold text-fg-primary truncate">{pack.name}</div>
                <div className="text-[11px] text-fg-secondary">
                  {pack.credits} credits ({formatZar(pack.pricePerCreditZar, ZAR_COMPACT_OPTIONS)}/ea)
                </div>
              </div>
              <div className="font-mono text-xs font-bold tabular-nums text-fg-primary shrink-0">
                {formatZar(pack.priceZar, ZAR_COMPACT_OPTIONS)}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Action CTAs */}
      <div className={cn('flex flex-wrap gap-2', compact ? 'flex-col' : 'items-center pt-1')}>
        <Link
          to={teamPilotHref}
          className={cn(
            'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary-fill px-3.5 py-2 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            compact ? 'w-full' : 'sm:w-auto',
          )}
        >
          <Sparkles className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span>Request Team / Enterprise Scope</span>
          <ArrowRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        </Link>
        <Link
          to="/pricing"
          className={cn(
            'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-border-control bg-elevated px-3.5 py-2 text-xs font-semibold text-fg-primary hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring',
            compact ? 'w-full' : 'sm:w-auto',
          )}
        >
          <span>Compare Plans &amp; Credit Packs</span>
        </Link>
      </div>
    </div>
  );
};
