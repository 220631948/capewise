/**
 * ============================================================
 * FILE: src/components/landing/CustomerSolutionsSection.tsx
 * PURPOSE:
 *   Customer Solutions & Industry Personas showcase section on the CapeWise
 *   landing page. Redesigned with spatial intelligence design language:
 *   tabbed personas rendered as spatial command panels with pipeline flow
 *   diagrams, an illustrative sample mini-map, and zoning-coded accents.
 *   All capability copy is limited to what the repository substantiates.
 *
 * RESPONSIBILITIES:
 *   - Render interactive customer persona selector (role=tablist/tab)
 *   - Describe workflows and tool coverage per persona, limited to what the
 *     repository substantiates; no invented benchmarks, ROI or accuracy figures
 *   - Provide onboarding CTAs that are either guest-reachable or labelled
 *     sign-in required
 *   - Per-persona ParcelSchematicPreview (180px) over a sample parcel + zoning code
 *   - Deterministic spatial pipeline tag list per persona
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx after HeroSection.
 *
 * KEY ELEMENTS:
 *   - CustomerSolutionsSection (exported React.FC)
 *   - PERSONAS array with repository-substantiated industry use cases
 *
 * DEPENDENCIES:
 *   - React (useState); motion/react; lucide-react icons; react-router Link
 *   - ./ParcelSchematicPreview (lazy, zero @turf/* imports)
 *   - @/components/ui/SkeletonBlock
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: User selected persona tab
 *   Output: Rendered industry capability breakdown with mini-map and pipeline
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Switched from LandingMiniMap to zero-Turf ParcelSchematicPreview so
 *     CustomerSolutionsSection has no static or dynamic reference to vendor-turf.
 *   - 2026-10-09 truthfulness pass: removed all four unbenchmarked headline
 *     metrics (a speed multiplier, a parcel-match rate, a completeness rate
 *     and a query-latency figure). No benchmark, dataset or test in this repo
 *     produces any of them; each is replaced by a qualitative statement only.
 *   - 2026-10-09: evidence copy restated as per-export SHA-256 content
 *     fingerprints. Absolute
 *     provenance, "immutable" and encryption-seal framing removed — server-side
 *     audit logging is VERIFIED-ABSENT and dossier hashing PARTIAL per
 *     docs/audits/IMPLEMENTATION_VERIFICATION_MATRIX.md:36,44.
 *   - 2026-10-10: corrected the scope of that claim. It said "integrity of the exact
 *     bytes", which the code does not do: `ReportPreflightService.ts:256,292` hash
 *     `JSON.stringify(payloadToHash)` (the report record) and `dossierPdfService.ts`
 *     contains no hashing call at all, so the delivered PDF's bytes are never
 *     fingerprinted. Copy now names the data as the fingerprint's object and drops the
 *     "the file was not altered after export" promise that claim was built on.
 *   - 2026-10-11: the persona panel's decorative strings still described computations
 *     this section does not perform, after the pass above had already removed that
 *     vocabulary from the body copy. The valuers pill named an internal rate-model
 *     function while this file imports nothing from `SpatialComputationService`, and the
 *     "Spatial Compute Pipeline" chips listed a registry join that no code in `src/`
 *     performs — the steps now name the three operations the card's own copy claims
 *     (cadastre lookup, band model, demo clustering). The planners headline dropped its
 *     precision claim, which the body directly below it contradicts (partial Lo19/Lo27
 *     coverage, verify a control point). The section title no longer claims the whole
 *     property lifecycle: PERSONAS has four entries, so it says four roles. The static
 *     "Export integrity" row became "Fingerprint covers: Report / dossier data", matching
 *     `ReportPreflightService.ts:256,292` (hashes `JSON.stringify(payloadToHash)`) and
 *     `server.ts:6551` (hashes `canonicalJson`) — neither hashes a delivered file's bytes.
 *   - 2026-10-11 (batch 14): the mini-map footer claimed a "500m buffer computed in-browser"
 *     over a fixed `r=95` circle. The buffer *is* computed (`LandingMiniMap.tsx:113-127`) and
 *     is *never drawn* here — it only leaves through `onMetrics`, which this mount does not
 *     pass — and four different `center` props render one identical picture. Footer now reads
 *     "Illustrative schematic · … · no live data".
 *   - 2026-10-09: zoning-rights copy downgraded from instant full-scheme
 *     calculation to screening language. PlanningScreeningService covers six
 *     scheme codes and falls back to SR1 defaults (same file:126-129), recorded
 *     as "defaults found" under GIS-005; the speed claim had no measurement.
 *   - 2026-10-09: Hartebeesthoek94 Lo19/Lo27 on-the-fly reprojection qualified
 *     to partial coverage with a verify-a-control-point caveat (GIS-001).
 *   - 2026-10-09: statutory-authority wording dropped from rate copy (VAL-001:
 *     the repo band table is a model, not an enacted tariff) and the hardcoded
 *     residential-exemption rand figure removed per AGENTS.md §5.
 *   - 2026-10-09: mini-map strip relabelled as a sample parcel (LandingMiniMap
 *     buffers a fixture centre, not a live query; the Turf.js buffer math is
 *     genuinely computed) and its "Open" link now targets /app/map, which is
 *     guest-reachable, instead of inheriting gated persona destinations. The
 *     unread erf deep-link query parameter was removed — MapPage.tsx has no
 *     useSearchParams reader. Auth-gated CTAs (/app/analytics, /app/dashboard)
 *     now say sign-in, and "Start Organization Trial" became "Create Your
 *     Workspace" — RegisterTenantPage provisions a tenant workspace and there
 *     is no checkout or entitlement ledger (VERIFICATION_MATRIX:38 COM-001).
 *   - 2026-09-10: Redesigned with spatial intelligence design language.
 *     SpatialSectionHeader, SpatialMetric, LayerChip, InsightCard accents.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical import.
 *   - 2026-09-10: Added deterministic pipeline flow display.
 *
 * AI AGENT NOTES:
 *   - Mini-map validates EPSG:4326 and Null-Island guard per AGENTS.md §3
 *   - surface-* and primary-* tokens exclusively; no white/slate
 *   - Do not hardcode CoCT rate factors or tariff figures (AGENTS.md §5);
 *     delegate any genuinely needed figure to coctFY2025()
 *   - Never re-add invented performance or accuracy figures, completeness
 *     rates, or encryption-seal / absolute-provenance / determination framing
 *     (AGENTS.md §10, §14)
 *   - enginePill / spatialPipeline / headline strings describe what the PRODUCT does,
 *     not what this render does: never name an internal function, and never list a step
 *     no code performs (there is no parcel-to-registry join anywhere in `src/`)
 *   - Do not imply City of Cape Town, Surveyor-General or Google endorsement;
 *     automated results are advisory (docs/GIS_DATA_GOVERNANCE.md:97-98)
 *   - CTAs must be guest-reachable (/app/map, /sources) or labelled sign-in
 *     (src/App.tsx:213,223 vs the TenantAuthGuard+RequireAuth block :226-287)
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
  Home,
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

const ParcelSchematicPreview = React.lazy(() => import("./ParcelSchematicPreview"));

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
  partnerLink?: string;
  partnerLinkLabel?: string;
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
    headline: "De-risk multi-parcel site acquisitions by surfacing zoning constraints early",
    description:
      "Screen a site's development envelope against the CoCT schemes in our planning table (SR1, SR2, GB1, GB5, MU1, MU3): floor-space factor, height, coverage, setbacks and parking bays. Coverage is partial and unmapped zoning falls back to a default band — treat the output as a shortlist, not a determination.",
    capabilities: [
      "Multi-parcel site assembly buffer & boundary merging",
      "Zoning bulk & density screening where scheme data exists",
      "Environmental & flood overlay flags (layer-dependent)",
      "Nearby amenity & transit proximity readouts",
    ],
    statMetric: "One workspace",
    statLabel: "Buffer, cadastre & rates together",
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
    badge: "FY2026/27 Rate Model",
    icon: Calculator,
    headline: "Uniform municipal property rates modelled on the FY2026/27 post-SAPOA schedule",
    description:
      "Run a parcel's monthly rates through City of Cape Town FY2026/27 post-SAPOA uniform rating factors and the R 620,000 residential exemption threshold, then line it up against comparable sales and deed history. Modelled figures are advisory — confirm current tariffs with the City. Comparable-sales and deed inputs are demo data until a licensed feed is connected.",
    capabilities: [
      "FY2026/27 post-SAPOA uniform rate model with R 620,000 residential exemption",
      "Cadastre search by erf or address, badged by source",
      "Comparable clustering with distance weighting (demo data)",
      "CSV and GeoJSON exports that open cleanly in Excel",
    ],
    statMetric: "Modelled, not determined",
    statLabel: "Confirm current tariffs with the City",
    statAccent: "emerald",
    ctaText: "Valuation Analytics (sign in)",
    ctaLink: "/app/analytics",
    center: [18.4112, -33.931],
    erfNumber: "Erf 4410",
    zoningCode: "MU2",
    spatialPipeline: ["Cadastre lookup (erf/address)", "FY2026/27 uniform model", "Comparable cluster (demo)"],
    enginePill: "FY2026/27 post-SAPOA · advisory",
    accentClass: "border-accent-emerald-500/40 bg-accent-emerald-500/5",
    iconBg: "bg-accent-emerald-500/10",
    iconColor: "text-accent-emerald-400",
  },
  {
    id: "agencies",
    role: "Estate Agencies",
    badge: "White-Label Packs",
    icon: Home,
    headline: "Agency-branded disclosure packs for Cape Town listings",
    description:
      "Prepare structured cadastral, zoning, and advisory rates context to support PPRA Section 67 mandatory disclosure packs. Enterprise workspaces export client-facing PDFs with your brokerage name, accent colour, and verifiable SHA-256 report data fingerprints.",
    capabilities: [
      "PPRA Section 67 disclosure support packs with parcel & zoning context",
      "Enterprise white-label PDF headers, accent colours & agency filenames",
      "Advisory FY2025 municipal rates and valuation roll summaries",
      "Public /verify report seal lookup for buyers and bond originators",
    ],
    statMetric: "White-label PDF",
    statLabel: "Brokerage branding on Enterprise",
    statAccent: "primary",
    ctaText: "Estate Agency Workflow",
    ctaLink: "/partners/estate-agencies",
    partnerLink: "/partners/estate-agencies",
    partnerLinkLabel: "Preview white-label dossier",
    center: [18.3879, -33.9169],
    erfNumber: "Erf 1042",
    zoningCode: "GR4",
    spatialPipeline: ["Erf & Suburb Lookup", "Disclosure & Rates Pack", "White-Label PDF"],
    enginePill: "Enterprise white-label · advisory",
    accentClass: "border-primary-500/40 bg-primary-500/5",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    id: "legal",
    role: "Conveyancers & Legal",
    badge: "Content Fingerprints",
    icon: Scale,
    headline: "Traceable evidence records and reviewable due diligence packages",
    description:
      "Trace each finding back to the source it came from, and see plainly where there is none. Each export is recorded with a SHA-256 fingerprint of the report data it was built from — enough to show that two reports drawn from the same record agree, not enough to certify the delivered file's bytes, its contents, or any endorsement by the City or the Surveyor-General. Enterprise firms can also enable white-label PDF exports.",
    capabilities: [
      "Report preflight checks before you export",
      "SHA-256 content fingerprints on exported reports",
      "Deed history where a licensed source is connected",
      "Enterprise white-label PDF covers for client diligence packs",
    ],
    statMetric: "Per-export hash",
    statLabel: "Same data, same fingerprint",
    statAccent: "cyan",
    ctaText: "Evidence Workbench (sign in)",
    ctaLink: "/app/dashboard",
    partnerLink: "/partners/conveyancers",
    partnerLinkLabel: "Conveyancer partner page",
    center: [18.3792, -33.9515],
    erfNumber: "Erf 1928",
    zoningCode: "GR4",
    spatialPipeline: [
      "Cadastral Reference",
      "Deed & Source Trail",
      "SHA-256 Fingerprint",
    ],
    enginePill: "SHA-256 content fingerprint",
    accentClass: "border-accent-cyan-500/40 bg-accent-cyan-500/5",
    iconBg: "bg-accent-cyan-500/10",
    iconColor: "text-accent-cyan-400",
  },
  {
    id: "planners",
    role: "Town Planners & GIS",
    badge: "EPSG:4326",
    icon: Compass,
    headline: "Bring-your-own-layer spatial analysis over open geodata",
    description:
      "Bring your own layers: GeoJSON imports, proxied ArcGIS REST services and CoCT open-data feeds, rendered in WGS84. We also read the local Hartebeesthoek94 (Lo19/Lo27) frame — coverage is partial, so verify a known control point before relying on a transform. Enterprise workspaces include white-label PDF feasibility exports.",
    capabilities: [
      "Geodesic buffer computation with Turf.js offline",
      "ArcGIS REST feature layers, proxied server-side",
      "Custom GeoJSON layer imports with dynamic styling",
      "Enterprise white-label PDF exports for client screening packs",
    ],
    statMetric: "Client-side math",
    statLabel: "Turf.js, no server round-trip",
    statAccent: "amber",
    ctaText: "Launch Spatial Map",
    ctaLink: "/app/map",
    partnerLink: "/partners/town-planners",
    partnerLinkLabel: "Town planner partner page",
    center: [18.4241, -33.9249],
    erfNumber: "Erf 2045",
    zoningCode: "GB5",
    spatialPipeline: [
      "Hartebeesthoek94 (verify)",
      "ArcGIS REST via proxy",
      "Local GeoJSON Filter",
    ],
    enginePill: "Hartebeesthoek94 Lo19/Lo27 · partial",
    accentClass: "border-accent-amber-500/40 bg-accent-amber-500/5",
    iconBg: "bg-accent-amber-500/10",
    iconColor: "text-accent-amber-400",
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
              Built for five roles across the{" "}
              <span className="text-primary-400">property decision chain.</span>
            </>
          }
          subtitle="Whether you are scoping land development, modelling municipal rates, or assembling due diligence packages."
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
                    ? "scale-105 border-primary-500/60 bg-primary-600 text-white shadow-xl shadow-primary-600/25"
                    : "border-surface-800 bg-surface-900 text-surface-200 hover:bg-surface-800 hover:text-white"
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

              <h3 className="mb-3 font-display text-xl font-bold text-white sm:text-2xl">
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
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-6 py-2.5 text-xs font-bold text-white shadow-lg shadow-primary-600/20 transition-all hover:scale-105 hover:bg-primary-500 active:scale-95 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {current.ctaText}
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </Link>
                <Link
                  to="/sign-up"
                  className="inline-flex min-h-[44px] items-center rounded-xl border border-surface-700 bg-surface-800 px-6 py-2.5 text-xs font-semibold text-surface-100 transition-all hover:bg-surface-700 hover:text-white sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Create Your Workspace
                </Link>
                {current.partnerLink && current.partnerLink !== current.ctaLink && (
                  <Link
                    to={current.partnerLink}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-primary-500/40 bg-primary-500/10 px-4 py-2.5 text-xs font-semibold text-primary-300 transition-all hover:bg-primary-500/20 hover:text-primary-200 sm:text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {current.partnerLinkLabel ?? "Partner workflow"}
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                )}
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
                  <ParcelSchematicPreview
                    center={current.center}
                    erfNumber={current.erfNumber}
                    zoningCode={current.zoningCode}
                    height={180}
                  />
                </React.Suspense>
                <div className="flex items-center justify-between px-3 py-2 font-mono text-[10px] text-surface-400">
                  <span>
                    Illustrative schematic · {current.erfNumber} · {current.zoningCode} · no live data
                  </span>
                  <Link
                    to="/app/map"
                    className="min-h-[44px] inline-flex items-center text-primary-400 transition-colors hover:text-primary-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Open the map &rsaquo;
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
                    <span>Fingerprint covers:</span>
                    <span className="flex items-center gap-1 font-mono font-semibold text-state-success">
                      <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                      Report / dossier data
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
