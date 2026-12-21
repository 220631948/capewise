'use client';


/**
 * ============================================================
 * FILE: src/layouts/AppLayout.tsx
 * PURPOSE:
 *   Authenticated application shell for the CapeWise GIS portal. Renders the
 *   collapsible sidebar, top header (Omni-Search palette, connectivity status,
 *   notifications, profile trigger), mobile drawer, and routed Outlet content.
 *
 * RESPONSIBILITIES:
 *   - Compose the primary portal frame (sidebar, header, main content area)
 *   - Render connectivity/offline strips, impersonation and profile-error banners
 *   - Mount OmniSearchPalette, CompareTray, and route Outlet
 *   - Consolidate global command search with Cmd/Ctrl + K shortcut integration
 *   - Prevent redundant floating sign-out buttons in the primary header
 *   - Route 'capewise:open-commercial-checkout' window events to /pilot with context
 *
 * ARCHITECTURE ROLE:
 *   Root authenticated layout wrapping all /app routes; consumes auth, theme,
 *   impersonation, and connection-health contexts to drive the shell chrome.
 *
 * KEY ELEMENTS:
 *   - AppLayout (exported functional component)
 *   - CollapsibleSidebar, OmniSearchPalette, CompareTray
 *
 * DEPENDENCIES:
 *   - react, react-router (Outlet, useNavigate, useLocation)
 *   - @/contexts (Auth, Impersonation, Theme, ConnectionHealth, useProfile)
 *   - @/hooks (useNetworkStatus, useNotifications, useRouteFocusReset)
 *   - @/components (compare, layout, admin, search)
 *
 * DATA FLOW:
 *   Input:
 *     current auth user, route location, service health and notification state
 *   Output:
 *     rendered layout chrome wrapping child route content via <Outlet/>
 *
 * CHANGE NOTES:
 *   - 2026-12-21: Guest header CTAs replace the signed-in account dropdown when
 *     user is null (Sign in -> /sign-in, Create account -> /sign-up with
 *     state={{ from: location }}), hide the watchlist bell for guests, and pass
 *     onNavigate to close the mobile drawer on sidebar navigation.
 *   - 2026-11-29 (Wave 3 sweep case 3): the CAPEWISE wordmark, the CAPEWISE PORTAL
*     drawer wordmark, and the three auth-gate/panel spinners moved off emerald-*
*     onto primary-*. These were brand uses that read green only because the brand
*     token used to be green; they are NOT status signals and must never map to
*     state-success. Both wordmarks use text-primary-600 dark:text-primary-500
*     because the light/dark AA-safe text steps differ: primary-600 (#004e73) is
*     7.06:1 on surface-50 in light, while primary-600 in dark is only 2.68:1 and
*     primary-500 (#56b7e4) is 7.90:1. The drawer wordmark was a live WCAG failure
*     before this change: text-emerald-400 on surface-50 measured 1.82:1 in light.
*     Classification artifact: .antigravity/waves/PALETTE-CLASSIFICATION-2026-11-29.md
 *   - 2026-11-29 (Wave 3 defect): offline connection strip moved from text-white to
 *     text-surface-50. .dark flips --state-error to the light rose #fca5a5, where
 *     white-on-#fca5a5 measured 1.90:1; surface-50 inverts the other way across the
 *     dark ramp, so the pair is 6.18:1 (light, #F8FAFC on #b91c1c) and 9.41:1 (dark,
 *     #0F172A on #fca5a5). Mirrors the ui/Button.tsx destructive variant exactly.
 *   - 2026-11-29 (Wave 3 defect): the skip-link focus fill moved from primary-500 to
 *     primary-700. The link is sr-only until focused, so the focus state is its only
 *     visible state, and that state had to pass BOTH WCAG criteria: 1.4.3 text and
 *     1.4.11 non-text boundary. primary-500 passes neither in dark - text-white on
 *     #56b7e4 is 2.26:1. primary-600 (Button.tsx's primary fill) fails 1.4.11 in dark:
 *     #006699 against the inverted surface-50 (#0F172A) is 2.86:1, so it was rejected
 *     even though its text ratio is 6.25:1. primary-800 is worse still (#075985 is
 *     2.36:1 against #0F172A). primary-700 (#0369a1) is the only step that clears
 *     both bars in both themes - 5.93:1 text either way and 5.67:1 / 3.01:1 boundary
 *     against surface-50 - and because it also clears 5.67:1 against the light end of
 *     the inverted ramp (#F8FAFC, where the skip link overlays the sidebar in dark),
 *     it holds wherever the fixed link lands. Same token Button.tsx already ships as
 *     its primary hover state.
*   - 2026-11-27 (CAPE-001): sidebar collapse state is now seeded from and
*     persisted to localStorage ('capewise_sidebar_collapsed') so a hard refresh
*     preserves the collapsed/expanded choice.
*   - 2026-11-12: Connectivity badge copy "Direct Geo-Sync Live"→"Live sync" (aria-label and visible text).
 *   - 2026-11-08: Split connectivity health pill: amber cached sync for degraded/offline remote probes, reserving red offline state strictly for browser !navigator.onLine (UX-001).
 *   - 2026-10-28 (B6 contrast): elevated user avatar initial to text-emerald-800 dark:text-emerald-300
 *     and pipe separator to text-surface-600 with aria-hidden="true" to pass WCAG 2.2 AA (4.5:1).
 *   - 2026-10-28 (B3): reverted the neutral-* pin to auto-flipping surface-* chrome
 *     (neutral has no @theme entry and cannot flip; surface-50/100 are the light end).
 *   - 2026-10-28: Migrated mobile drawer background to neutral-900/800 per AGENTS.md §7 to prevent dark mode surface inversion.
 *   - 2026-10-09 (OPT-060 / A11Y-022): the offline connectivity badge no longer carries `animate-pulse`
 *     on its own container. Pulse animated the button's opacity (measured min 0.51), and axe composites
 *     element opacity into both colours, so a compliant `rose-50/rose-700` pair (5.49:1 at rest) fell to
 *     2.56–4.31:1 for roughly half of every 2 s cycle — a WCAG 1.4.3 failure that existed only while the
 *     badge was trying to get attention. The salience affordance moved to the icon's `animate-bounce`
 *     (transform only, opacity untouched), which is why the button now reports `animationName: none`
 *     while the icon still reports `bounce`. Do not re-add an opacity animation to a text container: if a
 *     pulse is wanted here again it must animate a non-text property (border/shadow), which needs a
 *     keyframe this file deliberately does not add.
 *   - 2026-10-04 (app-map QA): moved sidebarCollapsed useState above the
 *     !isAuthReady early return — hooks after a conditional return caused
 *     React #310 (more hooks than previous render) on every guest load.
 *   - 'use client' directive preserved at line 1 (header inserted after it)
 *   - 2026-09-13 (Panel Layout Refactor): Delegated sidebar rendering to WorkspacePanelLayout
 *     on isMapRoute so the 4 panels (sidebar, layer-panel, map-viewport, detail-drawer)
 *     share a unified persisted Group layout without dual sidebars.
 *   - Integrated OmniSearchPalette in header with full Cmd/Ctrl+K support
 *   - Removed duplicate floating sign-out button from header per R4
 *   - 2026-09-04 UI/UX: offline strip uses state-error token; status text 11px.
 *   - Header responsive 390/768/1024: 44px touch targets, connectivity badge hides text on sm, maplibre control margins responsive, focus-visible rings via focus-ring (2026-09)
 *   - 2026-09-05 perf (reverted same day): OmniSearchPalette lazy split broke
 *     e2e 03 (header trigger hydrated past the 8s cold-dev budget). Palette
 *     is primary header chrome on /app routes — kept eager. The landing win
 *     is preserved via the App.tsx route-split (AppLayout itself stays lazy).
 *   - 2026-09-07: Added global ThemeToggle (1-click 44x44px light/dark switcher)
 *     to the top navigation action bar.
 *   - 2026-09-14: Explicit role="main" attached to #main-content landmark for
 *     Lighthouse WCAG 2.1 compliance and screen-reader tree standardization.
 *   - 2026-10-07 (A11Y-002/OPT-011): useRouteFocusReset() moves focus to #main-content on
 *     navigation. The hook no-ops while a dialog is mounted, so the Cmd/Ctrl+K palette keeps
 *     focus when it opens (it does not change pathname) and active dialogs are unbroken.
 *
 * AI AGENT NOTES:
 *   - Keep directive at line 1; header must remain after the directive
 *   - Do not re-add duplicate SignOutButton in the header
 *   - All header icon buttons min 44px + focus-visible:ring-2 focus-ring; contrast AA via surface-600/700
 * ============================================================
 */
import React, { useState, useEffect, Suspense } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router';
import { Link } from 'react-router';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary';
import { 
  Menu, 
  X, 
  Bell, 
  Wifi,
  WifiOff,
  MapPin
} from 'lucide-react';
import { CompareTray } from '@/components/compare/CompareTray';
import { cn } from '@/lib/utils';
import { useAuth } from '@/contexts/AuthContext';
import { useImpersonation } from '@/contexts/ImpersonationContext';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useNotifications } from '@/hooks/useNotifications';
import { OmniSearchPalette } from '@/components/search/OmniSearchPalette';
import { CollapsibleSidebar } from '@/components/layout/CollapsibleSidebar';
import { useProfile } from '@/contexts/useProfile';
import { ImpersonationBanner } from '@/components/admin/ImpersonationBanner';
import { motion, AnimatePresence } from 'motion/react';
import { ThemeToggle } from '@/components/ThemeToggle';

import { useTheme } from '@/contexts/ThemeContext';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/DropdownMenu';
import { signOutUser } from '@/lib/firebase';
import { useToast } from '@/components/ui/useToast';import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';
import { useRouteFocusReset } from '@/hooks/useRouteFocusReset';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { useCommercialCheckoutRouting } from '@/layouts/useCommercialCheckoutRouting';

export const AppLayout = () => {
  const { user, isAuthReady } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  // A11Y-002 / OPT-011: return focus to <main> after each client-side navigation.
  useRouteFocusReset();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  // Collapsed Sidebar state (Jakob's Law) — declared before any early
  // return: hooks after a conditional return change the hook count between
  // renders (React #310). App-map QA 2026-10-04.
  // CAPE-001: seeded from localStorage so a hard refresh preserves the
  // collapsed/expanded choice instead of resetting to expanded.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' &&
      localStorage.getItem('capewise_sidebar_collapsed') === 'true'
  );
  const { isImpersonating, stopImpersonation } = useImpersonation();
  const isOnline = useNetworkStatus();
  const { unreadCount } = useNotifications();
  const { isMapFullscreen } = useTheme();
  const { services, checkAllServices } = useConnectionHealth();
  const { profile, error: profileError } = useProfile();
  const { toast } = useToast();

  const handleSignOut = async () => {
    try {
      await signOutUser();
    } catch {
      // signOutUser already clears claim cache + map local state on its own
      // error path; surface nothing fatal to the user.
    }
  };

  const isAnyOffline = services.some(s => s.status === 'offline');
  const isAnyDegraded = services.some(s => s.status === 'degraded');
  const isAnyChecking = services.some(s => s.status === 'checking');

  // CAPE-001: persist the collapse state on every change so a hard refresh
  // keeps the user's choice. Storage failure degrades to session-only.
  useEffect(() => {
    try {
      localStorage.setItem('capewise_sidebar_collapsed', String(sidebarCollapsed));
    } catch {
      // Storage unavailable (private mode / SSR); collapse stays session-only.
    }
  }, [sidebarCollapsed]);

  // Allow map chrome (LeftDiscoveryRail on /app/map, exit bar on /app/map3d)
  // to open the full manifest-driven workspace navigation drawer in one click.
  useEffect(() => {
    const handleOpenWorkspaceMenu = () => setMobileMenuOpen(true);
    window.addEventListener('capewise:open-workspace-menu', handleOpenWorkspaceMenu);
    return () => {
      window.removeEventListener('capewise:open-workspace-menu', handleOpenWorkspaceMenu);
    };
  }, []);

  // Auto-close the slide-out workspace navigation drawer after route transitions.
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Route in-app commercial checkout events (e.g. SectionalUnitsTab Pro CTA)
  // to the /pilot intake flow while online payment checkout is unavailable.
  useCommercialCheckoutRouting(navigate);

  if (!isAuthReady) {
    return (
      <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-surface-50 text-surface-900 font-sans">
        <div className="flex flex-col items-center gap-4 max-w-sm text-center px-6">
          <div className="h-10 w-10 animate-spin rounded-full border-3 border-primary-500 border-t-transparent" />
          <h2 className="font-display font-semibold text-sm tracking-widest text-primary-600 dark:text-primary-500 uppercase">CAPEWISE</h2>
          <p className="text-xs text-surface-500 font-mono tracking-wide leading-relaxed">
            Synchronizing secure tenant credentials & spatial gates...
          </p>
        </div>
      </div>
    );
  }

  let connectionStatusLabel = 'Systems normal';
  let statusColorDot = 'bg-state-success';
  if (isAnyOffline) {
    connectionStatusLabel = 'Gateway disrupted';
    statusColorDot = 'bg-state-error animate-pulse';
  } else if (isAnyDegraded) {
    connectionStatusLabel = 'Degraded performance';
    statusColorDot = 'bg-state-warning animate-pulse';
  } else if (isAnyChecking) {
    connectionStatusLabel = 'Syncing gateways';
    statusColorDot = 'bg-primary-400 animate-pulse';
  }

  const isMapRoute = location.pathname.includes('/map') || location.pathname.includes('/map3d');
  const showFullscreenElements = isMapFullscreen && isMapRoute;

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-surface-50 text-surface-900 font-sans selection:bg-state-success/20 selection:text-state-success transition-colors duration-200">

      {/* Skip to main content (WCAG 2.1 2.4.1 Bypass Blocks) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* 1. Large Screen Collapsible Sidebar Navigator */}
      {!showFullscreenElements && !isMapRoute && (
        <CollapsibleSidebar 
          isCollapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="hidden md:flex" 
        />
      )}

      {/* Mobile & Map-Route Workspace Navigation Drawer (Progressive Disclosure) */}
      <AnimatePresence>
        {mobileMenuOpen && (
          <>
            {/* Dark opaque backdrop overlay */}
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 0.5 }}
              exit={{ opacity: 0 }}
              onClick={() => setMobileMenuOpen(false)}
              className={cn(
                "fixed inset-0 bg-surface-900/70 z-40 backdrop-blur-sm",
                !isMapRoute && "md:hidden"
              )}
            />

            {/* Slide-out navigation drawer panel */}
            <motion.div
              initial={{ x: '-100%' }}
              animate={{ x: 0 }}
              exit={{ x: '-100%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 210 }}
              role="dialog"
              aria-label="Workspace Navigation Drawer"
              className={cn(
                "fixed inset-y-0 left-0 w-72 max-w-[85vw] z-50 bg-surface-50 dark:bg-surface-100 flex flex-col h-full border-r border-surface-200 dark:border-surface-300 shadow-2xl",
                !isMapRoute && "md:hidden"
              )}
            >
              <div className="flex items-center justify-between h-16 px-4 border-b border-surface-200 dark:border-surface-300 shrink-0">
                <span className="font-display font-black text-xs tracking-widest text-primary-600 dark:text-primary-500">CAPEWISE PORTAL</span>
                <button 
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2 text-surface-600 hover:text-surface-900 rounded-lg border border-surface-200 dark:border-surface-300 bg-surface-100 dark:bg-surface-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                  aria-label="Close workspace navigation"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto">
                <CollapsibleSidebar 
                  isCollapsed={false}
                  onToggle={() => {}}
                  onNavigate={() => setMobileMenuOpen(false)}
                  className="border-none w-full"
                />
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* 2. Primary Portal Frame Body */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        
        {/* Connection status strip bar */}
        {!isOnline && (
          <div
            role="alert"
            aria-live="assertive"
            className="bg-state-error text-surface-50 px-4 py-1.5 text-meta font-mono tracking-[0.06em] flex items-center justify-center shrink-0 w-full z-40 animate-pulse border-b border-state-error"
          >
            <WifiOff className="w-3.5 h-3.5 mr-2" aria-hidden="true" />
            Working Offline. Map layers and data tables are retrieved from local session cache.
          </div>
        )}

        <ImpersonationBanner />

        {/* Workspace Restructure/Restriction Recovery Banner */}
        {profileError && (
          <div className="bg-state-warning/40 backdrop-blur border-b border-state-warning/20 px-6 py-2.5 flex items-center justify-between z-50 animate-fade-in text-xs font-medium text-state-warning">
            <span className="flex items-center gap-2">
              <span className="h-1.5 w-1.5 rounded-full bg-state-warning animate-pulse" />
              Oops! Restricted workspace partition access detected: {profileError.replace(/"/g, '')}. We are safely retrying to synchronize.
            </span>
            <button 
              onClick={() => window.location.reload()} 
              className="text-[10px] bg-state-warning/10 hover:bg-state-warning/20 border border-state-warning/20 rounded py-1 px-2.5 uppercase tracking-wider font-bold text-state-warning transition-all cursor-pointer"
            >
              Re-sync Session
            </button>
          </div>
        )}

        {/* Top Global Command Navigation Header (Jakob's Law) */}
        <header className={cn(
          "flex-shrink-0 border-b border-surface-200 bg-surface-50/90 backdrop-blur-md text-surface-900 items-center justify-between gap-2 px-3 sm:px-6 z-20 transition-all flex-nowrap overflow-hidden",
          showFullscreenElements
            ? "hidden"
            : "flex h-14 sm:h-16"
        )}>
          {/* Brand mark aligned with PublicLayout (same primary-600 logo, same primary color) */}
          <Link
            to="/app/map"
            className="flex items-center gap-3 rounded-lg hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
            aria-label="CapeWise GIS — go to map"
          >
            <div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center text-white shrink-0 shadow-lg shadow-primary-600/20 rotate-3">
              <MapPin className="h-5 w-5" />
            </div>
            <span className="font-display font-bold text-surface-900 tracking-tight text-sm shrink-0 hidden sm:inline">CapeWise GIS</span>
          </Link>

          {/* Smart Analytical Search Box Container with Omni-Search Palette */}
          <div className="flex-1 flex min-w-0 items-center justify-between sm:justify-start max-w-xl gap-2 sm:gap-3">
            <button 
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className={cn(
                "inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2 text-surface-700 hover:text-surface-900 hover:bg-surface-100 rounded-lg border border-surface-200 outline-none transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0",
                !isMapRoute && "md:hidden"
              )}
              aria-label="Open workspace navigation"
              title="Open workspace navigation"
            >
              <Menu className="h-5 w-5" />
            </button>

            {/* Unified Omni-Search & Command Palette Bar */}
            <div className="relative flex-1 min-w-0 max-w-full sm:max-w-md z-50">
               <OmniSearchPalette
                  onSelectResult={(hit) => {
                    const lng = hit.lng || hit.center?.lng || (hit.geometry?.coordinates && hit.geometry.coordinates[0]);
                    const lat = hit.lat || hit.center?.lat || (hit.geometry?.coordinates && hit.geometry.coordinates[1]);
                    if (lng && lat) {
                      navigate('/app/map', { state: { focusErf: { ...hit, id: hit.objectID || hit.id, center: { lng, lat } } } });
                    }
                  }}
                />
            </div>
            
          </div>

          {/* Top-Right action items list */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Current CRS projections details */}
            <button
              type="button"
              onClick={() => {
                    checkAllServices();
                    toast({
                      title: !isOnline ? "Offline" : isAnyOffline ? "Cached sync" : "Live sync",
                      description: !isOnline ? "Working offline — geospatial providers unreachable." : isAnyOffline ? "Some geospatial services degraded / cached." : "All geospatial services online.",
                      variant: !isOnline ? "destructive" : isAnyOffline ? "default" : "default"
                    });
                  }}
              className="hidden lg:flex items-center gap-2 bg-surface-100 hover:bg-surface-200 border border-surface-200 rounded-full py-1 px-3 text-meta font-mono text-surface-600 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
              title="Click to re-ping gateways"
            >
              <span className={cn("h-1.5 w-1.5 rounded-full", statusColorDot)} />
              <span>{connectionStatusLabel}</span>
              <span className="text-surface-600" aria-hidden="true">|</span>
              <span title="WGS84 Geographic Coordinate System">EPSG:4326</span>
            </button>

            {/* Connectivity Health Indicator Badge */}
            <button
              type="button"
              className={cn(
              "hidden sm:inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-2.5 py-1 text-meta font-semibold border transition-all cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0",
              !isOnline 
                ? "bg-state-error-bg text-state-error border-state-error-border shadow-[0_0_12px_rgba(239,68,68,0.15)] hover:bg-state-error/15"
                : isAnyOffline
                  ? "bg-state-warning-bg text-state-warning border-state-warning-border hover:bg-state-warning/15"
                  : "bg-state-success-bg text-state-success border-state-success-border hover:bg-state-success/15"
            )}
              onClick={() => {
                    checkAllServices();
                    toast({
                      title: !isOnline ? "Offline" : isAnyOffline ? "Cached sync" : "Live sync",
                      description: !isOnline ? "Working offline — geospatial providers unreachable." : isAnyOffline ? "Some geospatial services degraded / cached." : "All geospatial services online.",
                      variant: !isOnline ? "destructive" : isAnyOffline ? "default" : "default"
                    });
                  }}
              title="Connection status with geospatial providers"
              aria-label={!isOnline ? "Working offline" : isAnyOffline ? "Geospatial services degraded / cached" : "Live sync"}
            >
              {!isOnline ? (
                <>
                  <WifiOff className="h-3 w-3 text-state-error animate-bounce" />
                  <span className="hidden sm:inline">Offline</span>
                  <span className="sm:hidden sr-only">Offline</span>
                </>
              ) : isAnyOffline ? (
                <>
                  <Wifi className="h-3 w-3 text-state-warning" />
                  <span className="hidden sm:inline">Cached sync</span>
                  <span className="sm:hidden sr-only">Cached</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3 w-3 text-state-success" />
                  <span className="hidden sm:inline">Live sync</span>
                  <span className="sm:hidden sr-only">Live</span>
                </>
              )}
            </button>

            {/* Global Light/Dark Theme Switcher */}
            <ThemeToggle />

            {/* Notification alert bells (authenticated users only) */}
            {user && (
              <button
                type="button"
                onClick={() => navigate('/app/watchlists')}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-surface-600 hover:text-surface-900 p-2.5 rounded-lg border border-surface-200 bg-surface-50 hover:bg-surface-100 relative transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0"
                title="Watchlist alerts"
                aria-label={`Watchlist alerts${unreadCount>0?` — ${unreadCount} unread`:''}`}
              >
                <Bell className="h-4 w-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 h-2.5 w-2.5 bg-state-success rounded-full border border-surface-50 animate-pulse" />
                )}
              </button>
            )}

            {/* Profiling thumbnail avatar status + account menu (FUNC-002) or Guest auth CTAs */}
            {!user ? (
              <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
                <Link
                  to="/sign-in"
                  state={{ from: location }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-surface-200 bg-surface-50 hover:bg-surface-100 px-3 text-xs sm:text-sm font-semibold text-surface-700 hover:text-surface-900 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring whitespace-nowrap"
                >
                  Sign in
                </Link>
                <Link
                  to="/sign-up"
                  state={{ from: location }}
                  className="hidden sm:inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-600 text-white hover:bg-primary-700 dark:bg-primary-500 dark:text-surface-50 dark:hover:bg-primary-400 px-3.5 text-xs sm:text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring whitespace-nowrap"
                >
                  Create account
                </Link>
              </div>
            ) : (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button
                    type="button"
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center cursor-pointer rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                    aria-label="Open account menu"
                  >
                    {user?.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={user.displayName || 'User profile'}
                        className="h-8 w-8 rounded-full border border-surface-200 dark:border-surface-300 object-cover shadow-sm hover:border-surface-300 transition-colors"
                      />
                    ) : (
                      <span className="h-8 w-8 rounded-full bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-state-success font-mono flex items-center justify-center text-xs font-bold shadow-sm hover:border-surface-300 transition-colors uppercase">
                        {user?.displayName?.charAt(0) || user?.email?.charAt(0) || 'U'}
                      </span>
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-surface-50 dark:bg-surface-900 border border-surface-200/80 dark:border-surface-800 shadow-xl p-0">
                  <div className="px-4 py-3 border-b border-surface-200 dark:border-surface-800">
                    <p className="text-xs font-medium text-surface-900 dark:text-surface-100">
                      {user?.displayName || user?.email || 'User'}
                    </p>
                    <p className="text-[10px] text-surface-500 dark:text-surface-400 truncate">
                      {user?.email || '—'}
                    </p>
                  </div>
                  <div className="px-4 py-2 text-[11px] font-mono text-surface-400 dark:text-surface-500 border-b border-surface-200/50 dark:border-surface-800/50">
                    {profile?.role ? profile.role.replace(/_/g, ' ').toLowerCase() : 'standard user'} · {profile?.tenantId ? profile.tenantId : profile ? 'No workspace' : 'Loading…'}
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/app/profile')} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-surface-800 dark:text-surface-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <span className="h-4 w-4 shrink-0 text-surface-400">👤</span>
                    <span>Profile &amp; Settings</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleSignOut} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <span className="h-4 w-4 shrink-0 text-state-error">🚪</span>
                    <span>Sign Out Session</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>

        {/* Dynamic Outlet Route Layout rendering */}
        <main id="main-content" role="main" tabIndex={-1} className="flex-1 relative overflow-hidden flex bg-surface-100 text-surface-900 transition-colors duration-200">
          <div className="flex-1 relative overflow-y-auto overflow-x-hidden select-none h-full flex flex-col">
            <ApiErrorBanner />
            <RouteErrorBoundary
              shellName="app-layout"
              fallbackRoute="/app/map"
              fallbackRouteLabel="Return to Map"
            >
              <Suspense fallback={
                <div className="absolute inset-0 flex items-center justify-center bg-surface-50">
                  <div className="flex flex-col items-center gap-3">
                    <div className="h-8 w-8 animate-spin rounded-full border-2 border-primary-500 border-t-transparent" />
                    <span className="text-xs font-mono text-surface-500">Retrieving spatial workspace...</span>
                  </div>
                </div>
              }>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </div>
          
          {/* Spatial compare drawer list slider */}
          <CompareTray />
        </main>
      </div>

    </div>
  );
};