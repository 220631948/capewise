/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise Urban Property Intelligence.
 *   Presents the hero with real-terrain 3D MapLibre backdrop, interactive
 *   live MVP GIS property sandbox, customer solution personas, feature grid,
 *   spatial story, workflow strip, and high-converting CTAs.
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
 *     SpatialMetricsStrip, SpatialStorySection, SpatialWorkflowStrip, CTASection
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
 *   - 2026-10-02: restored PricingSection (it had been removed on 2026-10-01
 *     "for a /pricing route" that was never created) and added FaqSection.
 *     Root now uses surface-950/surface-100 tokens instead of slate-950/white.
 *   - 2026-10-01: Removed PricingSection — pricing moved to dedicated /pricing route. Added SpatialMetricsStrip for animated spatial intelligence telemetry.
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

import React from "react";
import { HeroSection } from "@/components/landing/HeroSection";
import { CustomerSolutionsSection } from "@/components/landing/CustomerSolutionsSection";
import { FeatureCards } from "@/components/landing/FeatureCards";
import { SpatialMetricsStrip } from "@/components/landing/SpatialMetricsStrip";
import { SpatialStorySection } from "@/components/landing/SpatialStorySection";
import { SpatialWorkflowStrip } from "@/components/landing/SpatialWorkflowStrip";
import { PricingSection } from "@/components/landing/PricingSection";
import { FaqSection } from "@/components/landing/FaqSection";
import { CTASection } from "@/components/landing/CTASection";
import { SectionDivider } from "@/components/landing/spatial/SpatialPrimitives";

export const LandingPage = () => {
  // Root is <div>, not <main> — PublicLayout already renders
  // <main id="main-content"> and nested main landmarks confuse AT navigation.
  return (
    <div className="landing-dark-editorial relative min-h-screen overflow-x-hidden bg-surface-950 text-surface-100 selection:bg-primary-500/30">
      <div className="relative z-10">
        <HeroSection />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Industry Solutions · CoCT Cadastre · EPSG:4326" />
        </div>

        <CustomerSolutionsSection />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Platform Architecture · ArcGIS REST · Turf.js" />
        </div>

        <FeatureCards />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Spatial Intelligence Telemetry · MapLibre GL · Real-time" />
        </div>

        <SpatialMetricsStrip />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Cape Town Spatial Story · Layer by Layer" />
        </div>

        <SpatialStorySection />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Deterministic Spatial Compute Chain · POC 6" />
        </div>

        <SpatialWorkflowStrip />

        <div className="px-4 sm:px-6 py-2">
          <SectionDivider label="Pricing · ZAR · Verified Capabilities" />
        </div>

        <PricingSection />

        <FaqSection />

        <CTASection />
      </div>

      {/* Subtle film-grain noise overlay (same-origin inline SVG; no third-party) */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
  );
};
