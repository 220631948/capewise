/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise Urban Property Intelligence.
 *   Presents the hero with real-terrain 3D backdrop + interactive live MVP
 *   GIS property sandbox, tailored customer solutions for
 *   developers/valuers/conveyancers, feature highlights, pricing calculator,
 *   and high-converting CTAs.
 *
 * RESPONSIBILITIES:
 *   - Render hero with LiveMvpGisCard interactive sandbox
 *   - HeroSection owns its own 3D terrain backdrop (TerrainHeroMap)
 *   - Mount CustomerSolutionsSection, PricingSection, FeatureCards, and SpatialStorySection
 *   - Mount SpatialWorkflowStrip deterministic spatial compute pipeline
 *   - Route visitors directly to interactive map (/app/map) and registration
 *
 * ARCHITECTURE ROLE:
 *   Primary public entry route ('/'); stateless marketing page composed of
 *   local section components.
 *
 * KEY ELEMENTS:
 *   - LandingPage (exported functional component)
 *   - HeroSection, CustomerSolutionsSection,
 *     FeatureCards, PricingSection, SpatialStorySection,
 *     SpatialWorkflowStrip, CTASection
 *
 * DATA FLOW:
 *   Input:
 *     None (public entry route)
 *   Output:
 *     Rendered landing sections with direct navigation paths
 *
 * CHANGE NOTES:
 *   - Cleaned duplicate header block
 *   - Integrated CustomerSolutionsSection and PricingSection
 *   - Aligned with Antigravity 3.0 Evidence-Led Due Diligence architecture
 *   - 2026-09-09: AnnouncementBanner removed (Beta badge in PublicLayout navbar);
 *     AnalyticsPreview deleted (mock KPI data — no fabricated figures on page);
 *     WorkflowSection replaced by SpatialWorkflowStrip (5-step deterministic spatial compute chain).
 *   - 2026-09-06: HeroMap removed. HeroSection now owns its own 3D terrain
 *     backdrop (TerrainHeroMap over real Cape Town DEM + MapLibre GL fill-extrusion
 *     buildings, terrain RGB, pitched camera) with HeroSceneFallback (static SVG)
 *     for reduced-motion/no-WebGL/mobile. ThreeDMapBackground retained as a
 *     graceful fallback component. Lazy init via IO gate prevents GPU contention
 *     with hero LCP. Noise overlay same-origin inline SVG via .landing-noise.
 *   - 2026-09-05 perf/a11y: root landmark is a div (PublicLayout owns <main>);
 *     noise overlay is same-origin inline SVG via .landing-noise (no third-party).
 *
 * AI AGENT NOTES:
 *   - Keep CTA links consistent with the routes in App.tsx
 * ============================================================
 */

import React from "react";
import { HeroSection } from "@/components/landing/HeroSection";
import { CustomerSolutionsSection } from "@/components/landing/CustomerSolutionsSection";
import { FeatureCards } from "@/components/landing/FeatureCards";
import { PricingSection } from "@/components/landing/PricingSection";
import { SpatialStorySection } from "@/components/landing/SpatialStorySection";
import { SpatialWorkflowStrip } from "@/components/landing/SpatialWorkflowStrip";
import { CTASection } from "@/components/landing/CTASection";

export const LandingPage = () => {
  // NOTE: root is a <div>, not <main> — PublicLayout already renders
  // <main id="main-content"> and nested main landmarks confuse AT navigation.
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-primary-500/30">
      <div className="relative z-10">
        <HeroSection />
        <CustomerSolutionsSection />
        <FeatureCards />
        <PricingSection />
        <SpatialStorySection />
        
        <SpatialWorkflowStrip />
        <CTASection />
      </div>

      {/* Subtle Noise Texture Overlay (same-origin inline SVG; no third-party origin) */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
  );
};
