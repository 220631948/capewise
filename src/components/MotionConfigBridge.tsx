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
 *   - Wrap children in <MotionConfig reducedMotion={isMotionReduced ? 'always' : 'user'}>
 *
 * ARCHITECTURE ROLE:
 *   Mounted inside lazy-loaded motion routes and components (LandingPage,
 *   MapPage, SuperAdminDashboard, FeatureVerificationPage, TasksPage,
 *   TenantUserRolePage, DrawingsPage, TenantSwitcher, SignInPage, SignUpPage,
 *   RegisterTenantPage, SourcesPage) so AppRouteShell and non-motion public
 *   routes (/rates, /verify, /privacy) never preload or download vendor-motion.
 *
 * KEY ELEMENTS:
 *   - MotionConfigBridge (named export)
 *   - MotionConfigBridgeProps
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react (MotionConfig)
 *   - @/contexts/MotionPreferenceContext (useMotionPreference)
 *
 * DATA FLOW:
 *   Input:
 *     children; isMotionReduced from MotionPreferenceContext
 *   Output:
 *     children wrapped in MotionConfig with reducedMotion="always" | "user"
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Extracted from src/App.tsx so MotionConfig is scoped to
 *     lazy motion routes instead of forcing vendor-motion into the eager
 *     entry chunk.
 * ============================================================
 */
import React from 'react';
import { MotionConfig } from 'motion/react';
import { useMotionPreference } from '@/contexts/MotionPreferenceContext';

export interface MotionConfigBridgeProps {
  children: React.ReactNode;
}

export const MotionConfigBridge: React.FC<MotionConfigBridgeProps> = ({ children }) => {
  const { isMotionReduced } = useMotionPreference();
  return (
    <MotionConfig reducedMotion={isMotionReduced ? 'always' : 'user'}>
      {children}
    </MotionConfig>
  );
};
