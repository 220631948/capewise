/**
 * ============================================================
 * FILE: src/components/MotionConfigBridge.tsx
 * PURPOSE:
 *   Route-scoped bridge between CapeWise's global MotionPreferenceContext
 *   and motion/react's MotionConfig provider. Enables animated lazy routes
 *   to honor both OS prefers-reduced-motion and the in-app MotionToggle
 *   without pulling vendor-motion into the root entry bundle.
 *
 * RESPONSIBILITIES:
 *   - Read isMotionReduced from useMotionPreference()
 *   - Wrap children in <LazyMotion features={features} strict={strict}>
 *   - Wrap children in <MotionConfig reducedMotion={isMotionReduced ? 'always' : 'user'}>
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside lazy-loaded motion routes and layouts (LandingPage,
 *   AppLayout, SignInPage, SignUpPage, RegisterTenantPage, SourcesPage)
 *   so non-motion public routes (/rates, /verify, /privacy) never preload
 *   or download motion/react, and motion routes load domAnimation or domMax
 *   asynchronously.
 *
 * KEY ELEMENTS:
 *   - MotionConfigBridge (named export)
 *   - MotionConfigBridgeProps
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react (LazyMotion, MotionConfig)
 *   - @/lib/motionDomAnimation (async default feature bundle)
 *   - @/contexts/MotionPreferenceContext (useMotionPreference)
 *
 * DATA FLOW:
 *   Input:
 *     children; optional features loader & strict flag; isMotionReduced from MotionPreferenceContext
 *   Output:
 *     children wrapped in LazyMotion + MotionConfig with reducedMotion="always" | "user"
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from src/App.tsx so MotionConfig is scoped to
 *     lazy motion routes instead of forcing vendor-motion into the eager
 *     entry chunk.
 *   - 2026-12-29: Wrapped MotionConfig inside LazyMotion with async
 *     domAnimation default (and optional domMax / strict override for
 *     layout-animated and legacy /app/* routes).
 * ============================================================
 */
import React from 'react';
import { LazyMotion, MotionConfig } from 'motion/react';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';

const loadDomAnimation = () =>
  import('@/lib/motionDomAnimation').then((mod) => mod.default);

export interface MotionConfigBridgeProps {
  children: React.ReactNode;
  features?: React.ComponentProps<typeof LazyMotion>['features'];
  strict?: boolean;
}

export const MotionConfigBridge: React.FC<MotionConfigBridgeProps> = ({
  children,
  features = loadDomAnimation,
  strict = true,
}) => {
  const { isMotionReduced } = useMotionPreference();
  return (
    <LazyMotion features={features} strict={strict}>
      <MotionConfig reducedMotion={isMotionReduced ? 'always' : 'user'}>
        {children}
      </MotionConfig>
    </LazyMotion>
  );
};
