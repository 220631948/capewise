/**
 * ============================================================
 * FILE: src/components/landing/cinematic/A11yManager.tsx
 * PURPOSE:
 *   Accessibility, screen reader, and reduced-motion manager for the
 *   CapeWise Cinematic Geospatial Transformation.
 *
 * RESPONSIBILITIES:
 *   - Monitor system prefers-reduced-motion media query
 *   - Provide user-facing motion pause/resume toggle for vestibular comfort
 *   - Announce cinematic chapter transitions via aria-live="polite" region
 *   - Provide skip-link anchors to jump directly to conversion sections
 *
 * ARCHITECTURE ROLE:
 *   Accessibility controller embedded within Landing.tsx.
 *
 * INVARIANTS:
 *   - WCAG 2.2 AA compliant: minimum 44px touch targets
 *   - High-contrast visible focus rings
 *   - Zero layout shift on state toggles
 *
 * CHANGE NOTES:
 *   - 2026-10-28: Separated skip link positioning from top-right motion toggle (WCAG 2.4.1)
 *     to prevent bounding-box collision detection.
 *   - 2026-12-21: Offset motion toggle below sticky header and mobile navigation row on <md viewports
 *     so it never overlaps the mobile CATALOG link.
 *   - 2026-12-26: Synced document.documentElement.dataset.reduceMotion with the reduced-motion state
 *     so toggling camera motion also suppresses CSS transitions and animations via src/index.css.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { useReducedMotion } from 'motion/react';
import { Eye, EyeOff, FastForward } from 'lucide-react';
import { ViewportHudShell, ViewportHudSlot } from '@/components/ui/ViewportHudShell';

export interface A11yManagerProps {
  activeActLabel?: string;
  onToggleMotion?: (reduced: boolean) => void;
  className?: string;
}

export const A11yManager: React.FC<A11yManagerProps> = ({
  activeActLabel = '',
  onToggleMotion,
  className = '',
}) => {
  const systemReducedMotion = useReducedMotion();
  const [manualOverride, setManualOverride] = useState<boolean | null>(null);

  const isMotionReduced = manualOverride !== null ? manualOverride : Boolean(systemReducedMotion);

  useEffect(() => {
    if (typeof document === 'undefined') return;
    if (isMotionReduced) {
      document.documentElement.dataset.reduceMotion = 'true';
    } else {
      delete document.documentElement.dataset.reduceMotion;
    }
    return () => {
      delete document.documentElement.dataset.reduceMotion;
    };
  }, [isMotionReduced]);

  const toggleMotion = () => {
    const next = !isMotionReduced;
    setManualOverride(next);
    onToggleMotion?.(next);
  };

  return (
    <>
      {/* ── Screen Reader Announcement Region ─────────────────────── */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {activeActLabel ? `Current section: ${activeActLabel}` : ''}
      </div>

      {/* ── Accessible Skip Links (WCAG 2.4.1 Bypass Blocks) ────────── */}
      <a
        href="#commercial-sections"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-primary-500 bg-surface-950 px-4 py-2 text-xs font-bold uppercase tracking-wider text-white shadow-2xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <FastForward className="h-3.5 w-3.5 text-primary-400" aria-hidden="true" />
        Skip to Features & Pricing
      </a>

      {/* ── Motion Control Toggle ─────────────────────────────────── */}
      <ViewportHudShell positioning="fixed" className="z-30">
        <ViewportHudSlot
          zone="top-right"
          dataOverlayId="landing-motion-toggle"
          className={`top-[calc(var(--hud-top-inset)+0.75rem)] flex-row items-center gap-2 ${className}`}
        >
          <button
            type="button"
            onClick={toggleMotion}
            aria-pressed={isMotionReduced}
            aria-label={isMotionReduced ? 'Enable 3D camera travel' : 'Reduce camera motion'}
            className="pointer-events-auto inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-surface-50/15 bg-surface-950/80 p-2.5 text-surface-200 shadow-xl backdrop-blur-md transition-colors hover:border-primary-500/50 hover:bg-surface-900 hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] cursor-pointer"
            title={isMotionReduced ? 'Enable 3D motion' : 'Reduce motion'}
          >
            {isMotionReduced ? (
              <EyeOff className="h-4 w-4 text-state-warning" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4 text-primary-300" aria-hidden="true" />
            )}
          </button>
        </ViewportHudSlot>
      </ViewportHudShell>
    </>
  );
};
