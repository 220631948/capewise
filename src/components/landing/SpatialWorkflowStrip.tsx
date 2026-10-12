/**
 * ============================================================
 * FILE: src/components/landing/SpatialWorkflowStrip.tsx
 * PURPOSE:
 *   Landing-page "Analyst Workflow" strip presenting the flagship
 *   CapeWise spatial computation chain: geodesic buffer creation,
 *   cadastral parcel resolution, vector intersection, statutory
 *   FY2025 valuation application, and auditable export.
 *   Redesigned with spatial intelligence design language — pipeline
 *   steps rendered as connected nodes with GeoConnection lines,
 *   step numbered badges, and layer-coded accents.
 *
 * RESPONSIBILITIES:
 *   - Render the 5-stage spatial analyst pipeline as connected nodes
 *   - Animate step cards into view on scroll with staggered delay
 *   - Display the shared DataSourceChip provenance pill
 *   - Show connector lines between steps (desktop)
 *
 * ARCHITECTURE ROLE:
 *   Replaces the prior WorkflowSection (hero-unified-canvas.md v2.0 §7).
 *   Mirrors the agent-core POC 6 chain exactly.
 *
 * KEY ELEMENTS:
 *   - SpatialWorkflowStrip (exported React.FC)
 *   - STEPS array (buffer -> parcels -> intersect -> valuations -> export)
 *
 * DEPENDENCIES:
 *   - motion/react; lucide-react icons
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives
 *
 * DATA FLOW:
 *   Input: None (static marketing copy)
 *   Output: Rendered spatial workflow strip
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Redesigned with spatial intelligence design language.
 *     Connected pipeline nodes with GeoConnection, SpatialStepBadge,
 *     and layer-coded step accents.
 *   - 2026-09-09: New component replacing WorkflowSection.tsx.
 *
 * AI AGENT NOTES:
 *   - Step names must mirror agent-core tool names (do not drift)
 *   - surface-* and primary-* token families only
 *   - Coverage limits belong in the step copy. The 2026-10-09 pass replaced "exact
 *     cadastral registry", "legal-grade" and "sealed" with what the code returns,
 *     because an erf the lookup cannot resolve is reported unresolved, not inferred.
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Disc3, MapPinned, Blend, Calculator, FileDown } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  SpatialSectionHeader,
  SpatialStepBadge,
  GeoConnection,
} from "@/components/landing/spatial/SpatialPrimitives";

type StepAccent = "primary" | "cyan" | "emerald" | "amber" | "rose";

interface WorkflowStep {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  shortTitle: string;
  desc: string;
  accent: StepAccent;
  iconBg: string;
  iconColor: string;
}

const ACCENT_BORDER: Record<StepAccent, string> = {
  primary: "border-primary-500/30 hover:border-primary-500/60",
  cyan: "border-cyan-500/30 hover:border-cyan-500/60",
  emerald: "border-emerald-500/30 hover:border-emerald-500/60",
  amber: "border-amber-500/30 hover:border-amber-500/60",
  rose: "border-rose-500/30 hover:border-rose-500/60",
};

const STEPS: WorkflowStep[] = [
  {
    icon: Disc3,
    title: "1. Buffer",
    shortTitle: "Buffer",
    desc: "Geodesic Turf.js buffer (default 500 m, steps 64) around a freeze point in EPSG:4326, with null-island guardrails.",
    accent: "primary",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
  {
    icon: MapPinned,
    title: "2. Parcels",
    shortTitle: "Parcels",
    desc: "Match the buffer against the parcel and zoning layers the platform can reach, and report which records actually came back. Coverage is partial: an erf the lookup cannot resolve is shown as unresolved, not guessed.",
    accent: "cyan",
    iconBg: "bg-cyan-500/10",
    iconColor: "text-cyan-400",
  },
  {
    icon: Blend,
    title: "3. Intersect",
    shortTitle: "Intersect",
    desc: "Vector intersection between the buffer geometry and zoning/intensity layers, computing empirical overlap evidence.",
    accent: "emerald",
    iconBg: "bg-emerald-500/10",
    iconColor: "text-emerald-400",
  },
  {
    icon: Calculator,
    title: "4. Valuations",
    shortTitle: "Valuations",
    desc: "Apply canonical coctFY2025() statutory rate tiers to taxable valuation, deriving monthly property rates and utility estimates.",
    accent: "amber",
    iconBg: "bg-amber-500/10",
    iconColor: "text-amber-400",
  },
  {
    icon: FileDown,
    title: "5. Export",
    shortTitle: "Export",
    desc: "Compile the per-step citations and a SHA-256 content fingerprint of the exported file. That proves the bytes were not altered after export; it does not certify the figures inside or make the report legally authoritative.",
    accent: "primary",
    iconBg: "bg-primary-500/10",
    iconColor: "text-primary-400",
  },
];

export const SpatialWorkflowStrip: React.FC = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section
      aria-labelledby="spatial-workflow-heading"
      className="relative z-10 border-t border-surface-900 bg-surface-950/60 py-24 px-4 sm:py-32 sm:px-6"
    >
      <div className="max-w-7xl mx-auto">
        <SpatialSectionHeader
          eyebrow="Analyst Workflow"
          id="spatial-workflow-heading"
          title={
            <>
              A deterministic{" "}
              <span className="text-primary-400">spatial compute chain.</span>
            </>
          }
          subtitle="From geodesic buffer to fingerprinted export — each step names the layer it reads and what it could not resolve."
        >
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </SpatialSectionHeader>

        {/* Desktop: horizontal pipeline with connectors */}
        <div className="hidden lg:flex items-stretch gap-0">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            const isLast = i === STEPS.length - 1;
            return (
              <React.Fragment key={step.title}>
                <motion.div
                  initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={reduceMotion ? { duration: 0 } : { delay: i * 0.1, duration: 0.4 }}
                  className={`flex-1 flex flex-col rounded-2xl border bg-surface-900/60 p-6 backdrop-blur-md transition-all duration-300 ${ACCENT_BORDER[step.accent]}`}
                >
                  {/* Step icon + number */}
                  <div className="mb-4 flex items-center justify-between">
                    <div className={`rounded-xl p-3 ${step.iconBg}`}>
                      <Icon className={`h-5 w-5 ${step.iconColor}`} aria-hidden="true" />
                    </div>
                    <SpatialStepBadge step={i + 1} />
                  </div>

                  <h3 className="mb-2 font-display text-sm font-bold text-white">
                    {step.title}
                  </h3>
                  <p className="text-xs leading-relaxed text-surface-400">
                    {step.desc}
                  </p>
                </motion.div>

                {/* Connector between steps */}
                {!isLast && (
                  <div className="flex items-center px-2">
                    <GeoConnection className="w-8" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Mobile: vertical stacked list */}
        <div className="lg:hidden flex flex-col gap-4">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            const isLast = i === STEPS.length - 1;
            return (
              <React.Fragment key={step.title}>
                <motion.div
                  initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
                  whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }}
                  transition={reduceMotion ? { duration: 0 } : { delay: i * 0.08, duration: 0.35 }}
                  className={`flex items-start gap-4 rounded-2xl border bg-surface-900/60 p-5 backdrop-blur-md ${ACCENT_BORDER[step.accent]}`}
                >
                  <div className={`shrink-0 rounded-xl p-2.5 ${step.iconBg}`}>
                    <Icon className={`h-5 w-5 ${step.iconColor}`} aria-hidden="true" />
                  </div>
                  <div>
                    <div className="mb-0.5 flex items-center gap-2">
                      <h3 className="font-display text-sm font-bold text-white">
                        {step.title}
                      </h3>
                    </div>
                    <p className="text-xs leading-relaxed text-surface-400">
                      {step.desc}
                    </p>
                  </div>
                </motion.div>

                {!isLast && (
                  <div className="flex justify-center">
                    <GeoConnection vertical className="h-6" />
                  </div>
                )}
              </React.Fragment>
            );
          })}
        </div>

        {/* Bottom provenance strip */}
        <div className="mt-12 flex flex-wrap items-center justify-center gap-6 rounded-2xl border border-surface-800/60 bg-surface-900/40 px-6 py-4 backdrop-blur-sm">
          {[
            { label: "Data Jurisdiction", value: "City of Cape Town" },
            { label: "Spatial Standard", value: "EPSG:4326" },
            { label: "Computation", value: "Turf.js offline" },
            { label: "Audit Assurance", value: "SHA-256 content fingerprint" },
          ].map(({ label, value }) => (
            <div key={label} className="text-center">
              <div className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                {label}
              </div>
              <div className="font-mono text-xs font-semibold text-surface-200">
                {value}
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
};
