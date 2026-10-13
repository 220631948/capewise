/**
 * ============================================================
 * FILE: src/pages/Landing.tsx
 * PURPOSE:
 *   Public marketing landing page for CapeWise Urban Property Intelligence.
 *   Presents the hero, interactive live MVP GIS property sandbox, customer
 *   solution personas, feature grid, spatial story, workflow strip, pricing, and
 *   CTAs. The hero is NOT a terrain scene: HeroSection renders the static SVG by
 *   default and mounts the pitched 2.5D MapLibre canvas only on explicit opt-in,
 *   and the DEM/hillshade source was removed 2026-10-09.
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
 *   - 2026-10-11 (batch 14): the Industry-Solutions `SectionDivider` attributed that section to
 *     "CoCT open cadastre". `LandingMiniMap` — the only map in it — draws four hardcoded
 *     cadastre paths and a fixed `r=95` ring, fetches nothing (grep: 0 fetch/maplibre/tile
 *     hits) and never renders the turf geometry it computes, because
 *     `CustomerSolutionsSection` does not even pass `onMetrics`. Label is now
 *     "Four Roles · Schematic View". Verified true labels were left alone: "Five Steps"
 *     matches exactly five step titles, and "Not Yet Orderable" matches pricing CTAs that
 *     offer no purchase path.
 *   - 2026-10-11: PURPOSE corrected — it still advertised a "real-terrain 3D MapLibre backdrop" after the
 *     DEM/hillshade source was removed (2026-10-09) and after the static SVG became the default scene with
 *     the canvas behind an opt-in. Supersedes the 2026-09-06 note below, which is kept as history. The tab
 *     title also drops "& Municipal GIS Platform", now matching index.html's og:title and twitter:title;
 *     the page was contradicting its own share cards, and the suffix implied municipal authority the
 *     product does not have (AGENTS.md §14 advisory-only). Both index.html and useRouteMeta changed together
 *     so the no-JS and JS heads stay identical.
 *   - 2026-10-10: The "Spatial compute chain" divider label dropped "Deterministic" to match the section
 *     it introduces (SpatialWorkflowStrip now makes the same claim nowhere). Section ids were deliberately
 *     NOT added to the remaining sections: nothing on the page anchors to them, so an id would be an
 *     unused attribute rather than a working deep link.
 *   - 2026-10-09: Landing campaign Batch 0/1 — each below-fold section now sits in its own
 *     SectionBoundary (Suspense skeleton + error boundary) instead of one shared
 *     <Suspense fallback={null}>; divider labels and the meta description stopped asserting
 *     statutory valuation / GV2025 / SHA-256 / POC 6, which the code does not substantiate.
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
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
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

// ── Per-section resilience (page-local; no shared surface touched) ───────────
// Previously every below-fold section sat in ONE <Suspense fallback={null}> with no error boundary, so
// a single failed chunk silently erased the whole page body. Each section now owns both a loading
// placeholder that reserves height and a failure state that costs one section, not the page.
class SectionErrorBoundary extends React.Component<
  { label: string; children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[landing] section chunk failed to load: ${this.props.label}`, error);
  }

  render() {
    if (this.state.failed) {
      return (
        <div className="mx-auto max-w-3xl px-4 py-14 text-center sm:px-6">
          <p className="text-sm leading-relaxed text-surface-300">
            The {this.props.label.toLowerCase()} section could not be loaded. Everything else on this
            page still works —{" "}
            <a
              href="/app/map"
              className="font-semibold text-primary-300 underline decoration-primary-500/40 underline-offset-4 hover:text-primary-200"
            >
              open the live map
            </a>
            .
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const SectionSkeleton = () => (
  <div aria-hidden="true" className="px-4 py-16 sm:px-6">
    <div className="mx-auto max-w-5xl space-y-4">
      <SkeletonBlock height={28} width="38%" rounded="md" />
      <SkeletonBlock lines={3} rounded="lg" />
      <SkeletonBlock height={200} rounded="lg" />
    </div>
  </div>
);

const SectionBoundary = ({ label, children }: { label: string; children: React.ReactNode }) => (
  <SectionErrorBoundary label={label}>
    <Suspense fallback={<SectionSkeleton />}>{children}</Suspense>
  </SectionErrorBoundary>
);

export const LandingPage = () => {
  // Same strings as the static index.html head, so no-JS and JS renders agree.
  // The tab title drops the old "& Municipal GIS Platform" suffix: index.html's og:title and
  // twitter:title already read "Urban Property Intelligence" only, so the suffix was the last
  // survivor of the pre-2026-10-09 register and made the page contradict its own share cards.
  useRouteMeta({
    title: 'CapeWise GIS — Urban Property Intelligence',
    description:
      'CapeWise maps Cape Town cadastral, zoning and infrastructure layers, computes geodesic buffers and models municipal rates — advisory spatial intelligence for property due diligence.',
  });
  // Root is <div>, not <main> — PublicLayout already renders
  // <main id="main-content"> and nested main landmarks confuse AT navigation.
  return (
    <div className="relative min-h-screen overflow-x-hidden bg-surface-950 text-white selection:bg-primary-500/30">
      <div className="relative z-10">
        <HeroSection />

        {/* One boundary per section: a single failed chunk used to erase everything below the hero
            (a lone Suspense with fallback={null} and no error boundary). */}
        <SectionBoundary label="Industry solutions">
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Industry Solutions · Four Roles · Schematic View" />
          </div>
          <CustomerSolutionsSection />
        </SectionBoundary>

        <SectionBoundary label="Platform capabilities">
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Spatial Analysis · Esri REST + Turf.js" />
          </div>
          <FeatureCards />
        </SectionBoundary>

        <SectionBoundary label="Plans and pricing">
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Indicative Plans · Not Yet Orderable" />
          </div>
          <PricingSection />
        </SectionBoundary>

        <SectionBoundary label="Cape Town spatial story">
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Cape Town Spatial Story · Layer by Layer" />
          </div>
          <SpatialStorySection />
        </SectionBoundary>

        <SectionBoundary label="Spatial compute chain">
          <div className="px-4 sm:px-6 py-2">
            <SectionDivider label="Spatial Compute Chain · Five Steps" />
          </div>
          <SpatialWorkflowStrip />
        </SectionBoundary>

        <SectionBoundary label="Get started">
          <CTASection />
        </SectionBoundary>
      </div>

      {/* Subtle film-grain noise overlay (same-origin inline SVG; no third-party) */}
      <div className="landing-noise" aria-hidden="true" />
    </div>
  );
};
