/**
 * ============================================================
 * FILE: src/utils/publicCtaRouting.ts
 * PURPOSE:
 *   Canonical role-aware CTA and auth-handoff routing helpers shared
 *   across public marketing and acquisition screener pages (PricingSection,
 *   DevelopersPage, SellReadyPage, HospitalityScreenerPage,
 *   SemigrationScreenerPage, MicroDeveloperScreenerPanel).
 *
 * RESPONSIBILITIES:
 *   - Evaluate whether an optional auth session has billing-admin or
 *     workspace-admin privileges without raw role-string comparisons
 *   - Resolve subscription plan CTAs preserving ?plan=<tier> and &cycle=annual
 *     for guests, routing billing admins to /app/settings?tab=billing, and
 *     routing signed-in non-admins to /app/map with admin-request guidance
 *   - Resolve prepaid credit pack CTAs preserving ?pack=<id> for guests,
 *     routing billing admins to /app/settings?tab=billing&pack=<id>, and
 *     routing signed-in non-admins to /app/map with admin-request guidance
 *   - Resolve developer API key CTAs preserving returnTo=/app/settings?tab=api
 *     via buildAuthRouteUrl for guests, routing workspace admins to
 *     /app/settings?tab=api, and routing signed-in non-admins to /app/map
 *
 * ARCHITECTURE ROLE:
 *   Pure utility module consumed by public landing and screener pages.
 *   No React, DOM, or Firebase runtime imports.
 *
 * KEY ELEMENTS:
 *   - SubscriptionPlanCta
 *   - PublicCtaAuthSnapshot
 *   - isAuthenticatedBillingAdmin
 *   - isAuthenticatedWorkspaceAdmin
 *   - resolveSubscriptionPlanCta
 *   - resolveCreditPackCta
 *   - resolveApiKeyCta
 *
 * DEPENDENCIES:
 *   - @/lib/roles (canManageBilling, canManageTeamMembers)
 *   - @/services/billing/planCatalog (isPaidPlanTier, CreditPackDefinition, SubscriptionPlanDefinition)
 *   - @/services/billing/types (BillingCycle)
 *   - @/utils/returnPath (buildAuthRouteUrl)
 *
 * DATA FLOW:
 *   Input: Plan/pack definition and optional auth context snapshot
 *   Output: { to, label, note } CTA target safe for guests, admins, and non-admins
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted resolveSubscriptionPlanCta and resolveCreditPackCta
 *     from PricingSection.tsx and added isAuthenticatedBillingAdmin,
 *     isAuthenticatedWorkspaceAdmin, and resolveApiKeyCta.
 *
 * AI AGENT NOTES:
 *   - Never route signed-in non-admin users to /app/settings (guarded by
 *     TENANT_OR_SUPER_ADMIN in src/config/appRouteTable.ts).
 *   - Always delegate auth returnTo encoding to buildAuthRouteUrl so open-redirect
 *     and auth-loop guards in src/utils/returnPath.ts stay enforced.
 * ============================================================
 */

import { canManageBilling, canManageTeamMembers } from '@/lib/roles';
import {
  isPaidPlanTier,
  type CreditPackDefinition,
  type SubscriptionPlanDefinition,
} from '@/services/billing/planCatalog';
import type { BillingCycle } from '@/services/billing/types';
import { buildAuthRouteUrl } from '@/utils/returnPath';

export interface SubscriptionPlanCta {
  to: string;
  label: string;
  note: string;
}

export interface PublicCtaAuthSnapshot {
  user?: unknown | null;
  role?: string | null;
  hasPermission?: ((permission: string) => boolean) | null;
}

/**
 * Canonical billing-admin predicate matching PricingSection and TenantSettingsPage.
 * Requires an authenticated user, a billing-capable role (tenant_admin or super_admin),
 * and the `manage_billing` permission.
 */
export function isAuthenticatedBillingAdmin(
  auth: PublicCtaAuthSnapshot | null | undefined,
): boolean {
  return (
    Boolean(auth?.user) &&
    canManageBilling(auth?.role) &&
    typeof auth?.hasPermission === 'function' &&
    auth.hasPermission('manage_billing')
  );
}

/**
 * Canonical workspace-admin predicate matching the TENANT_OR_SUPER_ADMIN route guard
 * on /app/settings (used for non-billing settings tabs such as API key management).
 */
export function isAuthenticatedWorkspaceAdmin(
  auth: PublicCtaAuthSnapshot | null | undefined,
): boolean {
  return Boolean(auth?.user) && canManageTeamMembers(auth?.role);
}

export function resolveSubscriptionPlanCta(
  plan: SubscriptionPlanDefinition,
  options: {
    isAuthenticated: boolean;
    isBillingAdmin: boolean;
    billingCycle?: BillingCycle;
  },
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
  options: { isAuthenticated: boolean; isBillingAdmin: boolean },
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

export function resolveApiKeyCta(options: {
  isAuthenticated: boolean;
  isWorkspaceAdmin: boolean;
  guestLabel?: string;
  adminLabel?: string;
}): SubscriptionPlanCta {
  if (options.isAuthenticated && options.isWorkspaceAdmin) {
    return {
      to: '/app/settings?tab=api',
      label: options.adminLabel ?? 'Manage Workspace API Keys',
      note: 'Create and rotate workspace API keys in Settings > API.',
    };
  }

  if (options.isAuthenticated) {
    return {
      to: '/app/map',
      label: 'Open workspace',
      note: 'Ask your workspace admin to manage API keys in Settings > API.',
    };
  }

  return {
    to: buildAuthRouteUrl('/sign-up', { returnTo: '/app/settings?tab=api' }),
    label: options.guestLabel ?? 'Create Free Sandbox Key',
    note: 'Create a free workspace to generate a dedicated sandbox API key.',
  };
}
