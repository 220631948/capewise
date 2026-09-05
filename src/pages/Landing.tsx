/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise Urban Property Intelligence.
 *   Presents the hero with an interactive live MVP GIS property sandbox,
 *   tailored customer solutions for developers/valuers/conveyancers, feature
 *   highlights, pricing calculator, and high-converting CTAs.
 *
 * RESPONSIBILITIES:
 *   - Render hero with LiveMvpGisCard interactive sandbox
 *   - Mount CustomerSolutionsSection, PricingSection, and FeatureCards
 *   - Lazy-load analytics preview and 3D map background
 *   - Route visitors directly to interactive map (/app/map) and registration
 *
 * ARCHITECTURE ROLE:
 *   Primary public entry route ('/'); stateless marketing page composed of
 *   local section components.
 *
 * KEY ELEMENTS:
 *   - LandingPage (exported functional component)
 *   - AnnouncementBanner, ThreeDMapBackground, HeroSection, CustomerSolutionsSection,
 *     FeatureCards, PricingSection, SpatialStorySection, AnalyticsPreview,
 *     WorkflowSection, CTASection
 *
 * DEPENDENCIES:
 *   - react
 *   - @/components/landing/*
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
 *   - 2026-09-05 perf/a11y: ThreeDMapBackground is truly lazy (Suspense null
 *     fallback); root landmark is a div (PublicLayout owns <main>); noise
 *     overlay is same-origin inline SVG via .landing-noise (no third-party).
 *
 * AI AGENT NOTES:
 *   - Keep CTA links consistent with the routes in App.tsx
 * ============================================================
 */

import React from "react";
import { AnnouncementBanner } from "@/components/landing/AnnouncementBanner";
import { HeroSection } from "@/components/landing/HeroSection";
import { CustomerSolutionsSection } from "@/components/landing/CustomerSolutionsSection";
import { FeatureCards } from "@/components/landing/FeatureCards";
import { PricingSection } from "@/components/landing/PricingSection";
import { SpatialStorySection } from "@/components/landing/SpatialStorySection";
import { WorkflowSection } from "@/components/landing/WorkflowSection";
import { CTASection } from "@/components/landing/CTASection";

// Lazy load AnalyticsPreview since it uses Recharts
const AnalyticsPreview = React.lazy(() => import("@/components/landing/AnalyticsPreview"));

// Perf (2026-09-05): the decorative 3D backdrop (motion/SVG only, no GIS) mounts
// in its own chunk behind a null fallback so it never contends with hero LCP.
const ThreeDMapBackground = React.lazy(() =>
  import("@/components/landing/ThreeDMapBackground").then((m) => ({ default: m.ThreeDMapBackground }))
);

export const LandingPage = () => {
  // NOTE: root is a <div>, not <main> — PublicLayout already renders
  // <main id="main-content"> and nested main landmarks confuse AT navigation.
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-primary-500/30">
      <div className="relative z-50">
        <AnnouncementBanner />
      </div>
      <React.Suspense fallback={null}>
        <ThreeDMapBackground />
      </React.Suspense>
      
      <div className="relative z-10">
        <HeroSection />
        <CustomerSolutionsSection />
        <FeatureCards />
        <PricingSection />
        <SpatialStorySection />
        
        <React.Suspense fallback={<div className="h-96 flex items-center justify-center p-6"><div className="w-8 h-8 border-4 border-primary-500/30 border-t-primary-500 rounded-full animate-spin"></div></div>}>
          <AnalyticsPreview />
        </React.Suspense>
        
        <WorkflowSection />
        <CTASection />
      </div>

      {/* Subtle Noise Texture Overlay (same-origin inline SVG; no third-party origin) */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
  );
};
