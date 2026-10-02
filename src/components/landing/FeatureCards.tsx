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
 *   - Render six feature cards with authentic spatial intelligence copy
 *   - Apply zoning-coded accent colours per feature domain
 *   - Display technical GIS metadata chips (EPSG, Turf.js, etc.)
 *   - Provide 1-click CTA links into live map and deal CRM workflows
 *   - Animate scroll-triggered entrance with staggered delays
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section under /. Positioned after
 *   CustomerSolutionsSection; before SpatialMetricsStrip.
 *
 * KEY ELEMENTS:
 *   - FeatureCards (exported React.FC)
 *   - FEATURES array with 6 platform capabilities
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
 *   - 2026-10-02: removed fabricated/unsupported claims — "ArcGIS Pro" (the
 *     engine is Turf.js + MapLibre), "Salesforce Acquisition CRM" (no
 *     Salesforce integration exists), "Sentinel-2 multispectral feeds" (Earth
 *     Observation is architecture decision D11, not a shipped feature) and
 *     "100% auditable provenance chain from Surveyor-General extracts".
 *     Replaced `surface-*` and `text-surface-50` with `surface-*` tokens (AGENTS.md §9).
 *   - 2026-09-10: Redesigned with spatial UI primitives — SpatialCard,
 *     LayerChip, SpatialSectionHeader. Accent colours map to GIS domains.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical shared import.
 *   - 2026-09-05 a11y: decorative icons aria-hidden; CTAs meet 44px target.
 *
 * AI AGENT NOTES:
 *   - surface-* and primary-* tokens only; no slate/white hex (AGENTS.md §9)
 *   - Do not hardcode CoCT rate factors (AGENTS.md §5 P0 TRUST rule)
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
  ArrowRight,
} from "lucide-react";
import { Link } from "react-router";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import { SpatialCard } from "@/components/landing/spatial/SpatialCard";
import {
  LayerChip,
  SpatialSectionHeader,
} from "@/components/landing/spatial/SpatialPrimitives";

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
    title: "In-browser spatial geoprocessing",
    desc: "Geodesic buffer generation with Turf.js (500 m default, 64 steps), polygon lasso multi-select, and cadastral intersection matrices — computed locally in EPSG:4326.",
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
    title: "Open geospatial data hub",
    desc: "Live proxying to City of Cape Town statutory registries and Western Cape open spatial datasets, with OpenStreetMap overlays where they add context.",
    badge: "Open Data",
    href: "/app/map",
    ctaText: "Launch Open Data Hub",
    techMeta: [
      { label: "ArcGIS REST", color: "cyan" },
      { label: "OpenStreetMap", color: "emerald" },
      { label: "CoCT Open Data", color: "primary" },
    ],
    accent: "cyan",
    iconBg: "bg-cyan-500/10",
    iconColor: "text-cyan-400",
  },
  {
    icon: Calculator,
    title: "Statutory Valuation Roll (GV2025)",
    desc: "City of Cape Town sliding-tier municipal property rates, residential R300,000 statutory rebates, and multi-year fiscal band simulations.",
    badge: "Statutory Rates",
    href: "/app/map",
    ctaText: "Explore Valuation Roll",
    techMeta: [
      { label: "coctFY2025()", color: "emerald" },
      { label: "Sliding Tier", color: "primary" },
      { label: "R300k Rebate", color: "cyan" },
    ],
    accent: "emerald",
    iconBg: "bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
  {
    icon: Building2,
    title: "Acquisition deal pipeline",
    desc: "Track a deal from discovery to transfer registered, with valuation scoring and statutory rate overheads carried alongside each opportunity.",
    badge: "Acquisition CRM",
    href: "/app/deals",
    ctaText: "Open Deal Pipeline",
    techMeta: [
      { label: "10-Stage DAG", color: "amber" },
      { label: "ZAR Valuation", color: "primary" },
      { label: "Audit Trail", color: "cyan" },
    ],
    accent: "amber",
    iconBg: "bg-amber-500/10",
    iconColor: "text-amber-400",
  },
  {
    icon: FileSpreadsheet,
    title: "Excel-Like Cadastre Spreadsheet",
    desc: "Interactive attribute explorer for Western Cape erven with multi-row selection, instant deal creation, and CSV/GeoJSON export.",
    badge: "Attribute Table",
    href: "/app/map",
    ctaText: "Inspect Cadastre",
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
    title: "Due-diligence search & audit seal",
    desc: "Resolve an erf number or address instantly through Algolia, and see a SHA-256 digest generated live in your browser for the record you are viewing.",
    badge: "Audit & Search",
    href: "/app/deals",
    ctaText: "View Due Diligence",
    techMeta: [
      { label: "SHA-256 Digest", color: "emerald" },
      { label: "Algolia Cadastre", color: "primary" },
      { label: "GeoJSON / CSV", color: "cyan" },
    ],
    accent: "emerald",
    iconBg: "bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
];

export const FeatureCards: React.FC = () => {
  return (
    <section className="relative z-10 py-24 sm:py-32 px-4 sm:px-6 border-t border-surface-900">
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Enterprise Architecture & Workflows"
          title={
            <>
              Everything behind an erf,{" "}
              <span className="text-primary-400">in one working view.</span>
            </>
          }
          subtitle="A deterministic spatial intelligence platform purpose-built for property acquisitions, municipal planning, and statutory due diligence across Cape Town and the Western Cape."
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
                      className={`w-fit rounded-xl p-3 ${feature.iconBg} shadow-inner transition-colors group-hover:${feature.iconBg.replace("/10", "/20")}`}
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

                  <h3 className="mb-2 font-display text-lg font-semibold text-surface-100 transition-colors group-hover:text-primary-300">
                    {feature.title}
                  </h3>
                  <p className="mb-4 text-sm font-light leading-relaxed text-surface-300">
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
                      className="h-3.5 w-3.5 transition-transform group-hover/link:transurface-x-1 motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </Link>
                </div>
              </SpatialCard>
            );
          })}
        </div>
      </div>
    </section>
  );
};
