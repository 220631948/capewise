/**
 * ============================================================
 * FILE: src/components/landing/HeroCopy.tsx
 * PURPOSE:
 *   Standalone marketing copy layer for the CapeWise landing hero:
 *   a locked high-contrast headline, value-proposition subtitle,
 *   two primary conversion CTAs, and optional statutory inspect-point
 *   chips that preview the three spatial intelligence anchors
 *   (Valuation Core, Growth Corridor, Zoning Coverage). Designed as a
 *   drop-in overlay for the unified-WebGL hero stage so the narrative
 *   texture can be re-composed independently of the canvas.
 *
 * RESPONSIBILITIES:
 *   - Render the locked H1 "Cape Town, mapped." with gradient accent span
 *   - Render a concise statutory-valuation subtitle line
 *   - Render primary CTAs ("Explore Live Map", "Planning Observatory") via Link
 *   - Optionally render HERO_INSPECT_POINTS label+stat chips
 *   - Gate intro animation on prefers-reduced-motion
 *   - Keep decorative layers pointer-transparent so the hero canvas stays draggable
 *
 * ARCHITECTURE ROLE:
 *   Consumed by the landing hero overlay; reserved for HeroSection
 *   orchestrator integration (HeroSection currently carries its own H1).
 *
 * KEY ELEMENTS:
 *   - HeroCopy (exported functional React component)
 *   - HeroCopyProps ({ showChips?: boolean })
 *
 * DEPENDENCIES:
 *   - react (React.FC)
 *   - motion/react (motion, useReducedMotion)
 *   - react-router (Link)
 *   - lucide-react (ArrowRight)
 *   - ./heroInspectPoints (HERO_INSPECT_POINTS)
 *
 * DATA FLOW:
 *   Input:
 *     showChips?: boolean (default false)
 *   Output:
 *     motion-flavored copy overlay: headline, subtitle, CTA links, optional chips
 *
 * CHANGE NOTES:
 *   - 2026-10-01: Updated subtitle to reflect climate resilience and walkability features.
 *   - 2026-09-10: Created as extraction of the hero narrative; uses plain
 *     Tailwind Link CTAs (no @/components/ui/Button dependency).
 *   - 2026-09-10: Chips show short label + stat only (headings too long).
 *
 * AI AGENT NOTES:
 *   - Light-on-dark copy only; never use raw hex, only surface-/primary-/cyan tokens.
 *   - Keep >=44px link targets and the outline focus-visible convention.
 *   - Do not introduce statutory rate figures; AGENTS.md Sec.5 forbids
 *     hardcoding 0.0063/0.0126 outside SpatialComputationService.
 *   - Decorative siblings use pointer-events-none so the WebGL canvas keeps
 *     drag/pan interaction beneath the copy.
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { HERO_INSPECT_POINTS } from "./heroInspectPoints";

export interface HeroCopyProps {
  showChips?: boolean;
}

export const HeroCopy: React.FC<HeroCopyProps> = ({ showChips = false }) => {
  const reduceMotion = useReducedMotion();

  return (
    <div className="relative z-10 flex w-full max-w-6xl mx-auto flex-col items-center text-center px-4 sm:px-6">
      {/* Locked primary headline */}
      <motion.h1
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.1 }}
        className="pointer-events-none font-display text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-extrabold tracking-tight text-surface-50 mb-5 leading-[1.04] text-balance drop-shadow-md"
      >
        Cape Town,{" "}
        <span className="text-transparent bg-clip-text bg-gradient-to-br from-surface-50 via-primary-200 to-primary-400">
          mapped.
        </span>
      </motion.h1>

      {/* Value-proposition subtitle */}
      <motion.p
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2 }}
        className="pointer-events-none text-base sm:text-lg md:text-xl text-surface-200 mb-8 max-w-3xl leading-relaxed mx-auto font-light text-balance drop-shadow"
      >
        Navigate statutory valuations, zoning constraints, climate resilience metrics, and 15-minute walkability intelligence on one interactive spatial canvas — built for the City of Cape Town.
      </motion.p>

      {/* Primary call-to-action group */}
      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3 }}
        className="flex flex-col sm:flex-row items-center justify-center gap-3.5 w-full max-w-xl mb-8"
      >
        <Link
          to="/app/map"
          className="min-h-[46px] w-full sm:w-auto px-7 py-3.5 text-base rounded-xl bg-primary-600 hover:bg-primary-500 text-surface-50 font-bold shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 active:scale-95 border-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          Launch Live Map Workspace <ArrowRight className="w-4 h-4 ml-2 inline" aria-hidden="true" />
        </Link>
        <Link
          to="/app/planning"
          className="min-h-[46px] w-full sm:w-auto px-7 py-3.5 text-base rounded-xl border border-cyan-500/40 hover:border-cyan-500/70 hover:bg-cyan-500/15 text-cyan-200 font-semibold backdrop-blur-xl transition-transform hover:scale-105 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
        >
          Planning Observatory <ArrowRight className="w-4 h-4 ml-1.5 inline" aria-hidden="true" />
        </Link>
      </motion.div>

      {/* Optional statutory inspect-point chips */}
      {showChips && (
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4 }}
          className="pointer-events-none flex flex-wrap items-center justify-center gap-2"
        >
          {HERO_INSPECT_POINTS.map((p) => (
            <span
              key={p.id}
              className="inline-flex items-center gap-1.5 rounded-full border border-surface-50/15 bg-surface-950/60 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-surface-200 backdrop-blur-md"
            >
              {p.label}
              <span className="text-primary-300">{p.stat}</span>
            </span>
          ))}
        </motion.div>
      )}
    </div>
  );
};

export default HeroCopy;