/**
 * ============================================================
 * FILE: src/components/ui/WebGLBackground.tsx
 * PURPOSE:
 *   Full-screen animated background with scroll-parallax gradient
 *   blobs, a moving grid, and floating dust particles; falls back to a
 *   static gradient on mobile, low-GPU, or reduced-motion setups.
 *
 * RESPONSIBILITIES:
 *   - Render scroll-linked parallax motion blobs and grid
 *   - Spawn and animate floating particle elements
 *   - Detect low-GPU/mobile/reduced-motion and render a static fallback
 *
 * ARCHITECTURE ROLE:
 *   Ambient backdrop for hero/landing surfaces (fixed, z-index -1).
 *
 * KEY ELEMENTS:
 *   - WebGLBackground component
 *   - Particle internal component (parallax motion per particle)
 *
 * DEPENDENCIES:
 *   - motion/react (motion, useScroll, useTransform, useSpring, useReducedMotion)
 *   - cn from @/lib/utils
 *
 * DATA FLOW:
 *   Input:
 *     className, optional scrollYProgress
 *   Output:
 *     Fixed background layers with animated gradient/particles
 *
 * CHANGE NOTES:
 *   - 2026-10-07 (CLS-REG-002): tier detection (`isLowGPU`/`isMobile`) moved from a mount
 *     effect into render-time state initializers. Because this component returns a DIFFERENT
 *     subtree per tier, deriving the tier after mount made every mobile viewport paint the
 *     desktop blob stack first and swap at ~960ms — a 0.100 layout shift on `/sources`.
 *   - Uses navigator.hardwareConcurrency + window.innerWidth for capability gating
 *
 * AI AGENT NOTES:
 *   - Fallback path must always render so content remains legible
 * ============================================================
 */
import React, { useRef, useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import { useReducedMotion } from 'motion/react';

interface WebGLBackgroundProps {
  className?: string;
  scrollYProgress?: any; // optional if passed from outside
}

export const WebGLBackground = ({ className }: WebGLBackgroundProps) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion();

  // Render-time initializers: this component returns a DIFFERENT subtree per tier
  // (blob stack on desktop, flat gradient on mobile/low-GPU/reduced-motion). Deriving the tier in a
  // `useEffect` meant every mobile viewport first painted the desktop subtree and then swapped at
  // ~960ms, which measured as a 0.100 layout shift on `/sources` (CLS-REG-002).
  const [isLowGPU, setIsLowGPU] = useState(() => (navigator.hardwareConcurrency || 4) < 4);
  const [isMobile, setIsMobile] = useState(() => window.innerWidth < 768);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  if (isMobile || isLowGPU || prefersReducedMotion) {
    return (
      <div
        aria-hidden="true"
        className={cn(
          'fixed inset-0 pointer-events-none overflow-hidden bg-gradient-to-b from-surface-900 via-surface-800 to-surface-900 z-[-1]',
          className
        )}
      >
        <div className="absolute inset-0 bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPgo8cmVjdCB3aWR0aD0iOCIgaGVpZ2h0PSI4IiBmaWxsPSIjZmZmIiBmaWxsLW9wYWNpdHk9IjAuMDMiLz4KPC9zdmc+')] opacity-20" />
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className={cn(
        'fixed inset-0 pointer-events-none overflow-hidden bg-surface-900 z-[-1]',
        className
      )}
    >
      <div
        style={{ transform: 'translate3d(0, 0, 0)' }}
        className="absolute top-[10%] left-[-10%] w-[70vw] h-[70vw] rounded-full bg-primary-900/30 blur-[120px] mix-blend-screen pointer-events-none"
      />
      <div
        style={{ transform: 'translate3d(0, 0, 0)' }}
        className="absolute top-[40%] right-[-10%] w-[60vw] h-[60vw] rounded-full bg-primary-900/40 blur-[120px] mix-blend-screen opacity-40 pointer-events-none"
      />
      <div
        style={{ transform: 'translate3d(0, 0, 0)' }}
        className="absolute top-[80%] left-[20%] w-[50vw] h-[50vw] rounded-full bg-primary-900/20 blur-[100px] mix-blend-screen opacity-30 pointer-events-none"
      />

      {/* High frequency grid texture */}
      <div className="absolute inset-[-100%] bg-[url('data:image/svg+xml;base64,PHN2ZyB4bWxucz0iaHR0cDovL3d3dy53My5vcmcvMjAwMC9zdmciIHdpZHRoPSI4IiBoZWlnaHQ9IjgiPgo8cmVjdCB3aWR0aD0iOCIgaGVpZ2h0PSI4IiBmaWxsPSIjZmZmIiBmaWxsLW9wYWNpdHk9IjAuMDMiLz4KPC9zdmc+')] opacity-20 pointer-events-none" />
    </div>
  );
};
