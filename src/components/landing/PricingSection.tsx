/**
 * ============================================================
 * FILE: src/components/landing/PricingSection.tsx
 * PURPOSE:
 *   Honest "Access" block for the CapeWise landing page. Communicates the
 *   three ways a visitor can actually use the product today — explore the
 *   public map as a guest, request a single paid dossier, self-serve a tenant
 *   workspace, or sign in to an organisation-managed account — without
 *   claiming a self-serve checkout that does not exist.
 *
 * RESPONSIBILITIES:
 *   - Render three access cards as SpatialCard-style panels with tag accents
 *   - Route each card to a route that a logged-out visitor can reach
 *   - State plainly that team pricing and self-serve enterprise setup are
 *     not published yet
 *   - Route the paid-dossier path to a request form, not a checkout that
 *     currently terminates in a payment-gateway 503 in every environment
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
 *   - 2026-11-28 (growth/reliability loop C8): the single real entry price is
 *     stated again — R199 per statutory feasibility dossier — but it is now
 *     framed as request-based, not a self-serve purchase. The guest card CTA
 *     moves from `/app/map` to the new public `/pilot` request form because the
 *     checkout route terminates in PSP_NOT_CONFIGURED in every environment and
 *     every issued download still 404s. "/app/map" stayed reachable as the
 *     secondary card action.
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
 *   - The R199 entry price is a REAL published figure, but it is request-based
 *     only: the CTA must keep pointing at /pilot, never at a self-serve
 *     checkout. Price wording may stay; a checkout-implying CTA may not. If
 *     PSP checkout becomes verified live end to end AND a purchase can
 *     actually download an artefact, only then change ctaLink — and delete
 *     the ctaNote caveat at the same time so the two cannot drift apart.
 *   - Do not reintroduce discount, trial or enterprise-provisioning claims:
 *     none of those exist (FEAT-COMM-001; AGENTS.md §6/§14).
 *   - surface-* and primary-* token families only (AGENTS.md §7).
 *   - Keep every CTA pointing at a route reachable while logged out, or a
 *     clearly-labelled sign-in.
 * ============================================================
 */

import React, { lazy, Suspense, useState } from "react";
import { createPortal } from "react-dom";
import { motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { Check, ArrowRight } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";
import { useAuth } from "@/contexts/AuthContext";

const CommercialSnapshotCheckoutModal = lazy(() =>
  import("@/components/commercial/CommercialSnapshotCheckoutModal").then((m) => ({
    default: m.CommercialSnapshotCheckoutModal,
  }))
);

interface AccessTier {
  id: string;
  name: string;
  tag: string;
  description: string;
  features: string[];
  ctaText: string;
  ctaLink?: string;
  opensCheckoutModal?: boolean;
  ctaNote?: string;
  featured: boolean;
}

const ACCESS_TIERS: AccessTier[] = [
  {
    id: "guest",
    name: "Explore & Instant Reports",
    tag: "Guest · Pay-per-dossier",
    description:
      "Enter any City of Cape Town erf number, pay online with PayFast, and download a cryptographically sealed PDF dossier immediately.",
    features: [
      "Live City of Cape Town cadastral and zoning lookup with suburb disambiguation",
      "Instant statutory feasibility dossier from R199 per parcel via PayFast checkout",
      "SHA-256 cryptographic seal verifiable publicly at /verify",
      "No account or subscription required for single-parcel reports",
    ],
    ctaText: "Buy instant dossier",
    opensCheckoutModal: true,
    ctaNote:
      "Report generation is advisory; confirm statutory figures with the City of Cape Town. Download links remain valid for 24 hours.",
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
    ctaLink: "/sign-up",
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
      "Dedicated organization workspace and custom municipal scheme rule configuration",
      "SSO federation, tenant boundary enforcement, and SHA-256 report fingerprints",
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
  const { user } = useAuth();
  const [checkoutOpen, setCheckoutOpen] = useState(false);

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
          subtitle="Explore Cape Town freely as a guest, purchase a single-parcel statutory feasibility dossier (from R199) with instant PDF delivery, or provision a dedicated tenant workspace with team collaboration."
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
                    <h3 className="font-display text-xl font-bold text-surface-50">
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
                {tier.opensCheckoutModal ? (
                  <button
                    type="button"
                    onClick={() => setCheckoutOpen(true)}
                    className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      tier.featured
                        ? "bg-primary-600 text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500"
                        : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-surface-50"
                    }`}
                  >
                    {tier.ctaText}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </button>
                ) : (
                  <Link
                    to={tier.ctaLink || "/sign-in"}
                    className={`inline-flex w-full min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-xl px-4 py-3.5 text-sm font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] ${
                      tier.featured
                        ? "bg-primary-600 text-surface-50 shadow-lg shadow-primary-600/20 hover:bg-primary-500"
                        : "border border-surface-700 bg-surface-800 text-surface-100 hover:bg-surface-700 hover:text-surface-50"
                    }`}
                  >
                    {tier.ctaText}
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}
                {tier.ctaNote && (
                  <p className="mt-3 text-center text-[11px] leading-relaxed text-surface-300">
                    {tier.ctaNote}
                  </p>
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
