/**
 * ============================================================
 * FILE: src/components/landing/SpatialStorySection.tsx
 * PURPOSE:
 *   Scroll-synced "spatial story" section (id="spatial-story") of the
 *   CapeWise landing page. On desktop + full motion, a pinned MapLibre
 *   canvas stays fixed behind the chapter text and the camera eases
 *   between six real Cape Town chapter coordinates as the reader scrolls.
 *   On mobile or prefers-reduced-motion, the same six chapters render as
 *   stacked content cards with a static isometric SVG motif instead.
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
 *   Landing section between PricingSection and AnalyticsPreview; owns a
 *   lazy SpatialStoryMap instance (separate from TerrainHeroMap hero map).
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
 *   - 2026-09-05: pinned-canvas story section rebuilt per approved spec
 *     (question round 2: "Pinned canvas + camera states"). Old ornamental
 *     FlythroughScrollScene compositing removed; scroll drives map easeTo.
 *
 * AI AGENT NOTES:
 *   - SpatialStoryMap must stay lazy; StoryChapter coordinates are EPSG:4326.
 *   - DO NOT remove the aria-hidden role/presentation split: chapter text
 *     is the accessible substance; the map canvas does not convey content.
 *   - Vignette fallback must use surface and primary token families only.
 *   - The pinned visual is SpatialStoryMap: a decorative aria-hidden SVG that reads
 *     no tiles and no layers. Chapter copy must therefore describe intent only —
 *     never claim a flood line, cadastre or utility dataset is on screen (2026-10-09).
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
      "Rail, MyCiTi trunk routes and the N2 converge near here. The buffer step can ring a fixed distance around a chosen point and report what it found; a live transit feed or station-walkability score is not part of that result.",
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
      "Groote Schuur, the Red Cross War Memorial and the UCT node anchor this district. Drawing a catchment ring around a named facility is what the buffer step does; whether that facility exists in a dataset the platform can reach is reported per run, not assumed.",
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
      "Southern-suburb schemes carry codes such as MU, GB1, GR1, SR2 and GN1. The screening check models only a small set of codes, and a code it does not model is screened against single-residential (SR1) limits without any warning — so this is a shortlist, not a determination of rights.",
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
      "The Atlantic seaboard is where flood lines, setback rules and environmental overlays would matter most to seaside stock. Flood screening here runs against a small hand-authored sample floodline fixture plus elevation-derived heuristics — published CoCT floodline layers are not yet connected — so it is advisory and is not a certified or statutory flood certificate.",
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
      "Table Mountain's catchment sits above the infrastructure that supplies the southern suburbs. Nothing in the rates model reads dam or bulk-water data — the utility figures come from the fixed service charges in this product's own band table.",
    center: [18.4184, -33.9628],
    zoom: 11.5,
    pitch: 48,
    bearing: 15,
  },
  {
    id: "cadastre",
    label: "Cadastral Fabric",
    Icon: MapIcon,
    heading: "Erf and Boundary Geometry",
    description:
      "Erven, servitudes and boundary geometry are the layer an analysis should pin to. The shapes on this page are sample fixtures; the legal record stays with the Deeds Office and the City's valuation roll, which must be consulted directly.",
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
    const sync = () => setPinnedEnabled(mediaDesktop.matches && !reduceMotion && webglOk);
    sync();
    // Subscribed, not read once: a visitor who narrows the window below `md` after mount used to keep
    // `pinnedEnabled === true`, so the pinned branch rendered inside its `hidden md:block` wrapper while
    // the exclusive ternary skipped the static <ol> fallback — the section's body simply disappeared.
    mediaDesktop.addEventListener("change", sync);
    return () => mediaDesktop.removeEventListener("change", sync);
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
          initial={reduceMotion ? false : { opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="max-w-3xl mx-auto text-center mb-12"
        >
          <span className="text-primary-400 text-xs font-mono font-bold uppercase tracking-widest bg-primary-500/10 px-3 py-1 rounded-full border border-primary-500/20 inline-block mb-3">
            Illustrated viewpoints
          </span>
          <h2
            id="spatial-story-title"
            className="text-3xl sm:text-4xl md:text-5xl font-bold tracking-tight text-white mb-4 font-display text-balance"
          >
            Read Cape Town <span className="text-primary-400">layer by layer.</span>
          </h2>
          <p className="text-base sm:text-lg text-surface-300 font-light leading-relaxed text-balance">
            Each chapter names a real Cape Town place and what the platform would look at
            there. The artwork behind is a drawn schematic, not map data.
          </p>
        </motion.div>

        {pinnedEnabled ? (
          <div className="relative hidden md:block" style={{ height: "320vh" }}>
            {/* Pinned canvas (decorative) */}
            <div className="sticky top-0 h-screen overflow-hidden rounded-3xl border border-surface-50/10 bg-surface-950/40">
              <React.Suspense fallback={null}>
                <SpatialStoryMap
                  points={STORY_CHAPTERS}
                  activeIndex={chapter}
                />
              </React.Suspense>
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
                            <h3 className="text-base sm:text-lg font-semibold text-white">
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
                    <h3 className="text-base sm:text-lg font-semibold text-white">{ch.heading}</h3>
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
