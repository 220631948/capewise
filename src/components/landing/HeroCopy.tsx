/**
 * ============================================================
 * FILE: src/components/landing/HeroCopy.tsx
 * PURPOSE:
 *   The single source of truth for the landing hero narrative: the locked
 *   headline, the value-proposition subtitle and the two conversion CTAs.
 *   Adopted (per the approved landing direction) so the hero has exactly one
 *   copy surface instead of a component here and a duplicated block inside
 *   HeroSection. Every claim below is bounded by what the code actually does.
 *
 * RESPONSIBILITIES:
 *   - Render the locked H1 "Cape Town, mapped." with gradient accent span
 *   - Render a value-proposition subtitle that names only verified behaviour
 *   - Render the primary CTA to the map and the secondary CTA to /sources
 *   - Gate intro animation on prefers-reduced-motion
 *   - Keep decorative text layers pointer-transparent so the hero canvas stays draggable
 *
 * ARCHITECTURE ROLE:
 *   Mounted by HeroSection inside its left narrative panel; inherits that
 *   panel's width and padding, so it must not impose its own centred container.
 *   It owns marketing copy only — the WebGL opt-in control, the provenance
 *   badges and the interactive inspect-point chips stay with HeroSection.
 *
 * KEY ELEMENTS:
 *   - HeroCopy (exported functional React component, no props)
 *
 * DEPENDENCIES:
 *   - react (React.FC)
 *   - motion/react (m)
 *   - @/contexts/MotionPreferenceContext (useMotionPreference)
 *   - react-router (Link)
 *   - lucide-react (ArrowRight)
 *
 * DATA FLOW:
 *   Input:   none (static copy; reduced-motion preference from the media query)
 *   Output:  headline, subtitle and two Link CTAs rendered into the hero panel
 *
 * CHANGE NOTES:
 *   - 2026-10-10: Adopted into HeroSection, replacing its inline headline/subtitle/
 *     CTA blocks. Re-centring removed: the hero is a split-left layout, so a
 *     centred max-w-6xl container would have fought the parent panel.
 *   - 2026-10-10: Secondary CTA moved off /app/planning (auth-gated — a logged-out
 *     visitor dead-ends) onto /sources, which renders for everyone.
 *   - 2026-10-10: Subtitle rewritten. "statutory zoning scheme constraints",
 *     "deterministic" and city-wide coverage were not substantiated; the zoning
 *     overlay is illustrative, coverage is partial, and buffer results depend on
 *     which layers returned data. The static inspect-point chips were deleted
 *     rather than duplicated — HeroSection renders the interactive version.
 *
 * AI AGENT NOTES:
 *   - Light-on-dark copy only; never raw hex, only surface-/primary-/cyan tokens.
 *   - Keep >=44px link targets and the outline focus-visible convention.
 *   - Do not introduce statutory rate figures; AGENTS.md Sec.5 forbids
 *     hardcoding 0.0063/0.0126 outside SpatialComputationService.
 *   - Copy policy: only what is verified may read as available. Do not restore
 *     "statutory", "deterministic", "legal-grade" or whole-city coverage wording
 *     unless the underlying capability is implemented and re-verified.
 * ============================================================
 */

import React from "react";
import { m } from "motion/react";
import { Link } from "react-router";
import { ArrowRight } from "lucide-react";
import { useMotionPreference } from "@/contexts/MotionPreferenceContext";

export const HeroCopy: React.FC = () => {
  const { isMotionReduced: reduceMotion } = useMotionPreference();

  return (
    <div className="relative z-10 flex w-full flex-col items-start">
      {/* Locked primary headline */}
      <m.h1
        initial={reduceMotion ? false : { opacity: 1, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.1, duration: 0.5 }}
        className="pointer-events-none mb-5 font-display text-4xl font-extrabold leading-[1.04] tracking-tight text-white drop-shadow-md sm:text-5xl lg:text-6xl xl:text-[4.25rem] text-balance"
      >
        Cape Town,{" "}
        <span className="text-transparent bg-clip-text bg-linear-to-br from-surface-50 via-primary-200 to-primary-400">
          mapped.
        </span>
      </m.h1>

      {/* Value-proposition subtitle — verified behaviour only */}
      <m.p
        initial={reduceMotion ? false : { opacity: 1, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.2, duration: 0.45 }}
        className="pointer-events-none mb-8 max-w-xl text-base font-light leading-relaxed text-surface-200 drop-shadow text-balance sm:text-lg"
      >
        Bring the parcel, zoning and building layers around a Cape Town property
        into one workspace, buffer what actually came back, and export it with the
        sources and the gaps named.
      </m.p>

      {/* Primary call-to-action group */}
      <m.div
        initial={reduceMotion ? false : { opacity: 1, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={reduceMotion ? { duration: 0 } : { delay: 0.3, duration: 0.45 }}
        className="flex w-full flex-col items-start gap-3.5 sm:flex-row sm:items-center"
      >
        <Link
          to="/app/map"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border-0 bg-primary-600 px-7 py-3.5 text-base font-bold text-white shadow-xl shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Search a parcel on the live map <ArrowRight className="ml-2 inline h-4 w-4" aria-hidden="true" />
        </Link>
        <Link
          to="/sources"
          className="inline-flex min-h-[48px] w-full items-center justify-center rounded-xl border border-surface-50/25 px-7 py-3.5 text-base font-semibold text-surface-100 transition-transform hover:scale-105 hover:border-surface-50/50 hover:bg-surface-800/60 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:w-auto"
        >
          Data Catalog & Provenance{" "}
          <ArrowRight className="ml-1.5 inline h-4 w-4" aria-hidden="true" />
        </Link>
      </m.div>
    </div>
  );
};

export default HeroCopy;
