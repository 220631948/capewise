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
 *   - 2026-12-29: Added maxWatchlists and monitorCadence quotas across all four tiers
 *     and updated feature bullets to merchandise automated CoCT building-plan, HPOZ
 *     gazette, and zoning alerts.
 *   - 2026-12-21: Initial canonical ZAR plan catalog aligned with local SA property SaaS tiers.
 * ============================================================
 */

import { isPlanTier, type PlanTier } from './types.js';

export type PaidPlanTier = Exclude<PlanTier, 'free'>;

export type PlanMonitorCadence = 'weekly' | 'daily';

export type WatchlistScheduleCadence = 'daily' | 'weekly' | 'paused';

export interface SubscriptionPlanDefinition {
  id: PlanTier;
  name: string;
  tagline: string;
  monthlyPriceZar: number;
  currency: 'ZAR';
  billingCycle: 'none' | 'monthly';
  maxUsers: number;
  exportQuota: number;
  /** Maximum active watchlists allowed for the workspace (`null` = unlimited). */
  maxWatchlists: number | null;
  /** Maximum automated monitoring cadence allowed (`weekly` = manual/weekly preview, `daily` = daily alerts). */
  monitorCadence: PlanMonitorCadence;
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
    currency: 'ZAR',
    billingCycle: 'none',
    maxUsers: 2,
    exportQuota: 5,
    maxWatchlists: 1,
    monitorCadence: 'weekly',
    features: [
      'Up to 2 workspace seats',
      '5 monthly parcel dossier exports',
      '1 active watchlist with manual or weekly preview alerts',
      'CoCT cadastre, zoning & valuation layers',
      'Public report seal verification',
    ],
  },
  pro: {
    id: 'pro',
    name: 'Pro',
    tagline: 'Self-serve monthly plan for active property analysts and brokers.',
    monthlyPriceZar: 299,
    currency: 'ZAR',
    billingCycle: 'monthly',
    maxUsers: 5,
    exportQuota: 50,
    maxWatchlists: 10,
    monitorCadence: 'daily',
    features: [
      'Up to 5 workspace seats',
      '50 monthly parcel dossier & CSV exports',
      'Up to 10 watchlists with automated daily CoCT building-plan, HPOZ gazette & zoning alerts',
      'Saved maps, watchlists & spatial buffers',
      'VAT-ready monthly payment receipts',
    ],
  },
  team: {
    id: 'team',
    name: 'Team',
    tagline: 'Collaborative workspace for valuation teams, planners, and developers.',
    monthlyPriceZar: 660,
    currency: 'ZAR',
    billingCycle: 'monthly',
    maxUsers: 15,
    exportQuota: 200,
    maxWatchlists: 50,
    monitorCadence: 'daily',
    popular: true,
    features: [
      'Up to 15 workspace seats',
      '200 monthly parcel dossier & CSV exports',
      'Up to 50 watchlists with automated daily CoCT building-plan, HPOZ gazette & zoning alerts',
      'Team role permissions & audit log trail',
      'Priority support & VAT-ready invoicing',
    ],
  },
  enterprise: {
    id: 'enterprise',
    name: 'Enterprise',
    tagline: 'High-volume urban intelligence for multi-disciplinary firms.',
    monthlyPriceZar: 1990,
    currency: 'ZAR',
    billingCycle: 'monthly',
    maxUsers: 50,
    exportQuota: 1000,
    maxWatchlists: null,
    monitorCadence: 'daily',
    features: [
      'Up to 50 workspace seats',
      '1,000 monthly parcel dossier & CSV exports',
      'Unlimited watchlists with automated daily CoCT building-plan, HPOZ gazette & zoning alerts',
      'Custom workspace branding & API access',
      'Dedicated onboarding & VAT invoicing',
    ],
  },
};

export function getPlanDefinition(planId: unknown): SubscriptionPlanDefinition | null {
  if (!isPlanTier(planId)) return null;
  return PLAN_CATALOG[planId];
}

export function isPaidPlanTier(planId: unknown): planId is PaidPlanTier {
  return isPlanTier(planId) && planId !== 'free';
}

export function isWatchlistCadenceAllowed(
  planId: PlanTier,
  cadence: WatchlistScheduleCadence
): boolean {
  if (cadence === 'paused' || cadence === 'weekly') {
    return true;
  }
  return PLAN_CATALOG[planId].monitorCadence === 'daily';
}

export function formatWatchlistQuota(maxWatchlists: number | null): string {
  if (maxWatchlists === null) {
    return 'Unlimited';
  }
  return String(maxWatchlists);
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
