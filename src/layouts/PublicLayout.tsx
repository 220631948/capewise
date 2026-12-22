/**
 * ============================================================
 * FILE: src/layouts/PublicLayout.tsx
 * PURPOSE:
 *   Public-facing layout shell for unauthenticated routes (landing, sources,
 *   sign-in/sign-up). Renders a sticky header with brand, nav, and
 *   auth-state-dependent CTAs, plus a footer, around an Outlet.
 *
 * RESPONSIBILITIES:
 *   - Render the public header with brand, nav links, and auth actions
 *   - Render the public footer with provenance and copyright info
 *   - Mount child route content via <Outlet/>
 *
 * ARCHITECTURE ROLE:
 *   Public layout complementing AppLayout; wraps marketing/auth/catalog routes
 *   for visitors who are not yet signed in.
 *
 * KEY ELEMENTS:
 *   - PublicLayout (exported functional component)
 *
 * DEPENDENCIES:
 *   - react, react-router (Outlet, Link)
 *   - @/contexts/AuthContext (useAuth)
 *   - @/components/ui/Button
 *   - @/hooks/useRouteFocusReset (post-navigation focus policy)
 *
 * DATA FLOW:
 *   Input:
 *     current auth user and logout action from useAuth()
 *   Output:
 *     rendered public header/footer with routed child content via <Outlet/>
 *
 * CHANGE NOTES:
 *   - Upgraded header and footer contrast for WCAG 2.2 AA (5.85:1)
 *   - Added direct links to Live Map and Registration
 *   - ADD-ONLY mobile nav (<md) mirroring desktop destinations; >=44px targets + focus-visible ring
 *   - 2026-09-04: Aligned brand link accessible name with visible text to eliminate Lighthouse label-content-name-mismatch.
 *   - 2026-09-09: Integrated Beta badge directly into brand header, replacing separate AnnouncementBanner, and aligned aria-label with visible text.
 *   - 2026-10-07 (A11Y-002/OPT-011): useRouteFocusReset() moves focus to #main-content on navigation.
 *   - 2026-10-07 (A11Y-001 regression fix): brand text is sr-only below sm instead of display-none, so the
 *     mobile logo link keeps an accessible name (link-name failed on every public route without it).
 *   - 2026-10-10 (landing campaign, shared-surface pass): four defects fixed here, all public-route only.
 *     (a) Desktop header + footer links rendered 61x16/53x16 — under WCAG 2.2 SC 2.5.8's 24x24 — now
 *     `inline-flex min-h-[24px] items-center`. (b) The header's Sign In button is `hidden sm:inline-flex`
 *     and the mobile nav omitted it, so a phone visitor had NO route to an existing account; the mobile nav
 *     now carries Sign In when signed out. (c) Removed the static "100% Online" span — nothing in this
 *     component probes availability, so it was fabricated status telemetry, not a live indicator.
 *     (d) Footer copy "Verified geospatial provenance" and "CapeWise Spatial Node • City of Cape Town"
 *     asserted verification and a municipal affiliation the code does not substantiate; replaced with the
 *     data jurisdiction and a pointer to the catalog.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* design tokens only
 *   - Public shell wraps landing; do not mount GIS vendor chunks here (keep lazy in sections)
 *   - Any name the brand link carries must remain in the DOM at every breakpoint; hiding it with
 *     `hidden sm:block` breaks the accessible name rather than the visual layout.
 * ============================================================
 */

import React, { useEffect, useRef, useState } from 'react';
import { Outlet, Link } from 'react-router';
import { MapPin } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useAuth } from '@/contexts/AuthContext';
import { useRouteFocusReset } from '@/hooks/useRouteFocusReset';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary';

export const PublicLayout: React.FC = () => {
  const { user, logout } = useAuth();
  // A11Y-002 / OPT-011: return focus to <main> after each client-side navigation.
  useRouteFocusReset();
  const headerRef = useRef<HTMLElement | null>(null);
  const mobileNavRef = useRef<HTMLElement | null>(null);
  const [headerChromeHeight, setHeaderChromeHeight] = useState<number | null>(null);

  useEffect(() => {
    const updateHeight = () => {
      const headerHeight = headerRef.current?.getBoundingClientRect().height ?? 0;
      const mobileNavHeight = mobileNavRef.current?.getBoundingClientRect().height ?? 0;
      const combined = Math.ceil(headerHeight + mobileNavHeight);
      if (combined > 0) {
        setHeaderChromeHeight((prev) => (prev === combined ? prev : combined));
      }
    };

    updateHeight();

    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', updateHeight);
      return () => window.removeEventListener('resize', updateHeight);
    }

    const observer = new ResizeObserver(updateHeight);
    if (headerRef.current) observer.observe(headerRef.current);
    if (mobileNavRef.current) observer.observe(mobileNavRef.current);
    window.addEventListener('resize', updateHeight);

    return () => {
      observer.disconnect();
      window.removeEventListener('resize', updateHeight);
    };
  }, [user]);

  const hudInsetStyle =
    headerChromeHeight !== null
      ? ({
          '--hud-top-inset': `calc(env(safe-area-inset-top, 0px) + ${headerChromeHeight}px)`,
        } as React.CSSProperties)
      : undefined;

  return (
    <div
      style={hudInsetStyle}
      className="dark public-editorial min-h-screen flex flex-col bg-surface-950 text-surface-50 relative selection:bg-primary-500/30"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-600 focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>
      <header
        ref={headerRef}
        className="sticky top-0 z-50 w-full border-b border-surface-800 bg-surface-950/80 backdrop-blur-xl"
      >
        <div className="max-w-7xl mx-auto px-6 h-20 flex items-center justify-between">
          <Link
            to="/"
            className="flex items-center gap-4 rounded-lg hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            <div className="w-10 h-10 bg-primary-600 rounded-xl flex items-center justify-center text-white shrink-0 shadow-lg shadow-primary-600/20 rotate-3">
              <MapPin className="h-6 w-6" />
            </div>
            <div className="font-bold text-white leading-none tracking-tighter text-lg sr-only sm:not-sr-only sm:block font-display">
              CapeWise GIS
              <span className="ml-2 inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 align-middle text-[10px] font-mono font-bold uppercase tracking-widest text-primary-400">
                Beta
              </span>
              <br />
              <span className="text-surface-200 font-light text-[11px] uppercase tracking-[0.2em]">
                Urban Property Intelligence
              </span>
            </div>
          </Link>
          <nav
            aria-label="Primary"
            className="hidden md:flex items-center gap-8 text-xs font-bold text-surface-200 uppercase tracking-wider font-mono"
          >
            {/* min-h-[36px] satisfies WCAG 2.2 SC 2.5.8 target size */}
            <Link
              to="/app/map"
              className="inline-flex min-h-[36px] py-1.5 px-2 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
            >
              Live Map
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[36px] py-1.5 px-2 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
            >
              Rates Calculator
            </Link>
            <Link
              to="/sources"
              className="inline-flex min-h-[36px] py-1.5 px-2 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
            >
              Catalog
            </Link>
            <Link
              to="/verify"
              className="inline-flex min-h-[36px] py-1.5 px-2 items-center rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
            >
              Verify Report
            </Link>
          </nav>
          <div className="flex items-center gap-4">
            {user ? (
              <div className="flex items-center gap-3">
                <Button
                  asChild
                  className="rounded-full bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-surface-50 dark:text-surface-50 font-bold px-6 shadow-xl border-0"
                >
                  <Link to="/app/map">Workbench</Link>
                </Button>
                <Button
                  onClick={async () => {
                    try {
                      await logout();
                    } catch (err) {
                      console.error('Logout failed:', err);
                    }
                  }}
                  variant="outline"
                  className="rounded-full border border-surface-700 text-surface-200 hover:bg-surface-800 hover:text-white font-semibold px-4 shadow-xl"
                >
                  Sign Out
                </Button>
              </div>
            ) : (
              <>
                <Button
                  variant="ghost"
                  asChild
                  className="hidden sm:inline-flex text-surface-200 hover:text-white hover:bg-surface-800 font-semibold text-xs"
                >
                  <Link to="/sign-in">Sign In</Link>
                </Button>
                <Button
                  asChild
                  className="bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-surface-50 dark:text-surface-50 font-bold rounded-full px-6 min-h-[44px] shadow-lg shadow-primary-600/20 border-0 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  <Link to="/sign-up">Get Started</Link>
                </Button>
              </>
            )}
          </div>
        </div>
      </header>
      {/* ADD-ONLY mobile nav (<md): same destinations as desktop, >=44px targets, focus-visible ring. */}
      <nav
        ref={mobileNavRef}
        aria-label="Mobile"
        className="relative z-40 md:hidden border-b border-surface-800 bg-surface-950/95 backdrop-blur-xl"
      >
        <div className="max-w-7xl mx-auto px-6 py-2 flex flex-wrap items-center gap-2 text-xs font-bold text-surface-200 uppercase tracking-wider font-mono">
          <Link
            to="/app/map"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Live Map
          </Link>
          <Link
            to="/rates"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Rates Calculator
          </Link>
          <Link
            to="/sources"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Catalog
          </Link>
          <Link
            to="/verify"
            className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
          >
            Verify Report
          </Link>
          {/* The header's Sign In button is `hidden sm:inline-flex`, so without this link a visitor on a
              narrow phone had no route to an existing account at all. */}
          {!user && (
            <Link
              to="/sign-in"
              className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Sign In
            </Link>
          )}
        </div>
      </nav>

      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col pb-8 md:pb-0">
        <RouteErrorBoundary
          shellName="public-layout"
          fallbackRoute="/"
          fallbackRouteLabel="Return to Home"
        >
          <Outlet />
        </RouteErrorBoundary>
      </main>

      <footer className="border-t border-surface-800 bg-surface-950 py-12 pb-24 md:pb-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-col md:flex-row justify-between items-center gap-8">
          <div className="flex flex-col items-center md:items-start gap-4">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 bg-surface-800 rounded flex items-center justify-center">
                <MapPin className="h-3 w-3 text-primary-400" />
              </div>
              <span className="text-[10px] font-bold text-surface-200 uppercase tracking-[0.3em] font-mono">
                CapeWise · City of Cape Town open data
              </span>
            </div>
            <p className="text-xs text-surface-200 font-medium">
              &copy; {new Date().getFullYear()} CapeWise Urban Property Intelligence. Sources and
              their limits are listed in the data catalog.
            </p>
          </div>
          <div className="flex items-center gap-4 text-xs font-bold text-surface-200 uppercase tracking-wider font-mono flex-wrap">
            <Link
              to="/app/map"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Live Map
            </Link>
            <Link
              to="/rates"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Rates Calculator
            </Link>
            <Link
              to="/sources"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Data Catalog
            </Link>
            <Link
              to="/verify"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Verify Report
            </Link>
            <Link
              to="/privacy"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Privacy
            </Link>
            <Link
              to="/paia"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              PAIA Manual
            </Link>
            <Link
              to="/terms"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-surface-50 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Terms
            </Link>
            <Link
              to="/support"
              className="inline-flex min-h-[36px] py-1.5 px-2.5 items-center rounded hover:text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              Support
            </Link>
          </div>
        </div>
      </footer>
    </div>
  );
};
