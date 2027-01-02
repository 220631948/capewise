/**
 * ============================================================
 * FILE: src/services/billing/pricingCta.ts
 * PURPOSE:
 *   Pure ZAR currency formatting and role-aware subscription /
 *   prepaid credit-pack CTA resolvers shared across marketing and
 *   public screener surfaces without pulling animation or UI chunks.
 *
 * RESPONSIBILITIES:
 *   - Format whole ZAR amounts safely with thousands separators
 *   - Resolve subscription plan CTA destination, label, and note by auth/role/cycle
 *   - Resolve prepaid credit-pack CTA destination, label, and note by auth/role
 *
 * ARCHITECTURE ROLE:
 *   Pure domain utility with zero React, Motion, or UI component dependencies.
 *   Consumed directly by public screeners (e.g. MicroDeveloperScreenerPanel) and
 *   re-exported by PricingSection.tsx for backward compatibility.
 *
 * KEY ELEMENTS:
 *   - formatMonthlyZar()
 *   - SubscriptionPlanCta
 *   - resolveSubscriptionPlanCta()
 *   - resolveCreditPackCta()
 *
 * DEPENDENCIES:
 *   - ./planCatalog.js (isPaidPlanTier, CreditPackDefinition, SubscriptionPlanDefinition)
 *   - ./types.js (BillingCycle)
 *
 * DATA FLOW:
 *   Input: ZAR amount, SubscriptionPlanDefinition / CreditPackDefinition, auth/role options
 *   Output: Formatted ZAR string or SubscriptionPlanCta ({ to, label, note })
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/components/landing/PricingSection.tsx so
 *     public screeners can reuse canonical pricing CTA helpers without
 *     statically importing motion/react or SpatialPrimitives (vendor-motion).
 * ============================================================
 */

import {
  isPaidPlanTier,
  type CreditPackDefinition,
  type SubscriptionPlanDefinition,
} from './planCatalog.js';
import type { BillingCycle } from './types.js';

export function formatMonthlyZar(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `R${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

export interface SubscriptionPlanCta {
  to: string;
  label: string;
  note: string;
}

export function resolveSubscriptionPlanCta(
  plan: SubscriptionPlanDefinition,
  options: {
    isAuthenticated: boolean;
    isBillingAdmin: boolean;
    billingCycle?: BillingCycle;
  }
): SubscriptionPlanCta {
  const isPaid = isPaidPlanTier(plan.id);
  const cycleParam = options.billingCycle === 'annual' ? '&cycle=annual' : '';

  if (options.isBillingAdmin) {
    return {
      to: isPaid
        ? `/app/settings?tab=billing&plan=${encodeURIComponent(plan.id)}${cycleParam}`
        : '/app/settings?tab=billing',
      label: plan.monthlyPriceZar === 0 ? 'Manage in Billing' : `Choose ${plan.name}`,
      note: 'Self-serve PayFast checkout and VAT receipts in Settings > Billing.',
    };
  }

  if (options.isAuthenticated) {
    return {
      to: '/app/map',
      label: 'Open workspace',
      note: 'Ask your workspace admin to manage subscription upgrades in Settings > Billing.',
    };
  }

  return {
    to: isPaid
      ? `/sign-up?plan=${encodeURIComponent(plan.id)}${cycleParam}`
      : '/sign-up',
    label: plan.monthlyPriceZar === 0 ? 'Start free pilot' : `Start with ${plan.name}`,
    note:
      plan.monthlyPriceZar === 0
        ? 'Free self-serve workspace onboarding — no card required.'
        : 'Create a workspace, then activate self-serve billing with PayFast.',
  };
}

export function resolveCreditPackCta(
  pack: CreditPackDefinition,
  options: { isAuthenticated: boolean; isBillingAdmin: boolean }
): SubscriptionPlanCta {
  if (options.isBillingAdmin) {
    return {
      to: `/app/settings?tab=billing&pack=${encodeURIComponent(pack.id)}`,
      label: `Buy ${pack.credits} credits`,
      note: 'One-off PayFast payment in Settings > Billing. No recurring commitment.',
    };
  }

  if (options.isAuthenticated) {
    return {
      to: '/app/map',
      label: 'Open workspace',
      note: 'Ask your workspace admin to purchase prepaid credit packs in Settings > Billing.',
    };
  }

  return {
    to: `/sign-up?pack=${encodeURIComponent(pack.id)}`,
    label: `Get ${pack.credits} credits`,
    note: 'Create a free workspace, then purchase prepaid credits via PayFast.',
  };
}
