/**
 * ============================================================
 * FILE: src/components/landing/spatial/SpatialPrimitives.tsx
 * PURPOSE:
 *   Barrel of lightweight spatial UI primitives for the CapeWise landing
 *   page: GeoBadge (authority/data-source pills), LayerChip (map layer
 *   indicator), SpatialMetric (key figure readout), GeoConnection
 *   (dashed animated connector line), and SectionDivider (geographic
 *   context separator between landing sections).
 *
 * RESPONSIBILITIES:
 *   - Export reusable atomic components that communicate spatial/GIS context
 *   - Provide reduced-motion safe variants for all animated elements
 *   - Use design tokens exclusively (no raw hex, no slate/zinc)
 *
 * ARCHITECTURE ROLE:
 *   Shared atomic primitives consumed by all landing section components.
 *   No map engine dependencies — purely presentational.
 *
 * KEY ELEMENTS:
 *   - GeoBadge
 *   - LayerChip
 *   - SpatialMetric
 *   - GeoConnection
 *   - SectionDivider
 *   - SpatialSectionHeader
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react
 *   - lucide-react (MapPin, Layers, ArrowRight)
 *
 * DATA FLOW:
 *   Input: text/icon/variant props
 *   Output: rendered inline UI primitives
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Made SectionDivider fluid (removed shrink-0 from pill, added min-w-0 max-w-full and multi-line text wrapping) so all landing dividers fit inside 320px viewports without horizontal overflow (WCAG 2.2 SC 1.4.10).
 *   - 2026-10-09: Reduced-motion contract closed for the three animated
 *     primitives that ignored it. GeoBadge keeps the pulse dot at the same
 *     h-1.5 w-1.5 box and drops only the `animate-pulse` utility (no layout
 *     shift). SpatialMetric and SpatialSectionHeader reveals now use
 *     `initial={reduceMotion ? false : {...}}` + `duration: 0`, matching the
 *     HeroSection pattern, so content is immediately visible rather than
 *     waiting on an in-view animation. `whileInView` targets are unchanged:
 *     with `initial={false}` the element starts at its natural (visible)
 *     state, so the reveal is a no-op under reduce.
 *   - 2026-09-10: Created as part of spatial UI primitive system.
 *
 * AI AGENT NOTES:
 *   - surface-* and primary-* token families only (AGENTS.md §7)
 *   - All interactive elements >=44px touch targets
 *   - The "reduced-motion safe variants" responsibility above is a contract,
 *     not a description: any new animation here must read useReducedMotion()
 *     (CSS utilities gated per-utility, framer-motion reveals per initial).
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";
import { MapPin, Layers } from "lucide-react";

// ── GeoBadge ─────────────────────────────────────────────────────────────────
export type GeoBadgeVariant = "authority" | "live" | "tier" | "crs" | "open";

const GEO_BADGE_STYLES: Record<GeoBadgeVariant, string> = {
  authority: "border-primary-500/35 bg-primary-500/10 text-primary-200",
  live: "border-accent-cyan-500/30 bg-accent-cyan-500/10 text-accent-cyan-200",
  tier: "border-accent-emerald-500/30 bg-accent-emerald-500/10 text-accent-emerald-200",
  crs: "border-surface-50/15 bg-surface-800/60 text-surface-300 font-mono",
  open: "border-fynbos-green/30 bg-fynbos-green/10 text-accent-emerald-300",
};

export interface GeoBadgeProps {
  label: string;
  variant?: GeoBadgeVariant;
  icon?: React.ComponentType<{ className?: string }>;
  pulse?: boolean;
  className?: string;
}

export const GeoBadge: React.FC<GeoBadgeProps> = ({
  label,
  variant = "authority",
  icon: Icon,
  pulse = false,
  className = "",
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] font-bold uppercase tracking-wider backdrop-blur-sm ${GEO_BADGE_STYLES[variant]} ${className}`}
    >
      {/* Reduced motion drops only the animate-pulse utility — the dot keeps its
          h-1.5 w-1.5 box, so the badge never shifts (AGENTS.md §9.C zero-CLS rule). */}
      {pulse && (
        <span
          className={`h-1.5 w-1.5 rounded-full bg-current ${
            reduceMotion ? "" : "animate-pulse"
          }`}
          aria-hidden="true"
        />
      )}
      {Icon && !pulse && <Icon className="h-3.5 w-3.5" aria-hidden="true" />}
      {label}
    </span>
  );
};

// ── LayerChip ─────────────────────────────────────────────────────────────────
export interface LayerChipProps {
  label: string;
  color?: "primary" | "cyan" | "emerald" | "amber" | "rose";
  active?: boolean;
  className?: string;
}

const LAYER_COLOR_CLASSES: Record<string, { active: string; inactive: string }> = {
  primary: {
    active: "border-primary-500/60 bg-primary-500/15 text-primary-300",
    inactive: "border-surface-700/60 bg-surface-800/50 text-surface-400",
  },
  cyan: {
    active: "border-accent-cyan-500/60 bg-accent-cyan-500/15 text-accent-cyan-300",
    inactive: "border-surface-700/60 bg-surface-800/50 text-surface-400",
  },
  emerald: {
    active: "border-accent-emerald-500/60 bg-accent-emerald-500/15 text-accent-emerald-300",
    inactive: "border-surface-700/60 bg-surface-800/50 text-surface-400",
  },
  amber: {
    active: "border-accent-amber-500/60 bg-accent-amber-500/15 text-accent-amber-300",
    inactive: "border-surface-700/60 bg-surface-800/50 text-surface-400",
  },
  rose: {
    active: "border-accent-rose-500/60 bg-accent-rose-500/15 text-accent-rose-300",
    inactive: "border-surface-700/60 bg-surface-800/50 text-surface-400",
  },
};

export const LayerChip: React.FC<LayerChipProps> = ({
  label,
  color = "primary",
  active = true,
  className = "",
}) => {
  const styles = LAYER_COLOR_CLASSES[color] ?? LAYER_COLOR_CLASSES.primary;
  return (
    <span
      className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 font-mono text-[10px] font-bold uppercase tracking-wider transition-colors ${
        active ? styles.active : styles.inactive
      } ${className}`}
    >
      <Layers className="h-2.5 w-2.5" aria-hidden="true" />
      {label}
    </span>
  );
};

// ── SpatialMetric ─────────────────────────────────────────────────────────────
export interface SpatialMetricProps {
  value: string;
  label: string;
  subLabel?: string;
  accent?: "primary" | "cyan" | "emerald" | "amber";
  className?: string;
  delay?: number;
}

const METRIC_ACCENT_CLASSES: Record<string, string> = {
  primary: "from-primary-400 via-primary-300 to-accent-cyan-400",
  cyan: "from-accent-cyan-400 via-primary-300 to-primary-400",
  emerald: "from-accent-emerald-400 via-accent-emerald-300 to-primary-400",
  amber: "from-accent-amber-400 via-fynbos-gold to-primary-400",
};

export const SpatialMetric: React.FC<SpatialMetricProps> = ({
  value,
  label,
  subLabel,
  accent = "primary",
  className = "",
  delay = 0,
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={reduceMotion ? false : { y: 10 }}
      whileInView={{ y: 0 }}
      viewport={{ once: true }}
      transition={reduceMotion ? { duration: 0 } : { delay, duration: 0.4 }}
      className={`text-center ${className}`}
    >
      <div
        className={`font-mono text-4xl font-extrabold text-transparent bg-clip-text bg-linear-to-br ${
          METRIC_ACCENT_CLASSES[accent] ?? METRIC_ACCENT_CLASSES.primary
        } sm:text-5xl`}
      >
        {value}
      </div>
      <div className="mt-1 text-xs font-bold uppercase tracking-wider text-surface-300">
        {label}
      </div>
      {subLabel && (
        <div className="mt-0.5 text-[11px] text-surface-500">{subLabel}</div>
      )}
    </motion.div>
  );
};

// ── GeoConnection ─────────────────────────────────────────────────────────────
// Decorative animated dashed line that communicates data flow between items.
export interface GeoConnectionProps {
  vertical?: boolean;
  className?: string;
}

export const GeoConnection: React.FC<GeoConnectionProps> = ({
  vertical = false,
  className = "",
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <div
      aria-hidden="true"
      className={`relative overflow-hidden ${vertical ? "h-full w-px" : "h-px w-full"} ${className}`}
    >
      <div
        className={`absolute inset-0 ${vertical ? "w-px" : "h-px"} ${
          vertical ? "bg-linear-to-b" : "bg-linear-to-r"
        } from-transparent via-primary-500/40 to-transparent`}
      />
      {!reduceMotion && (
        <motion.div
          className={`absolute ${
            vertical ? "top-0 h-8 w-px" : "left-0 h-px w-8"
          } ${vertical ? "bg-linear-to-b" : "bg-linear-to-r"} from-transparent via-primary-400 to-transparent`}
          animate={vertical ? { top: ["0%", "100%"] } : { left: ["0%", "100%"] }}
          transition={{ duration: 3, repeat: Infinity, ease: "linear" }}
        />
      )}
    </div>
  );
};

// ── SectionDivider ─────────────────────────────────────────────────────────────
// Geographic context section separator with coordinate/CRS readout.
export interface SectionDividerProps {
  label?: string;
  coord?: string;
}

export const SectionDivider: React.FC<SectionDividerProps> = ({
  label,
  coord = "EPSG:4326 · Cape Town",
}) => (
  <div
    className="relative flex w-full min-w-0 items-center gap-2 sm:gap-4 py-2"
    aria-hidden="true"
  >
    <div className="h-px min-w-0 flex-1 bg-linear-to-r from-transparent via-surface-700/60 to-surface-700/60" />
    <div className="flex min-w-0 max-w-full items-center justify-center gap-2 rounded-2xl sm:rounded-full border border-surface-700/50 bg-surface-900/70 px-3 py-1.5 backdrop-blur-sm">
      <MapPin className="h-3 w-3 shrink-0 text-primary-500" />
      <span className="min-w-0 whitespace-normal break-words text-center font-mono text-[10px] font-bold uppercase tracking-widest leading-relaxed text-surface-200">
        {label ?? coord}
      </span>
    </div>
    <div className="h-px min-w-0 flex-1 bg-linear-to-l from-transparent via-surface-700/60 to-surface-700/60" />
  </div>
);

// ── SpatialSectionHeader ──────────────────────────────────────────────────────
// Consistent section header used by all landing sections.
export interface SpatialSectionHeaderProps {
  eyebrow: string;
  title: React.ReactNode;
  subtitle?: string;
  id?: string;
  center?: boolean;
  children?: React.ReactNode;
}

export const SpatialSectionHeader: React.FC<SpatialSectionHeaderProps> = ({
  eyebrow,
  title,
  subtitle,
  id,
  center = true,
  children,
}) => {
  const reduceMotion = useReducedMotion();

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true }}
      transition={reduceMotion ? { duration: 0 } : { duration: 0.45 }}
      className={`mb-14 max-w-3xl ${center ? "mx-auto text-center" : ""}`}
    >
      <span className="mb-3 inline-block rounded-full border border-primary-500/20 bg-primary-500/10 px-3 py-1 font-mono text-xs font-bold uppercase tracking-widest text-primary-400">
        {eyebrow}
      </span>
      <h2
        id={id}
        className="mb-4 font-display text-3xl font-bold tracking-tight text-balance text-white sm:text-4xl md:text-5xl"
      >
        {title}
      </h2>
      {subtitle && (
        <p className="text-base font-light leading-relaxed text-balance text-surface-300 sm:text-lg">
          {subtitle}
        </p>
      )}
      {children}
    </motion.div>
  );
};

// ── SpatialStepBadge ──────────────────────────────────────────────────────────
// Numbered step indicator for workflow/pipeline sections.
export interface SpatialStepBadgeProps {
  step: number;
  active?: boolean;
}

export const SpatialStepBadge: React.FC<SpatialStepBadgeProps> = ({
  step,
  active = false,
}) => (
  <div
    aria-hidden="true"
    className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full border font-mono text-xs font-bold ${
      active
        ? "border-primary-500/60 bg-primary-500/20 text-primary-300"
        : "border-surface-700/60 bg-surface-800/50 text-surface-500"
    }`}
  >
    {String(step).padStart(2, "0")}
  </div>
);

// ── InsightCard ───────────────────────────────────────────────────────────────
// A concise intelligence insight chip used in feature/proof sections.
export interface InsightCardProps {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  value: string;
  unit?: string;
  accent?: "primary" | "cyan" | "emerald" | "amber";
}

const INSIGHT_ACCENT: Record<string, { dot: string; value: string }> = {
  primary: { dot: "bg-primary-500", value: "text-primary-300" },
  cyan: { dot: "bg-accent-cyan-500", value: "text-accent-cyan-300" },
  emerald: { dot: "bg-accent-emerald-500", value: "text-accent-emerald-300" },
  amber: { dot: "bg-accent-amber-500", value: "text-accent-amber-300" },
};

export const InsightCard: React.FC<InsightCardProps> = ({
  icon: Icon,
  title,
  value,
  unit,
  accent = "primary",
}) => {
  const styles = INSIGHT_ACCENT[accent] ?? INSIGHT_ACCENT.primary;
  return (
    <div className="flex items-center gap-3 rounded-xl border border-surface-700/60 bg-surface-900/60 px-4 py-3 backdrop-blur-sm">
      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-surface-800/80 text-surface-300">
        <Icon className="h-4 w-4" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <div className="truncate text-[11px] font-semibold uppercase tracking-wider text-surface-400">
          {title}
        </div>
        <div className={`font-mono text-sm font-bold ${styles.value}`}>
          {value}
          {unit && <span className="ml-1 text-[10px] font-normal text-surface-500">{unit}</span>}
        </div>
      </div>
      <span
        className={`ml-auto h-2 w-2 shrink-0 rounded-full ${styles.dot}`}
        aria-hidden="true"
      />
    </div>
  );
};
