/**
 * ============================================================
 * FILE: src/services/billing/planCatalog.ts
 * PURPOSE:
 *   Canonical server-authoritative ZAR subscription plan catalog
 *   for CapeWise workspaces (Free, Pro, Team, Enterprise).
 *
 * RESPONSIBILITIES:
 *   - Define monthly ZAR prices, seat limits, export quotas, and features per tier
 *   - Provide pure validation and 15% South African VAT calculation helpers
 *   - Serve as the single source of truth shared by server checkout/webhook handlers and UI
 *
 * ARCHITECTURE ROLE:
 *   Pure domain module with zero runtime I/O or third-party SDK dependencies.
 *   Server routes MUST always resolve prices, seat limits, and quotas from this catalog
 *   and never trust client-supplied monetary amounts.
 *
 * KEY ELEMENTS:
 *   - SubscriptionPlanDefinition, PLAN_CATALOG
 *   - getPlanDefinition, isPaidPlanTier, listPublicPlans, calculateVatBreakdownZar
 *
 * DEPENDENCIES:
 *   - ./types.js (PlanTier, isPlanTier)
 *
 * DATA FLOW:
 *   Input: PlanTier identifier or gross ZAR amount
 *   Output: Authoritative plan definition or VAT breakdown in ZAR
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added annual billing prices (2 months free, ~17% savings) for Pro, Team,
 *     and Enterprise plus server-authoritative 5/10/25 prepaid dossier credit pack SKUs
 *     with 15% SA VAT breakdowns.
 *   - 2026-12-21: Initial canonical ZAR plan catalog aligned with local SA property SaaS tiers.
 * ============================================================
 */

import {
  isBillingInterval,
  isCreditPackId,
  isPlanTier,
  type BillingInterval,
  type CreditPackId,
  type PlanTier,
} from './types.js';

export type PaidPlanTier = Exclude<PlanTier, 'free'>;

export interface VatBreakdownZar {
  grossZar: number;
  subtotalZar: number;
  vatZar: number;
  vatRate: number;
}

export interface SubscriptionPlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceZar: number;
  annualPriceZar: number;
  annualSavingsZar: number;
  annualSavingsPercent: number;
  annualEffectiveMonthlyZar: number;
  currency: 'ZAR';
  billingCycle: 'none' | 'monthly' | 'annual';
  supportedBillingIntervals: readonly BillingInterval[];
  maxUsers: number;
  exportQuota: number;
  popular?: boolean;
  features: readonly string[];
}

export interface DossierCreditPackDefinition {
  id: CreditPackId;
  name: string;
  tagline: string;
  credits: number;
  dossierTier: 'TIER_1_FACTUAL';
  unitRetailZar: number;
  retailTotalZar: number;
  priceZar: number;
  pricePerCreditZar: number;
  savingsZar: number;
  savingsPercent: number;
  currency: 'ZAR';
  popular?: boolean;
  vatBreakdown: VatBreakdownZar;
}

export const SA_VAT_RATE = 0.15;
export const ANNUAL_MONTHS_CHARGED = 10;
export const TIER_1_DOSSIER_UNIT_PRICE_ZAR = 199;

/**
 * Compute South African 15% VAT breakdown from a VAT-inclusive ZAR total.
 */
export function calculateVatBreakdownZar(grossZar: number): VatBreakdownZar {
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

function buildAnnualPricing(monthlyPriceZar: number): {
  annualPriceZar: number;
  annualSavingsZar: number;
  annualSavingsPercent: number;
  annualEffectiveMonthlyZar: number;
} {
  if (monthlyPriceZar <= 0) {
    return {
      annualPriceZar: 0,
      annualSavingsZar: 0,
      annualSavingsPercent: 0,
      annualEffectiveMonthlyZar: 0,
    };
  }
  const fullYearZar = monthlyPriceZar * 12;
  const annualPriceZar = monthlyPriceZar * ANNUAL_MONTHS_CHARGED;
  const annualSavingsZar = fullYearZar - annualPriceZar;
  const annualSavingsPercent = Math.round((annualSavingsZar / fullYearZar) * 100);
  const annualEffectiveMonthlyZar = Math.round((annualPriceZar / 12) * 100) / 100;
  return {
    annualPriceZar,
    annualSavingsZar,
    annualSavingsPercent,
    annualEffectiveMonthlyZar,
  };
}

export const PLAN_CATALOG: Readonly<Record<PlanTier, SubscriptionPlanDefinition>> = {
  free: {
    id: 'free',
    name: 'Pilot (Free)',
    tagline: 'Evaluate CapeWise parcel intelligence with a small pilot team.',
    monthlyPriceZar: 0,
    ...buildAnnualPricing(0),
    currency: 'ZAR',
    billingCycle: 'none',
    supportedBillingIntervals: [],
    maxUsers: 2,
    exportQuota: 5,
    features: [
      'Up to 2 workspace seats',
      '5 monthly parcel dossier exports',
      'CoCT cadastre, zoning & valuation layers',
      'Public report seal verification',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Self-serve monthly or annual plan for active property analysts and brokers.',
    monthlyPriceZar: 299,
    ...buildAnnualPricing(299),
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingIntervals: ['monthly', 'annual'],
    maxUsers: 5,
    exportQuota: 50,
    features: [
      'Up to 5 workspace seats',
      '50 monthly parcel dossier & CSV exports',
      'Saved maps, watchlists & spatial buffers',
      'VAT-ready payment receipts',
    ],
  },
  team: {
    id: 'team',
    name: 'Team',
    tagline: 'Collaborative workspace for valuation teams, planners, and developers.',
    monthlyPriceZar: 660,
    ...buildAnnualPricing(660),
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingIntervals: ['monthly', 'annual'],
    maxUsers: 15,
    exportQuota: 200,
    popular: true,
    features: [
      'Up to 15 workspace seats',
      '200 monthly parcel dossier & CSV exports',
      'Team role permissions & audit log trail',
      'Priority support & VAT-ready invoicing',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'High-volume urban intelligence for multi-disciplinary firms.',
    monthlyPriceZar: 1990,
    ...buildAnnualPricing(1990),
    currency: 'ZAR',
    billingCycle: 'monthly',
    supportedBillingIntervals: ['monthly', 'annual'],
    maxUsers: 50,
    exportQuota: 1000,
    features: [
      'Up to 50 workspace seats',
      '1,000 monthly parcel dossier & CSV exports',
      'Custom workspace branding & API access',
      'Dedicated onboarding & VAT invoicing',
    ],
  },
};

function buildCreditPack(params: {
  id: CreditPackId;
  name: string;
  tagline: string;
  credits: number;
  savingsPercent: number;
  popular?: boolean;
}): DossierCreditPackDefinition {
  const retailTotalZar = params.credits * TIER_1_DOSSIER_UNIT_PRICE_ZAR;
  const priceZar = Math.round(retailTotalZar * (1 - params.savingsPercent / 100));
  const savingsZar = retailTotalZar - priceZar;
  const pricePerCreditZar = Math.round((priceZar / params.credits) * 100) / 100;
  return {
    id: params.id,
    name: params.name,
    tagline: params.tagline,
    credits: params.credits,
    dossierTier: 'TIER_1_FACTUAL',
    unitRetailZar: TIER_1_DOSSIER_UNIT_PRICE_ZAR,
    retailTotalZar,
    priceZar,
    pricePerCreditZar,
    savingsZar,
    savingsPercent: params.savingsPercent,
    currency: 'ZAR',
    ...(params.popular ? { popular: true } : {}),
    vatBreakdown: calculateVatBreakdownZar(priceZar),
  };
}

export const CREDIT_PACK_CATALOG: Readonly<Record<CreditPackId, DossierCreditPackDefinition>> = {
  pack_5: buildCreditPack({
    id: 'pack_5',
    name: '5-Dossier Pack',
    tagline: 'Prepaid Tier 1 parcel dossier credits for conveyancers and boutique brokers.',
    credits: 5,
    savingsPercent: 15,
  }),
  pack_10: buildCreditPack({
    id: 'pack_10',
    name: '10-Dossier Pack',
    tagline: 'Most popular prepaid bundle for active valuation and conveyancing desks.',
    credits: 10,
    savingsPercent: 20,
    popular: true,
  }),
  pack_25: buildCreditPack({
    id: 'pack_25',
    name: '25-Dossier Pack',
    tagline: 'High-volume prepaid parcel credits with maximum 30% unit savings.',
    credits: 25,
    savingsPercent: 30,
  }),
};

export function getPlanDefinition(planId: unknown): SubscriptionPlanDefinition | null {
  if (!isPlanTier(planId)) return null;
  return PLAN_CATALOG[planId];
}

export function isPaidPlanTier(planId: unknown): planId is PaidPlanTier {
  return isPlanTier(planId) && planId !== 'free';
}

export function listPublicPlans(): SubscriptionPlanDefinition[] {
  return [
    PLAN_CATALOG.free,
    PLAN_CATALOG.pro,
    PLAN_CATALOG.team,
    PLAN_CATALOG.enterprise,
  ];
}

export function getPlanPriceForInterval(
  planId: PlanTier,
  billingInterval: BillingInterval = 'monthly'
): {
  amountZar: number;
  billingInterval: BillingInterval;
  vatBreakdown: VatBreakdownZar;
  annualSavingsZar: number;
  annualSavingsPercent: number;
  effectiveMonthlyZar: number;
} {
  const safeInterval: BillingInterval = isBillingInterval(billingInterval) ? billingInterval : 'monthly';
  const plan = PLAN_CATALOG[planId];
  const amountZar = safeInterval === 'annual' ? plan.annualPriceZar : plan.monthlyPriceZar;
  return {
    amountZar,
    billingInterval: safeInterval,
    vatBreakdown: calculateVatBreakdownZar(amountZar),
    annualSavingsZar: plan.annualSavingsZar,
    annualSavingsPercent: plan.annualSavingsPercent,
    effectiveMonthlyZar: safeInterval === 'annual' ? plan.annualEffectiveMonthlyZar : plan.monthlyPriceZar,
  };
}

export function getCreditPackDefinition(packId: unknown): DossierCreditPackDefinition | null {
  if (!isCreditPackId(packId)) return null;
  return CREDIT_PACK_CATALOG[packId];
}

export function listCreditPacks(): DossierCreditPackDefinition[] {
  return [
    CREDIT_PACK_CATALOG.pack_5,
    CREDIT_PACK_CATALOG.pack_10,
    CREDIT_PACK_CATALOG.pack_25,
  ];
}
