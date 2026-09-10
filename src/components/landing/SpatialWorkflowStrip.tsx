/**
 * ============================================================
 * FILE: src/components/landing/SpatialWorkflowStrip.tsx
 * PURPOSE:
 *   Landing-page "Analyst Workflow" strip presenting the flagship
 *   CapeWise spatial computation chain: geodesic buffer creation,
 *   cadastral parcel resolution, vector intersection, statutory
 *   FY2025 valuation application, and auditable export.
 *
 * RESPONSIBILITIES:
 *   - Render the 5-stage spatial analyst pipeline
 *   - Animate step cards into view on scroll
 *   - Display the shared DataSourceChip provenance pill
 *
 * ARCHITECTURE ROLE:
 *   Replaces the prior WorkflowSection (Evidence-Led Due Diligence
 *   Pipeline) under hero-unified-canvas.md v2.0 §7. Mirrors the
 *   agent-core POC 6 chain (spatial_buffer -> cct_parcels ->
 *   spatial_intersection -> valuation/evidence) so marketing copy
 *   matches the real product workflow exactly.
 *
 * KEY ELEMENTS:
 *   - SpatialWorkflowStrip (exported React.FC)
 *   - STEPS array (buffer -> parcels -> intersect -> valuations -> export)
 *   - DataSourceChip (imported from canonical landing component)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useReducedMotion); lucide-react icons
 *   - @/components/landing/DataSourceChip (canonical)
 *
 * DATA FLOW:
 *   Input:
 *     None (static marketing copy)
 *   Output:
 *     Rendered spatial workflow strip
 *
 * CHANGE NOTES:
 *   - 2026-09-09: New component replacing WorkflowSection.tsx
 *     (deleted) per approved section restructure. Steps aligned to
 *     the real agent-core tool chain; DataSourceChip now imported
 *     from the canonical file instead of being inlined.
 *   - 2026-09-09: Added useReducedMotion support to respect user vestibular
 *     preferences and added aria-labelledby to section landmark.
 *
 * AI AGENT NOTES:
 *   - Keep surface and primary token families only; no slate/white hex
 *   - Step names must mirror agent-core tool names (do not drift
 *     into marketing-only language for the strip's step titles)
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import {
  Disc3,
  MapPinned,
  Blend,
  Calculator,
  FileDown,
} from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";

const STEPS = [
  {
    icon: Disc3,
    title: "1. Buffer",
    desc: "Create a geodesic Turf.js buffer (default 500 m, steps 64) around a freeze point in EPSG:4326, with null-island guardrails.",
  },
  {
    icon: MapPinned,
    title: "2. Parcels",
    desc: "Resolve the exact cadastral parcel registry records (erf, zoning, ward) from the CoCT ArcGIS FeatureServer join.",
  },
  {
    icon: Blend,
    title: "3. Intersect",
    desc: "Run vector intersection between the buffer geometry and zoning/intensity layers, computing empirical overlap evidence.",
  },
  {
    icon: Calculator,
    title: "4. Valuations",
    desc: "Apply the canonical coctFY2025() statutory rate tiers to taxable valuation, deriving monthly property rates and utility estimates.",
  },
  {
    icon: FileDown,
    title: "5. Export",
    desc: "Compile the evidence dossier with citations per step and SHA-256 digests for packaging into legal-grade report snapshots.",
  },
];

export const SpatialWorkflowStrip: React.FC = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section 
      aria-labelledby="spatial-workflow-heading" 
      className="py-24 sm:py-32 px-4 sm:px-6 relative z-10 border-t border-surface-900 bg-surface-950/60"
    >
      <div className="max-w-7xl mx-auto">
        <div className="mb-16 sm:mb-20 text-center max-w-3xl mx-auto">
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Analyst Workflow
          </span>
          <h2 id="spatial-workflow-heading" className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 text-balance font-display">
            A deterministic <span className="text-primary-400">spatial compute chain.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            From geodesic buffer to sealed export — every stage is traceable to official CoCT open data.
          </p>

          {/* Data source provenance chip (canonical shared component) */}
          <div className="mt-4 flex justify-center">
            <DataSourceChip />
          </div>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 lg:grid-cols-5 gap-6">
          {STEPS.map((step, i) => {
            const Icon = step.icon;
            return (
              <motion.div
                key={step.title}
                initial={reduceMotion ? { opacity: 1, y: 0 } : { opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={reduceMotion ? { duration: 0 } : { delay: i * 0.1, duration: 0.4 }}
                className="bg-surface-900/60 border border-surface-800 hover:border-primary-500/40 rounded-2xl p-6 backdrop-blur-md flex flex-col justify-between transition-all"
              >
                <div>
                  <div className="p-3 bg-primary-500/10 text-primary-400 rounded-xl w-fit mb-4">
                    <Icon className="w-6 h-6" />
                  </div>
                  <h3 className="text-base font-bold text-white mb-2 font-display">
                    {step.title}
                  </h3>
                  <p className="text-xs text-surface-400 leading-relaxed">
                    {step.desc}
                  </p>
                </div>
              </motion.div>
            );
          })}
        </div>
      </div>
    </section>
  );
};