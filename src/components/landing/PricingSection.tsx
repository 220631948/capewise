/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Data-driven ZAR pricing section for the CapeWise landing page. Renders
 *   PRICING_TIERS from src/data/pricing.ts, derives every annual total and
 *   saving percentage at runtime, and offers an accessible monthly/annual
 *   billing toggle. Every advertised feature carries a feature-registry ID.
 *
 * RESPONSIBILITIES:
 *   - Render 4 tiers (Explorer, Professional, Team, Enterprise)
 *   - Toggle billing interval with role=switch + aria-checked
 *   - Show computed saving % (never a hardcoded, possibly false number)
 *   - Disclose not-yet-available capabilities as "Coming soon"
 *   - Route prospects to /register-tenant
 *
 * ARCHITECTURE ROLE:
 *   Presentational landing-page section mounted on Landing.tsx. Consumes the
 *   canonical pricing module; it is NOT the source of truth for entitlements.
 *
 * KEY ELEMENTS:
 *   - PricingSection (exported React.FC)
 *   - PRICING_TIERS, computeAnnualSavingPercent, computeAnnualTotal
 *
 * DEPENDENCIES:
 *   - react (useState); motion/react; react-router (Link); lucide-react
 *   - @/data/pricing; @/components/landing/spatial/SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: billing interval toggle (monthly vs annual)
 *   Output: rendered pricing grid with direct onboarding links
 *
 * CHANGE NOTES:
 *   - 2026-10-02: full rewrite. Was orphaned (removed from Landing.tsx on
 *     2026-10-01 with no /pricing route ever created) and advertised false
 *     savings ("Save 20%" vs actual 17.9%/18.6%) plus unverifiable features
 *     (dedicated Firestore partition, SAML/Okta SSO, 99.9% SLA, OGC WFS,
 *     offline Python/GeoPandas notebooks, unlimited seats/uploads).
 *   - 2026-10-02: removed all `slate-*` and `text-white` token violations
 *     (AGENTS.md §9) in favour of `surface-*`, `primary-*`, `state-*` tokens.
 *
 * AI AGENT NOTES:
 *   - Never re-introduce hardcoded PLANS or a hardcoded saving percentage;
 *     they must come from src/data/pricing.ts.
 *   - Keep role=switch + aria-checked on the billing toggle (do not revert).
 *   - Do not hardcode CoCT rate factors (AGENTS.md §5).
 * ============================================================
 */
import React, { useState } from "react";
import { motion } from "motion/react";
import { Link } from "react-router";
import { Check, Clock, ArrowRight, CircleCheck } from "lucide-react";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";
import {
  PRICING_TIERS,
  computeAnnualSavingPercent,
  computeAnnualTotal,
} from "@/data/pricing";

const formatZar = (value: number): string => `R ${value.toLocaleString("en-ZA")}`;

export const PricingSection: React.FC = () => {
  const [isAnnual, setIsAnnual] = useState(true);

  return (
    <section
      id="pricing"
      className="relative z-10 border-t border-surface-800/60 bg-surface-950 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="pricing-heading"
    >
      <div className="mx-auto max-w-7xl">
        <SpatialSectionHeader
          eyebrow="Pricing"
          id="pricing-heading"
          title={
            <>
              Honest ZAR pricing,{" "}
              <span className="text-primary-400">sized for how this work is done.</span>
            </>
          }
          subtitle="Every feature listed below maps to a capability CapeWise actually ships. Nothing is padded with features we have not built."
        />

        {/* Billing interval toggle */}
        <div className="mb-12 flex items-center justify-center gap-3">
          <span
            id="billing-monthly-label"
            className={`text-xs font-semibold ${!isAnnual ? "text-surface-100" : "text-surface-400"}`}
          >
            Monthly
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={isAnnual}
            aria-labelledby="billing-monthly-label billing-annual-label"
            onClick={() => setIsAnnual(!isAnnual)}
            className="relative flex min-h-[44px] min-w-[44px] w-12 cursor-pointer items-center rounded-full border border-surface-700 bg-surface-800 p-1 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <span
              aria-hidden="true"
              className={`h-5 w-5 rounded-full bg-primary-500 transition-transform duration-200 ${isAnnual ? "transurface-x-5" : "transurface-x-0"}`}
            />
          </button>
          <span
            id="billing-annual-label"
            className={`flex items-center gap-1.5 text-xs font-semibold ${isAnnual ? "text-surface-100" : "text-surface-400"}`}
          >
            Annual
          </span>
        </div>

        {/* Tier cards */}
        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 xl:grid-cols-4">
          {PRICING_TIERS.map((tier, idx) => {
            const monthlyPrice = tier.monthlyPriceZar;
            const annualPrice = tier.annualMonthlyPriceZar ?? 0;
            const shownPrice = isAnnual ? annualPrice : (monthlyPrice ?? 0);
            const saving = computeAnnualSavingPercent(monthlyPrice ?? 0, annualPrice);

            return (
              <motion.div
                key={tier.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: idx * 0.08, duration: 0.4 }}
                className={`relative flex flex-col rounded-3xl border p-6 sm:p-7 backdrop-blur-sm ${
                  tier.highlighted
                    ? "border-primary-500/60 bg-surface-900/90 shadow-elevation-2"
                    : "border-surface-800/70 bg-surface-900/60"
                }`}
              >
                <div className="mb-5">
                  <div className="mb-3 flex items-center justify-between gap-2">
                    <h3 className="font-display text-lg font-bold text-surface-100">
                      {tier.name}
                    </h3>
                    {tier.badge && (
                      <span
                        className={`rounded border px-2 py-0.5 font-mono text-[10px] font-bold uppercase ${
                          tier.highlighted
                            ? "border-primary-500/50 bg-primary-500/15 text-primary-300"
                            : "border-surface-700 bg-surface-800 text-surface-300"
                        }`}
                      >
                        {tier.badge}
                      </span>
                    )}
                  </div>
                  <p className="text-xs leading-relaxed text-surface-300">
                    {tier.description}
                  </p>
                </div>

                {/* Price */}
                <div className="mb-5 border-b border-surface-800/70 pb-5">
                  {monthlyPrice === null ? (
                    <div className="font-display text-2xl font-extrabold text-surface-100">
                      Custom
                    </div>
                  ) : monthlyPrice === 0 ? (
                    <div className="font-display text-2xl font-extrabold text-surface-100">
                      Free
                    </div>
                  ) : (
                    <>
                      <div className="flex items-baseline gap-1">
                        <span className="font-mono text-xs text-surface-400">ZAR</span>
                        <span className="font-mono text-4xl font-extrabold text-surface-100">
                          {formatZar(shownPrice)}
                        </span>
                        <span className="text-xs text-surface-400">/ seat / mo</span>
                      </div>
                      {saving > 0 && (
                        <p className="mt-1 font-mono text-[11px] font-semibold text-state-success">
                          {isAnnual
                            ? `Billed annually — ${formatZar(computeAnnualTotal(annualPrice))} / yr (save ${saving}%)`
                            : `${formatZar(computeAnnualTotal(monthlyPrice))} / yr · save ${saving}% when billed annually`}
                        </p>
                      )}
                    </>
                  )}
                  <p className="mt-2 font-mono text-[11px] text-surface-400">
                    {tier.seats === "custom"
                      ? "Custom seat count"
                      : `${tier.seats} seat${tier.seats > 1 ? "s" : ""}`}
                  </p>
                </div>

                {/* Included features */}
                <ul className="mb-5 space-y-2.5">
                  {tier.features.map((feature) => (
                    <li
                      key={feature.label}
                      className="flex items-start gap-2.5 text-xs leading-relaxed text-surface-200"
                    >
                      <Check
                        className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary-400"
                        aria-hidden="true"
                      />
                      <span>{feature.label}</span>
                    </li>
                  ))}
                </ul>

                {/* Honest "not yet available" disclosures */}
                {tier.comingSoon.length > 0 && (
                  <ul className="mb-6 space-y-2 border-t border-surface-800/70 pt-4">
                    {tier.comingSoon.map((item) => (
                      <li
                        key={item}
                        className="flex items-start gap-2.5 text-[11px] leading-relaxed text-surface-400"
                      >
                        <Clock
                          className="mt-0.5 h-3.5 w-3.5 shrink-0 text-state-warning/80"
                          aria-hidden="true"
                        />
                        <span>Coming soon: {item}</span>
                      </li>
                    ))}
                  </ul>
                )}

                <div className="mt-auto">
                  <Link
                    to={tier.cta.href}
                    className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      tier.highlighted
                        ? "bg-primary-600 text-surface-50 shadow-elevation-1 hover:bg-primary-500 active:scale-95"
                        : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700"
                    }`}
                  >
                    {tier.cta.label}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </motion.div>
            );
          })}
        </div>

        {/* Trust + disclosure footer */}
        <div className="mt-10 space-y-4">
          <div className="flex flex-wrap items-center justify-center gap-4">
            <GeoBadge label="Prices in ZAR" variant="crs" />
            <GeoBadge label="EPSG:4326 Verified" variant="crs" />
            <GeoBadge label="City of Cape Town open data" variant="authority" />
          </div>
          <p className="mx-auto flex max-w-3xl items-start justify-center gap-2 text-center text-[11px] leading-relaxed text-surface-400">
            <CircleCheck
              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-state-success"
              aria-hidden="true"
            />
            <span>
              In-app billing is not enabled yet — trials and plans are provisioned by the
              CapeWise team, so no payment is taken on this page. Prices and annual savings
              are shown exactly as calculated.
            </span>
          </p>
        </div>
      </div>
    </section>
  );
};

export default PricingSection;
