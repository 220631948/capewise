/**
 * ============================================================
 * FILE: src/components/landing/spatial/SectionDivider.tsx
 * PURPOSE:
 *   Lightweight geographic context section separator with coordinate/CRS
 *   readout for the CapeWise landing page. Kept free of motion/react
 *   imports so eager landing consumers never pull animation primitives
 *   into the entry chunk.
 *
 * RESPONSIBILITIES:
 *   - Render a decorative horizontal divider with a centered coordinate/label pill
 *   - Use design tokens exclusively (surface-* and primary-*)
 *
 * ARCHITECTURE ROLE:
 *   Zero-motion presentational primitive imported eagerly by Landing.tsx
 *   and re-exported by SpatialPrimitives.tsx for backward compatibility.
 *
 * KEY ELEMENTS:
 *   - SectionDividerProps
 *   - SectionDivider
 *
 * DEPENDENCIES:
 *   - react
 *   - lucide-react (MapPin)
 *
 * DATA FLOW:
 *   Input: optional label and coord strings
 *   Output: decorative aria-hidden divider element
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Split out of SpatialPrimitives.tsx so Landing.tsx does not
 *     pull animated primitives into the eager entry chunk.
 * ============================================================
 */

import React from "react";
import { MapPin } from "lucide-react";

export interface SectionDividerProps {
  label?: string;
  coord?: string;
}

export const SectionDivider: React.FC<SectionDividerProps> = ({
  label,
  coord = "EPSG:4326 · Cape Town",
}) => (
  <div
    className="relative flex items-center gap-4 py-2"
    aria-hidden="true"
  >
    <div className="h-px flex-1 bg-linear-to-r from-transparent via-surface-700/60 to-surface-700/60" />
    <div className="flex shrink-0 items-center gap-2 rounded-full border border-surface-700/50 bg-surface-900/70 px-3 py-1 backdrop-blur-sm">
      <MapPin className="h-3 w-3 text-primary-500" />
      <span className="font-mono text-[10px] font-bold uppercase tracking-widest text-surface-200">
        {label ?? coord}
      </span>
    </div>
    <div className="h-px flex-1 bg-linear-to-l from-transparent via-surface-700/60 to-surface-700/60" />
  </div>
);
