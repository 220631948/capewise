/**
 * ============================================================
 * FILE: src/components/landing/cinematic/InteractionHUD.tsx
 * PURPOSE:
 *   Floating spatial telemetry and exploration control HUD for the
 *   CapeWise Cinematic Geospatial Product Film.
 *
 * RESPONSIBILITIES:
 *   - Render active cinematic act and keyframe label
 *   - Display live interpolated EPSG:4326 coordinates and altitude/pitch
 *   - Provide "Explore Map / Take Flight" button to unlock free camera travel
 *   - Provide high-visibility "Resume Film" return button when in free exploration
 *
 * ARCHITECTURE ROLE:
 *   Overlaid on top of CinematicMapCanvas, coordinated by ScrollDirector.
 *
 * INVARIANTS:
 *   - Interactive buttons meet WCAG 2.5.8 >=44px touch targets
 *   - Design system tokens only (surface-*, primary-*, state-*)
 *   - Coordinate displays labeled as camera target, not fabricated measurement
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Hidden "Take Flight" button on mobile viewports (<640px) via hidden sm:inline-flex
 *     to prevent layout collision with hero inspect-point buttons on small touch screens.
 *   - 2026-12-21: Hidden passive orbit telemetry bar on mobile (<640px) via hidden sm:flex so it
 *     does not slice across hero stat pills, while preserving the Resume Film pill during exploration.
 * ============================================================
 */

import React from 'react';
import { motion, AnimatePresence } from 'motion/react';
import { Compass, Globe, RotateCcw } from 'lucide-react';
import { ViewportHudSlot } from '@/components/ui/ViewportHudShell';
import type { CinematicCameraPose, InteractionMode } from './cinematicTypes';

export interface InteractionHUDProps {
  currentPose: CinematicCameraPose;
  activeActLabel: string;
  progress: number;
  mode: InteractionMode;
  onTakeFlight: () => void;
  onResumeFilm: () => void;
  /** Hide the standard telemetry bar (e.g. when commercial sections are in view) while keeping Resume Film visible during exploration. */
  hideStandardHud?: boolean;
  hudRef?: React.RefObject<HTMLDivElement | null>;
  className?: string;
}

export const InteractionHUD: React.FC<InteractionHUDProps> = ({
  currentPose,
  activeActLabel,
  progress,
  mode,
  onTakeFlight,
  onResumeFilm,
  hideStandardHud = false,
  hudRef,
  className = '',
}) => {
  const isExploring = mode === 'USER_EXPLORING';
  const showStandardHud = !isExploring && !hideStandardHud;

  return (
    <ViewportHudSlot
      zone="bottom-center"
      dataOverlayId="landing-interaction-hud"
      className={className}
    >
      <AnimatePresence>
        {isExploring ? (
          /* ── Free Flight Active: Prominent 'Resume Film' pill ────────── */
          <motion.div
            ref={hudRef}
            key="resume-pill"
            initial={{ opacity: 0, y: 12, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 12, scale: 0.96 }}
            transition={{ duration: 0.2, ease: [0.23, 1, 0.32, 1] }}
            className="pointer-events-auto flex items-center gap-3 rounded-full border border-primary-500/50 bg-surface-950/90 px-5 py-2 shadow-2xl backdrop-blur-xl"
          >
            <div className="flex items-center gap-2">
              <span className="relative flex h-2.5 w-2.5">
                <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-accent-cyan-400 opacity-75" />
                <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-accent-cyan-500" />
              </span>
              <span className="text-xs font-semibold uppercase tracking-wider text-primary-200">
                Free Exploration Active
              </span>
            </div>

            <div className="h-4 w-px bg-surface-700" />

            <button
              type="button"
              onClick={onResumeFilm}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-full bg-primary-600 px-4 py-1.5 text-xs font-bold uppercase tracking-wider text-white shadow-lg transition-[background-color,transform] duration-150 ease-[cubic-bezier(0.23,1,0.32,1)] active:scale-[0.97] hover:bg-primary-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Resume Film
            </button>
          </motion.div>
        ) : showStandardHud ? (
          /* ── Standard Cinematic HUD Bar ────────────────────────────── */
          <motion.div
            ref={hudRef}
            key="cinematic-hud"
            initial={{ opacity: 0, y: 15 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 15 }}
            transition={{ duration: 0.4 }}
            className="pointer-events-auto hidden sm:flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-surface-50/15 bg-surface-950/85 px-3.5 py-2 shadow-2xl backdrop-blur-lg sm:gap-6 sm:rounded-full sm:px-4 sm:py-2.5"
          >
            {/* Act & Scene indicator */}
            <div className="flex items-center gap-2.5">
              <Compass className="h-4 w-4 text-primary-400" aria-hidden="true" />
              <div>
                <span className="text-[10px] font-bold uppercase tracking-wider text-surface-400">
                  {activeActLabel || 'Cape Town Film'}
                </span>
                <div className="flex items-center gap-2 text-xs font-mono text-surface-200">
                  <span title="WGS84 Geographic Coordinate System">EPSG:4326</span>
                  <span>·</span>
                  <span>
                    {currentPose.lng.toFixed(4)}° E, {Math.abs(currentPose.lat).toFixed(4)}° S
                  </span>
                  <span>·</span>
                  <span>Z{currentPose.zoom.toFixed(1)}</span>
                </div>
              </div>
            </div>

            {/* Timeline Progress Bar */}
            <div className="hidden h-1.5 w-28 overflow-hidden rounded-full bg-surface-800 md:block">
              <div
                className="h-full bg-linear-to-r from-primary-500 to-accent-cyan-400 transition-all duration-150"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>

            {/* Free Flight Action Button */}
            <button
              type="button"
              onClick={onTakeFlight}
              className="hidden sm:inline-flex min-h-[44px] items-center gap-2 rounded-full border border-primary-500/35 bg-primary-500/10 px-3.5 py-1.5 text-xs font-semibold uppercase tracking-wider text-primary-200 backdrop-blur-sm transition-all hover:bg-primary-500/20 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              <Globe className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Take Flight</span>
            </button>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </ViewportHudSlot>
  );
};
