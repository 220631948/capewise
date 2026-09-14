/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Transparent enterprise pricing & tier selection section for CapeWise
 *   landing page. Redesigned with spatial intelligence design language —
 *   pricing tiers as SpatialCard instances with layer-coded accents, GIS
 *   feature chips, and spatial telemetry provenance footer.
 *
 * RESPONSIBILITIES:
 *   - Render three pricing tiers with ZAR monthly/annual breakdowns
 *   - Annual/Monthly billing toggle (role=switch + aria-checked)
 *   - Route prospective clients to registration with preselected plan
 *   - Display spatial data source provenance
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx.
 *
 * KEY ELEMENTS:
 *   - PricingSection (exported React.FC)
 *   - PLANS array with verified tier specifications
 *
 * DEPENDENCIES:
 *   - React (useState); motion/react; lucide-react; react-router Link
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: Billing interval toggle (Monthly vs Annual)
 *   Output: Rendered pricing table with direct onboarding routes
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Fixed React Router context mismatch by importing Link from react-router instead of react-router-dom.
 *   - 2026-09-10: Redesigned with spatial intelligence design language.
 *     SpatialSectionHeader, LayerChip accents on popular plan.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical import.
 *   - 2026-09-05 a11y: removed competing aria-label on switch.
 *
 * AI AGENT NOTES:
 *   - Toggle MUST keep role=switch + aria-checked (do not revert)
 *   - surface-* and primary-* token families only (AGENTS.md §9)
 *   - Do not hardcode CoCT rate factors (AGENTS.md §5)
 * ============================================================
 */

import React, { useState } from "react";
import { motion } from "motion/react";
import { Link } from "react-router";
import { Check, Sparkles, ArrowRight, ShieldCheck } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";

interface PricingPlan {
  id: string;
  name: string;
  badge: string;
  priceMonthly: number | null;
  priceAnnualMonthly: number | null;
  description: string;
  features: string[];
  ctaText: string;
  ctaLink: string;
  popular: boolean;
}

const PLANS: PricingPlan[] = [
  {
    id: "analyst",
    name: "Analyst Pro",
    badge: "Individual License",
    priceMonthly: 1450,
    priceAnnualMonthly: 1190,
    description:
      "Ideal for independent property valuers, appraisers, and solo GIS researchers.",
    features: [
      "1 Dedicated Analyst Seat",
      "Unlimited Statutory Valuation lookups (GV2025)",
      "Turf.js 500m/1000m Geodesic Buffer Analysis",
      "Algolia Cadastre & Suburb Search (Cmd+K)",
      "Standard CSV & GeoJSON data exports",
      "Standard Community Support",
    ],
    ctaText: "Start 14-Day Free Trial",
    ctaLink: "/register-tenant?plan=analyst",
    popular: false,
  },
  {
    id: "studio",
    name: "Studio Team",
    badge: "Most Popular",
    priceMonthly: 4850,
    priceAnnualMonthly: 3950,
    description:
      "Built for property development firms, conveyancing practices, and urban consultancies.",
    features: [
      "Up to 5 Team Seats with Role-Based Access",
      "Multi-Parcel Site Assembly & Boundary Merging",
      "Cryptographic SHA-256 Sealed Due Diligence PDFs",
      "Offline Python/GeoPandas Notebook Generation",
      "Unlimited Custom Layer & Shapefile Uploads",
      "Priority Technical & Spatial Data Support",
    ],
    ctaText: "Start Team Free Trial",
    ctaLink: "/register-tenant?plan=studio",
    popular: true,
  },
  {
    id: "enterprise",
    name: "Enterprise / Municipal",
    badge: "Full Platform",
    priceMonthly: null,
    priceAnnualMonthly: null,
    description:
      "For municipal authorities, large REITs, and enterprise property portfolios.",
    features: [
      "Unlimited Seats & Custom Sub-Tenancies",
      "Dedicated Private Firestore DB Partition",
      "Direct ArcGIS REST / OGC WFS API Streaming",
      "Custom Spatial Data Connectors & Integrations",
      "Custom SSO (SAML / Okta) & Audit Logging",
      "99.9% SLA & Dedicated Account Engineer",
    ],
    ctaText: "Contact Enterprise Sales",
    ctaLink: "/sources",
    popular: false,
  },
];

export const PricingSection: React.FC = () => {
  const [isAnnual, setIsAnnual] = useState(true);

  return (
    <section
      className="relative z-10 border-t border-surface-900 bg-surface-950 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="pricing-heading"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Transparent Subscription"
          id="pricing-heading"
          title={
            <>
              Predictable plans for{" "}
              <span className="text-primary-400">every team scale.</span>
            </>
          }
          subtitle="Full access to verified City of Cape Town cadastre, statutory rates models, and spatial analytics."
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        {/* Billing toggle */}
        <div className="mb-12 flex items-center justify-center gap-3">
          <span
            id="billing-monthly-label"
            className={`text-xs font-semibold ${!isAnnual ? "text-white" : "text-surface-400"}`}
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
            <div
              aria-hidden="true"
              className={`h-5 w-5 rounded-full bg-primary-600 transition-transform duration-200 ${isAnnual ? "translate-x-5" : "translate-x-0"}`}
            />
          </button>
          <span
            id="billing-annual-label"
            className={`flex items-center gap-1.5 text-xs font-semibold ${isAnnual ? "text-white" : "text-surface-400"}`}
          >
            Annual Billing
            <span className="rounded-full border border-state-success/30 bg-state-success/20 px-2 py-0.5 font-mono text-[10px] font-bold text-state-success">
              Save 20%
            </span>
          </span>
        </div>

        {/* Pricing cards */}
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-3">
          {PLANS.map((plan, idx) => {
            const price = isAnnual ? plan.priceAnnualMonthly : plan.priceMonthly;
            return (
              <motion.div
                key={plan.id}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: idx * 0.1, duration: 0.4 }}
                className={`relative flex flex-col justify-between rounded-3xl p-8 backdrop-blur-xl transition-all ${
                  plan.popular
                    ? "border-2 border-primary-500/70 bg-surface-900/90 shadow-2xl shadow-primary-500/10"
                    : "border border-surface-800 bg-surface-900/50 hover:border-surface-700"
                }`}
              >
                {/* Popular badge */}
                {plan.popular && (
                  <div className="absolute -top-3.5 left-1/2 -translate-x-1/2 flex items-center gap-1 rounded-full bg-primary-600 px-3.5 py-1 font-mono text-[11px] font-bold uppercase text-white shadow-md">
                    <Sparkles className="h-3 w-3" aria-hidden="true" />
                    {plan.badge}
                  </div>
                )}

                <div>
                  {/* Plan name + description */}
                  <div className="mb-4">
                    <div className="mb-1 flex items-center gap-2">
                      <h3 className="font-display text-xl font-bold text-white">
                        {plan.name}
                      </h3>
                      {!plan.popular && (
                        <span className="rounded border border-surface-700 bg-surface-800 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-surface-400">
                          {plan.badge}
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-surface-300">{plan.description}</p>
                  </div>

                  {/* Price */}
                  <div className="mb-6 border-b border-surface-800 pb-6">
                    {price !== null ? (
                      <>
                        <div className="flex items-baseline gap-1">
                          <span className="font-mono text-xs text-surface-300">ZAR</span>
                          <span className="font-mono text-4xl font-extrabold text-white">
                            R {price.toLocaleString()}
                          </span>
                          <span className="text-xs text-surface-300">/ seat / mo</span>
                        </div>
                        {isAnnual && (
                          <p className="mt-1 font-mono text-[11px] font-semibold text-state-success">
                            Billed annually (R {(price * 12).toLocaleString()} / yr)
                          </p>
                        )}
                      </>
                    ) : (
                      <div className="font-display text-3xl font-extrabold text-white">
                        Custom Enterprise
                      </div>
                    )}
                  </div>

                  {/* Feature checklist */}
                  <div className="mb-8 space-y-3">
                    {plan.features.map((feat, fIdx) => (
                      <div
                        key={fIdx}
                        className="flex items-start gap-2.5 text-xs text-surface-200"
                      >
                        <Check
                          className="mt-0.5 h-4 w-4 shrink-0 text-primary-400"
                          aria-hidden="true"
                        />
                        {feat}
                      </div>
                    ))}
                  </div>
                </div>

                {/* CTA */}
                <Link
                  to={plan.ctaLink}
                  className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                    plan.popular
                      ? "bg-primary-600 text-white shadow-lg shadow-primary-600/20 hover:scale-105 hover:bg-primary-500 active:scale-95"
                      : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-white"
                  }`}
                >
                  {plan.ctaText}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
              </motion.div>
            );
          })}
        </div>

        {/* Trust footer */}
        <div className="mt-12 flex flex-wrap items-center justify-center gap-4">
          <GeoBadge label="GV2025 Statutory Roll" variant="authority" icon={ShieldCheck} />
          <GeoBadge label="EPSG:4326 Verified" variant="crs" />
          <GeoBadge label="SHA-256 Audit Trail" variant="tier" />
        </div>
      </div>
    </section>
  );
};
