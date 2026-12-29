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
 *   - Never hardcode or duplicate plan prices; always source from listPublicPlans().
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
import { Check, ArrowRight } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";
import { useOptionalAuth } from "@/contexts/AuthContext";
import { useCommercialCapabilities } from "@/hooks/useCommercialCapabilities";
import { canManageBilling } from "@/lib/roles";
import {
  isPaidPlanTier,
  listPublicPlans,
  type SubscriptionPlanDefinition,
} from "@/services/billing/planCatalog";

const CommercialSnapshotCheckoutModal = lazy(() =>
  import("@/components/commercial/CommercialSnapshotCheckoutModal").then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

const GUEST_DOSSIER_FEATURES_LIVE = [
  "Live City of Cape Town cadastral and zoning lookup with suburb disambiguation",
  "Instant statutory feasibility dossier from R199 per parcel via PayFast checkout",
  "SHA-256 cryptographic seal verifiable publicly at /verify",
  "No account or subscription required for single-parcel reports",
] as const;

const GUEST_DOSSIER_FEATURES_PRELAUNCH = [
  "Live City of Cape Town cadastral and zoning lookup with suburb disambiguation",
  "Single-parcel statutory feasibility dossier from R199 per parcel on request",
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
  options: { isAuthenticated: boolean; isBillingAdmin: boolean; checkoutEnabled?: boolean }
): SubscriptionPlanCta {
  const isPaid = isPaidPlanTier(plan.id);
  const checkoutEnabled = options.checkoutEnabled ?? true;

  if (options.isBillingAdmin) {
    return {
      to: isPaid ? `/app/settings?tab=billing&plan=${plan.id}` : "/app/settings?tab=billing",
      label: plan.monthlyPriceZar === 0 ? "Manage in Billing" : `Choose ${plan.name}`,
      note:
        isPaid && !checkoutEnabled
          ? "Review plan limits or request pre-launch workspace activation in Settings > Billing."
          : "Self-serve PayFast checkout and VAT receipts in Settings > Billing.",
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
    to: isPaid ? `/sign-up?plan=${plan.id}` : "/sign-up",
    label: plan.monthlyPriceZar === 0 ? "Start free pilot" : `Start with ${plan.name}`,
    note:
      plan.monthlyPriceZar === 0
        ? "Free self-serve workspace onboarding — no card required."
        : !checkoutEnabled
          ? "Create a workspace to review plan limits or request pre-launch activation in Settings > Billing."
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
  const { checkoutEnabled, fallbackRoute } = useCommercialCapabilities();
  const publicPlans = listPublicPlans();
  const guestDossierFeatures = checkoutEnabled
    ? GUEST_DOSSIER_FEATURES_LIVE
    : GUEST_DOSSIER_FEATURES_PRELAUNCH;
  const prelaunchDossierHref = `${fallbackRoute}?intent=single_dossier&source=pricing_section`;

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
          subtitle="Buy a single-parcel statutory feasibility dossier instantly as a guest (from R199), or launch a CapeWise workspace with transparent monthly ZAR plans and self-serve PayFast billing."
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
                <span
                  className={
                    checkoutEnabled
                      ? "rounded border border-primary-500/40 bg-primary-500/15 px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-primary-300"
                      : "rounded border border-state-warning/40 bg-state-warning-bg px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-state-warning"
                  }
                >
                  {checkoutEnabled ? "Guest · Pay-per-dossier" : "Pre-launch · Request dossier"}
                </span>
                <span className="font-mono text-sm font-bold text-primary-400">
                  From R199 / parcel
                </span>
              </div>
              <p className="mb-4 text-xs leading-relaxed text-surface-300">
                {checkoutEnabled
                  ? "Enter any City of Cape Town erf number, pay online with PayFast, and download a cryptographically sealed PDF dossier immediately."
                  : "Online checkout is currently in pre-launch mode. Submit any City of Cape Town erf number to request a cryptographically sealed PDF dossier by email."}
              </p>
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {guestDossierFeatures.map((feat, fIdx) => (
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
              {checkoutEnabled ? (
                <button
                  type="button"
                  onClick={() => setCheckoutOpen(true)}
                  className="inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-3.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-all hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Buy instant dossier
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </button>
              ) : (
                <Link
                  to={prelaunchDossierHref}
                  data-testid="pricing-prelaunch-dossier-link"
                  className="inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl bg-primary-600 px-4 py-3.5 text-sm font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-all hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Request feasibility dossier
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              )}
              <p className="mt-3 text-center text-[11px] leading-relaxed text-surface-300">
                {checkoutEnabled
                  ? "Report generation is advisory; confirm statutory figures with the City of Cape Town. Download links remain valid for 24 hours."
                  : "Online checkout is currently in pre-launch mode. Requests are confirmed by email; report generation is advisory."}
              </p>
            </div>
          </div>
        </motion.div>

        {/* Canonical Monthly ZAR Workspace Subscription Tiers */}
        <div
          className="grid grid-cols-1 items-stretch gap-6 sm:grid-cols-2 lg:grid-cols-4"
          data-testid="zar-plan-grid"
        >
          {publicPlans.map((plan, idx) => {
            const cta = resolveSubscriptionPlanCta(plan, {
              isAuthenticated,
              isBillingAdmin,
              checkoutEnabled,
            });
            const isPopular = Boolean(plan.popular);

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

                    {/* Monthly ZAR Price */}
                    <div className="mb-2 flex items-baseline gap-1">
                      <span className="font-display text-3xl font-bold tracking-tight text-surface-50">
                        {formatMonthlyZar(plan.monthlyPriceZar)}
                      </span>
                      {plan.billingCycle === "monthly" ? (
                        <span className="font-mono text-xs text-surface-300">/mo</span>
                      ) : (
                        <span className="font-mono text-xs text-surface-300">free</span>
                      )}
                    </div>
                    <p className="text-[11px] font-mono text-surface-400">
                      {plan.billingCycle === "monthly"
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
