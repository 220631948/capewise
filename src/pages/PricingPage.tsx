/**
 * ============================================================
 * FILE: src/pages/PricingPage.tsx
 * PURPOSE:
 *   Dedicated public /pricing route mounted inside PublicLayout.
 *   Exposes CapeWise's guest instant dossier option and transparent
 *   monthly ZAR workspace subscription tiers in one click from public
 *   navigation.
 *
 * RESPONSIBILITIES:
 *   - Set route-specific page title and meta description via useRouteMeta
 *   - Render PricingSection with h1 heading hierarchy for standalone page accessibility
 *
 * ARCHITECTURE ROLE:
 *   Public route page ('/pricing') under PublicLayout in src/App.tsx.
 *
 * KEY ELEMENTS:
 *   - PricingPage (exported React.FC)
 *
 * DEPENDENCIES:
 *   - react
 *   - @/hooks/useRouteMeta
 *   - @/components/landing/PricingSection
 *
 * DATA FLOW:
 *   Input: None (PricingSection sources canonical plans from PLAN_CATALOG)
 *   Output: Standalone /pricing view inside PublicLayout
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created dedicated /pricing route wrapping PricingSection.
 *
 * AI AGENT NOTES:
 *   - Keep prices sourced solely from PLAN_CATALOG via PricingSection.
 *   - Render PricingSection with headingAs="h1" so /pricing has a single h1.
 * ============================================================
 */

import React from 'react';
import { useRouteMeta } from '@/hooks/useRouteMeta';
import { PricingSection } from '@/components/landing/PricingSection';

export const PricingPage: React.FC = () => {
  useRouteMeta({
    title: 'Pricing & Plans — CapeWise GIS',
    description:
      'Compare CapeWise transparent monthly ZAR workspace plans (Pilot Free, Pro R299/mo, Team R660/mo, Enterprise R1,990/mo) and instant single-parcel dossiers.',
  });

  return <PricingSection headingAs="h1" />;
};
