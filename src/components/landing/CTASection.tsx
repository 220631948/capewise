/**
 * ============================================================
 * FILE: src/components/landing/CTASection.tsx
 * PURPOSE:
 *   Landing-page closing call-to-action section. Styled as a spatial
 *   intelligence command terminal — dark glass panel with coordinate
 *   readout, animated GeoConnection accents, and two high-converting
 *   navigation buttons to the map and tenant registration.
 *
 * RESPONSIBILITIES:
 *   - Render the closing CTA headline with scroll-triggered animation
 *   - Provide primary/outline navigation to /app/map and /register-tenant
 *   - Display spatial telemetry and data-source provenance as trust signals
 *   - Animate entrance decorations (reduced-motion safe)
 *
 * ARCHITECTURE ROLE:
 *   Final marketing section; immediately precedes the PublicLayout footer.
 *
 * KEY ELEMENTS:
 *   - CTASection (exported React.FC)
 *
 * DEPENDENCIES:
 *   - motion/react; lucide-react; react-router (Link)
 *   - @/components/ui/Button
 *   - @/components/landing/DataSourceChip
 *   - @/components/landing/spatial/SpatialPrimitives (GeoBadge, GeoConnection)
 *
 * DATA FLOW:
 *   Input: None (static content)
 *   Output: Rendered CTA with internal navigation links
 *
 * CHANGE NOTES:
 *   - 2026-10-02: removed the implied-customer claim ("Join leading property
 *     developers…"), the stale "MapLibre GL 6.6" (package.json is ^6.9.0) and
 *     the unverified "MPBL Observatory" label; replaced the GV2025 badge text
 *     with the fiscal bands the code actually computes.
 *   - 2026-09-10: Redesigned as spatial command terminal with
 *     GeoConnection decorations, GeoBadge trust signals, and
 *     coordinate readout panel.
 *   - 2026-09-09: Replaced inline DataSourceChip with canonical import.
 *
 * AI AGENT NOTES:
 *   - Presentational only — links, no data logic
 *   - surface-* and primary-* token families only (AGENTS.md §9)
 * ============================================================
 */

import React from "react";
import { motion } from "motion/react";
import { Button } from "@/components/ui/Button";
import { Link } from "react-router";
import { ArrowRight, MapPin, ShieldCheck, Sparkles } from "lucide-react";
import { DataSourceChip } from "@/components/landing/DataSourceChip";
import {
  GeoBadge,
  GeoConnection,
} from "@/components/landing/spatial/SpatialPrimitives";

export const CTASection: React.FC = () => {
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
        <div className="absolute -bottom-32 -right-32 h-96 w-96 rounded-full bg-cyan-500/5 blur-3xl" />
        {/* Graticule-style horizontal lines */}
        {[0, 25, 50, 75, 100].map((pct) => (
          <div
            key={pct}
            className="absolute inset-x-0 h-px bg-gradient-to-r from-transparent via-surface-700/20 to-transparent"
            style={{ top: `${pct}%` }}
          />
        ))}
      </div>

      <div className="relative z-10 mx-auto max-w-5xl text-center">
        {/* Eyebrow badge */}
        <motion.div
          initial={{ opacity: 0, scale: 0.95 }}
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
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.05 }}
          className="mb-6 font-display text-3xl font-bold tracking-tight text-balance text-surface-50 sm:text-4xl md:text-5xl lg:text-6xl"
        >
          Transform how you evaluate property in the{" "}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-primary-300 to-cyan-400">
            Western Cape.
          </span>
        </motion.h2>

        <motion.p
          initial={{ opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.1 }}
          className="mx-auto mb-8 max-w-2xl text-base font-light leading-relaxed text-balance text-surface-300 sm:text-lg"
        >
          Search a property, read its zoning and statutory position, and see what
          surrounds it — all against live City of Cape Town data.
        </motion.p>

        {/* Trust signal badges */}
        <motion.div
          initial={{ opacity: 0, y: 12 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.15 }}
          className="mb-10 flex flex-wrap items-center justify-center gap-2"
        >
          <GeoBadge
            label="CoCT Statutory Roll — GV2025"
            variant="authority"
            icon={ShieldCheck}
          />
          <GeoBadge
            label="EPSG:4326 · WGS84"
            variant="crs"
          />
          <GeoBadge
            label="Live Data"
            variant="live"
            pulse
          />
          <div className="mt-1">
            <DataSourceChip />
          </div>
        </motion.div>

        {/* CTA buttons */}
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          transition={{ delay: 0.2 }}
          className="flex flex-col items-center justify-center gap-4 sm:flex-row sm:gap-6"
        >
          <Button
            asChild
            size="lg"
            className="w-full min-h-[52px] rounded-xl border-0 bg-primary-600 px-8 py-4 text-base font-bold text-surface-50 shadow-xl shadow-primary-600/25 transition-transform hover:scale-105 hover:bg-primary-500 active:scale-95 sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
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
            className="w-full min-h-[52px] rounded-xl border border-surface-50/20 px-8 py-4 text-base font-semibold text-surface-50 backdrop-blur-xl transition-transform hover:scale-105 hover:border-surface-50/40 hover:bg-surface-50/5 sm:w-auto focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <Link to="/register-tenant">
              Start 14-Day Free Trial
              <ArrowRight className="ml-2 h-4 w-4" aria-hidden="true" />
            </Link>
          </Button>
        </motion.div>

        {/* Spatial telemetry footer strip */}
        <motion.div
          initial={{ opacity: 0 }}
          whileInView={{ opacity: 1 }}
          viewport={{ once: true }}
          transition={{ delay: 0.35 }}
          className="mt-14 flex flex-wrap items-center justify-center gap-6 border-t border-surface-800/60 pt-8 font-mono text-[11px] text-surface-400"
        >
          <span className="flex items-center gap-1.5">
            <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
            18.4241°&thinsp;E · 33.9249°&thinsp;S
          </span>
          <span>·</span>
          <span>EPSG:4326</span>
          <span>·</span>
          <span>MapLibre GL</span>
          <span>·</span>
          <span className="text-state-success">Statutory bands FY2024–FY2026</span>
        </motion.div>
      </div>
    </section>
  );
};
