"use client";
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
