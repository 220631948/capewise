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
 *   - 2026-12-31: Gated public explorer navigation in desktop dropdown, mobile
 *     drawer, and footer via getReadyPublicExplorerRoutes() + lightweight
 *     getPublicNavReadiness() helper so unreleased datasets are hidden.
 *   - 2026-12-31: Added /cad-preview navigation links across desktop nav, mobile drawer, and grouped footer Public Tools column using semantic tokens.
 *   - 2026-12-31: Wired buildAuthRouteUrl, state.from, and useAuthRedirect().captureReturnContext
 *     into desktop Sign In, Get Started, and mobile Sign In links on non-root/non-auth public
 *     routes, omitting returnTo on bare /, preserving existing location.search/location.state
 *     on auth routes, and clearing pending return context on sign-out.
 *   - 2026-12-30: Mounted PublicParcelProvider around the public shell and wired
 *     desktop/mobile/footer links to /app/map, /rates, /second-dwelling, and
 *     /str-screener via context-aware link builders so active parcel context
 *     persists across public tools.
 *   - 2026-12-30: Wired shared PUBLIC_EXPLORER_ROUTES and PUBLIC_TOOL_ROUTES from
 *     src/config/publicNavCatalog.ts into a desktop Explorers menu (Escape-to-close),
 *     grouped mobile drawer section, and grouped footer columns (covering /app/suburbs,
 *     /app/heritage, /second-dwelling, /str-screener, and municipal service explorers).
 *   - 2026-12-26: Added relative z-30 to PublicLayout footer so fixed z-20 landing HUD overlays never obscure focused footer links (WCAG 2.2 SC 2.4.11).
 *   - 2026-12-21: Restored visible compact CapeWise wordmark beside the icon on mobile (<sm) and replaced the two-row wrapped mobile nav strip with a single-row compact header and collapsible 44x44px mobile navigation menu.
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
 *   - 2026-12-21: Added relative z-40 to mobile nav bar so fixed landing canvas and vignette overlays cannot dim mobile navigation links.
 *
 * AI AGENT NOTES:
 *   - Uses surface-* and primary-* design tokens only
 *   - Public shell wraps landing; do not mount GIS vendor chunks here (keep lazy in sections)
 *   - Any name the brand link carries must remain in the DOM at every breakpoint; hiding it with
 *     `hidden sm:block` breaks the accessible name rather than the visual layout.
 * ============================================================
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, Link, useLocation } from 'react-router';
import { ChevronDown, MapPin, Menu, X } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { MotionToggle } from '@/components/MotionToggle';
import { useAuth } from '@/contexts/AuthContext';
import { useAuthRedirect } from '@/hooks/useAuthRedirect';
import { clearAuthReturnContext } from '@/utils/authReturnContext';
import { useRouteFocusReset } from '@/hooks/useRouteFocusReset';
import { useScrollPaddingOffset } from '@/hooks/useScrollPaddingOffset';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary';
import { PortalContainerProvider } from '@/contexts/PortalContainerContext';
import { PublicParcelProvider, usePublicParcel } from '@/contexts/PublicParcelContext';
import {
  getReadyPublicExplorerRoutes,
  PUBLIC_TOOL_ROUTES,
} from '@/config/publicNavCatalog';
import { getPublicNavReadiness } from '@/config/publicNavReadiness';
import { buildAuthRouteUrl, isExcludedReturnPath } from '@/utils/returnPath';

export interface PublicLayoutProps {
  /** Optional readiness override for municipal arrears/prepaid explorer visibility. */
  municipalArrearsReady?: boolean;
}

const PublicLayoutShell: React.FC<PublicLayoutProps> = ({
  municipalArrearsReady,
}) => {
  const { user, logout } = useAuth();
  const location = useLocation();
  const { captureReturnContext } = useAuthRedirect();
  const {
    buildMapLink,
    buildRatesLink,
    buildSecondDwellingLink,
    buildStrScreenerLink,
  } = usePublicParcel();
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [openMenu, setOpenMenu] = useState<'explorers' | 'tools' | null>(null);
  const readyExplorerRoutes = useMemo(
    () =>
      getReadyPublicExplorerRoutes(
        getPublicNavReadiness({ municipalArrearsReady }),
      ),
    [municipalArrearsReady],
  );
  // A11Y-002 / OPT-011: return focus to <main> after each client-side navigation.
  useRouteFocusReset();
  const headerRef = useRef<HTMLElement | null>(null);
  const desktopNavRef = useRef<HTMLElement | null>(null);
  const explorersTriggerRef = useRef<HTMLButtonElement | null>(null);
  const toolsTriggerRef = useRef<HTMLButtonElement | null>(null);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [headerChromeHeight, setHeaderChromeHeight] = useState<number | null>(null);
  const [portalContainer, setPortalContainer] = useState<HTMLDivElement | null>(null);

  useEffect(() => {
    setMobileNavOpen(false);
    setOpenMenu(null);
  }, [location.pathname]);

  useEffect(() => {
    if (!openMenu) return;

    const handlePointerDown = (event: MouseEvent) => {
      if (
        desktopNavRef.current &&
        !desktopNavRef.current.contains(event.target as Node)
      ) {
        setOpenMenu(null);
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        const closing = openMenu;
        setOpenMenu(null);
        if (closing === 'explorers') {
          explorersTriggerRef.current?.focus();
        } else if (closing === 'tools') {
          toolsTriggerRef.current?.focus();
        }
      }
    };

    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenu]);

  useEffect(() => {
    if (!mobileNavOpen) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        setMobileNavOpen(false);
        mobileMenuTriggerRef.current?.focus();
      }
    };

    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [mobileNavOpen]);

  const handleHeaderMeasure = useCallback((height: number) => {
    if (height > 0) {
      setHeaderChromeHeight((prev) => (prev === height ? prev : height));
    }
  }, []);

  useScrollPaddingOffset({
    top: {
      refs: headerRef,
      onMeasure: handleHeaderMeasure,
    },
    deps: [user, mobileNavOpen],
  });

  const isAuthRoute = isExcludedReturnPath(location.pathname);
  const isBareLandingRoute = location.pathname === '/';
  const shouldCapturePublicReturn = !isAuthRoute && !isBareLandingRoute;
  const signInLinkTo = isAuthRoute
    ? `/sign-in${location.search}`
    : isBareLandingRoute
      ? '/sign-in'
      : buildAuthRouteUrl('/sign-in', { returnTo: location });
  const signUpLinkTo = isAuthRoute
    ? `/sign-up${location.search}`
    : isBareLandingRoute
      ? '/sign-up'
      : buildAuthRouteUrl('/sign-up', { returnTo: location });
  const authLinkState = isAuthRoute
    ? location.state
    : isBareLandingRoute
      ? undefined
      : { from: location };

  const hudInsetStyle =
    headerChromeHeight !== null
      ? ({
          '--hud-top-inset': `calc(env(safe-area-inset-top, 0px) + ${headerChromeHeight}px)`,
        } as React.CSSProperties)
      : undefined;

  const liveMapHref = buildMapLink();
  const ratesHref = buildRatesLink();
  const secondDwellingHref = buildSecondDwellingLink();
  const strScreenerHref = buildStrScreenerLink();
  const resolveToolHref = (canonicalTarget: string): string => {
    switch (canonicalTarget) {
      case '/rates':
        return ratesHref;
      case '/second-dwelling':
        return secondDwellingHref;
      case '/str-screener':
        return strScreenerHref;
      default:
        return canonicalTarget;
    }
  };

  return (
    <PortalContainerProvider value={portalContainer}>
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
      <header ref={headerRef} className="sticky top-0 z-50 w-full border-b border-surface-800 bg-surface-950/90 backdrop-blur-xl">
        <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 sm:h-20 flex items-center justify-between gap-2 sm:gap-3">
          <Link to="/" className="flex min-h-[44px] items-center gap-2.5 sm:gap-4 rounded-lg hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] shrink-0">
            <div className="w-9 h-9 sm:w-10 sm:h-10 bg-primary-600 rounded-xl flex items-center justify-center text-white shrink-0 shadow-lg shadow-primary-600/20">
              <MapPin className="h-5 w-5 sm:h-6 sm:w-6" aria-hidden="true" />
            </div>
            <div className="font-bold text-white leading-none tracking-tighter text-base sm:text-lg font-display">
              <span className="inline-flex items-center">
                CapeWise
                <span className="hidden sm:inline">&nbsp;GIS</span>
                <span className="ml-2 hidden sm:inline-flex items-center rounded-full border border-primary-500/30 bg-primary-500/10 px-2 py-0.5 align-middle text-[10px] font-mono font-bold uppercase tracking-widest text-primary-400">Beta</span>
              </span>
              <span className="hidden sm:block text-surface-200 font-light text-[11px] uppercase tracking-[0.2em] mt-0.5">Urban Property Intelligence</span>
            </div>
          </Link>
          <nav ref={desktopNavRef} aria-label="Primary" className="hidden lg:flex items-center gap-3 xl:gap-5 text-[11px] xl:text-xs font-bold text-fg-primary uppercase tracking-wide font-mono min-w-0">
            {/* min-h-[44px] satisfies WCAG 2.2 touch target sizing */}
            <Link to={liveMapHref} className="inline-flex min-h-[44px] py-1.5 px-2 items-center whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Live Map</Link>
            <div className="relative">
              <button
                ref={explorersTriggerRef}
                type="button"
                onClick={() => setOpenMenu((prev) => (prev === 'explorers' ? null : 'explorers'))}
                aria-expanded={openMenu === 'explorers'}
                aria-haspopup="true"
                aria-controls="public-explorers-menu"
                className="inline-flex min-h-[44px] py-1.5 px-2 items-center gap-1 whitespace-nowrap rounded uppercase tracking-wider cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
              >
                <span>Explorers</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${openMenu === 'explorers' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {openMenu === 'explorers' && (
                <div
                  id="public-explorers-menu"
                  aria-label="Municipal and suburb explorers"
                  className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-border-default bg-elevated p-2 shadow-2xl z-50 normal-case tracking-normal font-sans"
                >
                  <p className="px-3 py-1.5 text-[11px] font-mono font-bold uppercase tracking-widest text-fg-secondary">
                    Public Explorers
                  </p>
                  <div className="flex flex-col gap-0.5">
                    {readyExplorerRoutes.map((explorer) => (
                      <Link
                        key={explorer.fullPath}
                        to={explorer.canonicalTarget}
                        onClick={() => setOpenMenu(null)}
                        className="flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <span className="text-xs font-bold text-fg-primary">
                          {explorer.label}
                        </span>
                        <span className="text-[11px] font-normal text-fg-secondary line-clamp-1">
                          {explorer.description}
                        </span>
                      </Link>
                    ))}
                  </div>
                </div>
              )}
            </div>
            <div className="relative">
              <button
                ref={toolsTriggerRef}
                type="button"
                onClick={() => setOpenMenu((prev) => (prev === 'tools' ? null : 'tools'))}
                aria-expanded={openMenu === 'tools'}
                aria-haspopup="true"
                aria-controls="public-tools-menu"
                className="inline-flex min-h-[44px] py-1.5 px-2 items-center gap-1 whitespace-nowrap rounded uppercase tracking-wider cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors"
              >
                <span>Tools</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform duration-150 ${openMenu === 'tools' ? 'rotate-180' : ''}`}
                  aria-hidden="true"
                />
              </button>
              {openMenu === 'tools' && (
                <div
                  id="public-tools-menu"
                  aria-label="Public interactive tools"
                  className="absolute left-0 top-full mt-2 w-72 rounded-xl border border-border-default bg-elevated p-2 shadow-2xl z-50 normal-case tracking-normal font-sans"
                >
                  <p className="px-3 py-1.5 text-[11px] font-mono font-bold uppercase tracking-widest text-fg-secondary">
                    Public Tools
                  </p>
                  <div className="flex flex-col gap-0.5">
                    {PUBLIC_TOOL_ROUTES.map((tool) => (
                      <Link
                        key={tool.fullPath}
                        to={resolveToolHref(tool.canonicalTarget)}
                        onClick={() => setOpenMenu(null)}
                        className="flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                      >
                        <span className="text-xs font-bold text-fg-primary">
                          {tool.label}
                        </span>
                        <span className="text-[11px] font-normal text-fg-secondary line-clamp-1">
                          {tool.description}
                        </span>
                      </Link>
                    ))}
                    <Link
                      to="/sectional-title"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span className="text-xs font-bold text-fg-primary">
                        Sectional Title
                      </span>
                      <span className="text-[11px] font-normal text-fg-secondary line-clamp-1">
                        Preview Cape Town sectional title schemes, PQ integrity, and per-unit GV2025 rates
                      </span>
                    </Link>
                    <Link
                      to="/cad-preview"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span className="text-xs font-bold text-fg-primary">
                        CAD Preview
                      </span>
                      <span className="text-[11px] font-normal text-fg-secondary line-clamp-1">
                        Preview 2D parcel setbacks and export AutoCAD DXF massing envelopes
                      </span>
                    </Link>
                    <Link
                      to="/sell-ready"
                      onClick={() => setOpenMenu(null)}
                      className="flex min-h-[44px] flex-col justify-center rounded-lg px-3 py-2 text-left transition-colors hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                    >
                      <span className="text-xs font-bold text-fg-primary">
                        Sell Ready
                      </span>
                      <span className="text-[11px] font-normal text-fg-secondary line-clamp-1">
                        Estimate Section 118 clearance buffer and screen transfer CoCs
                      </span>
                    </Link>
                  </div>
                </div>
              )}
            </div>
            <Link to="/sources" className="inline-flex min-h-[44px] py-1.5 px-2 items-center whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Catalog</Link>
            <Link to="/developers" className="inline-flex min-h-[44px] py-1.5 px-2 items-center whitespace-nowrap rounded focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] hover:text-primary-400 transition-colors">Developers</Link>
          </nav>
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            <MotionToggle surface="public" />
            {user ? (
              <div className="flex items-center gap-1.5 sm:gap-3">
                <Button asChild className="min-h-[44px] rounded-full bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-white font-bold px-3 sm:px-6 shadow-xl border-0 text-xs">
                  <Link to="/app/map">Workbench</Link>
                </Button>
                <Button 
                  onClick={async () => {
                    try {
                      clearAuthReturnContext();
                      await logout();
                    } catch (err) {
                      console.error("Logout failed:", err);
                    }
                  }}
                  variant="outline" 
                  className="hidden sm:inline-flex min-h-[44px] rounded-full border border-surface-700 text-surface-200 hover:bg-surface-800 hover:text-white font-semibold px-4 shadow-xl text-xs"
                >
                  Sign Out
                </Button>
              </div>
            ) : (
              <>
                <Button variant="ghost" asChild className="hidden sm:inline-flex min-h-[44px] text-surface-200 hover:text-white hover:bg-surface-800 font-semibold text-xs">
                  <Link
                    to={signInLinkTo}
                    state={authLinkState}
                    onClick={() => {
                      if (shouldCapturePublicReturn) {
                        captureReturnContext(location);
                      }
                    }}
                  >
                    Sign In
                  </Link>
                </Button>
                <Button asChild className="min-h-[44px] bg-primary-600 hover:bg-primary-700 dark:bg-primary-600 dark:hover:bg-primary-700 text-white font-bold rounded-full px-3 sm:px-6 shadow-lg shadow-primary-600/20 border-0 text-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">
                  <Link
                    to={signUpLinkTo}
                    state={authLinkState}
                    onClick={() => {
                      if (shouldCapturePublicReturn) {
                        captureReturnContext(location);
                      }
                    }}
                  >
                    Get Started
                  </Link>
                </Button>
              </>
            )}
            <button
              ref={mobileMenuTriggerRef}
              type="button"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-expanded={mobileNavOpen}
              aria-controls="public-mobile-nav"
              aria-label={mobileNavOpen ? 'Close navigation menu' : 'Open navigation menu'}
              className="lg:hidden inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-surface-700 bg-surface-900 text-surface-100 hover:bg-surface-800 hover:text-surface-50 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            >
              {mobileNavOpen ? (
                <X className="h-5 w-5" aria-hidden="true" />
              ) : (
                <Menu className="h-5 w-5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* Collapsible mobile nav (<lg): keeps header single-row above the fold while preserving >=44px targets */}
        {mobileNavOpen && (
          <nav
            id="public-mobile-nav"
            aria-label="Mobile"
            className="lg:hidden border-t border-border-subtle bg-canvas/95 backdrop-blur-xl max-h-[80vh] overflow-y-auto"
          >
            <div className="max-w-7xl mx-auto px-4 py-3 flex flex-col gap-1 text-xs font-bold text-fg-primary uppercase tracking-wider font-mono">
              <Link
                to={liveMapHref}
                onClick={() => setMobileNavOpen(false)}
                className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
              >
                Live Map
              </Link>
              <div className="mt-2 pt-2 border-t border-border-subtle flex flex-col gap-1" role="group" aria-label="Explorers">
                <span className="px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-fg-secondary">
                  Explorers
                </span>
                {readyExplorerRoutes.map((explorer) => (
                  <Link
                    key={explorer.fullPath}
                    to={explorer.canonicalTarget}
                    onClick={() => setMobileNavOpen(false)}
                    className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {explorer.label}
                  </Link>
                ))}
              </div>
              <div className="mt-2 pt-2 border-t border-border-subtle flex flex-col gap-1" role="group" aria-label="Public Tools">
                <span className="px-3 py-1 text-[11px] font-bold uppercase tracking-widest text-fg-secondary">
                  Public Tools
                </span>
                {PUBLIC_TOOL_ROUTES.map((tool) => (
                  <Link
                    key={tool.fullPath}
                    to={resolveToolHref(tool.canonicalTarget)}
                    onClick={() => setMobileNavOpen(false)}
                    className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    {tool.label}
                  </Link>
                ))}
                <Link
                  to="/sectional-title"
                  onClick={() => setMobileNavOpen(false)}
                  className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Sectional Title
                </Link>
                <Link
                  to="/cad-preview"
                  onClick={() => setMobileNavOpen(false)}
                  className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  CAD Preview
                </Link>
                <Link
                  to="/sell-ready"
                  onClick={() => setMobileNavOpen(false)}
                  className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Sell Ready
                </Link>
              </div>
              <div className="mt-2 pt-2 border-t border-border-subtle flex flex-col gap-1">
                <Link
                  to="/sources"
                  onClick={() => setMobileNavOpen(false)}
                  className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Catalog
                </Link>
                <Link
                  to="/developers"
                  onClick={() => setMobileNavOpen(false)}
                  className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  Developers
                </Link>
                {!user ? (
                  <Link
                    to={signInLinkTo}
                    state={authLinkState}
                    onClick={() => {
                      if (shouldCapturePublicReturn) {
                        captureReturnContext(location);
                      }
                      setMobileNavOpen(false);
                    }}
                    className="min-h-[44px] inline-flex items-center px-3 rounded-lg hover:bg-muted hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Sign In
                  </Link>
                ) : (
                  <button
                    type="button"
                    onClick={async () => {
                      setMobileNavOpen(false);
                      try {
                        clearAuthReturnContext();
                        await logout();
                      } catch (err) {
                        console.error("Logout failed:", err);
                      }
                    }}
                    className="min-h-[44px] inline-flex items-center px-3 rounded-lg text-left hover:bg-muted hover:text-primary-400 transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                  >
                    Sign Out
                  </button>
                )}
              </div>
            </div>
          </nav>
        )}
      </header>
      
      <main id="main-content" tabIndex={-1} className="flex-1 flex flex-col pb-8 md:pb-0">
        <RouteErrorBoundary
          shellName="public-layout"
          fallbackRoute="/"
          fallbackRouteLabel="Return to Home"
        >
          <Outlet />
        </RouteErrorBoundary>
      </main>
      
      <footer className="relative z-40 border-t border-border-subtle bg-canvas py-12 pb-24 md:pb-12">
        <div className="max-w-7xl mx-auto px-6 flex flex-col lg:flex-row justify-between items-start gap-10">
          <div className="flex flex-col items-start gap-4 max-w-sm">
            <div className="flex items-center gap-3">
              <div className="w-6 h-6 bg-muted rounded flex items-center justify-center">
                <MapPin className="h-3 w-3 text-primary-400" aria-hidden="true" />
              </div>
              <span className="text-[10px] font-bold text-fg-primary uppercase tracking-[0.3em] font-mono">
                CapeWise · City of Cape Town open data
              </span>
            </div>
            <p className="text-xs text-fg-secondary font-medium">
              &copy; {new Date().getFullYear()} CapeWise Urban Property Intelligence. Sources and
              their limits are listed in the data catalog.
            </p>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-8 text-xs font-bold text-fg-primary uppercase tracking-wider font-mono w-full lg:w-auto">
            <div className="flex flex-col gap-1" role="group" aria-label="Explorers">
              <span className="px-2.5 pb-1 text-[11px] text-fg-secondary tracking-widest">
                Explorers
              </span>
              <Link to={liveMapHref} className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Live Map</Link>
              {readyExplorerRoutes.map((explorer) => (
                <Link
                  key={explorer.fullPath}
                  to={explorer.canonicalTarget}
                  className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {explorer.label}
                </Link>
              ))}
            </div>
            <div className="flex flex-col gap-1" role="group" aria-label="Public Tools">
              <span className="px-2.5 pb-1 text-[11px] text-fg-secondary tracking-widest">
                Public Tools
              </span>
              {PUBLIC_TOOL_ROUTES.map((tool) => (
                <Link
                  key={tool.fullPath}
                  to={resolveToolHref(tool.canonicalTarget)}
                  className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
                >
                  {tool.label}
                </Link>
              ))}
              <Link to="/sectional-title" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Sectional Title</Link>
              <Link to="/cad-preview" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">CAD Preview</Link>
              <Link to="/sell-ready" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Sell Ready</Link>
              <Link to="/sources" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Data Catalog</Link>
              <Link to="/developers" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Developers</Link>
            </div>
            <div className="flex flex-col gap-1" role="group" aria-label="Legal and Support">
              <span className="px-2.5 pb-1 text-[11px] text-fg-secondary tracking-widest">
                Legal &amp; Support
              </span>
              <Link to="/privacy" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Privacy</Link>
              <Link to="/paia" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">PAIA Manual</Link>
              <Link to="/terms" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Terms</Link>
              <Link to="/support" className="inline-flex min-h-[44px] py-1.5 px-2.5 items-center rounded hover:text-primary-400 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]">Support</Link>
            </div>
          </div>
        </div>
      </footer>
      <div ref={setPortalContainer} data-portal-host="public-editorial" />
      </div>
    </PortalContainerProvider>
  );
};

export const PublicLayout: React.FC<PublicLayoutProps> = (props) => (
  <PublicParcelProvider>
    <PublicLayoutShell {...props} />
  </PublicParcelProvider>
);
