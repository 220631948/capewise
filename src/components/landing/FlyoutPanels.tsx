"use client";
/**
 * ============================================================
 * FILE: src/components/landing/FlyoutPanels.tsx
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's components layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

/**
 * ============================================================
 * FILE: src/components/landing/FlyoutPanels.tsx
 * PURPOSE:
 *   Landing-page decorative panel row that advertises five product
 *   interactions (search, layer switching, drawing, analysis, saved
 *   views). Panels are driven by scroll-linked MotionValues from the
 *   parent scene.
 *
 * RESPONSIBILITIES:
 *   - Render the animated flyout feature panels.
 *   - Bind cardY/cardOpacity MotionValues to panel position/visibility.
 *
 * ARCHITECTURE ROLE:
 *   Sub-component of the landing flythrough scene, animated via scroll.
 *
 * KEY ELEMENTS:
 *   - FlyoutPanels (exported React.FC) accepting cardY and cardOpacity MotionValues.
 *   - PANELS static array (icon, title, desc, color).
 *
 * DEPENDENCIES:
 *   - motion/react (motion, MotionValue); lucide-react; @/lib/utils (cn).
 *
 * DATA FLOW:
 *   Input:
 *     Scroll-linked MotionValue props from the parent scene.
 *   Output:
 *     Rendered animated panels.
 *
 * CHANGE NOTES:
 *   - Begins with a "use client"; directive (must stay line 1).
 *   - P1 token migration: emerald-400->state-success, cyan-400->state-info, white/10->surface-50/10, white/5->surface-50/10, text-white->surface-50.
 *   - perspective-1000 no-op replaced with inline perspective:1000px.
 *
 * AI AGENT NOTES:
 *   - Presentational; values come from parent scroll tracking.
 *   - Use surface-*, primary-*, state-*, fynbos-* tokens only; valid shades 50-950.
 * ============================================================
 */
import React from 'react';
import { motion, MotionValue } from 'motion/react';
import { Search, Layers, PenTool, BarChart2, BookmarkPlus } from 'lucide-react';
import { cn } from '@/lib/utils';

interface FlyoutPanelsProps {
  cardY: MotionValue<string>;
  cardOpacity: MotionValue<number>;
}

const PANELS = [
  { icon: Search, title: "Search Places", desc: "Find addresses, suburbs, and landmarks", color: "text-primary-400" },
  { icon: Layers, title: "Switch Layers", desc: "Toggle transport, land use, facilities, risk", color: "text-fynbos-green" },
  { icon: PenTool, title: "Draw and Measure", desc: "Sketch polygons and measure distances", color: "text-state-success" },
  { icon: BarChart2, title: "Analyse Patterns", desc: "Run spatial queries on visible data", color: "text-fynbos-gold" },
  { icon: BookmarkPlus, title: "Save Views", desc: "Store and share map states", color: "text-state-info" },
];

export const FlyoutPanels: React.FC<FlyoutPanelsProps> = ({ cardY, cardOpacity }) => {
  return (
    <div
      className="absolute inset-x-0 bottom-4 md:bottom-24 z-30 flex flex-col sm:flex-row items-stretch justify-center gap-3 sm:gap-4 px-4 pointer-events-none"
      style={{ perspective: "1000px" }}
    >
      {PANELS.map((panel, i) => (
        <motion.div
          key={panel.title}
          style={{ y: cardY, opacity: cardOpacity }}
          className="bg-surface-50/10 border border-surface-50/10 backdrop-blur-xl rounded-2xl shadow-2xl p-4 sm:p-5 flex-1 max-w-sm shrink-0 pointer-events-auto group hover:-translate-y-2 transition-transform duration-300"
          initial={{ y: 50, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ delay: 0.1 * i, duration: 0.5 }}
        >
          <div className={cn("w-10 h-10 rounded-xl bg-surface-900/50 border border-surface-50/10 flex items-center justify-center mb-3 sm:mb-4 shadow-xl", panel.color)}>
            <panel.icon className="w-5 h-5" aria-hidden="true" />
          </div>
          <h3 className="text-surface-50 font-bold tracking-tight mb-1.5 text-sm">{panel.title}</h3>
          <p className="text-surface-50/70 text-xs leading-relaxed font-light">{panel.desc}</p>
        </motion.div>
      ))}
    </div>
  );
};
