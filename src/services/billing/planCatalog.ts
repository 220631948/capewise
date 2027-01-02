/**
 * ============================================================
 * FILE: src/services/billing/planCatalog.ts
 * PURPOSE:
 *   Canonical server-authoritative ZAR subscription plan catalog
 *   (monthly & discounted annual) and prepaid dossier credit pack
 *   catalog for CapeWise workspaces (Free, Pro, Team, Enterprise).
 *
 * RESPONSIBILITIES:
 *   - Define monthly & annual ZAR prices, seat limits, export quotas, and features per tier
 *   - Define canonical prepaid dossier credit packs (5, 15, 50 credits)
 *   - Provide pure validation and 15% South African VAT calculation helpers
 *   - Serve as the single source of truth shared by server checkout/webhook handlers and UI
 *
 * ARCHITECTURE ROLE:
 *   Pure domain module with zero runtime I/O or third-party SDK dependencies.
 *   Server routes MUST always resolve prices, seat limits, credits, and quotas from this catalog
 *   and never trust client-supplied monetary amounts.
 *
 * KEY ELEMENTS:
 *   - SubscriptionPlanDefinition, PLAN_CATALOG, CreditPackDefinition, CREDIT_PACK_CATALOG
 *   - getPlanDefinition, isPaidPlanTier, planIncludes3dDxfMassing, isBillingCycle, getPlanPriceZar, getAnnualSavingsZar
 *   - isCreditPackId, getCreditPackDefinition, listCreditPacks, listPublicPlans, calculateVatBreakdownZar
 *
 * DEPENDENCIES:
 *   - ./types.js (PlanTier, BillingCycle, CreditPackId, isPlanTier, VALID_BILLING_CYCLES, VALID_CREDIT_PACK_IDS)
 *
 * DATA FLOW:
 *   Input: PlanTier / BillingCycle / CreditPackId identifier or gross ZAR amount
 *   Output: Authoritative plan or credit pack definition or VAT breakdown in ZAR
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Declared explicit cad3dDxfMassing entitlement on paid tiers (pro, team, enterprise)
 *     while keeping Pilot (free) restricted to 2D CAD setback previews.
 *   - 2026-12-30: Added server-authoritative annual ZAR pricing (25% annual discount) and
 *     canonical prepaid dossier credit packs (5, 15, 50 credits).
 *   - 2026-12-21: Initial canonical ZAR plan catalog aligned with local SA property SaaS tiers.
 * ============================================================
 */

import {
  isPlanTier,
  isSubscriptionEntitledForPeriod,
  VALID_BILLING_CYCLES,
  VALID_CREDIT_PACK_IDS,
  type BillingCycle,
  type CreditPackId,
  type PlanTier,
  type SubscriptionRecord,
} from './types.js';

export type PaidPlanTier = Exclude<PlanTier, 'free'>;

export type McpToolTier = 'core' | 'all';

export interface SubscriptionPlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceZar: number;
  annualPriceZar: number;
  currency: 'ZAR';
  billingCycle: 'none' | 'monthly' | 'annual';
  supportedBillingCycles: readonly BillingCycle[];
  maxUsers: number;
  exportQuota: number;
  mcpMonthlyQuota: number;
  mcpToolTier: McpToolTier;
  /** Whether this tier includes 4-layer 3D Massing DXF exports under the monthly export quota. */
  cad3dDxfMassing: boolean;
  popular?: boolean;
  features: readonly string[];
}

export interface CreditPackDefinition {
  id: CreditPackId;
  name: string;
  tagline: string;
  credits: number;
  priceZar: number;
  pricePerCreditZar: number;
  currency: 'ZAR';
  popular?: boolean;
  features: readonly string[];
}

export const SA_VAT_RATE = 0.15;

export const PLAN_CATALOG: Readonly<Record<PlanTier, SubscriptionPlanDefinition>> = {
  free: {
    id: 'free',
    name: 'Pilot (Free)',
    tagline: 'Evaluate CapeWise parcel intelligence with a small pilot team.',
    monthlyPriceZar: 0,
    annualPriceZar: 0,
    currency: 'ZAR',
    billingCycle: 'none',
    supportedBillingCycles: [],
    maxUsers: 2,
    exportQuota: 5,
    mcpMonthlyQuota: 100,
    mcpToolTier: 'core',
    cad3dDxfMassing: false,
    features: [
      'Up to 2 workspace seats',
      '5 monthly parcel dossier exports',
      '100 monthly MCP API calls (core spatial tools)',
      '2D CAD setback DXF previews',
      'CoCT cadastre, zoning & valuation layers',
      'Public report seal verification',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Self-serve plan for active property analysts and brokers.',
    monthlyPriceZar: 299,
    annualPriceZar: 2691, // 25% annual discount (3 months free vs R3,588/yr)
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingCycles: ['monthly', 'annual'],
    maxUsers: 5,
    exportQuota: 50,
    mcpMonthlyQuota: 2500,
    mcpToolTier: 'all',
    cad3dDxfMassing: true,
    features: [
      'Up to 5 workspace seats',
      '50 monthly parcel dossier, CSV & 4-layer 3D Massing DXF exports',
      '2,500 monthly MCP API calls (all 11 spatial tools)',
      'Saved maps, watchlists & spatial buffers',
      'VAT-ready payment receipts',
    ],
  },
  team: {
    id: 'team',
    name: 'Team',
    tagline: 'Collaborative workspace for valuation teams, planners, and developers.',
    monthlyPriceZar: 660,
    annualPriceZar: 5940, // 25% annual discount (3 months free vs R7,920/yr)
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingCycles: ['monthly', 'annual'],
    maxUsers: 15,
    exportQuota: 200,
    mcpMonthlyQuota: 10000,
    mcpToolTier: 'all',
    cad3dDxfMassing: true,
    popular: true,
    features: [
      'Up to 15 workspace seats',
      '200 monthly parcel dossier, CSV & 4-layer 3D Massing DXF exports',
      '10,000 monthly MCP API calls (all 11 spatial tools)',
      'Team role permissions & audit log trail',
      'Priority support & VAT-ready invoicing',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'High-volume urban intelligence for multi-disciplinary firms.',
    monthlyPriceZar: 1990,
    annualPriceZar: 17910, // 25% annual discount (3 months free vs R23,880/yr)
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingCycles: ['monthly', 'annual'],
    maxUsers: 50,
    exportQuota: 1000,
    mcpMonthlyQuota: 50000,
    mcpToolTier: 'all',
    cad3dDxfMassing: true,
    features: [
      'Up to 50 workspace seats',
      '1,000 monthly parcel dossier, CSV & 4-layer 3D Massing DXF exports',
      '50,000 monthly MCP API calls (all 11 spatial tools)',
      'Custom workspace branding & API access',
      'Dedicated onboarding & VAT invoicing',
    ],
  },
};

export const CREDIT_PACK_CATALOG: Readonly<Record<CreditPackId, CreditPackDefinition>> = {
  pack_5: {
    id: 'pack_5',
    name: 'Starter 5-Pack',
    tagline: 'Screen a shortlist of erven without a recurring subscription.',
    credits: 5,
    priceZar: 495,
    pricePerCreditZar: 99,
    currency: 'ZAR',
    features: [
      '5 prepaid parcel dossier credits (R99 / dossier)',
      'Credits never expire while workspace is active',
      'Automatic fallback when monthly quota is used',
      'Single VAT-ready PayFast receipt (15% SA VAT incl.)',
    ],
  },
  pack_15: {
    id: 'pack_15',
    name: 'Sprint 15-Pack',
    tagline: 'Ideal for due-diligence sprints and multi-parcel acquisition shortlists.',
    credits: 15,
    priceZar: 1185,
    pricePerCreditZar: 79,
    currency: 'ZAR',
    popular: true,
    features: [
      '15 prepaid parcel dossier credits (R79 / dossier)',
      'Shared across all members in your workspace',
      'Automatic reversal if a dossier export fails',
      'Single VAT-ready PayFast receipt (15% SA VAT incl.)',
    ],
  },
  pack_50: {
    id: 'pack_50',
    name: 'Portfolio 50-Pack',
    tagline: 'High-volume prepaid dossier credits for project bursts and feasibility pipelines.',
    credits: 50,
    priceZar: 2950,
    pricePerCreditZar: 59,
    currency: 'ZAR',
    features: [
      '50 prepaid parcel dossier credits (R59 / dossier)',
      'Shared workspace pool with full usage ledger',
      'Automatic reversal if a dossier export fails',
      'Single VAT-ready PayFast receipt (15% SA VAT incl.)',
    ],
  },
};

export function isBillingCycle(val: unknown): val is BillingCycle {
  return typeof val === 'string' && (VALID_BILLING_CYCLES as readonly string[]).includes(val);
}

export function isCreditPackId(val: unknown): val is CreditPackId {
  return typeof val === 'string' && (VALID_CREDIT_PACK_IDS as readonly string[]).includes(val);
}

export function getCreditPackDefinition(packId: unknown): CreditPackDefinition | null {
  if (!isCreditPackId(packId)) return null;
  return CREDIT_PACK_CATALOG[packId];
}

export function listCreditPacks(): CreditPackDefinition[] {
  return [
    CREDIT_PACK_CATALOG.pack_5,
    CREDIT_PACK_CATALOG.pack_15,
    CREDIT_PACK_CATALOG.pack_50,
  ];
}

export function getPlanDefinition(planId: unknown): SubscriptionPlanDefinition | null {
  if (!isPlanTier(planId)) return null;
  return PLAN_CATALOG[planId];
}

export function isPaidPlanTier(planId: unknown): planId is PaidPlanTier {
  return isPlanTier(planId) && planId !== 'free';
}

export function planIncludes3dDxfMassing(planId: unknown): boolean {
  const plan = getPlanDefinition(planId);
  return plan ? plan.cad3dDxfMassing : false;
}

export function getPlanPriceZar(planId: PlanTier, billingCycle: BillingCycle = 'monthly'): number {
  const plan = PLAN_CATALOG[planId];
  if (!plan) return 0;
  return billingCycle === 'annual' ? plan.annualPriceZar : plan.monthlyPriceZar;
}

export function getAnnualSavingsZar(planId: PlanTier): {
  annualPriceZar: number;
  monthlyEquivalentZar: number;
  savingsZar: number;
  savingsPercent: number;
} {
  const plan = PLAN_CATALOG[planId];
  if (!plan || plan.monthlyPriceZar <= 0 || plan.annualPriceZar <= 0) {
    return {
      annualPriceZar: 0,
      monthlyEquivalentZar: 0,
      savingsZar: 0,
      savingsPercent: 0,
    };
  }
  const fullYearZar = plan.monthlyPriceZar * 12;
  const savingsZar = Math.max(0, fullYearZar - plan.annualPriceZar);
  const savingsPercent = Math.round((savingsZar / fullYearZar) * 100);
  const monthlyEquivalentZar = Math.round((plan.annualPriceZar / 12) * 100) / 100;
  return {
    annualPriceZar: plan.annualPriceZar,
    monthlyEquivalentZar,
    savingsZar,
    savingsPercent,
  };
}

export function listPublicPlans(): SubscriptionPlanDefinition[] {
  return [
    PLAN_CATALOG.free,
    PLAN_CATALOG.pro,
    PLAN_CATALOG.team,
    PLAN_CATALOG.enterprise,
  ];
}

/**
 * Compute South African 15% VAT breakdown from a VAT-inclusive ZAR total.
 */
export function calculateVatBreakdownZar(grossZar: number): {
  grossZar: number;
  subtotalZar: number;
  vatZar: number;
  vatRate: number;
} {
  const safeGross = Number.isFinite(grossZar) && grossZar > 0 ? Math.round(grossZar * 100) / 100 : 0;
  const subtotalZar = Math.round((safeGross / (1 + SA_VAT_RATE)) * 100) / 100;
  const vatZar = Math.round((safeGross - subtotalZar) * 100) / 100;
  return {
    grossZar: safeGross,
    subtotalZar,
    vatZar,
    vatRate: SA_VAT_RATE,
  };
}

/**
 * Computes the effective workspace seat limit (`maxUsers`) for a tenant.
 *
 * When a subscription record exists, paid seat caps remain active for as long as
 * `isSubscriptionEntitledForPeriod(subscription, now)` is true (including an active
 * `cancelAtPeriodEnd` grace period prior to `currentPeriodEnd`), and automatically
 * fall back to `PLAN_CATALOG.free.maxUsers` once the period expires — even if no
 * follow-up downgrade webhook arrived.
 */
export function resolveEffectiveMaxUsers(
  subscription: (Pick<SubscriptionRecord, 'status' | 'cancelAtPeriodEnd' | 'currentPeriodEnd'> & {
    planId?: PlanTier;
    maxUsers?: number;
  }) | null | undefined,
  tenantMaxUsers?: unknown,
  now: Date | number = Date.now()
): number {
  if (subscription) {
    if (isSubscriptionEntitledForPeriod(subscription, now)) {
      const contractedMaxUsers =
        typeof subscription.maxUsers === 'number' &&
        Number.isFinite(subscription.maxUsers) &&
        subscription.maxUsers > 0
          ? subscription.maxUsers
          : subscription.planId && isPlanTier(subscription.planId)
            ? PLAN_CATALOG[subscription.planId].maxUsers
            : PLAN_CATALOG.free.maxUsers;
      return contractedMaxUsers;
    }
    return PLAN_CATALOG.free.maxUsers;
  }

  const fallbackTenantMax = Number(tenantMaxUsers);
  if (Number.isFinite(fallbackTenantMax) && fallbackTenantMax > 0) {
    return fallbackTenantMax;
  }
  return PLAN_CATALOG.free.maxUsers;
}
