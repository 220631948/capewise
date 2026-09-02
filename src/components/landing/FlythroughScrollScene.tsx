"use client";
/**
 * ============================================================
 * FILE: src/components/landing/FlythroughScrollScene.tsx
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
 * FILE: src/components/landing/FlythroughScrollScene.tsx
 * PURPOSE:
 *   Scroll-driven landing scene wrapper. Tracks window scroll progress
 *   and converts it into MotionValues (cardY, cardOpacity) consumed by
 *   the FlyoutPanels component, with reduced-motion handling.
 *
 * RESPONSIBILITIES:
 *   - Create scrollYProgress from window scroll via useScroll.
 *   - Derive cardY and cardOpacity transforms (flattened when reduced motion).
 *   - Render FlyoutPanels plus any children within the section.
 *
 * ARCHITECTURE ROLE:
 *   Orchestrator for the landing flythrough animation section.
 *
 * KEY ELEMENTS:
 *   - FlythroughScrollScene (exported React.FC) accepting optional children.
 *   - useScroll/useTransform/useReducedMotion wiring.
 *
 * DEPENDENCIES:
 *   - motion/react; ./FlyoutPanels.
 *
 * DATA FLOW:
 *   Input:
 *     Optional React children.
 *   Output:
 *     MotionValues passed to FlyoutPanels; rendered section.
 *
 * CHANGE NOTES:
 *   - Begins with a "use client"; directive (must stay line 1).
 *   - Reduced-motion collapses transforms to identity values.
 *
 * AI AGENT NOTES:
 *   - Tracks window scroll (not element-scroll) for the landing page.
 * ============================================================
 */
import React, { useRef } from "react";
import { useScroll, useTransform, useReducedMotion } from "motion/react";
import { FlyoutPanels } from "./FlyoutPanels";

export const FlythroughScrollScene = ({ children }: { children?: React.ReactNode }) => {
  const containerRef = useRef<HTMLDivElement>(null);
  // tracks window scroll — correct for landing page
  const { scrollYProgress } = useScroll(); 
  const reduceMotion = useReducedMotion();

  // If reduceMotion, collapse all transforms to identity
  const cardY       = useTransform(scrollYProgress, [0, 1], reduceMotion ? ["20%",  "20%"]  : ["20%", "-45%"]);
  const cardOpacity = useTransform(scrollYProgress, [0.05, 0.2, 0.85],     reduceMotion ? [1, 1, 1] : [0, 1, 1]);

  return (
    <section ref={containerRef} className="relative w-full overflow-hidden min-h-[50vh]">
      <FlyoutPanels cardY={cardY} cardOpacity={cardOpacity} />
      {children}
    </section>
  );
};
