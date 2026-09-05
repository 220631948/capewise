/**
 * ============================================================
 * FILE: src/components/landing/HeroSection.tsx
 * PURPOSE:
 *   Primary landing-page hero for CapeWise. Pairs the statutory
 *   valuation / planning-observatory copy with the new data-true 3D
 *   scene (TerrainHeroMap over real Cape Town terrain) or the SVG
 *   equal-information fallback (HeroSceneFallback) when WebGL is
 *   unavailable, the user prefers reduced motion, or the viewport is
 *   mobile-sized. Retains the LiveMvpGisCard interactive sandbox.
 *
 * RESPONSIBILITIES:
 *   - Render badges, H1, sub-copy, and dual CTAs (eager for SEO/LCP)
 *   - Decide scene variant ONCE at mount (reduced-motion | no-WebGL |
 *     narrow viewport) and mount the correct backdrop
 *   - Surface the active inspect-point data card from TerrainHeroMap
 *   - Mount LiveMvpGisCard lazily below the fold of the hero
 *
 * ARCHITECTURE ROLE:
 *   Public landing hero section under "/" (route Landing.tsx → PublicLayout).
 *
 * KEY ELEMENTS:
 *   - HeroSection (exported React.FC)
 *   - TerrainHeroMap (lazy) | HeroSceneFallback (static SVG)
 *   - HERO_INSPECT_POINTS copy dock rendered when an inspect point is active
 *
 * DEPENDENCIES:
 *   - react
 *   - motion/react
 *   - react-router (Link)
 *   - lucide-react (ShieldCheck, ArrowRight)
 *   - @/components/ui/{Button,SkeletonBlock}
 *   - @/components/landing/{TerrainHeroMap,HeroSceneFallback,LiveMvpGisCard}
 *
 * DATA FLOW:
 *   Input:
 *     None (public marketing page)
 *   Output:
 *     Rendered hero + backdrop + inspect-point dock + sandbox card
 *
 * CHANGE NOTES:
 *   - Upgraded button contrast to bg-primary-600 for WCAG 2.2 AA (5.85:1)
 *   - LiveMvpGisCard lazy (MapLibre+Turf out of initial hero chunk)
 *   - Scene decision is mount-time only (no flash, no re-mount loop)
 *   - 2026-09-03: Elevated hero copy to highlight CoCT MPBL Planning
 *     Observatory alongside GV2025 valuation roll
 *   - 2026-09-05: 3D Urban Intelligence Terrain backdrop added per
 *     docs/superpowers/specs/2026-09-05-capewise-landing-3d-design.md
 *
 * AI AGENT NOTES:
 *   - Keep H1/CTA/badge eager; GIS/3D components stay lazy.
 *   - No new map deps: MapLibre + existing stack only (no deck.gl/three).
 *   - Inspect points are real buttons outside the canvas (a11y + keyboard).
 * ============================================================
 */

import React from 'react';
import { motion } from 'motion/react';
import { Button } from '@/components/ui/Button';
import { Link } from 'react-router';
import { ShieldCheck, ArrowRight, X } from 'lucide-react';
import { SkeletonBlock } from '@/components/ui/SkeletonBlock';
import { HeroSceneFallback } from '@/components/landing/HeroSceneFallback';
import { HERO_INSPECT_POINTS } from '@/components/landing/TerrainHeroMap';

// P0 LCP: keep the interactive GIS sandbox lazy so the initial chunk stays clean.
const LiveMvpGisCard = React.lazy(() =>
  import('@/components/landing/LiveMvpGisCard').then((m) => ({ default: m.LiveMvpGisCard }))
);

// Phase-6 3D scene; only mounted when the environment supports it.
const TerrainHeroMap = React.lazy(() =>
  import('@/components/landing/TerrainHeroMap').then((m) => ({ default: m.TerrainHeroMap }))
);

type SceneKind = 'undecided' | 'map' | 'fallback';

function decideScene(): 'map' | 'fallback' {
  if (typeof window === 'undefined') return 'fallback';
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return 'fallback';
  if (window.matchMedia('(max-width: 767px)').matches) return 'fallback';
  try {
    const c = document.createElement('canvas');
    if (!c.getContext('webgl') && !c.getContext('experimental-webgl')) return 'fallback';
  } catch {
    return 'fallback';
  }
  return 'map';
}

export const HeroSection: React.FC = () => {
  const [scene, setScene] = React.useState<SceneKind>('undecided');
  const [activePointId, setActivePointId] = React.useState<string | null>(null);

  React.useEffect(() => {
    // Mount-time category decision only; no runtime re-eval, no flash.
    setScene(decideScene());
  }, []);

  const activePoint = React.useMemo(
    () => HERO_INSPECT_POINTS.find((p) => p.id === activePointId) ?? null,
    [activePointId]
  );

  return (
    <section className="relative min-h-screen flex flex-col items-center justify-center pt-24 pb-16 px-4 sm:px-6 overflow-hidden">
      {/* 3D / static backdrop */}
      {scene === 'map' && (
        <React.Suspense fallback={null}>
          <TerrainHeroMap onActivePoint={setActivePointId} />
        </React.Suspense>
      )}
      {scene === 'fallback' && <HeroSceneFallback />}

      <div className="relative z-10 max-w-6xl mx-auto w-full flex flex-col items-center text-center mt-8 md:mt-0">

        {/* Top Badges */}
        <motion.div
          initial={{ opacity: 0, y: -20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.05 }}
          className="flex flex-wrap items-center justify-center gap-2 mb-6"
        >
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-primary-500/10 border border-primary-500/30 text-primary-300 text-xs font-semibold uppercase tracking-wider backdrop-blur-md">
            <ShieldCheck className="w-3.5 h-3.5 text-state-success" />
            <span>CoCT Statutory Valuation Roll (GV2025)</span>
          </div>
          <div className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-xs font-semibold uppercase tracking-wider backdrop-blur-md">
            <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
            <span>MPBL Planning & C3 Observatory</span>
          </div>
        </motion.div>

        {/* Main H1 Headline */}
        <motion.h1
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.1 }}
          className="text-4xl sm:text-5xl md:text-6xl lg:text-7xl font-bold tracking-tight text-white mb-6 leading-[1.02] text-balance font-display"
        >
          Evidence-Led Spatial Intelligence & <br className="hidden md:block" />
          <span className="text-transparent bg-clip-text bg-gradient-to-br from-surface-50 via-surface-50/90 to-primary-400">
            Urban Planning Due Diligence.
          </span>
        </motion.h1>

        {/* Sub-headline */}
        <motion.p
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.2 }}
          className="text-base sm:text-lg md:text-xl text-surface-200 mb-10 max-w-3xl leading-relaxed mx-auto font-light text-balance"
        >
          Automate municipal property research, zoning scheme pre-screening, C3 service delivery hotspots, deterministic spatial buffer analytics, and cryptographic SHA-256 sealed due diligence reports across the Western Cape.
        </motion.p>

        {/* Action Buttons */}
        <motion.div
          initial={{ opacity: 0, y: 30 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.3 }}
          className="flex flex-col sm:flex-row items-center justify-center gap-4 w-full max-w-lg mb-16"
        >
          <Button asChild size="lg" className="min-h-[44px] w-full sm:w-auto px-7 py-4 text-base rounded-xl bg-primary-600 hover:bg-primary-500 text-white font-bold shadow-xl shadow-primary-600/25 transition-transform hover:scale-105 active:scale-95 border-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
            <Link to="/app/map">
              Explore Live Map <ArrowRight className="w-4 h-4 ml-2" aria-hidden="true" />
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="min-h-[44px] w-full sm:w-auto px-7 py-4 text-base rounded-xl border border-cyan-500/30 hover:border-cyan-500/60 hover:bg-cyan-500/10 text-cyan-200 font-semibold backdrop-blur-xl transition-transform hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
            <Link to="/app/planning">
              Planning Observatory
            </Link>
          </Button>
          <Button asChild size="lg" variant="outline" className="min-h-[44px] w-full sm:w-auto px-6 py-4 text-base rounded-xl border border-surface-50/20 hover:border-surface-50/40 hover:bg-surface-50/5 transition-transform hover:scale-105 backdrop-blur-xl text-white font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
            <Link to="/register-tenant">
              Early Access
            </Link>
          </Button>
        </motion.div>

        {/* Active inspect-point data card (from TerrainHeroMap selection) */}
        {activePoint && (
          <motion.aside
            role="status"
            aria-live="polite"
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            className="w-full max-w-3xl mx-auto -mt-6 mb-10 rounded-2xl border border-primary-500/30 bg-surface-950/70 p-6 text-left shadow-2xl backdrop-blur-md"
          >
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-primary-300 mb-1">
                  {activePoint.label}
                </p>
                <h2 className="text-lg font-semibold text-white mb-2">{activePoint.heading}</h2>
              </div>
              <button
                type="button"
                onClick={() => setActivePointId(null)}
                aria-label={`Close ${activePoint.label} inspect card`}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-surface-50/10 bg-surface-800/60 p-2 text-surface-200 hover:bg-surface-700/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <p className="text-sm leading-relaxed text-surface-200">{activePoint.body}</p>
            <div className="mt-4 rounded-xl border border-surface-50/10 bg-surface-900/60 px-4 py-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-primary-300">
                {activePoint.stat}
              </div>
              <div className="text-sm text-surface-200">{activePoint.statLabel}</div>
            </div>
          </motion.aside>
        )}

        {/* Live Interactive MVP GIS Sandbox Card (lazy) */}
        <motion.div
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.6 }}
          className="w-full"
        >
          <React.Suspense
            fallback={
              <div aria-hidden="true" className="w-full max-w-5xl mx-auto rounded-3xl bg-surface-900/90 border border-surface-700/80 p-6 sm:p-8">
                <SkeletonBlock height={260} rounded="lg" />
                <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-4">
                  <SkeletonBlock height={120} rounded="lg" />
                  <SkeletonBlock height={120} rounded="lg" />
                  <SkeletonBlock height={120} rounded="lg" />
                </div>
                <span className="sr-only">Loading interactive GIS sandbox…</span>
              </div>
            }
          >
            <LiveMvpGisCard />
          </React.Suspense>
        </motion.div>
      </div>
    </section>
  );
};
