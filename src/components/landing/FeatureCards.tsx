/**
 * ============================================================
 * FILE: src/components/landing/FeatureCards.tsx
 * PURPOSE:
 *   Landing-page feature grid showcasing CapeWise core capabilities
 *   using the spatial intelligence design language. Six enterprise
 *   pillars rendered as SpatialCard primitives with layer-coded accents,
 *   GIS metadata chips, and spatial depth hover effects.
 *
 * RESPONSIBILITIES:
 *   - Render six feature cards with spatial intelligence copy limited to what
 *     the repository substantiates
 *   - Apply zoning-coded accent colours per feature domain
 *   - Display technical GIS metadata chips (EPSG, Turf.js, etc.)
 *   - Provide CTA links that are either guest-reachable (/app/map) or labelled
 *     sign-in required (auth-gated workspace routes)
 *   - Animate scroll-triggered entrance with staggered delays
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under / (ADR-0007). Positioned after
 *   CustomerSolutionsSection; before PricingSection.
 *
 * KEY ELEMENTS:
 *   - FeatureCards (exported React.FC)
 *   - FEATURES array with 6 repository-substantiated platform capabilities
 *
 * DEPENDENCIES:
 *   - motion/react (motion)
 *   - lucide-react icons; react-router (Link)
 *   - @/components/landing/spatial/SpatialCard
 *   - @/components/landing/spatial/SpatialPrimitives (LayerChip, SpatialSectionHeader, GeoBadge)
 *   - @/components/landing/DataSourceChip
 *
 * DATA FLOW:
 *   Input: None (static marketing copy)
 *   Output: Rendered feature grid with interactive CTAs
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Added three guest-reachable discovery cards for /second-dwelling,
 *     /str-screener, and /app/suburbs with advisory-only copy and >=44px CTAs.
 *   - 2026-10-09 truthfulness pass: third-party product names removed from the
 *     H2 and card titles. "ArcGIS Pro" names a desktop product with no
 *     integration here — the reality is Turf.js plus an Esri REST/FeatureServer
 *     proxy, and the selection tools are Pro-*inspired
 *     (src/hooks/useSpatialSelection.ts:5). "Salesforce" has no integration
 *     code anywhere in src/, server.ts or functions/src; the real fact is a
 *     ten-stage kanban (src/pages/app/DealsPage.tsx:40,153).
 *   - 2026-10-09: satellite card restated. /api/earth-engine/* routes exist
 *     (server.ts:5324,5346,5384) but report earth-engine-not-implemented
 *     (:5443-5458); the working imagery path is STAC/Sentinel-2 NDVI
 *     (src/agent-core/tools/stacSentinelNdvi.ts). Marked beta; the "direct live
 *     proxying" claim and the unsupported "Google Places" chip were removed.
 *   - 2026-10-09: valuation card no longer claims a statutory roll lookup —
 *     the public FeatureServer carries no valuation fields and the band table
 *     is a model, not an enacted tariff (AGENTS.md §5). Hardcoded
 *     residential-exemption rand figure and the "Audit Trail" chip removed;
 *     server-side audit logging is VERIFIED-ABSENT
 *     (docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md:44).
 *   - 2026-10-09: provenance title restated as a per-export SHA-256 content
 *     fingerprint; absolute-completeness wording and implied
 *     Surveyor-General endorsement removed (REP-001 PARTIAL, :36).
 *   - 2026-10-10: that entry said "of the exact bytes", which is wrong and contradicted
 *     the card's own body copy — `ReportPreflightService.ts:256,292` hash
 *     `JSON.stringify(payloadToHash)` and `dossierPdfService.ts` has no hashing call, so
 *     the fingerprint covers the report data, never the delivered file's bytes. Header
 *     corrected to match the code.
 *   - 2026-10-11: two leftovers from that same pass were still in the rendered output. A
 *     rates-card chip printed an internal function name as marketing copy — this file
 *     imports nothing from `SpatialComputationService`, so the chip read as a claim that
 *     the landing page runs the model; it now labels the band table. The integrity card
 *     asserted lookup runs "against Algolia", but `src/lib/algolia.ts:121-122` uses the
 *     real client only when the build bakes in a non-placeholder app id and search key
 *     and is not a dev serve; every other case goes to `/api/search` (:99-102). Both
 *     paths are now stated.
 *   - 2026-10-10: the `<section>` gained `aria-labelledby="features-heading"` and
 *     the matching `id` was passed to `SpatialSectionHeader` (which already renders
 *     `id` on its `h2`, SpatialPrimitives.tsx:306). It was the only landing section
 *     with no accessible name, so a screen reader announcing regions reported it as
 *     an unnamed landmark. Same pattern as PricingSection / SpatialWorkflowStrip.
 *   - 2026-10-09: the rates card attributed its band table to "the City's FY2025
 *     band table"; it is this product's own table, so the copy now says so and both
 *     /app/map CTAs gained "(sign in)". "Cadastre" in the table card's title is
 *     substantiated — wcg-provincial-cadastre is a registered layer
 *     (src/registry/mapLayerRegistry.ts:85-87) and CadastreDataTableModal exists —
 *     so only the "Excel-Like" comparison was dropped, not the data claim.
 *   - 2026-10-09: /app/deals CTAs labelled sign-in required — that route sits
 *     under TenantAuthGuard + RequireAuth (src/App.tsx:226-287) and
 *     RequireAuth (src/App.tsx:226-287) and src/components/RequireAuth.tsx:87-91
 *     redirects logged-out visitors to /sign-in.
 *   - 2026-10-09: unmeasured "instant" timing claim removed from the cadastre
 *     card, whose coverage wording now reads "loaded parcel layers" (GIS-003
 *     keeps synthetic parcel facts synthetic, VERIFICATION_MATRIX:32).
 *   - 2026-09-10: Redesigned with spatial UI primitives — SpatialCard,
 *     LayerChip, SpatialSectionHeader. Accent colours map to GIS domains.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical shared import.
 *   - 2026-09-05 a11y: decorative icons aria-hidden; CTAs meet 44px target.
 *
 * AI AGENT NOTES:
 *   - surface-* and primary-* tokens only; no slate/white hex (AGENTS.md §7)
 *   - Do not hardcode CoCT rate factors or tariff figures (AGENTS.md §5 P0
 *     TRUST rule); delegate any genuinely needed figure to coctFY2025()
 *   - Never name a third-party product as an integration or certification
 *     unless integration code exists; "works with"/"inspired by" only
 *   - techMeta chips are marketing copy: no internal identifiers, and nothing that
 *     implies this page executes the model. A conditional integration must state
 *     which path runs when it is not configured
 *   - No invented performance, accuracy or completeness figures, and no
 *     Approved/Compliant/Guaranteed or determination framing (AGENTS.md §10, §14)
 *   - CTAs must be guest-reachable (/app/map, /sources) or say sign-in needed
 * ============================================================
 */

import React from "react";
import {
  Layers,
  Calculator,
  ShieldCheck,
  FileSpreadsheet,
  Building2,
  Globe,
  Home,
  KeyRound,
  MapPin,
  ArrowRight,
} from "lucide-react";
import { Link } from "react-router";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import { SpatialCard } from "@/components/landing/spatial/SpatialCard";
import {
  LayerChip,
  SpatialSectionHeader,
} from "@/components/landing/spatial/SpatialPrimitives";
import { PUBLIC_ACQUISITION_ROUTES } from "@/config/publicNavCatalog";

type AccentVariant = "primary" | "cyan" | "emerald" | "amber";
type LayerColor = "primary" | "cyan" | "emerald" | "amber";

interface FeatureItem {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  desc: string;
  badge: string;
  href: string;
  ctaText: string;
  techMeta: Array<{ label: string; color: LayerColor }>;
  accent: AccentVariant;
  iconBg: string;
  iconColor: string;
}

const FEATURES: FeatureItem[] = [
  {
    icon: Layers,
    title: "Geodesic Geoprocessing with Turf.js",
    desc: "Parametric geodesic buffers at Turf.js steps 64, box and lasso multi-select, and intersection queries run against the layers loaded on your map.",
    badge: "Interactive GIS",
    href: "/app/map",
    ctaText: "Launch Geoprocessing",
    techMeta: [
      { label: "Turf.js", color: "primary" },
      { label: "EPSG:4326", color: "cyan" },
      { label: "Buffer 64-step", color: "primary" },
    ],
    accent: "primary",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    icon: Globe,
    title: "Open Data Hub & Sentinel-2 NDVI (beta)",
    desc: "City of Cape Town and Western Cape open-data layers proxied through our server, plus Sentinel-2 NDVI read from a public STAC catalog. Google Earth Engine support is scaffolded server-side and reports unavailable until a service account is configured.",
    badge: "Open Data",
    href: "/app/map",
    ctaText: "Launch Open Data Hub",
    techMeta: [
      { label: "STAC API", color: "cyan" },
      { label: "Sentinel-2", color: "emerald" },
      { label: "ArcGIS REST (proxied)", color: "primary" },
    ],
    accent: "cyan",
    iconBg: "bg-accent-cyan-500/10",
    iconColor: "text-accent-cyan-400",
  },
  {
    icon: Calculator,
    title: "FY2026/27 Municipal Rates Model",
    desc: "Uniform post-SAPOA monthly property rates under the City of Cape Town FY2026/27 rating schedule, including the R 620,000 residential exemption threshold and multi-year fiscal comparison. A model to work from — confirm current tariffs with the City.",
    badge: "Rates Model",
    href: "/rates",
    ctaText: "Open Rates Calculator",
    techMeta: [
      { label: "FY2026/27 post-SAPOA", color: "emerald" },
      { label: "Uniform Factors", color: "primary" },
      { label: "R 620k Exemption", color: "cyan" },
    ],
    accent: "emerald",
    iconBg: "bg-accent-emerald-500/10",
    iconColor: "text-accent-emerald-400",
  },
  {
    icon: Building2,
    title: "Ten-Stage Acquisition Pipeline",
    desc: "A kanban deal lifecycle from discovery through to registered transfer, carrying zoning-rights notes, rate estimates and due-diligence findings on each parcel. Ships with sample deals until you add your own.",
    badge: "Acquisition CRM",
    href: "/app/deals",
    ctaText: "Open Deal Pipeline (sign in)",
    techMeta: [
      { label: "10-Stage Kanban", color: "amber" },
      { label: "ZAR Valuation", color: "primary" },
      { label: "Source Notes", color: "cyan" },
    ],
    accent: "amber",
    iconBg: "bg-accent-amber-500/10",
    iconColor: "text-accent-amber-400",
  },
  {
    icon: FileSpreadsheet,
    title: "Cadastre Attribute Table",
    desc: "Interactive attribute explorer for the loaded Western Cape parcel layers, with multi-row selection, deal creation and CSV/GeoJSON export.",
    badge: "Attribute Table",
    href: "/app/map",
    ctaText: "Inspect the Table (sign in)",
    techMeta: [
      { label: "Virtual Grid", color: "primary" },
      { label: "GeoJSON / CSV", color: "cyan" },
      { label: "Western Cape", color: "emerald" },
    ],
    accent: "primary",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    icon: ShieldCheck,
    title: "Report Fingerprints & Parcel Search",
    desc: "Every report snapshot carries a SHA-256 fingerprint of the data behind it, so you can tell whether the figures changed after you exported. It does not certify the contents and does not bind the exported file's bytes. Erf number and address lookup runs against the Algolia index when the build provides a non-placeholder app id and search key, and against the server-side search API otherwise.",
    badge: "Integrity & Search",
    href: "/app/deals",
    ctaText: "View Due Diligence (sign in)",
    techMeta: [
      { label: "SHA-256 fingerprint", color: "emerald" },
      { label: "Algolia Cadastre", color: "primary" },
      { label: "CoCT Open Data", color: "cyan" },
    ],
    accent: "emerald",
    iconBg: "bg-accent-emerald-500/10",
    iconColor: "text-accent-emerald-400",
  },
  {
    icon: Home,
    title: "Second-Dwelling Feasibility Screener",
    desc: "Screen Cape Town residential parcels for advisory second-dwelling permissions, floor-area envelopes, and boundary setbacks under the City's Development Management Scheme. Indicative screening only — confirm with a registered town planner or the City.",
    badge: "Public Screener",
    href: "/second-dwelling",
    ctaText: "Open Second-Dwelling Screener",
    techMeta: [
      { label: "DMS 2015 Advisory", color: "primary" },
      { label: "SR1 / GR Zones", color: "cyan" },
      { label: "Guest Access", color: "emerald" },
    ],
    accent: "primary",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    icon: KeyRound,
    title: "Short-Term Rental Compliance Screener",
    desc: "Review advisory transient-guest and short-term letting rules for Cape Town residential zoning categories and body-corporate considerations before listing. Advisory screening only — not a statutory determination.",
    badge: "Public Screener",
    href: "/str-screener",
    ctaText: "Open STR Screener",
    techMeta: [
      { label: "DMS 2015 Rules", color: "amber" },
      { label: "Residential Zoning", color: "primary" },
      { label: "Guest Access", color: "emerald" },
    ],
    accent: "amber",
    iconBg: "bg-accent-amber-500/10",
    iconColor: "text-accent-amber-400",
  },
  {
    icon: MapPin,
    title: "Cape Town Suburb Directory",
    desc: "Browse Cape Town suburbs and area profiles directly as a guest, with links into the interactive parcel map and environmental overlays. Coverage depends on loaded open datasets.",
    badge: "Guest Directory",
    href: "/app/suburbs",
    ctaText: "Browse Suburb Directory",
    techMeta: [
      { label: "Suburb Profiles", color: "cyan" },
      { label: "Guest Preview", color: "emerald" },
      { label: "Open Map Links", color: "primary" },
    ],
    accent: "cyan",
    iconBg: "bg-accent-cyan-500/10",
    iconColor: "text-accent-cyan-400",
  },
];

export const FeatureCards: React.FC = () => {
  return (
    <section
      aria-labelledby="features-heading"
      className="relative z-10 py-24 sm:py-32 px-4 sm:px-6 border-t border-surface-900"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Architecture & Workflows"
          id="features-heading"
          title={
            <>
              Cadastral mapping, rates modelling and{" "}
              <span className="text-primary-400">acquisition workflow in one workspace.</span>
            </>
          }
          subtitle="Cadastral and zoning layers for Cape Town and the Western Cape in one workspace, with rate figures modelled on the City of Cape Town FY2026/27 post-SAPOA uniform rating schedule rather than read from a valuation layer. Coverage is partial, and a lookup that comes back short is shown as unresolved."
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3 sm:gap-8">
          {FEATURES.map((feature, i) => {
            const Icon = feature.icon;
            return (
              <SpatialCard
                key={feature.title}
                accent={feature.accent}
                delay={i * 0.07}
                className="p-6 flex flex-col justify-between group"
              >
                {/* Card header */}
                <div>
                  <div className="mb-4 flex items-center justify-between">
                    <div
                      className={`w-fit rounded-xl p-3 ${feature.iconBg} shadow-inner transition-all group-hover:brightness-125`}
                    >
                      <Icon
                        className={`h-6 w-6 ${feature.iconColor}`}
                        aria-hidden="true"
                      />
                    </div>
                    <span className="rounded bg-surface-800 border border-surface-700 px-2 py-0.5 font-mono text-[10px] font-bold uppercase text-surface-300">
                      {feature.badge}
                    </span>
                  </div>

                  <h3 className="mb-2 font-display text-lg font-semibold text-white transition-colors group-hover:text-primary-300">
                    {feature.title}
                  </h3>
                  <p className="mb-4 text-sm font-light leading-relaxed text-surface-400">
                    {feature.desc}
                  </p>

                  {/* GIS metadata chips */}
                  <div className="mb-6 flex flex-wrap gap-1.5">
                    {feature.techMeta.map((chip) => (
                      <LayerChip
                        key={chip.label}
                        label={chip.label}
                        color={chip.color}
                      />
                    ))}
                  </div>
                </div>

                {/* CTA footer */}
                <div className="border-t border-surface-800/80 pt-4">
                  <Link
                    to={feature.href}
                    className="group/link inline-flex min-h-[44px] items-center gap-1.5 font-mono text-xs font-bold text-primary-400 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {feature.ctaText}
                    <ArrowRight
                      className="h-3.5 w-3.5 transition-transform group-hover/link:translate-x-1 motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </SpatialCard>
            );
          })}
        </div>

        {/* Catalog-backed strip exposing all specialized public acquisition tools */}
        <div
          aria-label="Specialized public screeners and developer tools"
          className="mt-10 rounded-2xl border border-border-default bg-elevated/70 p-6"
        >
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
            <div>
              <p className="font-mono text-[11px] font-bold uppercase tracking-wider text-primary-400">
                Public Screeners &amp; Tools — Guest Access
              </p>
              <h3 className="mt-1 font-display text-lg font-semibold text-fg-primary">
                Run indicative Cape Town checks directly without signing in
              </h3>
            </div>
            <p className="text-xs text-fg-secondary max-w-md">
              Advisory screening only — confirm statutory determinations, tariffs, and compliance certificates with the City or a registered professional.
            </p>
          </div>
          <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {PUBLIC_ACQUISITION_ROUTES.filter(
              (route) =>
                route.canonicalTarget !== "/rates" &&
                route.canonicalTarget !== "/second-dwelling" &&
                route.canonicalTarget !== "/str-screener" &&
                route.canonicalTarget !== "/verify",
            ).map((route) => (
              <Link
                key={route.canonicalTarget}
                to={route.canonicalTarget}
                className="group flex min-h-[44px] flex-col justify-between gap-1.5 rounded-xl border border-border-default bg-canvas/80 p-4 transition-colors hover:border-primary-500/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <span className="flex items-center justify-between gap-2 text-sm font-semibold text-fg-primary group-hover:text-primary-300">
                  <span>{route.label}</span>
                  <ArrowRight
                    className="h-4 w-4 shrink-0 text-primary-400 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
                    aria-hidden="true"
                  />
                </span>
                <span className="text-xs leading-relaxed text-fg-secondary line-clamp-2">
                  {route.description}
                </span>
              </Link>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
};
