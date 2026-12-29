/**
 * ============================================================
 * FILE: src/pages/PricingPage.tsx
 * PURPOSE:
 *   Dedicated public pricing page mounted at /pricing inside PublicLayout.
 *   Exposes CapeWise's guest pay-per-dossier instant checkout alongside the
 *   canonical monthly ZAR workspace subscription tiers from PLAN_CATALOG.
 *
 * RESPONSIBILITIES:
 *   - Set page title and SEO meta description via useRouteMeta
 *   - Render PricingSection with a top-level h1 heading for WCAG hierarchy
 *
 * ARCHITECTURE ROLE:
 *   Public marketing/conversion route registered in src/App.tsx under
 *   PublicLayout (which owns the single <main> landmark).
 *
 * KEY ELEMENTS:
 *   - PricingPage (exported functional component)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/hooks/useRouteMeta
 *   - @/components/landing/PricingSection
 *
 * DATA FLOW:
 *   Input: Route navigation to /pricing
 *   Output: Rendered PricingSection with canonical ZAR plans and guest checkout
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created dedicated /pricing route wrapping PricingSection.
 * ============================================================
 */

import React from 'react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { MotionConfigBridge } from '@/components/MotionConfigBridge';
import { PricingSection } from '@/components/landing/PricingSection';

export const PricingPage: React.FC = () => {
  useRouteMeta({
    title: 'Pricing & Plans — CapeWise GIS',
    description:
      'Compare CapeWise transparent monthly ZAR workspace plans (Pilot Free, Pro R299/mo, Team R660/mo, Enterprise R1,990/mo) or order an instant single-parcel statutory feasibility dossier.',
  });

  return (
    <MotionConfigBridge>
      <PricingSection headingAs="h1" />
    </MotionConfigBridge>
  );
};
