/**
 * ============================================================
 * @license
 * SPDX-License-Identifier: Apache-2.0
 * ============================================================
 * FILE: src/App.tsx
 * PURPOSE:
 *   Root React component for the CapeWise client. Defines the
 *   provider tree and routing (public + app routes) with
 *   lazy-loaded pages, role-based index redirect, and Google Maps
 *   APIProvider wiring.
 *
 * RESPONSIBILITIES:
 *   - Compose global providers (auth, theme, workspace, compare, connection health, impersonation)
 *   - Declare public and app routes with lazy imports + Suspense fallback
 *   - Redirect the index path based on the user's role (IndexRedirect)
 *   - Wrap map-dependent pages in the Google Maps APIProvider
 *
 * ARCHITECTURE ROLE:
 *   Application shell / routing entry point that everything else
 *   mounts into.
 *
 * KEY ELEMENTS:
 *   - App (default export)
 *   - IndexRedirect
 *   - Lazy page imports (PublicLayout, MapPage, AdminLayout, ...)
 *   - LoadingFallback
 *   - MotionPreferenceProvider (global CSS reduced-motion root provider)
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - Context providers: Auth, Workspace, Theme, Compare, ConnectionHealth, Impersonation, MotionPreference
 *   - env: VITE_GA4_MEASUREMENT_ID
 *
 * DATA FLOW:
 *   Input:
 *     Auth/profile + workspace context, URL path
 *   Output:
 *     Routed UI tree wrapped in providers, Google Maps APIProvider
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Mounted public /micro-developer SSRU & PT1/PT2 yield screener
 *     route (lazy-loaded MicroDeveloperScreenerPage) under AppRouteShell.
 *   - 2026-12-30: Removed services/arrears from APP_ROUTE_COMPONENTS so
 *     /app/services/arrears redirects to /app/services/billing via
 *     renderManifestRouteElement, passing redirectedFrom in router state.
 *   - 2026-11-29 (landmark contract): LoadingFallback no longer renders a
 *     <main>. It is the fallback of the outer <Suspense> that wraps <Routes>,
 *     so it mounts INSIDE the layout's landmark. PublicLayout has no inner
 *     boundary of its own, so every public-route lazy swap nested a second
 *     <main role="main"> inside PublicLayout's <main id="main-content"> —
 *     two simultaneous main landmarks, the landmark-one-main audit failure.
 *     AppLayout was unaffected because it suspends inside its own <main>
 *     (src/layouts/AppLayout.tsx:475) with a plain <div> fallback. Ownership
 *     of a landmark belongs to the layout, never to a Suspense fallback. The
 *     fallback keeps its accessible loading state via role="status" +
 *     aria-live="polite". Guarded by
 *     scripts/qa/verify-main-landmark-contract.test.mjs.
 *   - 2026-11-29 (Wave 3 sweep case 3): the app-level loading spinner moved from
 *     border-emerald-500 to border-primary-500. The spinner is brand chrome, not a
 *     success signal, so it must not map to state-success. primary-500 flips with
 *     the theme (#006699 light / #56b7e4 dark), so the 3:1 non-text bar holds on
 *     both the light and dark loading surface. Classification artifact:
 *     .antigravity/waves/PALETTE-CLASSIFICATION-2026-11-29.md
 *   - 2026-11-27 (CAPE-001): mounted SeoHeroRouteGate inside BrowserRouter so the
 *     static #seo-identity hero band is suppressed on every non-home route,
 *     including client-side navigation (index.html's one-shot inline script
 *     could not cover SPA transitions).
 *   - 2026-11-12: /app/team route now wrapped in RequireRole allowedRoles={["tenant_admin","super_admin"]}.
 *   - 2026-10-17: Gate privileged route components before mounting them;
 *     role checks use resolved claims and never email addresses.
 *   - Licensed under Apache-2.0 (see @license / SPDX header above)
 *   - Pages are lazy-loaded to keep the initial bundle small
 *   - Uses stable weekly version for Google Maps APIProvider to avoid alpha deprecation errors.
 *   - TRACK R1: /app/feature-verification redirects to /app/verification (hide-not-delete dedup, both paths resolve)
 *   - TRACK R4: /app/library added (unified Library); 5 Studio routes kept as deep-links
 *   - Added root aliases (/admin-dashboard, /admin-tenants, /admin-users, /admin-roles, /admin-impersonation-logs) redirecting to /app/admin-* routes
 *   - Wrapped provider tree in MotionConfig reducedMotion="user" for WCAG 2.3.3 prefers-reduced-motion compliance (Workstream E, 2026-09-04)
 *   - 2026-09-05 perf: AppLayout + 6 non-landing public pages converted to
 *     React.lazy (landing initial chunk); maps diagnostics + /api/health ping
 *     gated to /app/* so public routes paint without that cost.
 *   - 2026-09-07 perf: Removed redundant /api/health probe on /app/* navigation
 *     to prevent duplicate network contention during initial route paint.
 *   - 2026-09-08: Mounted ProfileProvider inside AuthProvider to consolidate 36 callsites into a single shared onSnapshot listener; decoupled /app/map from TenantAuthGuard for public-first guest map access per Decision D-01.
 *   - 2026-09-14: Added /signin and /signup redirect aliases to /sign-in and /sign-up for URL resilience.
 *   - 2026-10-27: Mounted /app/appeals route with ValuationAppealsPage, remediating DEFECT-M2-001 (orphan LeftDiscoveryRail link).
 *   - 2026-12-30: Replaced bare <Navigate> aliases for /signin, /login, /signup, and /pricing
 *     with PreserveRouteRedirect so query parameters and router state survive redirects.
 *   - 2026-11-01: Mounted /verify and /verify/:sealId under PublicLayout with VerifyReportPage
 *     (PBI-033). The page shipped unreferenced; without these routes the public seal
 *     verification surface was unreachable dead code.
 *
 * AI AGENT NOTES:
 *   - Keep page imports dynamic (React.lazy)
 *   - Design tokens live in src/index.css; don't create parallel theme files
 *   - Never delete routes for dedup; use Navigate redirects + sidebar hide/gate only
 * ============================================================
 */
import React, { useEffect, lazy, Suspense } from 'react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router';
import { PublicLayout } from './layouts/PublicLayout';
import { AuthProvider, ensureAuthInitialized, isAuthRequiredPath } from '@/contexts/AuthContext';
import { MotionPreferenceProvider } from '@/contexts/MotionPreferenceContext';
import { ThemeProvider } from '@/contexts/ThemeContext';
import { OverlayRegistryProvider } from '@/contexts/OverlayRegistryContext';
import { APP_ROUTE_TABLE, type AppRouteTableEntry } from '@/config/appRouteTable';
import { PreserveRouteRedirect } from '@/components/routing/PreserveRouteRedirect';
import { PageLoadingState } from '@/components/ui/PageLoadingState';

// Pre-mount Toaster unconditionally at app root so Radix ToastProvider and
// ToastViewport are in the DOM before any toast is dispatched (WCAG 2.2 SC 4.1.3),
// while keeping vendor-toast off the landing page's eager modulepreload budget.
const Toaster = lazy(() =>
  import('@/components/ui/Toaster').then(m => ({ default: m.Toaster }))
);

// Route-split (2026-09-05 perf workstream + route-scoped provider shells):
// the authenticated provider shell (/app/*), the /sources* health shell,
// LandingPage (/), and every other public page load on demand behind the root
// Suspense fallback so the root entry chunk stays lean and never preloads
// vendor-motion on non-motion routes. AppRouteShell (which mounts Profile,
// Workspace, ConnectionHealth, Compare, Environmental, Impersonation, and
// AppLayout) only loads on /app/* routes.
const LandingPage = lazy(() => import('@/pages/Landing').then(m => ({ default: m.LandingPage })));
const AppRouteShell = lazy(() =>
  import('./layouts/AppRouteShell').then(m => ({ default: m.AppRouteShell }))
);
const SourcesHealthLayout = lazy(() =>
  import('./layouts/SourcesHealthLayout').then(m => ({ default: m.SourcesHealthLayout }))
);
const AppIndexRedirect = lazy(() =>
  import('@/components/AppIndexRedirect').then(m => ({ default: m.AppIndexRedirect }))
);
const TenantAuthGuard = lazy(() =>
  import('@/components/TenantAuthGuard').then(m => ({ default: m.TenantAuthGuard }))
);
const RequireAuth = lazy(() =>
  import('@/components/RequireAuth').then(m => ({ default: m.RequireAuth }))
);
const RequireRole = lazy(() =>
  import('@/components/RequireRole').then(m => ({ default: m.RequireRole }))
);
const SignInPage = lazy(() => import('@/pages/SignInPage').then(m => ({ default: m.SignInPage })));
const SignUpPage = lazy(() => import('@/pages/SignUpPage').then(m => ({ default: m.SignUpPage })));
const JoinPage = lazy(() => import('@/pages/JoinPage').then(m => ({ default: m.JoinPage })));
const RegisterTenantPage = lazy(() => import('@/pages/RegisterTenantPage').then(m => ({ default: m.RegisterTenantPage })));
const SourcesPage = lazy(() => import('@/pages/SourcesPage').then(m => ({ default: m.SourcesPage })));
const SourceDetailPage = lazy(() => import('@/pages/SourceDetailPage').then(m => ({ default: m.SourceDetailPage })));
const VerifyReportPage = lazy(() =>
  import('@/pages/VerifyReportPage').then(m => ({ default: m.VerifyReportPage }))
);
const NotFoundPage = lazy(() =>
  import('@/pages/NotFoundPage').then(m => ({ default: m.NotFoundPage }))
);
const PrivacyPage = lazy(() =>
  import('@/pages/PrivacyPage').then(m => ({ default: m.PrivacyPage }))
);
const SupportPage = lazy(() =>
  import('@/pages/SupportPage').then(m => ({ default: m.SupportPage }))
);
const RatesCalculatorPage = lazy(() =>
  import('@/pages/RatesCalculatorPage').then(m => ({ default: m.RatesCalculatorPage }))
);
const SecondDwellingScreenerPage = lazy(() =>
  import('@/pages/SecondDwellingScreenerPage').then(m => ({ default: m.SecondDwellingScreenerPage }))
);
const MicroDeveloperScreenerPage = lazy(() =>
  import('@/pages/MicroDeveloperScreenerPage').then(m => ({ default: m.MicroDeveloperScreenerPage }))
);
const StrScreenerPage = lazy(() =>
  import('@/pages/StrScreenerPage').then(m => ({ default: m.StrScreenerPage }))
);
const GridCapacityScreenerPage = lazy(() =>
  import('@/pages/GridCapacityScreenerPage').then(m => ({ default: m.GridCapacityScreenerPage }))
);
const DevelopersPage = lazy(() =>
  import('@/pages/DevelopersPage').then(m => ({ default: m.DevelopersPage }))
);
const CadPreviewPage = lazy(() =>
  import('@/pages/CadPreviewPage').then(m => ({ default: m.CadPreviewPage }))
);
const SellReadyPage = lazy(() =>
  import('@/pages/SellReadyPage').then(m => ({ default: m.SellReadyPage }))
);
const HospitalityScreenerPage = lazy(() =>
  import('@/pages/HospitalityScreenerPage').then(m => ({ default: m.HospitalityScreenerPage }))
);
const LiquorScreenerPage = lazy(() =>
  import('@/pages/LiquorScreenerPage').then(m => ({ default: m.LiquorScreenerPage }))
);
const WaterResilienceScreenerPage = lazy(() =>
  import('@/pages/WaterResilienceScreenerPage').then(m => ({
    default: m.WaterResilienceScreenerPage,
  }))
);
const SemigrationScreenerPage = lazy(() =>
  import('@/pages/SemigrationScreenerPage').then(m => ({ default: m.SemigrationScreenerPage }))
);
const WayleaveScreenerPage = lazy(() =>
  import('@/pages/WayleaveScreenerPage').then(m => ({ default: m.WayleaveScreenerPage }))
);
const AdaptiveReuseScreenerPage = lazy(() =>
  import('@/pages/AdaptiveReuseScreenerPage').then(m => ({
    default: m.AdaptiveReuseScreenerPage,
  }))
);
const InclusionaryScreenerPage = lazy(() =>
  import('@/pages/InclusionaryScreenerPage').then(m => ({ default: m.InclusionaryScreenerPage }))
);
const PaiaPage = lazy(() =>
  import('@/pages/PaiaPage').then(m => ({ default: m.PaiaPage }))
);
const TermsPage = lazy(() =>
  import('@/pages/TermsPage').then(m => ({ default: m.TermsPage }))
);
const PilotInterestPage = lazy(() =>
  import('@/pages/PilotInterestPage').then(m => ({ default: m.PilotInterestPage }))
);
const CommercialSuccessPage = lazy(() =>
  import('@/pages/CommercialSuccessPage').then(m => ({ default: m.CommercialSuccessPage }))
);
const CommercialCancelPage = lazy(() =>
  import('@/pages/CommercialCancelPage').then(m => ({ default: m.CommercialCancelPage }))
);
const ReportRecoveryPage = lazy(() =>
  import('@/pages/ReportRecoveryPage').then(m => ({ default: m.ReportRecoveryPage }))
);

const DashboardPage = lazy(() => import('@/pages/app/DashboardPage').then(m => ({ default: m.DashboardPage })));
const MapPage = lazy(() => import('@/pages/app/MapPage').then(m => ({ default: m.MapPage })));
const ProjectsPage = lazy(() => import('@/pages/app/ProjectsPage').then(m => ({ default: m.ProjectsPage })));
const SavedMapsPage = lazy(() => import('@/pages/app/SavedMapsPage').then(m => ({ default: m.SavedMapsPage })));
const BookmarksPage = lazy(() => import('@/pages/app/BookmarksPage').then(m => ({ default: m.BookmarksPage })));
const WatchlistsPage = lazy(() => import('@/pages/app/WatchlistsPage').then(m => ({ default: m.WatchlistsPage })));
const ImportPage = lazy(() => import('@/pages/app/ImportPage').then(m => ({ default: m.ImportPage })));
const DrawingsPage = lazy(() => import('@/pages/app/DrawingsPage').then(m => ({ default: m.DrawingsPage })));
const AnnotationsPage = lazy(() => import('@/pages/app/AnnotationsPage').then(m => ({ default: m.AnnotationsPage })));
const Map3DPage = lazy(() => import('@/pages/app/Map3DPage').then(m => ({ default: m.default || m.Map3DPage })));
const ProjectDetailPage = lazy(() => import('@/pages/app/ProjectDetailPage').then(m => ({ default: m.ProjectDetailPage })));
const ParcelDetailPage = lazy(() => import('@/pages/app/ParcelDetailPage').then(m => ({ default: m.ParcelDetailPage })));
const SuburbIndexPage = lazy(() => import('@/pages/app/SuburbIndexPage').then(m => ({ default: m.SuburbIndexPage })));
const ServicesValuationsPage = lazy(() => import('@/pages/app/ServicesValuationsPage').then(m => ({ default: m.ServicesValuationsPage })));
const BillingExplorerPage = lazy(() => import('@/pages/app/BillingExplorerPage').then(m => ({ default: m.BillingExplorerPage })));
const AreaDetailPage = lazy(() => import('@/pages/app/AreaDetailPage').then(m => ({ default: m.AreaDetailPage })));
const ComparePage = lazy(() => import('@/pages/app/ComparePage').then(m => ({ default: m.ComparePage })));
const ProfilePage = lazy(() => import('@/pages/app/ProfilePage').then(m => ({ default: m.ProfilePage })));
const TenantUsersPage = lazy(() => import('@/pages/app/TenantUsersPage').then(m => ({ default: m.TenantUsersPage })));
const TenantAddUserPage = lazy(() => import('@/pages/app/TenantAddUserPage').then(m => ({ default: m.TenantAddUserPage })));
const TenantUserRolePage = lazy(() => import('@/pages/app/TenantUserRolePage').then(m => ({ default: m.TenantUserRolePage })));
const TenantRolesPage = lazy(() => import('@/pages/app/TenantRolesPage').then(m => ({ default: m.TenantRolesPage })));
const TenantRoleEditPage = lazy(() => import('@/pages/app/TenantRoleEditPage').then(m => ({ default: m.TenantRoleEditPage })));
const TenantPermissionsPage = lazy(() => import('@/pages/app/TenantPermissionsPage').then(m => ({ default: m.TenantPermissionsPage })));
const TenantSettingsPage = lazy(() => import('@/pages/app/TenantSettingsPage').then(m => ({ default: m.TenantSettingsPage })));
const DataStatusDashboard = lazy(() => import('@/pages/app/DataStatusDashboard').then(m => ({ default: m.DataStatusDashboard })));
const TasksPage = lazy(() => import('@/pages/app/TasksPage').then(m => ({ default: m.TasksPage })));
const AnalyticsPage = lazy(() => import('@/pages/app/AnalyticsPage').then(m => ({ default: m.AnalyticsPage })));
const FeatureVerificationPage = lazy(() => import('@/pages/app/FeatureVerificationPage').then(m => ({ default: m.FeatureVerificationPage })));
const DealsPage = lazy(() => import('@/pages/app/DealsPage'));
const PlanningPage = lazy(() => import('@/pages/app/PlanningPage').then(m => ({ default: m.PlanningPage })));
const LibraryPage = lazy(() => import('@/pages/app/LibraryPage').then(m => ({ default: m.LibraryPage })));

const SuperAdminDashboard = lazy(() => import('@/pages/app/SuperAdminDashboard').then(m => ({ default: m.SuperAdminDashboard })));
const TenantsPage = lazy(() => import('@/pages/app/TenantsPage').then(m => ({ default: m.TenantsPage })));
const SuperAdminUsersPage = lazy(() => import('@/pages/app/SuperAdminUsersPage').then(m => ({ default: m.SuperAdminUsersPage })));
const SuperAdminRolesPage = lazy(() => import('@/pages/app/SuperAdminRolesPage').then(m => ({ default: m.SuperAdminRolesPage })));
const ImpersonationLogsPage = lazy(() => import('@/pages/app/ImpersonationLogsPage').then(m => ({ default: m.ImpersonationLogsPage })));
const TenantDashboard = lazy(() => import('@/pages/app/TenantDashboard').then(m => ({ default: m.TenantDashboard })));
const HeritagePage = lazy(() => import('@/pages/app/HeritagePage').then(m => ({ default: m.HeritagePage })));
const ValuationAppealsPage = lazy(() => import('@/pages/app/ValuationAppealsPage').then(m => ({ default: m.ValuationAppealsPage })));
const SolarPage = lazy(() => import('@/pages/app/SolarPage').then(m => ({ default: m.SolarPage })));
const EnergyWheelingPage = lazy(() => import('@/pages/app/EnergyWheelingPage').then(m => ({ default: m.EnergyWheelingPage })));
const RezoningWizard = lazy(() => import('@/pages/planning/RezoningWizard').then(m => ({ default: m.RezoningWizard })));
const WorkspacesPage = lazy(() => import('@/pages/admin/WorkspacesPage').then(m => ({ default: m.WorkspacesPage })));

const APP_ROUTE_COMPONENTS: Readonly<Record<string, React.ComponentType>> = {
  map: MapPage,
  map3d: Map3DPage,
  analytics: AnalyticsPage,
  dashboard: DashboardPage,
  planning: PlanningPage,
  'admin-dashboard': SuperAdminDashboard,
  'admin-tenants': TenantsPage,
  'admin-users': SuperAdminUsersPage,
  'admin-roles': SuperAdminRolesPage,
  'admin-impersonation-logs': ImpersonationLogsPage,
  'tenant-dashboard': TenantDashboard,
  projects: ProjectsPage,
  'projects/:projectId': ProjectDetailPage,
  tasks: TasksPage,
  team: TenantUsersPage,
  'team/invite': TenantAddUserPage,
  'team/:uid/edit': TenantUserRolePage,
  roles: TenantRolesPage,
  'roles/new': TenantRoleEditPage,
  'roles/:roleId/edit': TenantRoleEditPage,
  permissions: TenantPermissionsPage,
  settings: TenantSettingsPage,
  drawings: DrawingsPage,
  annotations: AnnotationsPage,
  bookmarks: BookmarksPage,
  watchlists: WatchlistsPage,
  import: ImportPage,
  'saved-maps': SavedMapsPage,
  'parcel/:parcelId': ParcelDetailPage,
  deals: DealsPage,
  suburbs: SuburbIndexPage,
  'services/billing': BillingExplorerPage,
  'services/valuations': ServicesValuationsPage,
  'areas/:areaId': AreaDetailPage,
  compare: ComparePage,
  verification: FeatureVerificationPage,
  profile: ProfilePage,
  'data-status': DataStatusDashboard,
  library: LibraryPage,
  heritage: HeritagePage,
  appeals: ValuationAppealsPage,
  solar: SolarPage,
  'energy-wheeling': EnergyWheelingPage,
  'planning/wizard': RezoningWizard,
  workspaces: WorkspacesPage,
};

const PUBLIC_APP_ROUTES = APP_ROUTE_TABLE.filter((route) => route.guard === 'public');
const PROTECTED_APP_ROUTES = APP_ROUTE_TABLE.filter((route) => route.guard !== 'public');

function renderManifestRouteElement(route: AppRouteTableEntry): React.ReactElement {
  if (route.disposition === 'redirect' && route.redirectTo) {
    return (
      <Navigate
        to={route.redirectTo}
        replace
        state={{ redirectedFrom: route.fullPath }}
      />
    );
  }

  const Component = APP_ROUTE_COMPONENTS[route.path];
  if (!Component) {
    return <NotFoundPage />;
  }

  if (route.path === 'map3d') {
    return (
      <Suspense fallback={
        <PageLoadingState
          heading="Loading 3D map workspace"
          className="h-screen w-full bg-surface-900"
          spinnerClassName="border-primary-500"
        />
      }>
        <Component />
      </Suspense>
    );
  }

  if (route.guard === 'public') {
    return <Component />;
  }

  if (route.guard === 'role' && route.allowedRoles && route.allowedRoles.length > 0) {
    return (
      <RequireAuth>
        <RequireRole allowedRoles={route.allowedRoles}>
          <Component />
        </RequireRole>
      </RequireAuth>
    );
  }

  return (
    <RequireAuth>
      <Component />
    </RequireAuth>
  );
}

const LoadingFallback = () => (
  <PageLoadingState
    role="status"
    aria-live="polite"
    heading="Loading CapeWise"
    message="Loading module..."
    className="h-full w-full bg-surface-50"
    spinnerClassName="mb-2"
    messageClassName="mt-0"
  />
);

/**
 * Triggers on-demand Firebase Auth hydration during client-side navigation
 * from cold public routes into /app/*, /admin-*, or auth pages (/sign-in,
 * /sign-up, /register-tenant).
 */
const AuthRouteTrigger = () => {
  const location = useLocation();
  useEffect(() => {
    if (isAuthRequiredPath(location.pathname)) {
      void ensureAuthInitialized();
    }
  }, [location.pathname]);
  return null;
};

/**
 * CAPE-001 + ADM-009: removes the static pre-hydration `#seo-identity` shell
 * once React mounts `#root` (PublicLayout + HeroCopy own the single live
 * `<header>` and `<h1>` on `/`, so keeping `#seo-identity` mounted after
 * hydration duplicated `<h1>`, pushed the sticky header down, and failed
 * landmark uniqueness). Non-JS crawlers still receive `#seo-identity` from
 * static `index.html`.
 */
const SeoHeroRouteGate = () => {
  const location = useLocation();
  React.useLayoutEffect(() => {
    const el = document.getElementById('seo-identity');
    if (!el) return;
    el.remove();
  }, [location.pathname]);
  return null;
};

export default function App() {
  useEffect(() => {
    const el = document.getElementById('debug-initial-load');
    if (el) el.remove();
  }, []);
  
  return (
    <MotionPreferenceProvider>
      <AuthProvider>
          <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
          <OverlayRegistryProvider>
            <Suspense fallback={null}>
              <Toaster />
            </Suspense>
            <BrowserRouter>
              {/* Trigger Firebase auth hydration on SPA transitions to /app/* or auth routes */}
              <AuthRouteTrigger />
              {/* CAPE-001 + ADM-009: suppress the static SEO hero band on every
                  non-home route, including client-side navigation. */}
              <SeoHeroRouteGate />
              <Suspense fallback={<LoadingFallback />}>
                <Routes>
                  {/* Public Routes */}
                  <Route element={<PublicLayout />}>
                    <Route path="/" element={<LandingPage />} />
                    <Route path="/sign-in" element={<SignInPage />} />
                    <Route path="/signin" element={<PreserveRouteRedirect to="/sign-in" />} />
                    <Route path="/login" element={<PreserveRouteRedirect to="/sign-in" />} />
                    <Route path="/sign-up" element={<SignUpPage />} />
                    <Route path="/signup" element={<PreserveRouteRedirect to="/sign-up" />} />
                    <Route path="/join" element={<JoinPage />} />
                    <Route path="/register-tenant" element={<RegisterTenantPage />} />
                    <Route element={<SourcesHealthLayout />}>
                      <Route path="/sources" element={<SourcesPage />} />
                      <Route path="/sources/:sourceId" element={<SourceDetailPage />} />
                    </Route>
                    <Route path="/pricing" element={<PreserveRouteRedirect to="/" hash="#pricing" />} />
                    <Route path="/grid-capacity" element={<GridCapacityScreenerPage />} />
                    <Route path="/developers" element={<DevelopersPage />} />
                    <Route path="/cad-preview" element={<CadPreviewPage />} />
                    <Route path="/sell-ready" element={<SellReadyPage />} />
                    <Route path="/privacy" element={<PrivacyPage />} />
                    <Route path="/paia" element={<PaiaPage />} />
                    <Route path="/terms" element={<TermsPage />} />
                    <Route path="/support" element={<SupportPage />} />
                    <Route path="/support/report-recovery" element={<ReportRecoveryPage />} />
                    <Route path="/commercial/success" element={<CommercialSuccessPage />} />
                    <Route path="/commercial/cancel" element={<CommercialCancelPage />} />
                    <Route path="/pilot" element={<PilotInterestPage />} />
                    {/* QA-F-006 / ADR-QA-013: unknown paths render an honest
                        404 instead of silently redirecting to the landing page. */}
                    <Route path="*" element={<NotFoundPage />} />
                  </Route>

                  {/* Interactive Public Tools - Guest-compatible adaptive AppLayout shell */}
                  <Route element={<AppRouteShell />}>
                    {/* Public cryptographic seal verification (PBI-033 / FEAT-PERM-004) */}
                    <Route path="/verify" element={<VerifyReportPage />} />
                    <Route path="/verify/:sealId" element={<VerifyReportPage />} />
                    <Route path="/rates" element={<RatesCalculatorPage />} />
                    <Route path="/second-dwelling" element={<SecondDwellingScreenerPage />} />
                    <Route path="/micro-developer" element={<MicroDeveloperScreenerPage />} />
                    <Route path="/str-screener" element={<StrScreenerPage />} />
                    <Route path="/hospitality-screener" element={<HospitalityScreenerPage />} />
                    <Route path="/liquor-screener" element={<LiquorScreenerPage />} />
                    <Route path="/water-resilience" element={<WaterResilienceScreenerPage />} />
                    <Route path="/semigration-screener" element={<SemigrationScreenerPage />} />
                    <Route path="/wayleave-screener" element={<WayleaveScreenerPage />} />
                    <Route path="/inclusionary-housing" element={<InclusionaryScreenerPage />} />
                    <Route path="/adaptive-reuse" element={<AdaptiveReuseScreenerPage />} />
                  </Route>

                  {/* App Routes - Driven by APP_ROUTE_MANIFEST (map & map3d are public-first; workspace/tenant suites are protected) */}
                  <Route path="/app" element={<AppRouteShell />}>
                    <Route index element={<AppIndexRedirect />} />
                      {PUBLIC_APP_ROUTES.map((route) => (
                        <Route
                          key={route.path}
                          path={route.path}
                          element={renderManifestRouteElement(route)}
                        />
                      ))}

                      {/* Protected Tenant Workspace Routes */}
                      <Route element={<TenantAuthGuard><Outlet /></TenantAuthGuard>}>
                        {PROTECTED_APP_ROUTES.map((route) => (
                          <Route
                            key={route.path}
                            path={route.path}
                            element={renderManifestRouteElement(route)}
                          />
                        ))}
                      </Route>
                    </Route>

                    {/* Direct root aliases for admin routes */}
                    <Route path="/admin-dashboard" element={<Navigate to="/app/admin-dashboard" replace />} />
                    <Route path="/admin-tenants" element={<Navigate to="/app/admin-tenants" replace />} />
                    <Route path="/admin-users" element={<Navigate to="/app/admin-users" replace />} />
                    <Route path="/admin-roles" element={<Navigate to="/app/admin-roles" replace />} />
                    <Route path="/admin-impersonation-logs" element={<Navigate to="/app/admin-impersonation-logs" replace />} />

                  {/* Catch-all now lives inside PublicLayout (QA-F-006). */}
                </Routes>
              </Suspense>
            </BrowserRouter>
          </OverlayRegistryProvider>
          </ThemeProvider>
      </AuthProvider>
    </MotionPreferenceProvider>
  );
}
