/**
 * ============================================================
 * FILE: src/components/ui/TiltCard.tsx
 * PURPOSE:
 *   Mouse-reactive 3D tilt card with an optional radial glare overlay,
 *   built on motion values with spring smoothing.
 *
 * RESPONSIBILITIES:
 *   - Track cursor position and convert to tilt rotation
 *   - Apply perspective transform and spring smoothing
 *   - Render an optional glare gradient that follows the cursor
 *
 * ARCHITECTURE ROLE:
 *   Decorative presentational component for hero/landing surfaces.
 *
 * KEY ELEMENTS:
 *   - TiltCard component
 *   - TiltCardProps interface (children, className, depth, glare)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useMotionValue, useSpring, useTransform, useMotionTemplate)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     children + depth + glare + className
 *   Output:
 *     motion.div with rotateX/rotateY and optional glare overlay
 *
 * CHANGE NOTES:
 *   - Tilt ranges are ±10deg; depth sets perspective (default 1000)
 *   - P1 a11y: tilt + glare disabled under prefers-reduced-motion (mirrors DepthCard/ScrollScene)
 *
 * AI AGENT NOTES:
 *   - Keep tilt ranges consistent with DepthCard
 *   - Never animate tilt for reduced-motion users; render static card instead
 * ============================================================
 */
import React, { useRef } from 'react';
import {
  motion,
  useMotionValue,
  useSpring,
  useTransform,
  useMotionTemplate,
  useReducedMotion,
} from 'motion/react';
import { cn } from '@/lib/utils';

interface TiltCardProps {
  children: React.ReactNode;
  className?: string;
  depth?: number; // How much perspective depth (e.g. 500-2000)
  glare?: boolean;
}

export const TiltCard = ({ children, className, depth = 1000, glare = true }: TiltCardProps) => {
  const ref = useRef<HTMLDivElement>(null);
  // P1 reduced-motion guard (mirrors DepthCard): no tilt/glare when user prefers reduced motion.
  const shouldReduceMotion = useReducedMotion();

  const x = useMotionValue(0);
  const y = useMotionValue(0);

  const mouseXSpring = useSpring(x, { stiffness: 300, damping: 30 });
  const mouseYSpring = useSpring(y, { stiffness: 300, damping: 30 });

  const rotateX = useTransform(mouseYSpring, [-0.5, 0.5], ['10deg', '-10deg']);
  const rotateY = useTransform(mouseXSpring, [-0.5, 0.5], ['-10deg', '10deg']);

  const glareX = useTransform(mouseXSpring, [-0.5, 0.5], [0, 100]);
  const glareY = useTransform(mouseYSpring, [-0.5, 0.5], [0, 100]);

  const bgGradient = useMotionTemplate`radial-gradient(circle at ${glareX}% ${glareY}%, rgba(255,255,255,0.15) 0%, transparent 60%)`;

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!ref.current) return;
    if (shouldReduceMotion) return;
    const rect = ref.current.getBoundingClientRect();
    const width = rect.width;
    const height = rect.height;

    const mouseX = e.clientX - rect.left;
    const mouseY = e.clientY - rect.top;

    const xPct = mouseX / width - 0.5;
    const yPct = mouseY / height - 0.5;

    x.set(xPct);
    y.set(yPct);
  };

  const handleMouseLeave = () => {
    x.set(0);
    y.set(0);
  };

  const handleMouseEnter = () => {
    // optional logic
  };

  return (
    <motion.div
      ref={ref}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      onMouseEnter={handleMouseEnter}
      style={{
        perspective: depth,
      }}
      className={cn('relative group', className)}
    >
      <motion.div
        style={{
          rotateX: shouldReduceMotion ? '0deg' : rotateX,
          rotateY: shouldReduceMotion ? '0deg' : rotateY,
          transformStyle: 'preserve-3d',
        }}
        className="w-full h-full relative rounded-[inherit]"
      >
        {children}
        {glare && !shouldReduceMotion && (
          <motion.div
            className="pointer-events-none absolute inset-0 z-50 rounded-[inherit] opacity-0 group-hover:opacity-100 transition-opacity duration-500 mix-blend-overlay"
            style={{
              background: bgGradient,
            }}
          />
        )}
      </motion.div>
    </motion.div>
  );
};
