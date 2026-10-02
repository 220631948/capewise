/**
 * ============================================================
 * FILE: src/components/landing/FaqSection.tsx
 * PURPOSE:
 *   Frequently-asked-questions section for the landing page. Answers are
 *   limited to what CapeWise can evidence in docs/product/feature-registry.md
 *   or verified source, so the section builds trust instead of making claims.
 *
 * RESPONSIBILITIES:
 *   - Render an accessible single-open accordion (button + aria-expanded)
 *   - Answer provenance, geography, valuation authority, AI labelling,
 *     coordinate system and billing questions honestly
 *
 * ARCHITECTURE ROLE:
 *   Landing-page section mounted on Landing.tsx between Pricing and CTA.
 *
 * KEY ELEMENTS:
 *   - FaqSection (exported React.FC)
 *   - FAQ_ITEMS (static, registry-backed content)
 *
 * DEPENDENCIES:
 *   - react (useState); motion/react (motion, AnimatePresence, useReducedMotion)
 *   - lucide-react (Plus)
 *   - @/components/landing/spatial/SpatialPrimitives (SpatialSectionHeader)
 *
 * DATA FLOW:
 *   Input: user click on a question row
 *   Output: expanded answer panel; only one row open at a time
 *
 * CHANGE NOTES:
 *   - 2026-10-02: created (task IA item 14). No fabricated claims and no
 *     invented customer or regulatory statements.
 *
 * AI AGENT NOTES:
 *   - Keep answers honest: no "unlimited", no government-endorsement claims.
 *   - Preserve aria-expanded / aria-controls wiring for screen readers.
 * ============================================================
 */
import React, { useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Plus } from "lucide-react";
import { SpatialSectionHeader } from "@/components/landing/spatial/SpatialPrimitives";

interface FaqItem {
  q: string;
  a: string;
}

const FAQ_ITEMS: FaqItem[] = [
  {
    q: "Where does CapeWise get its data?",
    a: "Principally from City of Cape Town ArcGIS REST services (the Land Parcels and Zoning feature layers), plus open spatial sources such as OpenStreetMap where relevant. Every connected source is listed in the in-app Data Catalog.",
  },
  {
    q: "Does it cover all of South Africa?",
    a: "No. CapeWise is built specifically for the City of Cape Town and the Western Cape — cadastral, zoning and valuation models are configured for that jurisdiction. Other metros are not currently supported.",
  },
  {
    q: "Are the rates figures official?",
    a: "Municipal rates are computed from the published City of Cape Town sliding-tier valuation bands for the current financial year through one shared engine, so every surface shows the same number. It is a computation from published tariffs, not a municipal statement of account.",
  },
  {
    q: "Is the valuation official or AI-generated?",
    a: "Both exist and are clearly labelled. Statutory rates come from the published municipal tariff bands. The market valuation is an AI-assisted estimate shown with a confidence indicator — it is never presented as municipal data.",
  },
  {
    q: "What coordinate system is used?",
    a: "Everything is stored and exchanged in WGS84 (EPSG:4326) as [longitude, latitude]. Rendering happens in the browser in Web Mercator, and calculations are guarded against null-island and out-of-range coordinates.",
  },
  {
    q: "Can I pay online today?",
    a: "Not yet. In-app billing is not enabled, so trials and plans are provisioned by the team. The prices on this page are exactly what you would pay — no checkout takes money from this site.",
  },
];


export const FaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);
  const reduceMotion = useReducedMotion();

  return (
    <section
      id="faq"
      className="relative z-10 border-t border-surface-800/60 bg-surface-950 py-24 px-4 sm:px-6"
      aria-labelledby="faq-heading"
    >
      <div className="mx-auto max-w-4xl">
        <SpatialSectionHeader
          eyebrow="Questions"
          id="faq-heading"
          title={
            <>
              Straight answers, <span className="text-primary-400">no hand-waving.</span>
            </>
          }
          subtitle="If something below is not true yet, we say so rather than implying otherwise."
        />

        <div className="mt-12 space-y-3">
          {FAQ_ITEMS.map((item, i) => {
            const isOpen = openIndex === i;
            return (
              <div
                key={item.q}
                className="rounded-2xl border border-surface-800/70 bg-surface-900/60"
              >
                <h3>
                  <button
                    type="button"
                    id={`faq-btn-${i}`}
                    aria-expanded={isOpen}
                    aria-controls={`faq-panel-${i}`}
                    onClick={() => setOpenIndex(isOpen ? null : i)}
                    className="flex min-h-[56px] w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-left transition-colors hover:bg-surface-800/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    <span className="text-sm font-semibold text-surface-100 sm:text-base">
                      {item.q}
                    </span>
                    <Plus
                      aria-hidden="true"
                      className={`h-4 w-4 shrink-0 text-primary-400 transition-transform duration-200 ${
                        isOpen ? "rotate-45" : "rotate-0"
                      }`}
                    />
                  </button>
                </h3>
                <AnimatePresence initial={false}>
                  {isOpen && (
                    <motion.div
                      key="panel"
                      id={`faq-panel-${i}`}
                      role="region"
                      aria-labelledby={`faq-btn-${i}`}
                      initial={
                        reduceMotion
                          ? { height: "auto", opacity: 1 }
                          : { height: 0, opacity: 0 }
                      }
                      animate={{ height: "auto", opacity: 1 }}
                      exit={
                        reduceMotion
                          ? { height: "auto", opacity: 0 }
                          : { height: 0, opacity: 0 }
                      }
                      transition={{ duration: reduceMotion ? 0 : 0.28, ease: "easeOut" }}
                      className="overflow-hidden"
                    >
                      <p className="px-5 pb-5 text-sm leading-relaxed text-surface-300">
                        {item.a}
                      </p>
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};

export default FaqSection;
