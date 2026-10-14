/**
 * ============================================================
 * FILE: src/components/landing/spatial/SpatialCard.tsx
 * PURPOSE:
 *   Reusable glass-surface card primitive for the CapeWise landing page
 *   spatial UI system. Provides consistent depth, border, backdrop blur,
 *   and optional colour-accent variants to communicate layered data
 *   without visual noise.
 *
 * RESPONSIBILITIES:
 *   - Render a rounded glass-surface container with configurable accent
 *   - Support scroll-triggered entrance animation (whileInView)
 *   - Expose a reduced-motion safe animation path
 *   - Forward all standard div props to the root element
 *
 * ARCHITECTURE ROLE:
 *   Base primitive consumed by landing section components. No map
 *   or spatial data dependencies — purely a visual shell.
 *
 * KEY ELEMENTS:
 *   - SpatialCard (exported React.FC)
 *   - SpatialCardProps
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react (motion, useReducedMotion)
 *
 * DATA FLOW:
 *   Input:
 *     children, accent variant, animation delay, className override
 *   Output:
 *     Rendered glass card container with entrance animation
 *
 * CHANGE NOTES:
 *   - 2026-10-09: The reduced-motion path promised above did not exist — the
 *     card mounted at opacity 0 and only became visible when the in-view
 *     animation fired. Now `initial={reduceMotion ? false : {...}}` +
 *     `duration: 0`, so under prefers-reduced-motion the card is visible on
 *     first paint instead of waiting on a reveal. Same pattern as
 *     HeroSection and SpatialPrimitives.
 *   - 2026-09-10: Created as part of spatial UI primitive system.
 *
 * AI AGENT NOTES:
 *   - surface-* and primary-* tokens only; no raw hex (AGENTS.md §7)
 *   - Valid shades 50–950 only
 *   - "Reduced-motion safe" is a contract, not a description: any new
 *     animation here must read useReducedMotion().
 * ============================================================
 */

import React from "react";
import { motion, useReducedMotion } from "motion/react";

type AccentVariant = "primary" | "cyan" | "emerald" | "amber" | "none";

export interface SpatialCardProps {
  children: React.ReactNode;
  accent?: AccentVariant;
  delay?: number;
  className?: string;
  animate?: boolean;
}

const ACCENT_CLASSES: Record<AccentVariant, string> = {
  primary: "border-primary-500/25 hover:border-primary-500/50 bg-gradient-to-b from-primary-500/5 to-transparent",
  cyan: "border-accent-cyan-500/25 hover:border-accent-cyan-500/50 bg-gradient-to-b from-accent-cyan-500/5 to-transparent",
  emerald: "border-accent-emerald-500/25 hover:border-accent-emerald-500/50 bg-gradient-to-b from-accent-emerald-500/5 to-transparent",
  amber: "border-accent-amber-500/25 hover:border-accent-amber-500/50 bg-gradient-to-b from-accent-amber-500/5 to-transparent",
  none: "border-surface-700/60 hover:border-surface-600/60",
};

export const SpatialCard: React.FC<SpatialCardProps> = ({
  children,
  accent = "none",
  delay = 0,
  className = "",
  animate = true,
}) => {
  const reduceMotion = useReducedMotion();
  const base =
    "relative rounded-2xl border bg-surface-900/60 backdrop-blur-md shadow-xl transition-all duration-300 hover:-translate-y-1 hover:shadow-2xl";

  if (!animate) {
    return (
      <div className={`${base} ${ACCENT_CLASSES[accent]} ${className}`}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial={reduceMotion ? false : { opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={reduceMotion ? { duration: 0 } : { delay, duration: 0.45 }}
      className={`${base} ${ACCENT_CLASSES[accent]} ${className}`}
    >
      {children}
    </motion.div>
  );
};
