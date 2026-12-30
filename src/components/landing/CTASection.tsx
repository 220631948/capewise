/**
 * ============================================================
 * FILE: src/components/landing/CTASection.tsx
 * PURPOSE:
 *   Landing-page closing call-to-action section. Styled as a spatial
 *   intelligence command terminal — dark glass panel with animated
 *   GeoConnection accents, a coverage/CRS note, and navigation buttons to the
 *   public map and tenant self-registration. It renders no map and reads no
 *   data: the panel is a visual register, not an instrument.
 *
 * RESPONSIBILITIES:
 *   - Render the closing CTA headline with scroll-triggered animation
 *   - Provide one primary navigation to /app/map and one secondary to
 *     /register-tenant (both reachable while logged out)
 *   - Show qualified spatial provenance as trust signals
 *   - Animate entrance decorations (reduced-motion safe)
 *
 * ARCHITECTURE ROLE:
 *   Final marketing section; immediately precedes the PublicLayout footer.
 *
 * KEY ELEMENTS:
 *   - CTASection (exported React.FC)
 *
 * DEPENDENCIES:
 *   - motion/react; lucide-react (ArrowRight, MapPin, Sparkles); react-router (Link)
 *   - @/components/ui/Button
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, GeoConnection)
 *
 * DATA FLOW:
 *   Input: None (static content)
 *   Output: Rendered CTA with internal navigation links
 *
 * CHANGE NOTES:
 *   - 2026-10-11: The footer strip read "18.4241° E · 33.9249° S · EPSG:4326 · MapLibre GL" in monospace,
 *     styled as an instrument readout — but this section imports no map, no tile source and no hook
 *     (grep for maplibre|TerrainHeroMap|useMap|getCenter in this file = 0 matches), so the coordinate
 *     described a measurement never taken and the engine named a library that is not mounted here. It now
 *     states the coverage area and the coordinate convention, both of which are true. This completed the
 *     2026-10-09 pass below, which removed the version pin and the live-feed badge from the SAME strip but
 *     left the coordinate and the bare engine name behind — and which is exactly what the file's own
 *     "no real-time/live claim" note at the bottom forbids.
 *   - 2026-10-10: All six scroll reveals gated on prefers-reduced-motion
 *     (`initial={reduceMotion ? false : {...}}` + `duration: 0` where a
 *     transition exists). Before this the headline, sub-copy and both CTAs
 *     mounted at opacity 0 and were invisible until scrolled into view — the
 *     hidden state persisted under reduce, measured by
 *     .ai-memory/evidence/2026-10-09-landing-discovery/probe8.mjs.
 *   - 2026-10-09: Truthful rewrite. Removed the invented customer names in the
 *     lead paragraph, the pulsing real-time-feed badge, the statutory-authority
 *     assertion and the pinned MapLibre version string (package.json declares
 *     ^6.11.2, so any hard-pinned number would drift). The secondary button no
 *     longer advertises a free trial; it now labels the self-service workspace
 *     it actually links to.
 *   - 2026-09-10: Redesigned as spatial command terminal with
 *     GeoConnection decorations, GeoBadge trust signals, and
 *     coordinate readout panel.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical import.
 *
 * AI AGENT NOTES:
 *   - Presentational only — links, no data logic.
 *   - No fabricated social proof, no real-time/live claim, no version pin.
 *   - No coordinate, zoom, EPSG-code or engine string that implies this panel measured or rendered
 *     something. It has no map: a monospace number here reads as telemetry to a visitor, so it must
 *     be a claim the component can actually support.
 *   - surface-* and primary-* token families only (AGENTS.md §7).
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { Link } from "react-router";
import { ArrowRight, MapPin, Sparkles } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  GeoBadge,
  GeoConnection,
} from "@/components/landing/spatial/SpatialPrimitives";

export const CTASection: React.FC = () => {
  const reduceMotion = useReducedMotion();

  return (
    <section
      className="relative z-10 overflow-hidden border-t border-surface-900 bg-surface-950/80 py-24 px-4 sm:py-32 sm:px-6"
      aria-labelledby="cta-heading"
    >
      {/* Decorative spatial depth accents */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden="true">
        {/* Top-left geographic radial */}
        <div className="absolute -left-32 -top-32 h-96 w-96 rounded-full bg-primary-500/5 blur-3xl" />
        {/* Bottom-right geographic radial */}
        <div className="absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-accent-cyan-500/5 blur-3xl" />
        {/* Graticule-style horizontal lines */}
        {[0, 25, 50, 75, 100].map((pct) => (
          <div
            key={pct}
            className="absolute inset-x-0 h-px bg-linear-to-r from-transparent via-surface-700/20 to-transparent"
            style={{ top: `${pct}%` }}
          />
        ))}
      </div>

      <div className="relative z-10 mx-auto max-w-5xl text-center">
        {/* Eyebrow badge */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, scale: 0.95 }}
          whileInView={{ opacity: 1, scale: 1 }}
          viewport={{ once: true }}
          className="mb-6 flex items-center justify-center gap-3"
        >
          <GeoConnection className="w-16 hidden sm:block" />
          <span className="inline-flex items-center gap-2 rounded-full border border-primary-500/30 bg-primary-500/10 px-4 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary-300">
            <Sparkles className="h-3.5 w-3.5 text-fynbos-gold" aria-hidden="true" />
            Start Your Spatial Workflow Today
          </span>
          <GeoConnection className="w-16 hidden sm:block" />
        </motion.div>

        {/* Primary headline */}
        <motion.h2
          id="cta-heading"
          initial={reduceMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { delay: 0.05 }}
          className="mb-6 font-display text-3xl font-bold tracking-tight text-balance text-white sm:text-4xl md:text-5xl lg:text-6xl"
        >
          Evaluate Cape Town property with the{" "}
          <span className="text-transparent bg-clip-text bg-linear-to-r from-primary-300 to-accent-cyan-400">
            spatial evidence in view.
          </span>
        </motion.h2>

        <motion.p
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { delay: 0.1 }}
          className="mx-auto mb-8 max-w-2xl text-base font-light leading-relaxed text-balance text-surface-300 sm:text-lg"
        >
          Open the map, look up an erf, and read its valuation and zoning
          context. No account is needed to explore Cape Town and the wider
          Western Cape.
        </motion.p>

        {/* Trust signal badges */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { delay: 0.15 }}
          className="mb-10 flex flex-wrap items-center justify-center gap-2"
        >
          <GeoBadge
            label="EPSG:4326 · WGS84"
            variant="crs"
          />
          <div className="mt-1">
            <DataSourceChip />
          </div>
        </motion.div>

        {/* CTA buttons */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { delay: 0.2 }}
          className="flex flex-col items-center justify-center gap-4 sm:flex-row sm:gap-6"
        >
          <Button
            asChild
            size="lg"
            className="w-full min-h-[52px] rounded-xl border-0 bg-primary-fill px-8 py-4 text-base font-bold text-fg-on-primary shadow-xl shadow-primary-600/25 transition-transform hover:scale-105 hover:bg-primary-fill-hover active:scale-95 sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/app/map">
              Launch Interactive Map
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
          <Button
            asChild
            size="lg"
            variant="outline"
            className="w-full min-h-[52px] rounded-xl border border-surface-50/20 px-8 py-4 text-base font-semibold text-white backdrop-blur-xl transition-transform hover:scale-105 hover:border-surface-50/40 hover:bg-surface-50/5 sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/sign-up">
              Create your workspace
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </motion.div>

        {/* Coverage + CRS note. Deliberately NOT styled as an instrument readout any more:
            this section mounts no map, so a 4-decimal coordinate and a render-engine name
            here described a measurement that was never taken. */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={reduceMotion ? { duration: 0 } : { delay: 0.35 }}
          className="mt-14 flex flex-wrap items-center justify-center gap-6 border-t border-surface-800/60 pt-8 font-mono text-[11px] text-surface-400"
        >
          <span className="flex items-center gap-1.5">
            <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
            Coverage: City of Cape Town
          </span>
          <span>·</span>
          <span>EPSG:4326 · [lng, lat]</span>
        </motion.div>
      </div>
    </section>
  );
};
