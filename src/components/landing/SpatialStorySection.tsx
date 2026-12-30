/**
 * ============================================================
 * FILE: src/components/landing/SpatialStorySection.tsx
 * PURPOSE:
 *   Interactive "Cape Town Layer by Layer" spatial explorer on the
 *   CapeWise landing page. Replaces the former 320vh scroll-pinned canvas
 *   marathon with a fast, responsive, tabbed layer exploration card (~550px)
 *   that showcases six real Cape Town planning corridors, their coordinates,
 *   verified layer sources, and known analytical limitations without
 *   scroll-jacking or canvas bloat.
 *
 * RESPONSIBILITIES:
 *   - Render interactive chapter selector (role="tablist"/tab) with keyboard navigation
 *   - Display active chapter narrative, EPSG:4326 coordinates, layer provenance, and limitations
 *   - Mount lazy decorative SpatialStoryMap SVG illustration in the preview panel
 *   - Direct conversion CTA to /app/map with real guest map access
 *   - Strict WCAG 2.2 AA accessibility: visible focus, aria-selected, prefers-reduced-motion support
 *
 * ARCHITECTURE ROLE:
 *   Marketing landing-page section mounted on Landing.tsx. Stateless interactive
 *   component driving interest in CapeWise's multi-layer spatial engine.
 *
 * KEY ELEMENTS:
 *   - SpatialStorySection (exported React.FC)
 *   - STORY_CHAPTERS static array (6 chapters, verified EPSG:4326 [lng, lat] coordinates)
 *   - Active chapter showcase card with metadata and direct map CTA
 *
 * DEPENDENCIES:
 *   - react (useState, useCallback)
 *   - motion/react (motion, AnimatePresence, useReducedMotion)
 *   - react-router (Link)
 *   - lucide-react (Bus, Building2, Briefcase, ShieldAlert, Droplets, Map, ArrowRight, Compass)
 *   - ./SpatialStoryMap (lazy SVG backdrop)
 *   - @/components/ui/SkeletonBlock
 *
 * DATA FLOW:
 *   Input: User tab selection (click or arrow key)
 *   Output: Rendered chapter detail, updated coordinates, and SVG reticle transition
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced unsafe sm:justify-center on overflow-x-auto tablist with safe first:ml-auto last:mr-auto centering on tab buttons and added scrollIntoView on keyboard focus to prevent left-edge tab clipping on tablet/narrow viewports.
 *   - 2026-12-29: Exported STORY_CHAPTERS for contract testing and updated water chapter datasetId from tabular cct-suburb-water-billing to verified spatial dataset cct-wetlands.
 *   - 2026-10-13 (Transformation Lead): Consolidated 320vh (3,296px) pinned scroll
 *     marathon into an accessible, high-impact 6-chapter Layer Explorer (~550px).
 *     Eliminated window useScroll listeners and scroll-jacking. Preserved exact
 *     chapter coordinates, verified layer sources, and truthful limitation disclaimers.
 * ============================================================
 */

import React, { useState, useCallback } from "react";
import { motion, AnimatePresence, useReducedMotion } from "motion/react";
import { Link } from "react-router";
import {
  Bus,
  Building2,
  Briefcase,
  ShieldAlert,
  Droplets,
  Map as MapIcon,
  ArrowRight,
  Compass,
} from "lucide-react";
import { SkeletonBlock } from "@/components/ui/SkeletonBlock";
import type { StoryCameraState } from "./SpatialStoryMap";

const SpatialStoryMap = React.lazy(() =>
  import("./SpatialStoryMap").then((m) => ({ default: m.SpatialStoryMap }))
);

export interface StoryChapter extends StoryCameraState {
  label: string;
  heading: string;
  category: string;
  description: string;
  sourceNote: string;
  limitationNote: string;
  // Verified Open Data catalog id (openDataCatalogService.CURATED_OPEN_DATASETS) that
  // the chapter's /app/map?dataset= deep link loads onto the guest map (LPD-019).
  datasetId: string;
  Icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
}

export const STORY_CHAPTERS: StoryChapter[] = [
  {
    id: "transport",
    label: "Transport & Rail",
    category: "Infrastructure",
    Icon: Bus,
    heading: "CBD Transport Nexus",
    description:
      "Rail corridors, MyCiTi trunk routes, and the N2 freeway converge near the Central Station. The CapeWise buffer engine rings fixed distances around any selected erf to report intersecting transport infrastructure.",
    sourceNote: "City of Cape Town Open Data · Transport & Urban Mobility",
    limitationNote: "Evaluates mapped spatial assets; live vehicle telemetry is not connected.",
    datasetId: "cct-myciti-stations",
    center: [18.4241, -33.9249],
    zoom: 14,
    pitch: 60,
    bearing: 0,
  },
  {
    id: "health-education",
    label: "Health & Education",
    category: "Social Facilities",
    Icon: Building2,
    heading: "Hospital & Tertiary Corridor",
    description:
      "Groote Schuur, the Red Cross Children's Hospital, and the University of Cape Town anchor this southern corridor. Evaluates catchment radius and accessibility to civic amenities.",
    sourceNote: "Western Cape Government & CoCT Social Infrastructure",
    limitationNote: "Catchment analysis reports assets within buffer; walkability scores reflect spatial proximity.",
    datasetId: "cct-health-facilities",
    center: [18.4557, -33.941],
    zoom: 13,
    pitch: 58,
    bearing: 45,
  },
  {
    id: "zoning",
    label: "Zoning & Land Use",
    category: "Planning Bylaw",
    Icon: Briefcase,
    heading: "Mixed-Use Zoning Corridor",
    description:
      "Covers City of Cape Town Municipal Planning By-Law schemes (MU, GB1, GR1, SR2, GN1). CapeWise screens proposed site uses against codified primary rights and development envelopes.",
    sourceNote: "City of Cape Town Development Management Scheme (DMS)",
    limitationNote: "Pre-feasibility screening only; does not replace formal land-use application or surveyor general lodgement.",
    datasetId: "cct-zoning-dms",
    center: [18.4721, -34.0531],
    zoom: 13,
    pitch: 55,
    bearing: -30,
  },
  {
    id: "environment",
    label: "Environment & Flood",
    category: "Environmental Risk",
    Icon: ShieldAlert,
    heading: "Coastal Flood & Setback Belt",
    description:
      "Atlantic seaboard coastal overlay, storm surge setback lines, and stormwater catchments critical for property due diligence and insurance risk assessment.",
    sourceNote: "CoCT Catchment Stormwater & Coastal Management",
    limitationNote: "Advisory screening against documented environmental layers; not a statutory flood certificate.",
    datasetId: "cct-wetlands",
    center: [18.3775, -33.9055],
    zoom: 12,
    pitch: 50,
    bearing: -75,
  },
  {
    id: "water",
    label: "Water & Catchment",
    category: "Hydrology",
    Icon: Droplets,
    heading: "Mountain Catchment Belt",
    description:
      "Table Mountain water catchments and sub-surface aquifers feeding the Peninsula network. Evaluates ecological buffer zones and municipal infrastructure proximity.",
    sourceNote: "Department of Water and Sanitation & CoCT Water Services",
    limitationNote: "Rate and utility figures model base service tariffs from published tariff bands.",
    datasetId: "cct-wetlands",
    center: [18.4184, -33.9628],
    zoom: 11.5,
    pitch: 48,
    bearing: 30,
  },
  {
    id: "cadastre",
    label: "Cadastral Fabric",
    category: "Land Registry",
    Icon: MapIcon,
    heading: "Cadastral Fabric & Urban Extent",
    description:
      "Official surveyor-general erf boundaries and registered land parcel extents across the Western Cape. Provides accurate spatial boundary matching and parcel indexing.",
    sourceNote: "Chief Surveyor General & CoCT Spatial Cadastre",
    limitationNote: "Displays current published spatial records; legal conveyancing requires deed office confirmation.",
    datasetId: "cct-land-parcels",
    center: [18.4241, -33.9249],
    zoom: 15,
    pitch: 62,
    bearing: 0,
  },
];

export const SpatialStorySection: React.FC = () => {
  const reduceMotion = useReducedMotion();
  const [activeIdx, setActiveIdx] = useState(0);
  const current = STORY_CHAPTERS[activeIdx];

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent, index: number) => {
      let nextIdx = index;
      if (e.key === "ArrowRight" || e.key === "ArrowDown") {
        e.preventDefault();
        nextIdx = (index + 1) % STORY_CHAPTERS.length;
      } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
        e.preventDefault();
        nextIdx = (index - 1 + STORY_CHAPTERS.length) % STORY_CHAPTERS.length;
      } else if (e.key === "Home") {
        e.preventDefault();
        nextIdx = 0;
      } else if (e.key === "End") {
        e.preventDefault();
        nextIdx = STORY_CHAPTERS.length - 1;
      }
      if (nextIdx !== index) {
        setActiveIdx(nextIdx);
        const nextBtn = document.getElementById(`story-tab-${STORY_CHAPTERS[nextIdx].id}`);
        nextBtn?.focus();
        nextBtn?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
      }
    },
    []
  );

  return (
    <section
      id="spatial-story"
      className="relative py-20 px-4 sm:py-28 sm:px-6"
      aria-labelledby="spatial-story-title"
    >
      <div className="mx-auto max-w-7xl">
        {/* Section Header */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 16 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true }}
          className="mx-auto max-w-3xl text-center mb-10"
        >
          <span className="inline-block rounded-full border border-primary-500/20 bg-primary-500/10 px-3.5 py-1 text-xs font-mono font-bold uppercase tracking-widest text-primary-400 mb-3">
            Cape Town Spatial Fabric
          </span>
          <h2
            id="spatial-story-title"
            className="font-display text-3xl font-bold tracking-tight text-white sm:text-4xl lg:text-5xl text-balance"
          >
            Read Cape Town <span className="text-primary-400">layer by layer.</span>
          </h2>
          <p className="mt-3 text-base text-surface-300 leading-relaxed sm:text-lg text-balance font-light">
            Step through verified planning districts and infrastructural corridors. Real
            coordinates, explicit provenance, and honest limitations.
          </p>
        </motion.div>

        {/* Chapter Selection Pills (role="tablist") */}
        <div
          role="tablist"
          aria-label="Cape Town spatial story chapters"
          className="no-scrollbar mb-8 flex items-center justify-start gap-2 overflow-x-auto pb-2"
        >
          {STORY_CHAPTERS.map((ch, idx) => {
            const isSelected = idx === activeIdx;
            const Icon = ch.Icon;
            return (
              <button
                key={ch.id}
                id={`story-tab-${ch.id}`}
                role="tab"
                aria-selected={isSelected}
                aria-controls="spatial-chapter-showcase"
                tabIndex={isSelected ? 0 : -1}
                onClick={() => setActiveIdx(idx)}
                onKeyDown={(e) => handleKeyDown(e, idx)}
                className={`group flex min-h-[44px] shrink-0 first:ml-auto last:mr-auto items-center gap-2 rounded-xl border px-3.5 py-2 text-xs font-semibold uppercase tracking-wider transition-all focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] sm:text-xs ${
                  isSelected
                    ? "border-primary-500/60 bg-primary-600 text-white shadow-lg shadow-primary-600/30"
                    : "border-surface-800 bg-surface-900/90 text-surface-300 hover:border-surface-700 hover:bg-surface-800 hover:text-white"
                }`}
              >
                <Icon className={`h-3.5 w-3.5 ${isSelected ? "text-white" : "text-primary-400"}`} aria-hidden="true" />
                <span>{ch.label}</span>
              </button>
            );
          })}
        </div>

        {/* Active Chapter Showcase Card */}
        <div
          id="spatial-chapter-showcase"
          role="tabpanel"
          aria-labelledby={`story-tab-${current.id}`}
          className="relative overflow-hidden rounded-3xl border border-surface-700/60 bg-surface-900/90 p-6 shadow-2xl backdrop-blur-xl sm:p-10"
        >
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-center">
            {/* Left: Narrative & Metadata */}
            <div className="flex flex-col lg:col-span-7">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="rounded-md border border-primary-500/30 bg-primary-500/10 px-2.5 py-1 font-mono text-[11px] font-bold uppercase text-primary-300">
                  {current.category}
                </span>
                <span className="flex items-center gap-1 font-mono text-xs text-surface-400">
                  <Compass className="h-3 w-3 text-primary-400" aria-hidden="true" />
                  {current.center[0].toFixed(4)}°&thinsp;E · {Math.abs(current.center[1]).toFixed(4)}°&thinsp;S
                </span>
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={current.id}
                  initial={reduceMotion ? false : { opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ duration: 0.2 }}
                >
                  <h3 className="font-display text-2xl font-bold text-white sm:text-3xl mb-3">
                    {current.heading}
                  </h3>
                  <p className="text-sm sm:text-base leading-relaxed text-surface-200 mb-6 font-light">
                    {current.description}
                  </p>

                  <div className="space-y-3 rounded-2xl border border-surface-800 bg-surface-950/70 p-4 text-xs">
                    <div>
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-surface-400">
                        Primary Spatial Data Source
                      </div>
                      <div className="mt-0.5 text-surface-200 font-medium">
                        {current.sourceNote}
                      </div>
                    </div>
                    <div className="border-t border-surface-800/80 pt-2.5">
                      <div className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent-amber-400">
                        Scope & Known Limitation
                      </div>
                      <div className="mt-0.5 text-surface-300 italic">
                        {current.limitationNote}
                      </div>
                    </div>
                  </div>

                  <div className="mt-6 flex flex-wrap items-center gap-4">
                    <Link
                      to={`/app/map?dataset=${current.datasetId}`}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-primary-600 px-5 py-2.5 text-xs sm:text-sm font-bold text-white shadow-md shadow-primary-600/30 transition-transform hover:scale-105 hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      Open in Live Map
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </Link>
                    <Link
                      to="/sources"
                      className="inline-flex min-h-[44px] items-center text-xs sm:text-sm font-semibold text-surface-300 hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      View Dataset Lineage &rsaquo;
                    </Link>
                  </div>
                </motion.div>
              </AnimatePresence>
            </div>

            {/* Right: SVG Spatial Story Map Illustration */}
            <div className="relative flex flex-col items-center justify-center lg:col-span-5">
              <div className="relative w-full overflow-hidden rounded-2xl border border-surface-800 bg-surface-950/80 p-2 shadow-inner aspect-[4/3] max-h-[360px]">
                <React.Suspense
                  fallback={
                    <div aria-hidden="true" className="h-full w-full p-4">
                      <SkeletonBlock height={280} rounded="lg" />
                    </div>
                  }
                >
                  <SpatialStoryMap
                    points={STORY_CHAPTERS}
                    activeIndex={activeIdx}
                  />
                </React.Suspense>
              </div>
              <div className="mt-2 text-center font-mono text-[10px] text-surface-400">
                Waypoint {activeIdx + 1} of {STORY_CHAPTERS.length} · Interactive Spatial Waypoint Preview
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default SpatialStorySection;
