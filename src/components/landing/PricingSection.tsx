/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Transparent ZAR pricing and self-serve access section for the CapeWise
 *   landing page. Publishes the guest pay-per-dossier instant checkout card
 *   alongside the canonical monthly ZAR workspace subscription tiers from
 *   PLAN_CATALOG (Pilot Free, Pro, Team, Enterprise).
 *
 * RESPONSIBILITIES:
 *   - Render the guest pay-per-dossier card wired to CommercialSnapshotCheckoutModal
 *   - Render all four canonical ZAR plans from listPublicPlans() without duplicating prices
 *   - Route subscription card CTAs to /app/settings?tab=billing for billing admins
 *     and to /sign-up for logged-out visitors
 *   - Show spatial provenance and qualified trust badges
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx (export name is
 *   kept as PricingSection for import stability).
 *
 * KEY ELEMENTS:
 *   - PricingSection (exported React.FC)
 *   - formatMonthlyZar, resolveSubscriptionPlanCta helpers
 *   - Guest instant dossier card + canonical ZAR plan grid
 *
 * DEPENDENCIES:
 *   - React; motion/react; lucide-react (Check, ArrowRight); react-router Link
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives (SpatialSectionHeader, GeoBadge)
 *   - @/services/billing/planCatalog (listPublicPlans, SubscriptionPlanDefinition)
 *   - @/lib/roles (canManageBilling)
 *   - @/contexts/AuthContext (useOptionalAuth)
 *
 * DATA FLOW:
 *   Input: Canonical plans from listPublicPlans() and optional auth session
 *   Output: Rendered guest checkout card + monthly ZAR subscription cards
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Added accessible Monthly/Annual billing toggle (2 months free on paid plans),
 *     prepaid dossier credit pack cards sourced from listCreditPacks(), and referral/partner
 *     promo callout using src/index.css semantic tokens.
 *   - 2026-12-24: Published canonical ZAR monthly plans (Pilot Free, Pro R299/mo,
 *     Team R660/mo, Enterprise R1,990/mo) from listPublicPlans() with role-aware
 *     routing (/app/settings?tab=billing for billing admins, /sign-up for guests)
 *     while keeping the guest instant dossier card wired to CommercialSnapshotCheckoutModal.
 *   - 2026-10-14: Updated `ctaNote` under each card to `text-surface-300` to ensure
 *     >= 4.5:1 WCAG AA contrast ratio against dark card backgrounds and primary glow.
 *   - 2026-09-14: Fixed React Router context mismatch by importing Link from
 *     react-router instead of react-router-dom.
 *
 * AI AGENT NOTES:
 *   - Never hardcode or duplicate plan prices; always source from listPublicPlans() and listCreditPacks().
 *   - surface-* and primary-* token families only (AGENTS.md -> "Design System & Token Contract").
 *   - Keep every CTA pointing at a route reachable while logged out (/sign-up) or
 *     role-gated to billing admins (/app/settings?tab=billing).
 * ============================================================
 */

import React, { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import type { User } from "firebase/auth";
import { motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { Check, ArrowRight, Layers, Tag, Gift } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { canManageBilling } from "@/lib/roles";
import {
  listCreditPacks,
  listPublicPlans,
  type SubscriptionPlanDefinition,
} from "@/services/billing/planCatalog";
import type { BillingInterval } from "@/services/billing/types";

const CommercialSnapshotCheckoutModal = lazy(() =>
  import("@/components/commercial/CommercialSnapshotCheckoutModal").then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const GUEST_DOSSIER_FEATURES = [
  "Live City of Cape Town cadastral and zoning lookup with suburb disambiguation",
  "Instant statutory feasibility dossier from R199 per parcel via PayFast checkout",
  "SHA-256 cryptographic seal verifiable publicly at /verify",
  "No account or subscription required for single-parcel reports",
] as const;

export function formatMonthlyZar(amount: number): string {
  const safe = Number.isFinite(amount) && amount > 0 ? Math.round(amount) : 0;
  return `R${safe.toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")}`;
}

export interface SubscriptionPlanCta {
  to: string;
  label: string;
  note: string;
}

export function resolveSubscriptionPlanCta(
  plan: SubscriptionPlanDefinition,
  options: { isAuthenticated: boolean; isBillingAdmin: boolean }
): SubscriptionPlanCta {
  if (options.isBillingAdmin) {
    return {
      to: "/app/settings?tab=billing",
      label: plan.monthlyPriceZar === 0 ? "Manage in Billing" : `Choose ${plan.name}`,
      note: "Self-serve PayFast checkout and VAT receipts in Settings > Billing.",
    };
  }

  if (options.isAuthenticated) {
    return {
      to: "/app/map",
      label: "Open workspace",
      note: "Ask your workspace admin to manage subscription upgrades in Settings > Billing.",
    };
  }

  return {
    to: "/sign-up",
    label: plan.monthlyPriceZar === 0 ? "Start free pilot" : `Start with ${plan.name}`,
    note:
      plan.monthlyPriceZar === 0
        ? "Free self-serve workspace onboarding — no card required."
        : "Create a workspace, then activate self-serve billing with PayFast.",
  };
}

export interface PricingSectionProps {
  /** Optional auth override for isolated unit testing. */
  authOverride?: {
    user: User | null;
    role: string | null;
    hasPermission?: (permission: string) => boolean;
  };
}

export const PricingSection: React.FC<PricingSectionProps> = ({ authOverride }) => {
  const reduceMotion = useReducedMotion();
  const authContext = useOptionalAuth();
  const user = authOverride ? authOverride.user : (authContext?.user ?? null);
  const role = authOverride ? authOverride.role : (authContext?.role ?? null);
  const hasPermission = authOverride
    ? authOverride.hasPermission
    : authContext?.hasPermission;

  const isAuthenticated = Boolean(user);
  const isBillingAdmin =
    isAuthenticated &&
    canManageBilling(role) &&
    typeof hasPermission === "function" &&
    hasPermission("manage_billing");

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [billingInterval, setBillingInterval] = useState<BillingInterval>("monthly");
  const publicPlans = listPublicPlans();
  const creditPacks = listCreditPacks();

  return (
    <section
      className="relative z-10 border-t border-surface-900 bg-surface-950 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="pricing-heading"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Pricing & Self-Serve Access"
          id="pricing-heading"
          title={
            <>
              Transparent ZAR plans that{" "}
              <span className="text-primary-400">fit your firm.</span>
            </>
          }
          subtitle="Buy a single-parcel statutory feasibility dossier instantly as a guest (from R199), save with prepaid dossier credit packs, or launch a CapeWise workspace with monthly or annual ZAR plans."
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        {/* Guest Instant Dossier Card */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { duration: 0.35 }}
          className="mb-10 rounded-3xl border border-primary-500/40 bg-surface-900/80 p-6 sm:p-8 backdrop-blur-xl shadow-xl shadow-primary-500/5"
        >
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-8">
              <div className="mb-2 flex flex-wrap items-center gap-2">
                <h3 className="font-display text-xl font-bold text-surface-50">
                  Explore &amp; Instant Reports
                </h3>
                <span className="rounded border border-primary-500/40 bg-primary-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-primary-300">
                  Guest · Pay-per-dossier
                </span>
                <span className="font-mono text-sm font-bold text-primary-400">
                  From R199 / parcel
                </span>
              </div>
              <p className="mb-4 text-xs leading-relaxed text-surface-300">
                Enter any City of Cape Town erf number, pay online with PayFast, and download a
                cryptographically sealed PDF dossier immediately.
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {GUEST_DOSSIER_FEATURES.map((feat, fIdx) => (
                  <div
                    key={fIdx}
                    className="flex items-start gap-2 text-xs text-surface-200"
                  >
                    <Check
                      className="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
                      aria-hidden="true"
                    />
                    <span>{feat}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="lg:col-span-4 flex flex-col justify-center">
              <button
                type="button"
                onClick={() => setCheckoutOpen(true)}
                className="inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-3.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-all hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Buy instant dossier
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <p className="mt-3 text-center text-[11px] leading-relaxed text-surface-300">
                Report generation is advisory; confirm statutory figures with the City of Cape Town.
                Download links remain valid for 24 hours.
              </p>
            </div>
          </div>
        </motion.div>

        {/* Accessible Monthly / Annual Billing Toggle */}
        <div className="mb-8 flex flex-col items-center justify-center gap-2">
          <div
            role="group"
            aria-label="Workspace billing interval"
            data-testid="pricing-billing-toggle"
            className="inline-flex items-center rounded-2xl border border-surface-800 bg-surface-900/90 p-1.5"
          >
            <button
              type="button"
              aria-pressed={billingInterval === "monthly"}
              data-testid="pricing-toggle-monthly"
              onClick={() => setBillingInterval("monthly")}
              className={`min-h-[44px] cursor-pointer rounded-xl px-5 py-2 text-xs font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                billingInterval === "monthly"
                  ? "bg-primary-600 text-surface-50 shadow-md shadow-primary-600/20"
                  : "text-surface-300 hover:text-surface-100"
              }`}
            >
              Monthly
            </button>
            <button
              type="button"
              aria-pressed={billingInterval === "annual"}
              data-testid="pricing-toggle-annual"
              onClick={() => setBillingInterval("annual")}
              className={`inline-flex min-h-[44px] cursor-pointer items-center gap-2 rounded-xl px-5 py-2 text-xs font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                billingInterval === "annual"
                  ? "bg-primary-600 text-surface-50 shadow-md shadow-primary-600/20"
                  : "text-surface-300 hover:text-surface-100"
              }`}
            >
              <span>Annual</span>
              <span className="rounded-full border border-state-success-border bg-state-success-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-state-success">
                2 months free
              </span>
            </button>
          </div>
          <p className="text-[11px] text-surface-300">
            {billingInterval === "annual"
              ? "Annual plans include 2 months free (~17% savings) billed yearly in ZAR (incl. 15% VAT)."
              : "Switch to Annual billing to lock in 2 months free on Pro, Team, or Enterprise."}
          </p>
        </div>

        {/* Canonical Monthly / Annual ZAR Workspace Subscription Tiers */}
        <div
          className="grid grid-cols-1 items-stretch gap-6 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="zar-plan-grid"
        >
          {publicPlans.map((plan, idx) => {
            const cta = resolveSubscriptionPlanCta(plan, {
              isAuthenticated,
              isBillingAdmin,
            });
            const isPopular = Boolean(plan.popular);
            const isPaid = plan.monthlyPriceZar > 0;
            const isAnnualSelected = billingInterval === "annual" && isPaid;
            const displayedPriceZar = isAnnualSelected
              ? plan.annualPriceZar
              : plan.monthlyPriceZar;

            return (
              <motion.div
                key={plan.id}
                data-testid={`plan-card-${plan.id}`}
                initial={reduceMotion ? false : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={
                  reduceMotion ? { duration: 0 } : { delay: idx * 0.08, duration: 0.4 }
                }
                className={`relative flex flex-col justify-between rounded-3xl p-6 backdrop-blur-xl transition-all ${
                  isPopular
                    ? "border-2 border-primary-500/70 bg-surface-900/90 shadow-2xl shadow-primary-500/10"
                    : "border border-surface-800 bg-surface-900/50 hover:border-surface-700"
                }`}
              >
                <div>
                  {/* Name + badge */}
                  <div className="mb-4">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <h3 className="font-display text-lg font-bold text-surface-50">
                        {plan.name}
                      </h3>
                      {isPopular && (
                        <span className="rounded border border-primary-500/40 bg-primary-500/15 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-primary-300">
                          Most Popular
                        </span>
                      )}
                    </div>

                    {/* ZAR Price */}
                    <div className="mb-1.5 flex items-baseline gap-1">
                      <span className="font-display text-3xl font-bold tracking-tight text-surface-50">
                        {formatMonthlyZar(displayedPriceZar)}
                      </span>
                      {isPaid ? (
                        <span className="font-mono text-xs text-surface-300">
                          {isAnnualSelected ? "/yr" : "/mo"}
                        </span>
                      ) : (
                        <span className="font-mono text-xs text-surface-300">free</span>
                      )}
                    </div>

                    {isAnnualSelected && (
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="rounded border border-state-success-border bg-state-success-bg px-2 py-0.5 font-mono text-[10px] font-bold text-state-success">
                          Save {formatMonthlyZar(plan.annualSavingsZar)}/yr ({plan.annualSavingsPercent}% off)
                        </span>
                        <span className="font-mono text-[11px] text-surface-300">
                          {formatMonthlyZar(plan.annualEffectiveMonthlyZar)}/mo eq.
                        </span>
                      </div>
                    )}

                    <p className="text-[11px] font-mono text-surface-300">
                      {isPaid
                        ? "ZAR · incl. 15% VAT"
                        : "ZAR · no card required"}
                    </p>
                    <p className="mt-2 text-xs leading-relaxed text-surface-300">
                      {plan.tagline}
                    </p>
                  </div>

                  {/* Feature checklist */}
                  <div className="mb-6 space-y-2.5">
                    {plan.features.map((feat, fIdx) => (
                      <div
                        key={fIdx}
                        className="flex items-start gap-2 text-xs text-surface-200"
                      >
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
                          aria-hidden="true"
                        />
                        <span>{feat}</span>
                      </div>
                    ))}
                  </div>
                </div>

                {/* CTA */}
                <div>
                  <Link
                    to={cta.to}
                    className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      isPopular
                        ? "bg-primary-600 text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500"
                        : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-surface-50"
                    }`}
                  >
                    {cta.label}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                  <p className="mt-3 text-center text-[11px] leading-relaxed text-surface-300">
                    {cta.note}
                  </p>
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Prepaid Dossier Credit Packs */}
        <div className="mt-14" data-testid="pricing-credit-packs">
          <div className="mb-6 text-center">
            <div className="mb-2 inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-3 py-1 font-mono text-[11px] font-bold uppercase tracking-wider text-primary-300">
              <Layers className="h-3.5 w-3.5" aria-hidden="true" />
              Prepaid Dossier Credit Packs
            </div>
            <h3 className="font-display text-2xl font-bold text-surface-50">
              Volume bundles for conveyancers, valuers &amp; brokers
            </h3>
            <p className="mx-auto mt-2 max-w-2xl text-xs leading-relaxed text-surface-300">
              Purchase 5, 10, or 25 prepaid Tier 1 parcel dossier credits in a single PayFast
              checkout and redeem credits across parcels without repeated card payments.
            </p>
          </div>

          <div className="grid grid-cols-1 gap-5 md:grid-cols-3">
            {creditPacks.map((pack) => {
              const packCtaTo = isBillingAdmin
                ? "/app/settings?tab=billing"
                : isAuthenticated
                  ? "/app/map"
                  : "/sign-up";
              return (
                <div
                  key={pack.id}
                  data-testid={`pricing-pack-card-${pack.id}`}
                  className={`flex flex-col justify-between rounded-3xl p-6 backdrop-blur-xl ${
                    pack.popular
                      ? "border-2 border-primary-500/60 bg-surface-900/90 shadow-xl shadow-primary-500/10"
                      : "border border-surface-800 bg-surface-900/60"
                  }`}
                >
                  <div>
                    <div className="mb-2 flex items-center justify-between gap-2">
                      <h4 className="font-display text-lg font-bold text-surface-50">
                        {pack.name}
                      </h4>
                      <span className="rounded border border-state-success-border bg-state-success-bg px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-state-success">
                        Save {pack.savingsPercent}%
                      </span>
                    </div>
                    <div className="mb-1 flex items-baseline gap-2">
                      <span className="font-display text-3xl font-bold text-surface-50">
                        {formatMonthlyZar(pack.priceZar)}
                      </span>
                      <span className="font-mono text-xs text-surface-300">
                        ({formatMonthlyZar(pack.pricePerCreditZar)}/dossier)
                      </span>
                    </div>
                    <p className="mb-3 font-mono text-[11px] text-surface-300">
                      {pack.credits} credits · incl. 15% VAT · saves {formatMonthlyZar(pack.savingsZar)}
                    </p>
                    <p className="mb-5 text-xs leading-relaxed text-surface-300">
                      {pack.tagline}
                    </p>
                  </div>

                  <Link
                    to={packCtaTo}
                    className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      pack.popular
                        ? "bg-primary-600 text-surface-50 hover:bg-primary-500"
                        : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700"
                    }`}
                  >
                    {isBillingAdmin ? `Buy ${pack.credits} credits` : `Get ${pack.name}`}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              );
            })}
          </div>
        </div>

        {/* Partner Promo & Referral Credits Banner */}
        <div
          className="mt-10 grid grid-cols-1 gap-4 rounded-2xl border border-surface-800 bg-surface-900/70 p-5 md:grid-cols-2"
          data-testid="pricing-promo-referral-banner"
        >
          <div className="flex items-start gap-3">
            <Gift className="mt-0.5 h-5 w-5 shrink-0 text-primary-400" aria-hidden="true" />
            <div>
              <h4 className="text-sm font-bold text-surface-50">
                Refer a colleague: Give R50 off, get 1 free dossier credit
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-surface-300">
                Share your workspace referral code from Settings &gt; Billing. New buyers save R50
                on their first qualifying order and your workspace earns 1 free Tier 1 dossier
                credit once payment settles.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <Tag className="mt-0.5 h-5 w-5 shrink-0 text-primary-400" aria-hidden="true" />
            <div>
              <h4 className="text-sm font-bold text-surface-50">
                Partner &amp; industry promo codes supported at checkout
              </h4>
              <p className="mt-1 text-xs leading-relaxed text-surface-300">
                Have a conveyancing, valuation, or agency partner code? Apply it in Settings &gt;
                Billing to validate your discount server-side before PayFast checkout.
              </p>
            </div>
          </div>
        </div>

        {/* Trust footer */}
        <div className="mt-12 flex flex-wrap items-center justify-center gap-4">
          <GeoBadge label="FY2025 bands (this product's own table)" variant="open" />
          <GeoBadge label="EPSG:4326 · WGS84" variant="crs" />
          <GeoBadge label="SHA-256 report fingerprint" variant="tier" />
        </div>
      </div>

      {checkoutOpen &&
        (typeof document !== "undefined"
          ? createPortal(
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={checkoutOpen}
                  onClose={() => setCheckoutOpen(false)}
                  user={user}
                  erfNumber=""
                  suburb=""
                  initialProfile="TIER_1_FACTUAL"
                />
              </Suspense>,
              document.body
            )
          : (
              <Suspense fallback={null}>
                <CommercialSnapshotCheckoutModal
                  isOpen={checkoutOpen}
                  onClose={() => setCheckoutOpen(false)}
                  user={user}
                  erfNumber=""
                  suburb=""
                  initialProfile="TIER_1_FACTUAL"
                />
              </Suspense>
            ))}
    </section>
  );
};
