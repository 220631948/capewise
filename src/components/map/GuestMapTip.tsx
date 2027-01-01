'use client';

/**
 * ============================================================
 * FILE: src/components/map/GuestMapTip.tsx
 * PURPOSE:
 *   Compact, dismissible onboarding tip card rendered on /app/map for
 *   unauthenticated visitors. Explains how to click a parcel, use
 *   Omni-Search, or create an account to save projects and watchlists.
 *
 * RESPONSIBILITIES:
 *   - Render only when auth state is ready, user is null, and the tip has
 *     not been dismissed in localStorage
 *   - Persist dismissal under 'capewise_guest_map_tip_dismissed' with
 *     try/catch guards for private browsing / SSR
 *   - Link Create account to /sign-up with state={{ from: location }}
 *
 * ARCHITECTURE ROLE:
 *   Lightweight guest onboarding overlay mounted inside MapPage's root
 *   container. Uses only sanctioned surface-*, primary-*, and focus-ring
 *   tokens for WCAG AA compliance in both themes.
 *
 * KEY ELEMENTS:
 *   - GUEST_MAP_TIP_STORAGE_KEY
 *   - readGuestMapTipDismissed / persistGuestMapTipDismissed
 *   - GuestMapTip (exported functional component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Link, useLocation), lucide-react (Compass, X)
 *   - @/contexts/AuthContext (useAuth)
 *
 * DATA FLOW:
 *   Input:
 *     useAuth() (user, isAuthReady), useLocation(), localStorage flag
 *   Output:
 *     Dismissible onboarding card JSX or null; localStorage write on dismiss
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Yield while a primary GIS tool (Measure, Buffer, Corridor, Draw)
 *     is active so right-docked tool panels remain completely unobstructed on
 *     compact 1024x768 viewports.
 *   - 2026-12-28: Flow inside shared bottom-left HUD stack with MapLegend and
 *     yield while a control-stack flyout (basemap / 3D viewpoints) is open.
 *   - 2026-12-21: Created for guest map onboarding flow.
 *
 * AI AGENT NOTES:
 *   - Always guard localStorage reads/writes in try/catch for private mode
 *   - Wait for isAuthReady so authenticated users never see a guest flash
 * ============================================================
 */

import React, { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Compass, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { useTheme } from '@/contexts/ThemeContext';
import { useOverlayRegistry } from '@/store/overlayRegistryStore';
import { cn } from '@/lib/utils';

export const GUEST_MAP_TIP_STORAGE_KEY = 'capewise_guest_map_tip_dismissed';

export function readGuestMapTipDismissed(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return window.localStorage.getItem(GUEST_MAP_TIP_STORAGE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function persistGuestMapTipDismissed(): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(GUEST_MAP_TIP_STORAGE_KEY, 'true');
  } catch {
    // Storage unavailable (private mode / quota); dismissal remains session-only.
  }
}

export interface GuestMapTipProps {
  className?: string;
}

export const GuestMapTip: React.FC<GuestMapTipProps> = ({ className }) => {
  const { user, isAuthReady } = useAuth();
  const { isMapFullscreen } = useTheme();
  const location = useLocation();
  const [dismissed, setDismissed] = useState<boolean>(readGuestMapTipDismissed);
  const isMobileSheetOpen = useOverlayRegistry((s) => s.isMobileSheetOpen);
  const activeMajorOverlay = useOverlayRegistry((s) => s.activeMajorOverlay);
  const activeControlFlyout = useOverlayRegistry((s) => s.activeControlFlyout);
  const activePrimaryTool = useOverlayRegistry((s) => s.activePrimaryTool);
  const isModalLocked = useOverlayRegistry((s) => s.isModalLocked);
  const setGuestMapTipVisible = useOverlayRegistry((s) => s.setGuestMapTipVisible);

  const isVisible =
    isAuthReady &&
    !user &&
    !dismissed &&
    !isMobileSheetOpen &&
    activeMajorOverlay === 'none' &&
    activeControlFlyout === 'none' &&
    activePrimaryTool === 'none' &&
    !isModalLocked &&
    !isMapFullscreen;

  useEffect(() => {
    setGuestMapTipVisible(isVisible);
    return () => {
      setGuestMapTipVisible(false);
    };
  }, [isVisible, setGuestMapTipVisible]);

  if (!isVisible) {
    return null;
  }

  const handleDismiss = () => {
    setDismissed(true);
    persistGuestMapTipDismissed();
  };

  return (
    <aside
      role="region"
      aria-label="Guest map getting started tip"
      data-overlay-id="guest-map-tip"
      className={cn(
        'pointer-events-auto w-full sm:w-auto max-w-sm rounded-xl border border-surface-200 bg-surface-50/95 p-3.5 text-surface-900 shadow-lg backdrop-blur-md',
        className,
      )}
    >
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-600/10 text-primary-600 dark:text-primary-500">
          <Compass className="h-4 w-4" aria-hidden="true" />
        </div>
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex items-start justify-between gap-2">
            <h2 className="text-xs font-semibold tracking-tight text-surface-900">
              Explore Cape Town parcels
            </h2>
            <button
              type="button"
              onClick={handleDismiss}
              aria-label="Dismiss map tip"
              className="-mr-1.5 -mt-1.5 inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-surface-600 hover:bg-surface-100 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs leading-relaxed text-surface-600">
            Click any parcel for zoning and valuation details, use Omni-Search to jump to an erf or suburb, or create an account to save projects and watchlists.
          </p>
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            <Link
              to="/sign-up"
              state={{ from: location }}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-fill px-3.5 text-xs font-semibold text-fg-on-primary hover:bg-primary-fill-hover transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Create account
            </Link>
            <button
              type="button"
              onClick={handleDismiss}
              className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-200 bg-surface-50 px-3 text-xs font-semibold text-surface-700 hover:bg-surface-100 hover:text-surface-900 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Dismiss
            </button>
          </div>
        </div>
      </div>
    </aside>
  );
};
