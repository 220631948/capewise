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
 *   - Route 'capewise:open-commercial-checkout' window events to self-serve billing with role-aware handling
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
 *   - @/hooks (useNetworkStatus, useNotifications, useRouteFocusReset, useAppRouteTitle)
 *   - @/components (compare, layout, admin, search)
 *
 * DATA FLOW:
 *   Input:
 *     current auth user, route location, service health and notification state
 *   Output:
 *     rendered layout chrome wrapping child route content via <Outlet/>
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Wired OmniSearchPalette to shared mapLayerStore (activeLayers
 *     and onToggleLayer) and guarded onSelectResult with extractValidLngLat
 *     without redundant /app/map navigation when already on the map route.
 *   - 2026-12-30: Migrated workspace navigation drawer from hand-rolled motion.div overlay to shared Radix Sheet primitive (Sheet, SheetContent, SheetTitle, SheetDescription, SheetClose) to restore fixed z-drawer backdrop dimming, click-outside dismissal, focus trapping, aria-modal="true", and native Escape handling; replaced md:hidden CSS hiding with a matchMedia('(min-width: 768px)') auto-close guard on non-map routes.
 *   - 2026-12-26: Added scroll-pad-has-bottom-bar on the inner main scroll container so descendant fixed bottom action bars (e.g. TenantSettingsPage) automatically receive bottom scroll-padding clearance via CSS :has().
 *   - 2026-12-24: Budgeted mobile header width below sm: (icon-only 44x44px brand link, tightened px-2/gap-1.5 spacing, shrink-0 mobile menu button and search slot) so all guest and authenticated controls fit within 320px without collapsing the 44x44px OmniSearchPalette trigger.
 *   - 2026-12-21: Consolidated header chrome and banner priority: single CapeWise GIS brand mark per viewport, merged duplicate connectivity pills into one status pill with EPSG:4326 on lg+, coordinated operational banners (offline > profileError > apiError) beneath ImpersonationBanner, and removed continuous animate-pulse/animate-bounce from static chrome.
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
*     before this change: emerald-400 text on surface-50 measured 1.82:1 in light.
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
 *   - 2026-10-28 (B6 contrast): elevated user avatar initial to emerald-800/300 text (later migrated to primary-* tokens)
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
 *   - 2026-12-21: Added useAppRouteTitle() above the !isAuthReady early return, wrapped the
 *     shell in AppTitleContext.Provider, and rendered a visually hidden aria-live="polite"
 *     route announcer so all /app/* routes satisfy WCAG 2.2 SC 2.4.2.
 *
 * AI AGENT NOTES:
 *   - Keep directive at line 1; header must remain after the directive
 *   - Do not re-add duplicate SignOutButton in the header
 *   - All header icon buttons min 44px + focus-visible:ring-2 focus-ring; contrast AA via surface-600/700
 * ============================================================
 */
import React, { useState, useEffect, useId, useRef, Suspense, lazy } from 'react';
import { Outlet, useNavigate, useLocation } from 'react-router';
import { Link } from 'react-router';
import { RouteErrorBoundary } from '@/components/layout/RouteErrorBoundary';
import { 
  Bell,
  Menu, 
  Search,
  X, 
  Wifi,
  WifiOff,
  MapPin,
  HelpCircle
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { isAuthRequiredPath, useAuth } from '@/contexts/AuthContext';
import { useCompareState } from '@/contexts/CompareContext';
import { useNetworkStatus } from '@/hooks/useNetworkStatus';
import { useNotifications } from '@/hooks/useNotifications';
import type { OmniSearchOpenDetail } from '@/components/search/OmniSearchPalette';
import { CollapsibleSidebar } from '@/components/layout/CollapsibleSidebar';
import { useProfile } from '@/contexts/useProfile';
import { ImpersonationBanner } from '@/components/admin/ImpersonationBanner';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/Sheet';
import { ThemeToggle } from '@/components/ThemeToggle';
import { MotionToggle } from '@/components/MotionToggle';

import { useTheme } from '@/contexts/ThemeContext';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/DropdownMenu';
import { PageLoadingState } from '@/components/ui/PageLoadingState';
import { loadFirebaseModule } from '@/lib/firebaseLazy';
import { useToast } from '@/components/ui/useToast';
import { useConnectionHealth } from '@/contexts/ConnectionHealthContext';
import { useRouteFocusReset } from '@/hooks/useRouteFocusReset';
import { buildParcelFocusHandoff, extractValidLngLat } from '@/lib/mapNavigationState';
import { mapLayerStore, useMapLayerStore } from '@/store/mapLayerStore';
import type { ParcelRecord } from '@/types/domain';
import { AppTitleContext, useAppRouteTitle } from '@/hooks/useAppRouteTitle';
import { AppScrollContainerContext } from '@/hooks/useAppScrollContainer';
import { useRouteTitleFallback } from '@/hooks/useRouteMeta';
import { ApiErrorBanner } from '@/components/ui/ApiErrorBanner';
import { useApiErrorStore } from '@/lib/apiError';
import { formatRoleLabel, formatWorkspaceLabel } from '@/utils/displayCopy';
import { canManageBilling } from '@/lib/roles';
import { useCommercialCheckoutRouting } from '@/layouts/useCommercialCheckoutRouting';

const WatchlistAlertsPopover = lazy(() =>
  import('@/components/layout/WatchlistAlertsPopover').then((m) => ({
    default: m.WatchlistAlertsPopover,
  })),
);
const CompareTray = lazy(() =>
  import('@/components/compare/CompareTray').then((m) => ({
    default: m.CompareTray,
  })),
);
const OmniSearchPalette = lazy(() =>
  import('@/components/search/OmniSearchPalette').then((m) => ({
    default: m.OmniSearchPalette,
  })),
);

export type OperationalBannerKind = 'offline' | 'profileError' | 'apiError' | null;

export function selectOperationalBanner(params: {
  isOnline: boolean;
  hasProfileError: boolean;
  hasApiError: boolean;
}): OperationalBannerKind {
  if (!params.isOnline) return 'offline';
  if (params.hasProfileError) return 'profileError';
  if (params.hasApiError) return 'apiError';
  return null;
}

export const AppLayout = () => {
  const { user, isAuthReady, hasPermission } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const connectivityDescId = useId();
  // A11Y-002 / OPT-011: return focus to <main> after each client-side navigation.
  useRouteFocusReset();
  // WCAG 2.2 SC 2.4.2: clear stale public titles during auth-gate / Suspense transitions
  // without overwriting a mounted child route's useRouteMeta title.
  useRouteTitleFallback('Workspace — CapeWise GIS', `${location.pathname}:${isAuthReady}`);
  // WCAG 2.2 SC 2.4.2: sync document.title and polite route announcements unconditionally
  // above the !isAuthReady early return to prevent React #310 on guest loads.
  const { announcement: routeAnnouncement, contextValue: titleContextValue } = useAppRouteTitle();
  const mainScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [omniSearchState, setOmniSearchState] = useState<{
    loaded: boolean;
    defaultOpen: boolean;
    openDetail: OmniSearchOpenDetail | null;
  }>({
    loaded: false,
    defaultOpen: false,
    openDetail: null,
  });
  const { activeLayers } = useMapLayerStore();
  const { compareItems } = useCompareState();
  // Collapsed Sidebar state (Jakob's Law) — declared before any early
  // return: hooks after a conditional return change the hook count between
  // renders (React #310). App-map QA 2026-10-04.
  // CAPE-001: seeded from localStorage so a hard refresh preserves the
  // collapsed/expanded choice instead of resetting to expanded.
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    () => typeof window !== 'undefined' &&
      localStorage.getItem('capewise_sidebar_collapsed') === 'true'
  );
  const isOnline = useNetworkStatus();
  const { unreadCount } = useNotifications();
  const { isMapFullscreen } = useTheme();
  const { services, checkAllServices } = useConnectionHealth();
  const { profile, error: profileError } = useProfile();
  const { toast } = useToast();
  const apiError = useApiErrorStore((s) => s.error);

  const handleSignOut = async () => {
    try {
      const { signOutUser } = await loadFirebaseModule();
      await signOutUser();
    } catch {
      // signOutUser already clears claim cache + map local state on its own
      // error path; surface nothing fatal to the user.
    }
  };

  const isAnyOffline = services.some(s => s.status === 'offline');
  const isAnyDegraded = services.some(s => s.status === 'degraded');
  const isCachedSync = isAnyOffline || isAnyDegraded;

  const handleConnectivityCheck = () => {
    checkAllServices();
    toast({
      title: !isOnline ? "Offline" : isCachedSync ? "Cached sync" : "Live sync",
      description: !isOnline
        ? "Working offline — geospatial providers unreachable."
        : isCachedSync
          ? "Some geospatial services degraded / cached."
          : "All geospatial services online.",
      variant: !isOnline ? "destructive" : "default",
    });
  };

  // CAPE-001: persist the collapse state on every change so a hard refresh
  // keeps the user's choice. Storage failure degrades to session-only.
  useEffect(() => {
    try {
      localStorage.setItem('capewise_sidebar_collapsed', String(sidebarCollapsed));
    } catch {
      // Storage unavailable (private mode / SSR); collapse stays session-only.
    }
  }, [sidebarCollapsed]);

  // Lazy-load OmniSearchPalette on global Cmd/Ctrl+K or `omni:open` CustomEvent
  // before the palette chunk has mounted so guests and idle routes never download
  // Algolia, Turf, or AI search dependencies eagerly.
  useEffect(() => {
    if (omniSearchState.loaded) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && (e.key === 'k' || e.key === 'K')) {
        e.preventDefault();
        setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: null });
      }
    };
    const handleOmniOpen = (e: Event) => {
      const detail = (e as CustomEvent<OmniSearchOpenDetail>).detail ?? null;
      setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: detail });
    };
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('omni:open', handleOmniOpen);
    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('omni:open', handleOmniOpen);
    };
  }, [omniSearchState.loaded]);

  // Mount OmniSearchPalette immediately if a route handoff carries initialSearchQuery
  useEffect(() => {
    if (omniSearchState.loaded) return;
    const rawState = location.state as Record<string, unknown> | null;
    if (typeof rawState?.initialSearchQuery === 'string' && rawState.initialSearchQuery.trim()) {
      setOmniSearchState({ loaded: true, defaultOpen: false, openDetail: null });
    }
  }, [location.state, omniSearchState.loaded]);

  const preloadOmniSearch = () => {
    void import('@/components/search/OmniSearchPalette');
  };

  const openOmniSearch = () => {
    setOmniSearchState({ loaded: true, defaultOpen: true, openDetail: null });
  };

  const searchTriggerFallback = (
    <div className="relative flex items-center min-h-[44px] h-auto min-w-0 w-auto sm:w-full max-w-md bg-surface-100/90 hover:bg-surface-200/80 border border-surface-200 rounded-xl p-0 sm:px-3 sm:py-1.5 transition-all duration-200 shadow-xs group">
      <button
        type="button"
        onClick={openOmniSearch}
        onFocus={preloadOmniSearch}
        onMouseEnter={preloadOmniSearch}
        aria-label="Search pages, address, erf, AI spatial query, layers"
        className="flex items-center justify-center sm:justify-start sm:flex-1 shrink-0 min-w-[44px] sm:min-w-0 min-h-[44px] h-auto text-left bg-transparent border-none p-0 cursor-pointer rounded-lg focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)]"
      >
        <Search className="w-4 h-4 text-surface-500 group-hover:text-primary-500 transition-colors shrink-0 sm:mr-2" />
        <span className="hidden sm:inline text-xs text-surface-700 select-none whitespace-normal break-words leading-snug pr-2 flex-1 min-w-0 font-medium">
          Search pages, address, erf, AI spatial query, layers
        </span>
      </button>
      <div className="hidden sm:flex items-center gap-1.5 shrink-0 ml-2 pointer-events-none">
        <kbd aria-hidden="true" className="hidden sm:inline-flex items-center gap-0.5 px-1.5 py-0.5 text-[10px] font-mono font-bold text-surface-700 bg-surface-200/60 border border-surface-300/60 rounded shadow-2xs">
          <span>⌘</span>
          <span>K</span>
        </kbd>
      </div>
    </div>
  );

  // Allow map chrome (LeftDiscoveryRail on /app/map, exit bar on /app/map3d)
  // to open the full manifest-driven workspace navigation drawer in one click.
  useEffect(() => {
    const handleOpenWorkspaceMenu = () => setMobileMenuOpen(true);
    window.addEventListener('capewise:open-workspace-menu', handleOpenWorkspaceMenu);
    return () => {
      window.removeEventListener('capewise:open-workspace-menu', handleOpenWorkspaceMenu);
    };
  }, []);

  const isMapRoute = location.pathname.includes('/map') || location.pathname.includes('/map3d');

  // Auto-close the slide-out workspace navigation drawer after route transitions.
  useEffect(() => {
    setMobileMenuOpen(false);
  }, [location.pathname]);

  // Close the mobile navigation drawer when crossing into desktop width on non-map routes
  // so Radix releases its portaled backdrop, focus trap, and scroll lock.
  useEffect(() => {
    if (!mobileMenuOpen || isMapRoute || typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return;
    }
    const mediaQuery = window.matchMedia('(min-width: 768px)');
    if (mediaQuery.matches) {
      setMobileMenuOpen(false);
      return;
    }
    const handleBreakpointChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        setMobileMenuOpen(false);
      }
    };
    mediaQuery.addEventListener('change', handleBreakpointChange);
    return () => mediaQuery.removeEventListener('change', handleBreakpointChange);
  }, [mobileMenuOpen, isMapRoute]);
  // Route in-app commercial checkout events (e.g. SectionalUnitsTab Pro CTA)
  // to self-serve billing for billing admins, toast for non-admins, and /sign-up for guests.
  useCommercialCheckoutRouting(navigate, {
    isAuthenticated: Boolean(user),
    canManageBilling: canManageBilling(profile?.role) || hasPermission('manage_billing'),
    toast,
  });

  if (!isAuthReady) {
    if (isAuthRequiredPath(location.pathname)) {
      return (
        /* eslint-disable-next-line custom-rules/no-raw-fixed-overlay -- Full-viewport auth boot splash screen, not a modal dialog */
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
  }

  const showFullscreenElements = isMapFullscreen && isMapRoute;
  const showDesktopSidebar = !showFullscreenElements && !isMapRoute;
  const activeOperationalBanner = selectOperationalBanner({
    isOnline,
    hasProfileError: Boolean(profileError),
    hasApiError: Boolean(apiError),
  });

  return (
    <AppTitleContext.Provider value={titleContextValue}>
    <AppScrollContainerContext.Provider value={mainScrollContainerRef}>
    <div className="flex h-screen w-screen overflow-hidden bg-surface-50 text-surface-900 font-sans selection:bg-primary-500/20 selection:text-primary-700 dark:selection:text-primary-300 transition-colors duration-200">

      {/* Route-change polite live region (WCAG 2.2 SC 2.4.2 / SPA announcement) */}
      <div
        role="status"
        aria-live="polite"
        aria-atomic="true"
        className="sr-only"
      >
        {routeAnnouncement}
      </div>

      {/* Skip to main content (WCAG 2.1 2.4.1 Bypass Blocks) */}
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[100] focus:rounded-lg focus:bg-primary-700 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-white focus:shadow-lg"
      >
        Skip to main content
      </a>

      {/* 1. Large Screen Collapsible Sidebar Navigator */}
      {showDesktopSidebar && (
        <CollapsibleSidebar 
          isCollapsed={sidebarCollapsed}
          onToggle={() => setSidebarCollapsed(!sidebarCollapsed)}
          className="hidden md:flex" 
        />
      )}

      {/* Mobile & Map-Route Workspace Navigation Drawer (Progressive Disclosure) */}
      <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
        <SheetContent
          side="left"
          hideCloseButton
          aria-modal="true"
          className="w-72 max-w-[85vw] sm:max-w-none p-0 sm:p-0 gap-0 flex flex-col"
        >
          <div className="flex items-center justify-between h-16 px-4 border-b border-border-default shrink-0">
            <SheetTitle className="font-display font-black text-xs tracking-widest text-primary-600 dark:text-primary-500">
              CAPEWISE PORTAL
            </SheetTitle>
            <SheetDescription className="sr-only">
              Workspace navigation links and module switcher.
            </SheetDescription>
            <SheetClose asChild>
              <button
                type="button"
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center p-2 text-fg-secondary hover:text-fg-primary rounded-lg border border-border-control bg-muted hover:bg-muted/80 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
                aria-label="Close workspace navigation"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </SheetClose>
          </div>
          <div className="flex-1 overflow-y-auto">
            <CollapsibleSidebar
              isCollapsed={false}
              onToggle={() => {}}
              onNavigate={() => setMobileMenuOpen(false)}
              className="border-none w-full"
            />
          </div>
        </SheetContent>
      </Sheet>

      {/* 2. Primary Portal Frame Body */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden relative">
        
        {/* Non-dismissible impersonation banner always stays visible when active */}
        <ImpersonationBanner />

        {/* At most one operational banner beneath ImpersonationBanner: offline -> profileError -> apiError */}
        {activeOperationalBanner === 'offline' && (
          <div
            role="alert"
            aria-live="assertive"
            className="bg-state-error-solid text-state-error-on-solid px-4 py-1.5 text-meta font-mono tracking-[0.06em] flex items-center justify-center shrink-0 w-full z-40 border-b border-state-error-border"
          >
            <WifiOff className="w-3.5 h-3.5 mr-2 shrink-0" aria-hidden="true" />
            Working Offline. Map layers and data tables are retrieved from local session cache.
          </div>
        )}

        {activeOperationalBanner === 'profileError' && profileError && (
          <div
            role="alert"
            aria-live="polite"
            className="bg-state-warning-bg border-b border-state-warning-border px-4 sm:px-6 py-2 flex items-center justify-between gap-3 z-40 text-xs font-medium text-state-warning shrink-0"
          >
            <span className="flex items-center gap-2 min-w-0">
              <span className="h-1.5 w-1.5 rounded-full bg-state-warning shrink-0" aria-hidden="true" />
              <span className="truncate">
                We couldn't refresh your workspace permissions right now. Retrying automatically...
              </span>
            </span>
            <button 
              type="button"
              onClick={() => window.location.reload()} 
              className="min-h-[44px] shrink-0 text-xs bg-state-warning/10 hover:bg-state-warning/20 border border-state-warning-border rounded px-3 uppercase tracking-wider font-bold text-state-warning transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring"
            >
              Refresh Session
            </button>
          </div>
        )}

        {activeOperationalBanner === 'apiError' && <ApiErrorBanner />}

        {/* Top Global Command Navigation Header (Jakob's Law) */}
        <header className={cn(
          "shrink-0 border-b border-surface-200 bg-surface-50/90 backdrop-blur-md text-surface-900 items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-6 py-1.5 z-20 transition-all flex-wrap",
          showFullscreenElements
            ? "hidden"
            : "flex min-h-14 sm:min-h-16 h-auto"
        )}>
          {/* Single brand mark: visible on mobile when drawer is closed, and on desktop only when CollapsibleSidebar is not mounted */}
          {!mobileMenuOpen && (
            <Link
              to="/app/map"
              className={cn(
                "min-h-[44px] min-w-[44px] items-center justify-center gap-2.5 rounded-lg px-1 hover:opacity-80 transition-opacity focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--focus-ring)] shrink-0",
                showDesktopSidebar ? "flex md:hidden" : "flex"
              )}
              aria-label="CapeWise GIS — go to map"
            >
              <div className="w-8 h-8 bg-primary-600 rounded-lg flex items-center justify-center text-white shrink-0 shadow-sm">
                <MapPin className="h-4.5 w-4.5" aria-hidden="true" />
              </div>
              <span className="hidden sm:inline font-display font-bold text-surface-900 tracking-tight text-sm shrink-0">CapeWise GIS</span>
            </Link>
          )}

          {/* Smart Analytical Search Box Container with Omni-Search Palette */}
          <div className="flex-1 flex min-w-0 items-center justify-start max-w-xl gap-1.5 sm:gap-3">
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

            {/* Unified Omni-Search & Command Palette Bar (lazy-loaded on interaction or Cmd/Ctrl+K) */}
            <div className="relative shrink-0 sm:flex-1 sm:min-w-[12rem] max-w-full sm:max-w-md z-50">
              {omniSearchState.loaded ? (
                <Suspense fallback={searchTriggerFallback}>
                  <OmniSearchPalette
                    defaultOpen={omniSearchState.defaultOpen}
                    initialOpenDetail={omniSearchState.openDetail}
                    activeLayers={activeLayers}
                    onToggleLayer={mapLayerStore.toggleLayer}
                    onSelectResult={(hit) => {
                      if (isMapRoute) return;
                      const validCoords = extractValidLngLat(
                        hit.center ??
                          (typeof hit.lng === 'number' && typeof hit.lat === 'number'
                            ? [hit.lng, hit.lat]
                            : hit.geometry?.coordinates),
                      );
                      if (validCoords) {
                        const [lng, lat] = validCoords;
                        const parcel: ParcelRecord = {
                          ...hit,
                          id: hit.objectID || hit.id,
                          erfNumber: hit.erfNumber || hit.name || String(hit.objectID || hit.id || ''),
                          allotmentArea: hit.allotmentArea || hit.suburb || 'Cape Town',
                          center: { lng, lat },
                        };
                        navigate('/app/map', { state: buildParcelFocusHandoff({ parcel }) });
                      }
                    }}
                  />
                </Suspense>
              ) : (
                searchTriggerFallback
              )}
            </div>
            
          </div>

          {/* Top-Right action items list */}
          <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
            {/* Unified Connectivity Health & Projection Pill */}
            <button
              type="button"
              className={cn(
                "hidden sm:inline-flex min-h-[44px] items-center gap-1.5 rounded-full px-3 py-1 text-meta font-semibold border transition-colors cursor-pointer select-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring shrink-0",
                !isOnline
                  ? "bg-state-error-bg text-state-error border-state-error-border hover:bg-state-error/15"
                  : isCachedSync
                    ? "bg-state-warning-bg text-state-warning border-state-warning-border hover:bg-state-warning/15"
                    : "bg-state-success-bg text-state-success border-state-success-border hover:bg-state-success/15"
              )}
              onClick={handleConnectivityCheck}
              title="Click to re-check geospatial gateways"
              aria-label={!isOnline ? "Offline EPSG:4326 — click to re-check gateways" : isCachedSync ? "Cached sync EPSG:4326 — click to re-check gateways" : "Live sync EPSG:4326 — click to re-check gateways"}
            >
              {!isOnline ? (
                <>
                  <WifiOff className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Offline</span>
                </>
              ) : isCachedSync ? (
                <>
                  <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Cached sync</span>
                </>
              ) : (
                <>
                  <Wifi className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Live sync</span>
                </>
              )}
              <span className="hidden lg:inline opacity-60" aria-hidden="true">|</span>
              <span className="hidden lg:inline font-mono" title="WGS84 Geographic Coordinate System">EPSG:4326</span>
            </button>
            <span id={connectivityDescId} className="sr-only">
              Click to re-check geospatial gateways
            </span>

            {/* Global Reduced-Motion Pause/Resume Toggle */}
            <MotionToggle />

            {/* Global Light/Dark Theme Switcher */}
            <ThemeToggle />

            {/* Inline Watchlist Alerts Popover (lazy-loaded for authenticated users only) */}
            {Boolean(user) && (
              <Suspense
                fallback={
                  <button
                    type="button"
                    disabled
                    className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-surface-600 p-2.5 rounded-lg border border-surface-200 bg-surface-50 relative shrink-0"
                    title="Watchlist alerts"
                    aria-label="Watchlist alerts"
                  >
                    <Bell className="h-4 w-4" aria-hidden="true" />
                  </button>
                }
              >
                <WatchlistAlertsPopover unreadCount={unreadCount} />
              </Suspense>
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
                  className="hidden sm:inline-flex min-h-[44px] items-center justify-center rounded-lg bg-primary-fill text-fg-on-primary hover:bg-primary-fill-hover px-3.5 text-xs sm:text-sm font-semibold shadow-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring whitespace-nowrap"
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
                      <span className="h-8 w-8 rounded-full bg-surface-100 dark:bg-surface-200 border border-surface-200 dark:border-surface-300 text-primary-700 dark:text-primary-300 font-mono flex items-center justify-center text-xs font-bold shadow-sm hover:border-surface-300 transition-colors uppercase">
                        {user?.displayName?.charAt(0) || user?.email?.charAt(0) || 'U'}
                      </span>
                    )}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56 bg-elevated border border-border-default/80 shadow-xl p-0">
                  <div className="px-4 py-3 border-b border-border-default">
                    <p className="text-xs font-medium text-fg-primary">
                      {user?.displayName || user?.email || 'User'}
                    </p>
                    <p className="text-[10px] text-fg-secondary truncate">
                      {user?.email || '—'}
                    </p>
                  </div>
                  <div className="px-4 py-2 text-[11px] text-fg-secondary border-b border-border-default/50">
                    {formatRoleLabel(profile?.role)} · {profile ? formatWorkspaceLabel({ tenantName: profile.tenantName, tenantId: profile.tenantId, fallback: 'Personal workspace' }) : 'Loading…'}
                  </div>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => navigate('/app/profile')} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <span className="h-4 w-4 shrink-0 text-fg-secondary">👤</span>
                    <span>Profile &amp; Settings</span>
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate('/support')} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-fg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <HelpCircle className="h-4 w-4 shrink-0 text-fg-secondary" aria-hidden="true" />
                    <span>Help &amp; Support</span>
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={handleSignOut} className="cursor-pointer gap-2 min-h-[44px] px-3 py-2 text-state-error focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus-ring">
                    <span className="h-4 w-4 shrink-0 text-state-error">🚪</span>
                    <span>Sign out</span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            )}
          </div>
        </header>

        {/* Dynamic Outlet Route Layout rendering */}
        <main id="main-content" role="main" tabIndex={-1} className="flex-1 relative overflow-hidden flex bg-surface-100 text-surface-900 transition-colors duration-200">
          <div
            ref={mainScrollContainerRef}
            data-scroll-padding-container="true"
            className="flex-1 relative overflow-y-auto overflow-x-hidden h-full flex flex-col scroll-pad-has-bottom-bar"
          >
            <RouteErrorBoundary
              shellName="app-layout"
              fallbackRoute="/app/map"
              fallbackRouteLabel="Return to Map"
            >
              <Suspense fallback={
                <PageLoadingState
                  heading="Loading spatial workspace"
                  message="Retrieving spatial workspace..."
                  className="absolute inset-0 bg-surface-50"
                  contentClassName="gap-3"
                  spinnerClassName="border-2 border-primary-500 border-t-transparent"
                  messageClassName="text-xs font-mono text-surface-500 mt-0"
                />
              }>
                <Outlet />
              </Suspense>
            </RouteErrorBoundary>
          </div>
          
          {/* Spatial compare drawer list slider (lazy-loaded when compare tray has items) */}
          {compareItems.length > 0 && (
            <Suspense fallback={null}>
              <CompareTray />
            </Suspense>
          )}
        </main>
      </div>

    </div>
    </AppScrollContainerContext.Provider>
    </AppTitleContext.Provider>
  );
};