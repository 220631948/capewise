/**
 * ============================================================
 * FILE: src/components/ui/AnimatedSection.tsx
 * PURPOSE:
 *   Scroll-triggered animation wrapper that fades and slides its
 *   children into view using motion/react when scrolled into view.
 *
 * RESPONSIBILITIES:
 *   - Observe when the section enters the viewport (once, 30% visible)
 *   - Animate opacity + vertical offset with a configurable delay
 *
 * ARCHITECTURE ROLE:
 *   Presentational helper used by marketing/landing surfaces to add
 *   lightweight scroll reveal animations.
 *
 * KEY ELEMENTS:
 *   - AnimatedSection component
 *   - AnimatedSectionProps interface (children, className, delay)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useInView)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     children (content), className, delay (ms)
 *   Output:
 *     motion.div that animates opacity 0->1 and y 20->0
 *
 * CHANGE NOTES:
 *   - Triggers only once per mount (useInView once: true)
 *   - P1 a11y: slide/y offset disabled under prefers-reduced-motion (opacity-only reveal, mirrors ScrollScene)
 *
 * AI AGENT NOTES:
 *   - Keep the easing curve and duration consistent with other reveal wrappers
 *   - Never translate reduced-motion users; fade only
 * ============================================================
 */
import React from 'react';
import { motion, useInView, useReducedMotion } from 'motion/react';
import { cn } from '@/lib/utils';

interface AnimatedSectionProps {
  children: React.ReactNode;
  className?: string;
  delay?: number;
}

export const AnimatedSection: React.FC<AnimatedSectionProps> = ({
  children,
  className,
  delay = 0,
}) => {
  const ref = React.useRef(null);
  const isInView = useInView(ref, { once: true, amount: 0.3 });
  // P1 reduced-motion guard (mirrors DepthCard/ScrollScene): fade only, no y slide.
  const shouldReduceMotion = useReducedMotion();

  return (
    <motion.div
      ref={ref}
      initial={shouldReduceMotion ? { opacity: 0 } : { opacity: 0, y: 20 }}
      animate={
        isInView
          ? { opacity: 1, y: 0 }
          : shouldReduceMotion
            ? { opacity: 0 }
            : { opacity: 0, y: 20 }
      }
      transition={{
        duration: shouldReduceMotion ? 0.01 : 0.6,
        delay,
        ease: [0.21, 0.47, 0.32, 0.98],
      }}
      className={cn(className)}
    >
      {children}
    </motion.div>
  );
};
