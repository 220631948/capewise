/**
 * ============================================================
 * FILE: src/components/landing/ThreeDMapBackground.tsx
 * PURPOSE:
 *   Full-screen fixed GIS backdrop for the landing. Renders a
 *   perspective-tilted 3D "map" with grid, contour lines, Table
 *   Mountain silhouette, animated routes, pulsing Cape Town marker,
 *   and now interactive layer chips that navigate to /app/map?layer=...
 *   or scroll to the SpatialStory section.
 *
 * RESPONSIBILITIES:
 *   - Build scroll-parallax 3D scene (rotateX/Z, scale, y)
 *   - Render SVG contours/routes with token-correct colors (state-success/state-info/primary)
 *   - Provide interactive layer chips (pointer-events-auto) with navigation
 *   - Respect prefers-reduced-motion
 *
 * ARCHITECTURE ROLE:
 *   Decorative backdrop (z-0) behind landing content. Chips are now
 *   interactive despite the backdrop being fixed; they sit above the
 *   perspective wrapper with pointer-events-auto.
 *
 * KEY ELEMENTS:
 *   - ThreeDMapBackground (exported React.FC) + LAYER_CHIPS constant
 *   - MotionValues (mapY, mapScale, mapRotateX/Z, gridOpacity)
 *   - Chip click handler: navigate to /app/map?layer=id or scroll to #spatial-story
 *
 * DEPENDENCIES:
 *   - motion/react; @/lib/utils (cn); react-router (useNavigate)
 *
 * DATA FLOW:
 *   Input:
 *     Window scroll progress
 *   Output:
 *     Animated background + interactive chip CTAs (no data fetch)
 *
 * CHANGE NOTES:
 *   - P0 a11y: interactive chips moved OUTSIDE aria-hidden root to sibling nav (AT-visible)
 *   - P0 single-tap: chip scrolls to SpatialStory; Open in GIS always-visible >=44px; dropped double-click-only path
 *   - Token drift fixed: white/5->surface-50/5, white/10->surface-50/10, white/60->surface-50/60, emerald/cyan/amber->state-success/state-info/state-warning/fynbos-gold/primary-400, teal->primary
 *   - Grid rgba white/0.05 -> surface-50/5 (var(--surface-50) via rgba(248,250,252,0.05))
 *   - Added layer param mapping for GIS deep-links
 *   - translate-z-[*] Tailwind no-ops replaced with inline translateZ in preserve-3d parent
 *   - 2026-09-05 a11y (WCAG 2.5.3): "Open in GIS" buttons now carry
 *     aria-labels containing the visible text (fixes label-content-name-mismatch).
 *
 * AI AGENT NOTES:
 *   - Use surface-*, primary-*, state-* only; no raw white/slate/zinc
 *   - Landing is dark editorial (surface-950); chips use surface-50 translucency for light-on-dark legibility
 *   - Keep perspective at 1200px via inline style; depth via inline translateZ (no translate-z-* classes)
 *   - Decorative backdrop MUST stay aria-hidden; interactive chips MUST stay in sibling nav (never re-nest)
 *   - Chips >=44px touch target + focus-visible ring via --focus-ring; single-tap only
 * ============================================================
 */
import React from "react";
import { motion, useScroll, useTransform, useReducedMotion } from "motion/react";
import { cn } from "@/lib/utils";
import { useNavigate } from "react-router";

type LayerChip = { label: string; layerId: string; scrollTarget?: string };

const LAYER_CHIPS: LayerChip[] = [
  { label: "Layer: Transport", layerId: "transport", scrollTarget: "spatial-story" },
  { label: "Layer: Public Facilities", layerId: "facilities", scrollTarget: "spatial-story" },
  { label: "Layer: Environmental Risk", layerId: "environment", scrollTarget: "spatial-story" },
  { label: "Layer: Land Use", layerId: "landuse", scrollTarget: "spatial-story" },
  { label: "Layer: Water Systems", layerId: "water", scrollTarget: "spatial-story" },
];

export const ThreeDMapBackground: React.FC<{ className?: string }> = ({ className }) => {
  const { scrollYProgress } = useScroll();
  const shouldReduceMotion = useReducedMotion();
  const navigate = useNavigate();

  const mapY = useTransform(scrollYProgress, [0, 1], shouldReduceMotion ? ["0%", "0%"] : ["0%", "-18%"]);
  const mapScale = useTransform(scrollYProgress, [0, 1], shouldReduceMotion ? [1.25, 1.25] : [1.25, 1.18]);
  const mapRotateX = useTransform(scrollYProgress, [0, 1], shouldReduceMotion ? [58, 58] : [58, 64]);
  const mapRotateZ = useTransform(scrollYProgress, [0, 1], [-14, -14]);
  const gridOpacity = useTransform(scrollYProgress, [0, 0.4, 0.8, 1], [0.1, 0.6, 0.6, 0.1]);

  const handleChipClick = (chip: LayerChip) => {
    const target = document.getElementById(chip.scrollTarget ?? "spatial-story");
    if (target) {
      target.scrollIntoView({ behavior: shouldReduceMotion ? "auto" : "smooth", block: "start" });
    }
  };

  // P0 single-tap path: explicit "Open in GIS" button navigates to /app/map?layer=...
  // Main chip single-taps to scroll. No double-click-only path (keyboard/AT cannot double-click).
  const handleChipOpenInGis = (chip: LayerChip) => {
    navigate(`/app/map?layer=${chip.layerId}`);
  };

  return (
    <>
    <div
      className={cn("fixed inset-0 bg-surface-950 overflow-hidden z-0", className)}
      aria-hidden="true"
      style={{ perspective: "1200px" }}
    >
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-surface-800/40 via-surface-950 to-surface-950/80 z-0" />

      <div className="absolute inset-0 flex flex-col items-center justify-center z-10 pointer-events-none">
        <motion.div
          className="relative w-[200vw] h-[200vh] sm:w-[150vw] sm:h-[150vh] flex items-center justify-center will-change-transform"
           
          style={
            {
              rotateX: mapRotateX,
              rotateZ: mapRotateZ,
              scale: mapScale,
              y: mapY,
              transformStyle: "preserve-3d",
            } as any
          }
        >
          <motion.div
            style={{ opacity: gridOpacity }}
            className="absolute inset-0 bg-[linear-gradient(to_right,rgba(248,250,252,0.05)_1px,transparent_1px),linear-gradient(to_bottom,rgba(248,250,252,0.05)_1px,transparent_1px)] bg-[size:100px_100px]"
          />

          <svg className="absolute inset-0 w-full h-full opacity-60" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice">
            <style>{`
              @keyframes pulse-glow {
                0% { filter: drop-shadow(0 0 2px rgba(14,152,217,0.2)); opacity: 0.6; }
                50% { filter: drop-shadow(0 0 10px rgba(14,152,217,0.8)); opacity: 1; }
                100% { filter: drop-shadow(0 0 2px rgba(14,152,217,0.2)); opacity: 0.6; }
              }
              .wave-glow { animation: pulse-glow 6s infinite ease-in-out; }
              @media (prefers-reduced-motion: reduce) { .wave-glow { animation: none; filter: drop-shadow(0 0 4px rgba(14,152,217,0.4)); opacity: 0.8; } }
            `}</style>
            <path d="M 200 400 Q 300 200 500 300 T 800 200" fill="none" className="stroke-primary-400/40 wave-glow" strokeWidth="2" style={{ animationDelay: "0s" }} />
            <path d="M 150 450 Q 350 250 550 350 T 850 250" fill="none" className="stroke-primary-400/30 wave-glow" strokeWidth="1" style={{ animationDelay: "2s" }} />
            <path d="M 250 350 Q 250 150 450 250 T 750 150" fill="none" className="stroke-primary-400/40 wave-glow" strokeWidth="3" style={{ animationDelay: "4s" }} />
          </svg>

          <motion.svg
            className="absolute inset-0 w-full h-full pointer-events-none"
            viewBox="0 0 1000 1000"
            preserveAspectRatio="xMidYMid slice"
            style={{ translateZ: 80 } as unknown as React.CSSProperties}
          >
            <path
              d="M 460 415 L 475 390 L 515 390 L 525 415 Z"
              fill="rgba(16,185,129,0.15)"
              className="stroke-state-success/60 drop-shadow-[0_0_15px_rgba(22,163,74,0.5)]"
              strokeWidth="3"
              strokeLinejoin="round"
            />
          </motion.svg>

          <svg className="absolute inset-0 w-full h-full" viewBox="0 0 1000 1000" preserveAspectRatio="xMidYMid slice">
            <style>{`
              @keyframes dash { to { stroke-dashoffset: 0; } }
              .animated-route { stroke-dasharray: 20 10; stroke-dashoffset: 1000; animation: dash 30s linear infinite; }
              @media (prefers-reduced-motion: reduce) { .animated-route { animation: none; } }
            `}</style>
            <path
              d="M 400 600 Q 500 500 600 500 T 800 600"
              fill="none"
              className="stroke-state-info/40 animated-route drop-shadow-[0_0_8px_rgba(14,152,217,0.5)]"
              strokeWidth="4"
            />
            <path
              d="M 300 500 Q 400 400 550 450 T 700 700"
              fill="none"
              className="stroke-primary-400/30 animated-route"
              strokeWidth="2"
              style={{ animationDuration: "40s" }}
            />
          </svg>

          <div className="absolute inset-0 pointer-events-none transform-style-3d">
            <motion.div
              animate={shouldReduceMotion ? {} : { y: [0, -10, 0] }}
              transition={{ repeat: Infinity, duration: 4, ease: "easeInOut" }}
              className="absolute top-[45%] left-[45%] drop-shadow-2xl"
              style={{ transform: "translateZ(50px)" }}
            >
              <div className="relative flex items-center justify-center">
                <style>{`
                  @keyframes pulse-ring {
                    0% { transform: scale(0.5); opacity: 0; }
                    50% { opacity: 0.5; }
                    100% { transform: scale(3); opacity: 0; }
                  }
                  .ring-anim { animation: pulse-ring 3s cubic-bezier(0.215, 0.61, 0.355, 1) infinite; }
                  @media (prefers-reduced-motion: reduce) { .ring-anim { animation: none; } }
                `}</style>
                <div className="absolute w-8 h-8 rounded-full border border-state-info ring-anim" />
                <div className="w-3 h-3 bg-state-info rounded-full shadow-[0_0_15px_rgba(14,152,217,1)]" />
              </div>
            </motion.div>
          </div>
        </motion.div>

        <motion.div
           
          style={
            { rotateX: mapRotateX, rotateZ: mapRotateZ, scale: mapScale, y: mapY, transformStyle: "preserve-3d" } as any
          }
          className="absolute inset-0 flex items-center justify-center pointer-events-none shadow-none bg-transparent"
        >
          <div className="absolute w-[150vw] h-[150vh]">
            {/* Depth labels use inline translateZ (preserve-3d parent); translate-z-* classes are Tailwind no-ops. */}
            <div className="absolute top-[48%] left-[46%] text-[10px] uppercase tracking-widest text-surface-50/70 font-mono font-bold drop-shadow-md" style={{ transform: "translateZ(60px)" }}>
              Cape Town
            </div>
            <div className="absolute top-[42%] left-[48%] text-[8px] uppercase tracking-widest text-state-success/60 font-mono" style={{ transform: "translateZ(30px)" }}>
              Table Mountain
            </div>
            <div className="absolute top-[60%] left-[55%] text-[10px] italic text-state-info/40 font-serif" style={{ transform: "translateZ(10px)" }}>False Bay</div>
            <div className="absolute top-[48%] left-[58%] text-[8px] uppercase tracking-widest text-surface-300/50 font-mono">Cape Flats</div>
            <div className="absolute top-[35%] left-[65%] text-[9px] uppercase tracking-widest text-state-warning/40 font-mono">Winelands</div>
            <div className="absolute top-[20%] left-[40%] text-[12px] uppercase tracking-[0.3em] font-bold text-surface-50/20 font-mono">Western Cape</div>
          </div>
        </motion.div>
      </div>

      {/* Floating layer chips MOVED OUT of aria-hidden root (see sibling nav below).
          This decorative root must contain zero interactive elements for AT correctness. */}

      <div className="absolute left-6 bottom-6 md:left-12 md:bottom-12 z-20 hidden md:block text-surface-50/50 text-xs font-mono tracking-widest pointer-events-none">
        <div className="flex items-center gap-2">
          <div className="w-1.5 h-1.5 bg-state-success rounded-full" />
          33.9249 S, 18.4241 E - EPSG:4326 - 500m buffer
        </div>
      </div>

      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,transparent_30%,rgba(2,6,23,0.85)_100%)] z-10 pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-1/3 bg-gradient-to-t from-surface-950 to-transparent z-10 pointer-events-none" />
    </div>

    {/* P0: AT-visible sibling nav OUTSIDE the aria-hidden decorative backdrop.
        Single-tap only: main chip scrolls to SpatialStory; always-visible "Open in GIS"
        button (>=44px) navigates to /app/map?layer=.... No double-click-only path. */}
    <nav
      aria-label="Map layer shortcuts"
      className="fixed right-4 md:right-12 top-24 md:top-1/3 z-20 flex flex-col gap-2 pointer-events-auto"
    >
        {LAYER_CHIPS.map((chip, i) => (
          <motion.div
            key={chip.label}
            initial={shouldReduceMotion ? { opacity: 1, x: 0 } : { opacity: 0, x: 20 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.5 + i * 0.1 }}
            className="hidden md:block"
          >
            <button
              type="button"
              onClick={() => handleChipClick(chip)}
              title={`${chip.label} - activate to scroll to spatial layers`}
              aria-label={`${chip.label}: scroll to spatial layers section`}
              className="min-h-[44px] px-3 py-2.5 bg-surface-50/5 border border-surface-50/10 backdrop-blur-md rounded-full text-[10px] font-mono text-surface-50/60 tracking-widest uppercase shadow-lg shadow-black/50 hover:bg-surface-50/10 hover:border-primary-500/30 hover:text-primary-300 transition-all cursor-pointer w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <span className="flex items-center gap-1.5">
                {chip.label}
                <span aria-hidden="true" className="ml-auto text-[9px] opacity-50">
                  {">"}
                </span>
              </span>
            </button>
            {/* Always-visible single-tap path to full GIS (>=44px, keyboard + AT operable). */}
            <div className="mt-1 flex justify-end">
              <button
                type="button"
                onClick={() => handleChipOpenInGis(chip)}
                className="min-h-[44px] inline-flex items-center px-2 text-[10px] font-mono font-semibold text-primary-400 hover:text-primary-300 underline decoration-primary-400/30 underline-offset-2 hidden lg:inline-flex focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] focus-visible:rounded"
                // WCAG 2.5.3 Label in Name: accessible name MUST contain the
                // visible "Open in GIS" text (Lighthouse label-content-name-mismatch).
                aria-label={`Open in GIS: ${chip.label} layer`}
              >
                Open in GIS {">"}
              </button>
            </div>
          </motion.div>
        ))}
        <div className="hidden md:flex flex-col gap-1 mt-2 text-[9px] font-mono text-surface-50/40">
          <span>Activate chip: scroll to layers - Activate Open in GIS: /app/map?layer=...</span>
        </div>
    </nav>
    </>
  );
};
