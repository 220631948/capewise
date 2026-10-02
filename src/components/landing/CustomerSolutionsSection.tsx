/**
 * ============================================================
 * FILE: src/components/landing/CustomerSolutionsSection.tsx
 * PURPOSE:
 *   Customer Solutions & Industry Personas showcase section on the CapeWise
 *   landing page. Redesigned with spatial intelligence design language:
 *   tabbed personas rendered as spatial command panels with pipeline flow
 *   diagrams, live mini-maps, and zoning-coded accent accents.
 *
 * RESPONSIBILITIES:
 *   - Render interactive customer persona selector (role=tablist/tab)
 *   - Detail specific workflows, statutory tools, and ROI impacts per persona
 *   - Provide direct onboarding CTAs tailored to each enterprise industry
 *   - Per-persona LandingMiniMap (180px) with erf + zoning overlay
 *   - Deterministic spatial pipeline tag list per persona
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx after HeroSection.
 *
 * KEY ELEMENTS:
 *   - CustomerSolutionsSection (exported React.FC)
 *   - PERSONAS array with verified industry use cases
 *
 * DEPENDENCIES:
 *   - React (useState); motion/react; lucide-react icons; react-router Link
 *   - ./LandingMiniMap (lazy)
 *   - @/components/ui/SkeletonBlock
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: User selected persona tab
 *   Output: Rendered industry capability breakdown with mini-map and pipeline
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Redesigned with spatial intelligence design language.
 *     SpatialSectionHeader, SpatialMetric, LayerChip, InsightCard accents.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical import.
 *   - 2026-09-10: Added deterministic pipeline flow display.
 *
 * AI AGENT NOTES:
 *   - Mini-map validates EPSG:4326 and Null-Island guard per AGENTS.md §2
 *   - surface-* and primary-* tokens exclusively; no white/slate
 *   - Do not hardcode CoCT rate factors (AGENTS.md §5)
 * ============================================================
 */

import React, { useState } from "react";
import { motion, AnimatePresence } from "motion/react";
import { Link } from "react-router";
import {
  Building2,
  Calculator,
  Scale,
  Compass,
  CheckCircle,
  ArrowRight,
  ShieldCheck,
} from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import {
  SpatialSectionHeader,
  SpatialMetric,
  LayerChip,
  GeoBadge,
} from "@/components/landing/spatial/SpatialPrimitives";

const LandingMiniMap = React.lazy(() => import("./LandingMiniMap"));

interface PersonaSolution {
  id: string;
  role: string;
  badge: string;
  icon: React.ElementType;
  headline: string;
  description: string;
  capabilities: string[];
  statMetric: string;
  statLabel: string;
  statAccent: "primary" | "cyan" | "emerald" | "amber";
  ctaText: string;
  ctaLink: string;
  center: [number, number];
  erfNumber: string;
  zoningCode: string;
  spatialPipeline: string[];
  enginePill: string;
  accentClass: string;
  iconBg: string;
  iconColor: string;
}

const PERSONAS: PersonaSolution[] = [
  {
    id: "developers",
    role: "Property Developers",
    badge: "High-Density Feasibility",
    icon: Building2,
    headline: "De-risk multi-parcel site acquisitions with instant zoning compliance",
    description:
      "Instantly evaluate development envelopes across City of Cape Town zoning schemes (SR1, GR2-GR5, GB1-GB7, MU1-MU3). Calculate maximum allowable floor space, height limits, setbacks, and parking requirements in seconds.",
    capabilities: [
      "Multi-parcel site assembly buffer & boundary merging",
      "Instant zoning scheme bulk & density calculations",
      "Automated environmental & flood overlay screening",
      "Nearby amenity walkability & infrastructure scoring",
    ],
    statMetric: "4",
    statLabel: "Zoning envelope checks",
    statAccent: "primary",
    ctaText: "Explore Developer Tools",
    ctaLink: "/app/map",
    center: [18.4721, -34.0531],
    erfNumber: "Erf 1029",
    zoningCode: "SR1",
    spatialPipeline: ["Parametric Buffer", "Cadastral Intersect", "Bulk Envelope (SR1)"],
    enginePill: "Turf.js + CoCT DMS Zoning",
    accentClass: "border-primary-500/40 bg-primary-500/5",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    id: "valuers",
    role: "Municipal Valuers",
    badge: "Statutory GV2025",
    icon: Calculator,
    headline: "Automated sliding-tier municipal property rates & valuation models",
    description:
      "Reconcile General Valuation Roll (GV2025) records against real comparable sales, historical deed transactions, and inflation-indexed market trends. Apply statutory residential rebates and fixed service overheads automatically.",
    capabilities: [
      "Statutory sliding-tier rate calculator with R300k rebate",
      "Algolia cadastre & sub-area median price/m² trends",
      "Comparable sales clustering with distance weighting",
      "Exportable Excel & CSV valuation workbooks",
    ],
    statMetric: "3",
    statLabel: "Statutory valuation bands",
    statAccent: "emerald",
    ctaText: "Test Valuation Engine",
    ctaLink: "/app/analytics",
    center: [18.4112, -33.931],
    erfNumber: "Erf 4410",
    zoningCode: "MU2",
    spatialPipeline: ["Parcel Registry Join", "GV2025 Rate Table", "Comparable Cluster"],
    enginePill: "coctFY2025() Statutory Engine",
    accentClass: "border-emerald-500/40 bg-emerald-500/5",
    iconBg: "bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
  {
    id: "legal",
    role: "Conveyancers & Legal",
    badge: "SHA-256 Verified",
    icon: Scale,
    headline: "Traceable records and exportable due-diligence packages",
    description:
      "Keep a consistent chain from the City of Cape Town source extract to the exported record, with a SHA-256 digest computed in your browser for the snapshot you are viewing.",
    capabilities: [
      "Source-to-export consistency checks",
      "Browser-computed SHA-256 snapshot digests",
      "Property dossier PDF export",
      "Algolia cadastre & address resolution",
    ],
    statMetric: "SHA-256",
    statLabel: "Seal computed in your browser",
    statAccent: "cyan",
    ctaText: "View Evidence Workbench",
    ctaLink: "/app/dashboard",
    center: [18.3792, -33.9515],
    erfNumber: "Erf 1928",
    zoningCode: "GR4",
    spatialPipeline: [
      "Surveyor-General Diagram",
      "Deed Audit Trail",
      "SHA-256 Evidence Seal",
    ],
    enginePill: "SHA-256 Provenance Gate",
    accentClass: "border-cyan-500/40 bg-cyan-500/5",
    iconBg: "bg-cyan-500/10",
    iconColor: "text-cyan-400",
  },
  {
    id: "planners",
    role: "Town Planners & GIS",
    badge: "EPSG:4326",
    icon: Compass,
    headline: "Precise spatial analysis against live cadastral and zoning layers",
    description:
      "Query live City of Cape Town ArcGIS REST layers and GeoJSON overlays, then run geodesic buffer and intersection analysis locally in EPSG:4326 — no server round-trip for the geometry.",
    capabilities: [
      "Geodesic buffer computation with Turf.js offline",
      "ArcGIS REST feature streaming from CoCT",
      "Custom GeoJSON layer imports with dynamic styling",
      "Client-side intersection and overlap filtering",
    ],
    statMetric: "EPSG:4326",
    statLabel: "Storage & interchange standard",
    statAccent: "amber",
    ctaText: "Launch Spatial Map",
    ctaLink: "/app/map",
    center: [18.4241, -33.9249],
    erfNumber: "Erf 2045",
    zoningCode: "GB5",
    spatialPipeline: [
      "Live ArcGIS REST Query",
      "Local Geodesic Buffer",
      "Offline GeoJSON Filter",
    ],
    enginePill: "Turf.js in-browser computation",
    accentClass: "border-amber-500/40 bg-amber-500/5",
    iconBg: "bg-amber-500/10",
    iconColor: "text-amber-400",
  },
];

export const CustomerSolutionsSection: React.FC = () => {
  const [activePersona, setActivePersona] = useState(PERSONAS[0].id);
  const current = PERSONAS.find((p) => p.id === activePersona) ?? PERSONAS[0];
  const Icon = current.icon;

  return (
    <section
      className="relative z-10 border-t border-surface-900 bg-surface-950/80 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="solutions-heading"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Tailored Industry Solutions"
          id="solutions-heading"
          title={
            <>
              Built for the entire{" "}
              <span className="text-primary-400">property lifecycle.</span>
            </>
          }
          subtitle="Whether you are scoping land development, reviewing statutory municipal rates, or sealing due diligence packages."
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        {/* Persona selector tabs */}
        <div
          className="mb-10 flex flex-wrap items-center justify-center gap-2 sm:gap-3"
          role="tablist"
          aria-label="Industry personas"
        >
          {PERSONAS.map((p) => {
            const PIcon = p.icon;
            const isSelected = p.id === activePersona;
            return (
              <button
                key={p.id}
                id={`persona-tab-${p.id}`}
                role="tab"
                aria-selected={isSelected}
                aria-controls="persona-showcase"
                onClick={() => setActivePersona(p.id)}
                className={`flex min-h-[44px] items-center gap-2 rounded-2xl border px-4 py-2.5 text-xs font-bold transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:px-5 sm:text-sm ${
                  isSelected
                    ? "scale-105 border-primary-500/60 bg-primary-600 text-surface-50 shadow-xl shadow-primary-600/25"
                    : "border-surface-800 bg-surface-900 text-surface-200 hover:bg-surface-800 hover:text-surface-50"
                }`}
              >
                <PIcon className="h-4 w-4 shrink-0" aria-hidden="true" />
                {p.role}
              </button>
            );
          })}
        </div>

        {/* Active persona showcase */}
        <AnimatePresence mode="wait">
          <motion.div
            key={current.id}
            id="persona-showcase"
            role="tabpanel"
            aria-labelledby={`persona-tab-${activePersona}`}
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            transition={{ duration: 0.28 }}
            className={`rounded-3xl border p-8 shadow-2xl backdrop-blur-xl sm:p-10 grid grid-cols-1 gap-8 lg:grid-cols-12 items-center ${current.accentClass}`}
          >
            {/* Left: content */}
            <div className="lg:col-span-7 flex flex-col">
              {/* Badges */}
              <div className="mb-4 flex flex-wrap items-center gap-2">
                <div className={`flex h-10 w-10 items-center justify-center rounded-xl ${current.iconBg} border border-surface-700/40`}>
                  <Icon className={`h-5 w-5 ${current.iconColor}`} aria-hidden="true" />
                </div>
                <GeoBadge label={current.badge} variant="authority" />
                <LayerChip label={current.enginePill} color="primary" />
              </div>

              <h3 className="mb-3 font-display text-xl font-bold text-surface-50 sm:text-2xl">
                {current.headline}
              </h3>
              <p className="mb-6 text-sm leading-relaxed text-surface-300 sm:text-base">
                {current.description}
              </p>

              {/* Capabilities */}
              <div className="mb-8 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                {current.capabilities.map((cap, i) => (
                  <div key={i} className="flex items-start gap-2 text-xs text-surface-200 sm:text-sm">
                    <CheckCircle
                      className="mt-0.5 h-4 w-4 shrink-0 text-state-success"
                      aria-hidden="true"
                    />
                    {cap}
                  </div>
                ))}
              </div>

              {/* CTAs */}
              <div className="flex flex-wrap items-center gap-3 border-t border-surface-800/60 pt-5">
                <Link
                  to={current.ctaLink}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-6 py-2.5 text-xs font-bold text-surface-50 shadow-lg shadow-primary-600/20 transition-all hover:scale-105 hover:bg-primary-500 active:scale-95 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {current.ctaText}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/register-tenant"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-surface-700 bg-surface-800 px-6 py-2.5 text-xs font-semibold text-surface-100 transition-all hover:bg-surface-700 hover:text-surface-50 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Start Organization Trial
                </Link>
              </div>
            </div>

            {/* Right: metric + mini map */}
            <div className="lg:col-span-5 flex flex-col gap-4">
              {/* Mini map */}
              <div className="overflow-hidden rounded-2xl border border-surface-700/60 bg-surface-950/80">
                <React.Suspense
                  fallback={
                    <div aria-hidden="true">
                      <SkeletonBlock height={180} rounded="lg" />
                      <span className="sr-only">Loading mini map preview…</span>
                    </div>
                  }
                >
                  <LandingMiniMap
                    center={current.center}
                    erfNumber={current.erfNumber}
                    zoningCode={current.zoningCode}
                    height={180}
                  />
                </React.Suspense>
                <div className="flex items-center justify-between px-3 py-2 font-mono text-[10px] text-surface-400">
                  <span>
                    {current.erfNumber} · {current.zoningCode} · 500m buffer
                  </span>
                  <Link
                    to={`${current.ctaLink}?erf=${encodeURIComponent(current.erfNumber)}`}
                    className="min-h-[44px] inline-flex items-center text-primary-400 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open &rsaquo;
                  </Link>
                </div>
              </div>

              {/* Metric + pipeline */}
              <div className="rounded-2xl border border-surface-700/40 bg-surface-900/60 p-5 backdrop-blur-sm">
                <SpatialMetric
                  value={current.statMetric}
                  label={current.statLabel}
                  accent={current.statAccent}
                  className="mb-4"
                />

                <div className="mb-4 rounded-xl border border-surface-800/60 bg-surface-950/60 p-3">
                  <div className="mb-2 font-mono text-[10px] font-bold uppercase tracking-wider text-surface-400">
                    Spatial Compute Pipeline
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {current.spatialPipeline.map((step, idx) => (
                      <span
                        key={idx}
                        className="rounded bg-surface-800 border border-surface-700/60 px-2 py-0.5 font-mono text-[10px] text-primary-300"
                      >
                        {idx + 1}. {step}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-surface-800/60 pt-3 text-xs text-surface-300">
                  {[
                    { label: "Data Jurisdiction", value: "City of Cape Town" },
                    { label: "Spatial Standard", value: "EPSG:4326 / EPSG:3857" },
                  ].map(({ label, value }) => (
                    <div key={label} className="flex items-center justify-between">
                      <span>{label}:</span>
                      <span className="font-mono font-semibold text-surface-100">{value}</span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between">
                    <span>Audit Assurance:</span>
                    <span className="flex items-center gap-1 font-mono font-semibold text-state-success">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Cryptographically Sealed
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </section>
  );
};
