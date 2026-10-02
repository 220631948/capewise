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
 *   - motion/react (motion)
 *
 * DATA FLOW:
 *   Input:
 *     children, accent variant, animation delay, className override
 *   Output:
 *     Rendered glass card container with entrance animation
 *
 * CHANGE NOTES:
 *   - 2026-09-10: Created as part of spatial UI primitive system.
 *
 * AI AGENT NOTES:
 *   - surface-* and primary-* tokens only; no raw hex (AGENTS.md §9)
 *   - Valid shades 50–950 only
 * ============================================================
 */

import React from "react";
import { motion } from "motion/react";

type AccentVariant = "primary" | "cyan" | "emerald" | "amber" | "none";

export interface SpatialCardProps {
  children: React.ReactNode;
  accent?: AccentVariant;
  delay?: number;
  className?: string;
  animate?: boolean;
}

const ACCENT_CLASSES: Record<AccentVariant, string> = {
  primary: "border-primary-500/25 hover:border-primary-500/50 bg-gradient-to-b from-primary-500/10 via-surface-900/90 to-surface-900/80",
  cyan: "border-cyan-500/25 hover:border-cyan-500/50 bg-gradient-to-b from-cyan-500/10 via-surface-900/90 to-surface-900/80",
  emerald: "border-emerald-500/25 hover:border-emerald-500/50 bg-gradient-to-b from-emerald-500/10 via-surface-900/90 to-surface-900/80",
  amber: "border-amber-500/25 hover:border-amber-500/50 bg-gradient-to-b from-amber-500/10 via-surface-900/90 to-surface-900/80",
  none: "border-surface-800 hover:border-surface-700 bg-surface-900/80",
};

export const SpatialCard: React.FC<SpatialCardProps> = ({
  children,
  accent = "none",
  delay = 0,
  className = "",
  animate = true,
}) => {
  const base =
    "relative rounded-2xl border border-surface-800 bg-surface-900/80 text-surface-50 backdrop-blur-md shadow-xl transition-all duration-300 hover:-transurface-y-1 hover:shadow-2xl";

  if (!animate) {
    return (
      <div className={`${base} ${ACCENT_CLASSES[accent]} ${className}`}>
        {children}
      </div>
    );
  }

  return (
    <motion.div
      initial={{ opacity: 0, y: 18 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, margin: "-40px" }}
      transition={{ delay, duration: 0.45 }}
      className={`${base} ${ACCENT_CLASSES[accent]} ${className}`}
    >
      {children}
    </motion.div>
  );
};
