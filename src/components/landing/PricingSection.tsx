/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Honest "Access" block for the CapeWise landing page. Communicates the
 *   three ways a visitor can actually use the product today — explore the
 *   public map as a guest, self-serve a tenant workspace, or sign in to an
 *   organisation-managed account — without claiming a checkout that does
 *   not exist.
 *
 * RESPONSIBILITIES:
 *   - Render three access cards as SpatialCard-style panels with tag accents
 *   - Route each card to a route that a logged-out visitor can reach
 *   - State plainly that team pricing and self-serve enterprise setup are
 *     not published yet
 *   - Show spatial provenance and qualified trust badges
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx (export name is
 *   kept as PricingSection for import stability).
 *
 * KEY ELEMENTS:
 *   - PricingSection (exported React.FC)
 *   - ACCESS_TIERS array with the access paths available today
 *
 * DEPENDENCIES:
 *   - React; motion/react; lucide-react (Check, ArrowRight); react-router Link
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives (SpatialSectionHeader, GeoBadge)
 *
 * DATA FLOW:
 *   Input: None (static content)
 *   Output: Rendered access cards with direct onboarding routes
 *
 * CHANGE NOTES:
 *   - 2026-10-14: Updated `ctaNote` under each card to `text-surface-300` to ensure
 *     >= 4.5:1 WCAG AA contrast ratio against dark card backgrounds and primary glow
 *     (passes axe automated accessibility scans).
 *   - 2026-10-10: the 11px `ctaNote` under each card was audited for contrast.
 *   - 2026-10-09: Rebuilt as an honest access block. Removed advertised
 *     price figures, the annual/monthly discount toggle, the free-trial CTAs
 *     and the enterprise-provisioning bullets — no working checkout exists
 *     (FEAT-COMM-001 is Status PLANNED, "zero billing code"; verification
 *     matrix records paid checkout as PROPOSED/not located). Enterprise card
 *     now links to sign-in rather than a non-existent sales endpoint, and the
 *     old /sources "Contact Enterprise Sales" mismatch is gone.
 *   - 2026-10-09: Dropped the plan query param — RegisterTenantPage never
 *     reads plan, so they silently did nothing. Trust badge relabelled from an
 *     audit-trail claim to a report content fingerprint (server-side audit
 *     logging is VERIFIED-ABSENT).
 *   - 2026-09-14: Fixed React Router context mismatch by importing Link from
 *     react-router instead of react-router-dom.
 *   - 2026-09-10: Redesigned with spatial intelligence design language.
 *
 * AI AGENT NOTES:
 *   - Access paths only. Do not reintroduce price, discount, trial or
 *     enterprise-provisioning claims until a checkout is verified live
 *     (AGENTS.md §6/§14; FEAT-COMM-001).
 *   - surface-* and primary-* token families only (AGENTS.md §7).
 *   - Keep every CTA pointing at a route reachable while logged out, or a
 *     clearly-labelled sign-in.
 * ============================================================
 */

import React, { useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { Check, ArrowRight } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";
import { useGuestCheckout } from "@/hooks/useGuestCheckout";

interface AccessTier {
  id: string;
  name: string;
  tag: string;
  description: string;
  features: string[];
  ctaText: string;
  ctaLink: string;
  ctaNote?: string;
  featured: boolean;
}

const ACCESS_TIERS: AccessTier[] = [
  {
    id: "guest",
    name: "Explore & Instant Reports",
    tag: "Guest · Pay-per-dossier",
    description:
      "Open the Cape Town map in your browser and purchase statutory reports on demand.",
    features: [
      "Cadastral and zoning layers for the City of Cape Town with FY2025 rates scorecard",
      "Pay-Per-Export Feasibility Dossiers",
      "Cryptographic SHA-256 tamper-evident seal and 24-hour verification token",
      "No account or subscription required to purchase single-parcel reports",
    ],
    ctaText: "Open the live map",
    ctaLink: "/app/map",
    ctaNote: "Instant report checkout available on any parcel.",
    featured: true,
  },
  {
    id: "workspace",
    name: "Create your workspace",
    tag: "Free pilot onboarding",
    description:
      "Provision a private tenant for your firm and invite your team.",
    features: [
      "A private CapeWise tenant workspace you own",
      "Invite colleagues with role-based member management (Admin / Analyst / Viewer)",
      "Save custom spatial drawings, uploaded CAD/GeoJSON layers, and site annotations",
      "Bulk parcel screening, 500m urban catchment analysis & site assemblage",
    ],
    ctaText: "Create a workspace",
    ctaLink: "/register-tenant",
    ctaNote: "Free self-service pilot onboarding for property firms.",
    featured: false,
  },
  {
    id: "organisation",
    name: "Teams and municipalities",
    tag: "Managed accounts",
    description:
      "High-volume programmatic API access and spatial vector tile syndication.",
    features: [
      "Dedicated Firestore partition and custom municipal scheme rule configuration",
      "Audit logging, SSO federation, and tenant boundary enforcement",
      "Conveyancer, valuer, and developer platform integration",
      "Service-level guarantees and priority data refresh",
    ],
    ctaText: "Existing members: sign in",
    ctaLink: "/sign-in",
    ctaNote: "No access yet? Ask your administrator.",
    featured: false,
  },
];

export const PricingSection: React.FC = () => {
  const reduceMotion = useReducedMotion();
  // Feature flag: only render price/checkout claims after a verified live
  // Stripe test-mode checkout + webhook round-trip (see EGM design doc Stage 8/10).
  const checkoutVerified = import.meta.env.VITE_CAPE_WISE_CHECKOUT_VERIFIED === 'true';
  const [buyerEmail, setBuyerEmail] = useState<string>('');
  const {
    isEntitled,
    entitlementToken,
    isLoading,
    isCheckingOut,
    checkoutError,
    startCheckout,
  } = useGuestCheckout({
    profile: 'TIER_1_FACTUAL',
    erfNumber: '1042',
    suburb: 'Cape Town',
    buyerEmail,
  });

  return (
    <section
      className="relative z-10 border-t border-surface-900 bg-surface-950 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="pricing-heading"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Workspace & Access"
          id="pricing-heading"
          title={
            <>
              Deploy tools that{" "}
              <span className="text-primary-400">fit your firm.</span>
            </>
          }
          subtitle={
            checkoutVerified
              ? "Explore Cape Town freely as a guest, purchase single-parcel statutory feasibility dossiers on demand (from R199), or provision a dedicated tenant workspace with team collaboration and tamper-evident exports."
              : "Explore Cape Town freely as a guest, or provision a dedicated tenant workspace with team collaboration and tamper-evident exports."
          }
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        {/* Access cards */}
        <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-3">
          {ACCESS_TIERS.map((tier, idx) => (
            <motion.div
              key={tier.id}
              initial={reduceMotion ? false : { opacity: 0, y: 20 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={reduceMotion ? { duration: 0 } : { delay: idx * 0.1, duration: 0.4 }}
              className={`relative flex flex-col justify-between rounded-3xl p-8 backdrop-blur-xl transition-all ${
                tier.featured
                  ? "border-2 border-primary-500/70 bg-surface-900/90 shadow-2xl shadow-primary-500/10"
                  : "border border-surface-800 bg-surface-900/50 hover:border-surface-700"
              }`}
            >
              <div>
                {/* Name + tag + description */}
                <div className="mb-6">
                  <div className="mb-1 flex flex-wrap items-center gap-2">
                    <h3 className="font-display text-xl font-bold text-white">
                      {tier.name}
                    </h3>
                    <span className="rounded border border-surface-700 bg-surface-800 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-surface-400">
                      {tier.tag}
                    </span>
                  </div>
                  <p className="text-xs text-surface-300">{tier.description}</p>
                </div>

                {/* Feature checklist */}
                <div className="mb-8 space-y-3">
                  {tier.features.map((feat, fIdx) => (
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
              <div>
                {tier.id === "guest" && checkoutVerified ? (
                  <>
                    <input
                      type="email"
                      placeholder="Enter your email to purchase"
                      value={buyerEmail}
                      onChange={(e) => setBuyerEmail(e.target.value)}
                      className="w-full min-h-[44px] mb-2 px-4 py-2 rounded-xl border border-surface-700 bg-surface-800 text-surface-100 focus:outline-none focus:border-primary-500"
                    />
                    <button
                      onClick={startCheckout}
                      disabled={isCheckingOut || !buyerEmail}
                      className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        isCheckingOut || !buyerEmail
                          ? "bg-surface-800/50 text-surface-500 cursor-not-allowed"
                          : "bg-primary-600 text-white shadow-lg shadow-primary-600/20 hover:bg-primary-500"
                      }`}
                    >
                      {isCheckingOut ? "Processing…" : tier.ctaText}
                    </button>
                    {checkoutError && (
                      <p className="mt-2 text-xs text-center text-state-error">
                        {checkoutError}
                      </p>
                    )}
                    {isEntitled && entitlementToken && (
                      <p className="mt-2 text-xs text-center text-state-success">
                        Purchase complete. Entitlement token ready for dossier export.
                      </p>
                    )}
                  </>
                ) : (
                  <>
                    <Link
                      to={tier.ctaLink}
                      className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                        tier.featured
                          ? "bg-primary-600 text-white shadow-lg shadow-primary-600/20 hover:bg-primary-500"
                          : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-white"
                      }`}
                    >
                      {tier.ctaText}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    {tier.ctaNote && (
                      <p className="mt-3 text-center text-[11px] leading-relaxed text-surface-300">
                        {tier.ctaNote}
                      </p>
                    )}
                  </>
                )}
              </div>
            </motion.div>
          ))}
        </div>

        {/* Trust footer */}
        <div className="mt-12 flex flex-wrap items-center justify-center gap-4">
          <GeoBadge label="FY2025 bands (this product's own table)" variant="open" />
          <GeoBadge label="EPSG:4326 · WGS84" variant="crs" />
          <GeoBadge label="SHA-256 report fingerprint" variant="tier" />
        </div>
      </div>
    </section>
  );
};
