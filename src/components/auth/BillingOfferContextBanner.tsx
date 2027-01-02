/**
 * ============================================================
 * FILE: src/components/auth/BillingOfferContextBanner.tsx
 * PURPOSE:
 *   Compact offer summary banner for public auth pages (SignUpPage and
 *   SignInPage) that confirms the subscription plan (with monthly/annual
 *   billing cadence) or prepaid credit pack selected on the pricing page.
 *
 * RESPONSIBILITIES:
 *   - Parse and validate ?plan=, ?cycle=, and ?pack= query params against
 *     the canonical plan and credit-pack catalog (planCatalog.ts)
 *   - Render a compact, WCAG AA dark-card status banner using semantic
 *     design tokens only (no raw hex colors)
 *   - Render nothing when no valid paid plan or credit pack is present
 *
 * ARCHITECTURE ROLE:
 *   Shared presentation + resolution helper mounted inside SignUpPage and
 *   SignInPage to maintain full-funnel billing context across auth switches.
 *
 * KEY ELEMENTS:
 *   - AuthBillingOffer
 *   - resolveAuthBillingOffer
 *   - BillingOfferContextBanner
 *
 * DEPENDENCIES:
 *   - @/utils/returnPath (parseRequestedPaidPlan, parseRequestedBillingCycle, parseRequestedCreditPack)
 *   - @/services/billing/planCatalog (getPlanDefinition, getPlanPriceZar, getCreditPackDefinition)
 *   - @/utils/formatters (formatZar)
 *   - lucide-react (Coins, Sparkles)
 *
 * DATA FLOW:
 *   Input: location.search query string from SignUpPage or SignInPage
 *   Output: Compact selected-offer summary badge or null
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created shared auth billing offer resolver and compact dark-card banner.
 *
 * AI AGENT NOTES:
 *   - Use semantic design tokens only (no raw hex, white/black, slate/zinc, or indigo).
 *   - Never trust arbitrary query text; resolve all labels and ZAR prices strictly
 *     from planCatalog.ts allowlists.
 * ============================================================
 */

import React from 'react';
import { Coins, Sparkles } from 'lucide-react';
import {
  getCreditPackDefinition,
  getPlanDefinition,
  getPlanPriceZar,
  type PaidPlanTier,
} from '@/services/billing/planCatalog';
import type { BillingCycle, CreditPackId } from '@/services/billing/types';
import { formatZar } from '@/utils/formatters';
import {
  parseRequestedBillingCycle,
  parseRequestedCreditPack,
  parseRequestedPaidPlan,
} from '@/utils/returnPath';

const OFFER_ZAR_OPTIONS = {
  spaceAfterSymbol: false,
  maximumFractionDigits: 2,
  omitWholeDecimals: true,
} as const;

export type AuthBillingOffer =
  | {
      kind: 'plan';
      id: PaidPlanTier;
      cycle: BillingCycle;
      eyebrow: string;
      name: string;
      priceLabel: string;
      cadenceLabel: string;
    }
  | {
      kind: 'pack';
      id: CreditPackId;
      credits: number;
      eyebrow: string;
      name: string;
      priceLabel: string;
      cadenceLabel: string;
    };

export function resolveAuthBillingOffer(
  search: string | null | undefined,
): AuthBillingOffer | null {
  const planId = parseRequestedPaidPlan(search);
  if (planId) {
    const plan = getPlanDefinition(planId);
    if (!plan) return null;
    const cycle: BillingCycle = parseRequestedBillingCycle(search) ?? 'monthly';
    const priceZar = getPlanPriceZar(plan.id, cycle);
    const formattedPrice = formatZar(priceZar, OFFER_ZAR_OPTIONS);
    return {
      kind: 'plan',
      id: planId,
      cycle,
      eyebrow: 'Selected plan',
      name: `${plan.name} Plan`,
      priceLabel: cycle === 'annual' ? `${formattedPrice}/yr` : `${formattedPrice}/mo`,
      cadenceLabel: cycle === 'annual' ? 'Billed annually · 25% off' : 'Billed monthly',
    };
  }

  const packId = parseRequestedCreditPack(search);
  if (packId) {
    const pack = getCreditPackDefinition(packId);
    if (!pack) return null;
    const formattedPrice = formatZar(pack.priceZar, OFFER_ZAR_OPTIONS);
    return {
      kind: 'pack',
      id: pack.id,
      credits: pack.credits,
      eyebrow: 'Selected credit pack',
      name: pack.name,
      priceLabel: formattedPrice,
      cadenceLabel: `${pack.credits} prepaid credits · One-off`,
    };
  }

  return null;
}

export interface BillingOfferContextBannerProps {
  search: string | null | undefined;
}

export const BillingOfferContextBanner: React.FC<BillingOfferContextBannerProps> = ({
  search,
}) => {
  const offer = resolveAuthBillingOffer(search);
  if (!offer) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      data-testid="auth-billing-offer-banner"
      data-offer-kind={offer.kind}
      data-offer-id={offer.id}
      className="rounded-2xl border border-primary-500/30 bg-primary-950/40 px-4 py-3 text-left"
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          aria-hidden="true"
          className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-primary-500/30 bg-primary-500/15 text-primary-300"
        >
          {offer.kind === 'pack' ? (
            <Coins className="h-4 w-4" />
          ) : (
            <Sparkles className="h-4 w-4" />
          )}
        </div>
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="text-xs font-semibold uppercase tracking-wider text-primary-300">
            {offer.eyebrow}
          </p>
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 min-w-0">
            <span
              data-testid="auth-billing-offer-name"
              className="text-sm font-bold text-surface-50 min-w-0 whitespace-normal break-words"
            >
              {offer.name}
            </span>
            <span
              data-testid="auth-billing-offer-price"
              className="text-xs font-mono font-semibold text-primary-300 shrink-0"
            >
              {offer.priceLabel}
            </span>
          </div>
          <p
            data-testid="auth-billing-offer-cadence"
            className="text-xs text-surface-200 min-w-0 whitespace-normal break-words"
          >
            {offer.cadenceLabel}
          </p>
        </div>
      </div>
    </div>
  );
};
