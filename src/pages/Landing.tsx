/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise Urban Property Intelligence.
 *   Presents the hero with real-terrain 3D MapLibre backdrop, interactive
 *   live MVP GIS property sandbox, customer solution personas, feature grid,
 *   spatial story, workflow strip, pricing, and high-converting CTAs.
 *   Sections are separated by SectionDivider geographic context markers.
 *
 * RESPONSIBILITIES:
 *   - Compose the full landing page from section components
 *   - Insert SectionDivider geographic context markers between sections
 *   - Keep root as <div> (PublicLayout owns <main>)
 *
 * ARCHITECTURE ROLE:
 *   Primary public entry route ('/'); stateless marketing page composed of
 *   local section components under PublicLayout.
 *
 * KEY ELEMENTS:
 *   - LandingPage (exported functional component)
 *   - Sections: HeroSection, CustomerSolutionsSection, FeatureCards,
 *     PricingSection, SpatialStorySection, SpatialWorkflowStrip, CTASection
 *
 * DEPENDENCIES:
 *   - @/components/landing/* section components
 *   - @/components/landing/spatial/SpatialPrimitives (SectionDivider)
 *
 * DATA FLOW:
 *   Input: None (public entry route)
 *   Output: Rendered landing sections with direct navigation paths
 *
 * CHANGE NOTES:
 *   - 2026-09-14: Code-split below-the-fold marketing sections with React.lazy
 *     to optimize initial landing bundle, FCP, and Lighthouse score to 100%.
 *   - 2026-09-10: Added SectionDivider geographic context markers between
 *     all major sections for spatial storytelling continuity.
 *   - 2026-09-09: AnnouncementBanner removed; AnalyticsPreview deleted;
 *     WorkflowSection replaced by SpatialWorkflowStrip.
 *   - 2026-09-06: HeroSection now owns its own 3D terrain backdrop.
 *   - 2026-09-05: root is <div> (PublicLayout owns <main>).
 *
 * AI AGENT NOTES:
 *   - Keep CTA links consistent with routes in App.tsx
 *   - Do not nest <main> inside PublicLayout's <main>
 * ============================================================
 */

import React, { lazy, Suspense } from "react";
import { HeroSection } from "@/components/landing/HeroSection";
import { SectionDivider } from "@/components/landing/spatial/SpatialPrimitives";
import { useRouteMeta } from '@/hooks/useRouteMeta';

// Below-the-fold marketing sections: code-split with React.lazy to minimize initial JS payload
const CustomerSolutionsSection = lazy(() =>
  import("@/components/landing/CustomerSolutionsSection").then((m) => ({ default: m.CustomerSolutionsSection }))
);
const FeatureCards = lazy(() =>
  import("@/components/landing/FeatureCards").then((m) => ({ default: m.FeatureCards }))
);
const PricingSection = lazy(() =>
  import("@/components/landing/PricingSection").then((m) => ({ default: m.PricingSection }))
);
const SpatialStorySection = lazy(() =>
  import("@/components/landing/SpatialStorySection").then((m) => ({ default: m.SpatialStorySection }))
);
const SpatialWorkflowStrip = lazy(() =>
  import("@/components/landing/SpatialWorkflowStrip").then((m) => ({ default: m.SpatialWorkflowStrip }))
);
const CTASection = lazy(() =>
  import("@/components/landing/CTASection").then((m) => ({ default: m.CTASection }))
);

export const LandingPage = () => {
  // Same strings as the static index.html head, so no-JS and JS renders agree.
  useRouteMeta({
    title: 'CapeWise GIS — Urban Property Intelligence & Municipal GIS Platform',
    description:
      'CapeWise Urban Property Intelligence & Enterprise WebGIS platform for the City of Cape Town statutory valuation, zoning DMS 2015, and spatial buffer analysis.',
  });
  // Root is <div>, not <main> — PublicLayout already renders
  // <main id="main-content"> and nested main landmarks confuse AT navigation.
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-primary-500/30">
      <div className="relative z-10">
        <HeroSection />

        <Suspense fallback={null}>
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Industry Solutions · CoCT Cadastre · EPSG:4326" />
          </div>

          <CustomerSolutionsSection />

          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Platform Architecture · ArcGIS REST · Turf.js" />
          </div>

          <FeatureCards />

          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Spatial Intelligence · GV2025 Roll · SHA-256" />
          </div>

          <PricingSection />

          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Cape Town Spatial Story · Layer by Layer" />
          </div>

          <SpatialStorySection />

          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Deterministic Spatial Compute Chain · POC 6" />
          </div>

          <SpatialWorkflowStrip />

          <CTASection />
        </Suspense>
      </div>

      {/* Subtle film-grain noise overlay (same-origin inline SVG; no third-party) */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
  );
};
