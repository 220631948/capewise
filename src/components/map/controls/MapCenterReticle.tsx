/**
 * ============================================================
 * FILE: src/components/map/controls/MapCenterReticle.tsx
 * PURPOSE:
 *   Non-interactive high-contrast center reticle overlay rendered on the
 *   map viewport whenever DrawControl enters a drawing or vertex-editing
 *   mode, displaying live WGS84 coordinates at the map center.
 *
 * RESPONSIBILITIES:
 *   - Render a pointer-events-none, aria-hidden center crosshair
 *   - Display live WGS84 coordinates (lat, lng) with tabular-nums readability
 *   - Use CapeWise semantic design tokens exclusively (no raw hex values)
 *
 * ARCHITECTURE ROLE:
 *   Visual steering target paired with MapDrawAssistBar and MapCameraPad
 *   for keyboard-only and single-pointer vertex placement.
 *
 * KEY ELEMENTS:
 *   - MapCenterReticle component
 *   - MapCenterReticleProps interface
 *
 * DEPENDENCIES:
 *   - react
 *   - @/lib/utils (cn)
 *   - @/components/map/drawReticleAdapter (LngLatTuple, formatWgs84Readout)
 *
 * DATA FLOW:
 *   Input: active boolean, center [lng, lat], optional modeLabel
 *   Output: non-interactive viewport-centered reticle overlay
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Initial creation for WCAG 2.2 SC 2.1.1 / SC 2.5.7 map drawing accessibility.
 *
 * AI AGENT NOTES:
 *   - Must remain pointer-events-none and aria-hidden="true" so it never
 *     intercepts mouse clicks, touch taps, or screen-reader navigation.
 *   - Never use raw hex colors, white/black/slate/zinc, or surface-950.
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';
import {
  formatWgs84Readout,
  isDrawShortcutBlocked,
  type LngLatTuple,
} from '@/components/map/drawReticleAdapter';

export interface MapCenterReticleProps {
  /** Whether the reticle should be rendered */
  active: boolean;
  /** Live WGS84 [lng, lat] center of the map viewport */
  center: LngLatTuple;
  /** Optional short label describing the current draw/edit mode */
  modeLabel?: string;
  className?: string;
}

export const MapCenterReticle: React.FC<MapCenterReticleProps> = ({
  active,
  center,
  modeLabel,
  className,
}) => {
  const [isSuppressed, setIsSuppressed] = useState(false);

  useEffect(() => {
    if (!active || typeof document === 'undefined') {
      setIsSuppressed(false);
      return;
    }

    const syncSuppressed = () => {
      setIsSuppressed(isDrawShortcutBlocked(document.activeElement, document));
    };

    syncSuppressed();
    document.addEventListener('focusin', syncSuppressed, true);
    document.addEventListener('focusout', syncSuppressed, true);

    let observer: MutationObserver | null = null;
    if (typeof MutationObserver !== 'undefined' && document.body) {
      observer = new MutationObserver(syncSuppressed);
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['open', 'aria-modal', 'role'],
      });
    }

    return () => {
      document.removeEventListener('focusin', syncSuppressed, true);
      document.removeEventListener('focusout', syncSuppressed, true);
      observer?.disconnect();
    };
  }, [active]);

  if (!active || isSuppressed) return null;

  return (
    <div
      data-testid="map-center-reticle"
      aria-hidden="true"
      className={cn(
        'pointer-events-none absolute inset-0 flex items-center justify-center z-[var(--z-tool-strip,30)]',
        className,
      )}
    >
      <div className="relative flex items-center justify-center">
        {/* Outer high-contrast target ring */}
        <div className="relative h-10 w-10 rounded-full border-2 border-primary-500 bg-elevated/20 shadow-md ring-2 ring-elevated/90">
          {/* Top crosshair tick */}
          <span className="absolute left-1/2 -top-2.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-primary-600 dark:bg-primary-400 shadow-xs" />
          {/* Bottom crosshair tick */}
          <span className="absolute left-1/2 -bottom-2.5 h-3 w-0.5 -translate-x-1/2 rounded-full bg-primary-600 dark:bg-primary-400 shadow-xs" />
          {/* Left crosshair tick */}
          <span className="absolute top-1/2 -left-2.5 h-0.5 w-3 -translate-y-1/2 rounded-full bg-primary-600 dark:bg-primary-400 shadow-xs" />
          {/* Right crosshair tick */}
          <span className="absolute top-1/2 -right-2.5 h-0.5 w-3 -translate-y-1/2 rounded-full bg-primary-600 dark:bg-primary-400 shadow-xs" />
          {/* Center focal dot */}
          <span className="absolute left-1/2 top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-primary-600 dark:bg-primary-400 ring-2 ring-elevated" />
        </div>

        {/* Live WGS84 Coordinate Readout Pill */}
        <div
          data-testid="map-center-reticle-coords"
          className="absolute top-full mt-3 whitespace-nowrap rounded-lg border border-border-default bg-elevated/95 px-2.5 py-1 shadow-lg backdrop-blur-md"
        >
          <div className="flex items-center gap-1.5 font-mono text-[11px] font-semibold tabular-nums text-fg-primary">
            {modeLabel && (
              <span className="text-[10px] font-sans font-bold uppercase tracking-wider text-primary-600 dark:text-primary-400">
                {modeLabel}
              </span>
            )}
            <span>{formatWgs84Readout(center)}</span>
            <span className="text-[10px] font-normal text-fg-secondary">WGS84</span>
          </div>
        </div>
      </div>
    </div>
  );
};
