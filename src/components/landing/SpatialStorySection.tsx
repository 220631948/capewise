/**
 * ============================================================
 * FILE: src/components/landing/SpatialStorySection.tsx
 * PURPOSE:
 *   Scroll-synced "spatial story" section (id="spatial-story") of the
 *   CapeWise landing page. On desktop + full motion, a pinned ZERO-WEBGL
 *   vector scene stays fixed behind the chapter text while the active
 *   chapter advances with scroll. On mobile or prefers-reduced-motion, the
 *   same six chapters render as stacked content cards — information parity.
 *
 * RESPONSIBILITIES:
 *   - Pin the SpatialStoryMap canvas (sticky, h-full viewport) behind the
 *     chapter column (desktop only)
 *   - Drive activeChapter from window scroll progress (framer-motion
 *     useScroll on the section ref) and trigger map.easeTo via the map
 *     component's activeIndex prop
 *   - Render a static card layout on <=md screens or reduced-motion with
 *     the exact same chapter copy (information parity)
 *   - Keep USE_CASES chip grid (6 chips) below the pinned scene as the
 *     summary band
 *
 * ARCHITECTURE ROLE:
 *   Landing section between SpatialMetricsStrip and SpatialWorkflowStrip; owns
 *   a lazy SpatialStoryMap instance that is deliberately NOT a MapLibre map.
 *
 * KEY ELEMENTS:
 *   - SpatialStorySection (exported React.FC)
 *   - STORY_CHAPTERS static array (6 chapters, real CoCT coordinates,
 *     EPSG:4326 [lng, lat] via heroInspectPoints guard semantics)
 *
 * DEPENDENCIES:
 *   - motion/react (useScroll/useMotionValueEvent/useReducedMotion)
 *   - lucide-react (chapter icons)
 *   - ./SpatialStoryMap (lazy; mounted only in the enabled branch)
 *
 * DATA FLOW:
 *   Input:
 *     Window scroll within `#spatial-story` section
 *   Output:
 *     Active chapter index -> camera easeTo (desktop) or static cards
 *
 * CHANGE NOTES:
 *   - 2026-10-02: corrected stale header — this section no longer pins a
 *     MapLibre canvas. SpatialStoryMap was rewritten (Phase 6) to a
 *     zero-overhead renderer specifically to preserve the single-WebGL-budget
 *     invariant; the old description was left behind and was misleading.
 *   - 2026-09-05: pinned-canvas story section rebuilt per approved spec
 *     (question round 2: "Pinned canvas + camera states"). Old ornamental
 *     FlythroughScrollScene compositing removed; scroll drives map easeTo.
 *
 * AI AGENT NOTES:
 *   - SpatialStoryMap must stay lazy AND must never import maplibre-gl (the
 *     landing page may construct exactly one MapLibre map: TerrainHeroMap).
 *     StoryChapter coordinates are EPSG:4326.
 *   - DO NOT remove the aria-hidden role/presentation split: chapter text
 *     is the accessible substance; the map canvas does not convey content.
 *   - Vignette fallback must use surface and primary token families only.
 * ============================================================
 */

import React from "react";
import { motion, useScroll, useMotionValueEvent, useReducedMotion } from "motion/react";
import {
  Bus,
  Building2,
  Briefcase,
  ShieldAlert,
  Droplets,
  Map as MapIcon,
} from "lucide-react";
import type { StoryCameraState } from "./SpatialStoryMap";
import { LandingMapErrorBoundary } from "./LandingMapErrorBoundary";

const SpatialStoryMap = React.lazy(() =>
  import("./SpatialStoryMap").then((m) => ({ default: m.SpatialStoryMap }))
);

interface StoryChapter extends StoryCameraState {
  label: string;
  heading: string;
  description: string;
  Icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: "transport",
    label: "Transport & Rail",
    Icon: Bus,
    heading: "CBD Transport Nexus",
    description:
      "Rail, MyCiTi trunk routes, and the N2 corridor converge here. Buffer analysis over the network reveals station-area walkability, and the cadastre overlays show where constraints on stand assembly actually sit.",
    center: [18.4241, -33.9249],
    zoom: 14,
    pitch: 60,
    bearing: 0,
  },
  {
    id: "health-education",
    label: "Health & Education",
    Icon: Building2,
    heading: "Hospital & Tertiary Corridor",
    description:
      "Groote Schuur, Red Cross, and the UCT node anchor a district where public-facility catchment mapping is a core CapeWise overlay for residential valuation context.",
    center: [18.4557, -33.941],
    zoom: 13,
    pitch: 58,
    bearing: 45,
  },
  {
    id: "zoning",
    label: "Zoning & Land Use",
    Icon: Briefcase,
    heading: "Mixed-Use Zoning Corridor",
    description:
      "GB1-GB7 and MU codes along the southern suburbs show how scheme rules shape futures. CapeWise pre-screens zone intent per erf before a rand of valuation work happens.",
    center: [18.4721, -34.0531],
    zoom: 13,
    pitch: 55,
    bearing: -30,
  },
  {
    id: "environment",
    label: "Environment & Flood",
    Icon: ShieldAlert,
    heading: "Coastal Flood Belt",
    description:
      "The Atlantic littoral carries flood lines, setback rules and environmental overlays that materially shape insurable value on seaside SR1 stock.",
    center: [18.3775, -33.9055],
    zoom: 12,
    pitch: 50,
    bearing: -75,
  },
  {
    id: "water",
    label: "Water & Catchment",
    Icon: Droplets,
    heading: "Mountain Catchment Belt",
    description:
      "Table Mountain's catchment, dams and bulk-water context sit behind every utility-side estimate the platform composes per parcel.",
    center: [18.4184, -33.9628],
    zoom: 11.5,
    pitch: 48,
    bearing: 15,
  },
  {
    id: "cadastre",
    label: "Cadastral Fabric",
    Icon: MapIcon,
    heading: "Surveyor-General Erf Fabric",
    description:
      "Individual erven, servitudes and boundary geometry — the legal layer everything else pins to, reconciled against the municipal roll.",
    center: [18.4241, -33.9249],
    zoom: 15,
    pitch: 62,
    bearing: 0,
  },
];

function ChapterVignette({ index }: { index: number }) {
  // Static isometric motif (SVG): contour stack + beacon dot. Purely
  // decorative — descriptive text for this chapter sits right beside it.
  return (
    <svg viewBox="0 0 160 96" className="h-24 w-40" aria-hidden="true" focusable="false">
      <g fill="none" stroke="#3fb9f5" strokeOpacity="0.4" strokeWidth="1" strokeDasharray="6 8">
        <ellipse cx="80" cy="60" rx="72" ry="28" />
        <ellipse cx="80" cy="60" rx="52" ry="20" />
        <ellipse cx="80" cy="60" rx="32" ry="12" />
      </g>
      <polygon points="80,34 96,47 80,60 64,47" fill="#12314e" />
      <polygon points="80,60 96,47 96,63 80,76" fill="#0b2138" />
      <polygon points="80,60 64,47 64,63 80,76" fill="#091a2b" />
      <circle cx="80" cy={30 - index * 2} r="6" fill="#59c2ff" fillOpacity="0.7" />
    </svg>
  );
}

export const SpatialStorySection: React.FC = () => {
  const sectionRef = React.useRef<HTMLElement | null>(null);
  const reduceMotion = useReducedMotion();
  const [chapter, setChapter] = React.useState(0);

  // Desktop-policy gate: pinned map only for full-width + full-motion.
  const [pinnedEnabled, setPinnedEnabled] = React.useState(false);
  React.useEffect(() => {
    const mediaDesktop = window.matchMedia("(min-width: 768px)");
    const webglOk = (() => {
      try {
        const c = document.createElement("canvas");
        return !!(c.getContext("webgl") || c.getContext("experimental-webgl"));
      } catch {
        return false;
      }
    })();
    setPinnedEnabled(mediaDesktop.matches && !reduceMotion && webglOk);
  }, [reduceMotion]);

  const { scrollYProgress } = useScroll({
    target: sectionRef,
    offset: ["start center", "end center"],
  });
  useMotionValueEvent(scrollYProgress, "change", (v) => {
    const idx = Math.min(
      STORY_CHAPTERS.length - 1,
      Math.max(0, Math.round(v * (STORY_CHAPTERS.length - 1)))
    );
    setChapter((prev) => (prev === idx ? prev : idx));
  });

  return (
    <section
      id="spatial-story"
      ref={sectionRef}
      className="relative py-24 sm:py-32 px-4 sm:px-6"
      aria-labelledby="spatial-story-title"
    >
      <div className="max-w-7xl mx-auto">
        <motion.div
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="max-w-3xl mx-auto text-center mb-12"
        >
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Spatial Data Integration
          </span>
          <h2
            id="spatial-story-title"
            className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-surface-50 mb-4 font-display text-balance"
          >
            Read Cape Town <span className="text-primary-400">layer by layer.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Each chapter pans the camera to a real district. The copy explains what the
            layer changes about the analysis.
          </p>
        </motion.div>

        {pinnedEnabled ? (
          <div className="relative hidden md:block" style={{ height: "320vh" }}>
            {/* Pinned canvas (decorative) */}
            <div className="sticky top-0 h-screen overflow-hidden rounded-3xl border border-surface-50/10 bg-surface-950/40">
              <LandingMapErrorBoundary name="SpatialStoryMap">
                <React.Suspense fallback={null}>
                  <SpatialStoryMap
                    points={STORY_CHAPTERS}
                    activeIndex={chapter}
                  />
                </React.Suspense>
              </LandingMapErrorBoundary>
              <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-surface-950/85 via-surface-950/10 to-surface-950/85" aria-hidden="true" />
              {/* Chapter overlays (accessible text; canvas is decorative) */}
              <div className="absolute inset-x-0 bottom-0 p-6 md:p-10">
                <ol className="max-w-2xl space-y-4">
                  {STORY_CHAPTERS.map((ch, i) => {
                    const active = i === chapter;
                    return (
                      <li
                        key={ch.id}
                        aria-current={active ? "step" : undefined}
                        className={`transition-all duration-500 rounded-2xl border p-4 backdrop-blur-md ${
                          active
                            ? "border-primary-500/40 bg-surface-950/75 opacity-100"
                            : "border-surface-50/10 bg-surface-950/40 opacity-60"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <div
                            className={`shrink-0 rounded-xl p-2 ${
                              active ? "bg-primary-500/20 text-primary-300" : "bg-surface-800/60 text-surface-300"
                            }`}
                          >
                            <ch.Icon className="h-5 w-5" aria-hidden="true" />
                          </div>
                          <div>
                            <p className="text-xs font-semibold uppercase tracking-wider text-primary-300">
                              {String(i + 1).padStart(2, "0")} — {ch.label}
                            </p>
                            <h3 className="text-base sm:text-lg font-semibold text-surface-50">
                              {ch.heading}
                            </h3>
                            {active && (
                              <p className="mt-1 text-sm leading-relaxed text-surface-200">
                                {ch.description}
                              </p>
                            )}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              </div>
            </div>
          </div>
        ) : (
          /* Static vignette fallback — identical information, no WebGL motion */
          <ol className="space-y-4 max-w-3xl mx-auto">
            {STORY_CHAPTERS.map((ch, i) => (
              <li
                key={ch.id}
                className="rounded-2xl border border-surface-50/10 bg-surface-950/60 p-5 backdrop-blur-md"
              >
                <div className="flex items-start gap-4">
                  <ChapterVignette index={i} />
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-wider text-primary-300">
                      {String(i + 1).padStart(2, "0")} — {ch.label}
                    </p>
                    <h3 className="text-base sm:text-lg font-semibold text-surface-50">{ch.heading}</h3>
                    <p className="mt-1 text-sm leading-relaxed text-surface-200">{ch.description}</p>
                  </div>
                </div>
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
};
