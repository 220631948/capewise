/**
 * ============================================================
 * FILE: src/components/ui/ScrollScene.tsx
 * PURPOSE:
 *   Master container for a multi-scene scroll-driven storytelling
 *   experience, pinning sections as the user scrolls through a
 *   fixed-height track.
 *
 * RESPONSIBILITIES:
 *   - ScrollScene: allocate total scroll height (scenes * 100vh)
 *   - SceneSection: pin each scene sticky with scroll-linked entrance/exit
 *     transforms (opacity, scale, y, blur) driven by scroll progress
 *   - Respect prefers-reduced-motion by disabling scale/blur transforms
 *
 * ARCHITECTURE ROLE:
 *   Foundation for scroll-based marketing/hero narrative surfaces.
 *
 * KEY ELEMENTS:
 *   - ScrollScene component (totalScenes, children)
 *   - SceneSection component (index, totalScenes, children, animate)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useScroll, useTransform, useReducedMotion)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     totalScenes + children for ScrollScene; section props for SceneSection
 *   Output:
 *     Rendered scroll track with sticky pinned sections
 *
 * CHANGE NOTES:
 *   - SceneSection is pointer-events-none; inner content re-enables pointer events
 *
 * AI AGENT NOTES:
 *   - Keep offset mapping [start end -> end start] for consistent pin timing
 * ============================================================
 */
import React, { useRef } from 'react';
import { motion, useScroll, useTransform, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

interface ScrollSceneProps {
  totalScenes: number;
  children: React.ReactNode;
  className?: string;
}

/**
 * ScrollScene acts as a master container for a multi-scene scroll experience.
 * It sets the total scrollable height based on the number of scenes.
 */
export const ScrollScene = ({ totalScenes, children, className }: ScrollSceneProps) => {
  return (
    <div 
      className={cn("relative w-full", className)} 
      style={{ height: `${totalScenes * 100}vh` }}
    >
      {children}
    </div>
  );
};

interface SceneSectionProps {
  index: number;
  totalScenes: number;
  children: React.ReactNode;
  className?: string;
  animate?: boolean;
}

/**
 * SceneSection is a single 'slide' within a ScrollScene.
 * It stays sticky while the user scrolls through its portion of the container.
 */
export const SceneSection = ({ children, className, animate = true }: SceneSectionProps) => {
  const sectionRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();
  
  // Track scroll progress specifically for this section
  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start end", "end start"]
  });

  // Define refined entrance/exit animations
  // 0.0 -> 0.2: Entering from bottom
  // 0.2 -> 0.8: Active in center
  // 0.8 -> 1.0: Exiting to top
  const opacity = useTransform(scrollYProgress, [0, 0.15, 0.85, 1], [0, 1, 1, 0]);
  const scale = useTransform(scrollYProgress, [0, 0.15, 0.85, 1], [0.9, 1, 1, 0.9]);
  const y = useTransform(scrollYProgress, [0, 0.15, 0.85, 1], [40, 0, 0, -40]);
  const blur = useTransform(scrollYProgress, [0, 0.15, 0.85, 1], ["blur(10px)", "blur(0px)", "blur(0px)", "blur(10px)"]);

  const animatedStyle = prefersReducedMotion ? { opacity } : { opacity, scale, y, filter: blur };

  return (
    <div 
      ref={sectionRef}
      className={cn(
        "sticky top-0 h-screen w-full flex flex-col items-center justify-center overflow-hidden pointer-events-none", 
        className
      )}
    >
      <motion.div 
        style={animate ? animatedStyle : {}}
        className="pointer-events-auto w-full select-none"
      >
        {children}
      </motion.div>
    </div>
  );
};
