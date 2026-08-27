/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise. Presents the hero with an
 *   animated 3D map background, feature highlights, benefits, and CTAs that
 *   route visitors to sign-up, sources, or the app depending on auth state.
 *
 * RESPONSIBILITIES:
 *   - Render hero, feature grid, benefits, and call-to-action sections
 *   - Lazy-load analytics preview and 3D map background
 *   - Branch navigation CTAs based on current auth user
 *
 * ARCHITECTURE ROLE:
 *   Primary public entry route ('/'); stateless marketing page composed of
 *   local section components.
 *
 * KEY ELEMENTS:
 *   - LandingPage (exported default component)
 *   - ThreeDMapBackground, HeroSection, FeatureGrid, BenefitsSection, CTA
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useNavigate)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui (Button)
 *   - AnalyticsPreview (lazy-loaded)
 *
 * DATA FLOW:
 *   Input:
 *     current auth user state
 *   Output:
 *     rendered landing sections; navigation to /signup, /signin, /app, /sources
 *
 * CHANGE NOTES:
 *   - No leading directive; header inserted at top of file
 *
 * AI AGENT NOTES:
 *   - Keep CTA links consistent with the routes in App.tsx
 * ============================================================
 */
import React from "react";
import { ThreeDMapBackground } from "@/components/landing/ThreeDMapBackground";
import { HeroSection } from "@/components/landing/HeroSection";
import { FeatureCards } from "@/components/landing/FeatureCards";
import { SpatialStorySection } from "@/components/landing/SpatialStorySection";
import { WorkflowSection } from "@/components/landing/WorkflowSection";
import { CTASection } from "@/components/landing/CTASection";
import { FlythroughScrollScene } from "@/components/landing/FlythroughScrollScene";

// Lazy load AnalyticsPreview since it uses Recharts
const AnalyticsPreview = React.lazy(() => import("@/components/landing/AnalyticsPreview"));

export const LandingPage = () => {
  return (
    <main className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-cyan-500/30">
      <ThreeDMapBackground />
      
      <div className="relative z-10">
        <HeroSection />
        <FlythroughScrollScene />
        <FeatureCards />
        <SpatialStorySection />
        
        <React.Suspense fallback={<div className="h-96 flex items-center justify-center p-6"><div className="w-8 h-8 border-4 border-cyan-500/30 border-t-cyan-500 rounded-full animate-spin"></div></div>}>
          <AnalyticsPreview />
        </React.Suspense>
        
        <WorkflowSection />
        <CTASection />
      </div>

      {/* Subtle Noise Texture Overlay */}
      <div className="fixed inset-0 pointer-events-none z-50 opacity-[0.03] mix-blend-overlay bg-[url('https://www.transparenttextures.com/patterns/stardust.png')]" />
    </main>
  );
};

