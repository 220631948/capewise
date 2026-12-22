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
 *   - MotionConfig (reducedMotion="user" wrapper)
 *
 * DEPENDENCIES:
 *   - react, react-router
 *   - Context providers: Auth, Workspace, Theme, Compare, ConnectionHealth, Impersonation
 *   - env: VITE_GA4_MEASUREMENT_ID
 *   - motion/react (MotionConfig)
 *
 * DATA FLOW:
 *   Input:
 *     Auth/profile + workspace context, URL path
 *   Output:
 *     Routed UI tree wrapped in providers, Google Maps APIProvider
 *
 * CHANGE NOTES:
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
import { MotionConfig } from 'motion/react';
import { BrowserRouter, Routes, Route, Navigate, Outlet, useLocation } from 'react-router';
import { PublicLayout } from './layouts/PublicLayout';
import { LandingPage } from '@/pages/Landing';
import { AuthProvider, ensureAuthInitialized } from '@/contexts/AuthContext';
import { ProfileProvider } from '@/contexts/useProfile';
import { RequireAuth } from '@/components/RequireAuth';
import { RequireRole } from '@/components/RequireRole';
import { EnvironmentalProvider } from '@/contexts/EnvironmentalContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';
import { ImpersonationProvider } from '@/contexts/ImpersonationContext';
import { CompareProvider } from '@/contexts/CompareContext';
import { TenantAuthGuard } from '@/components/TenantAuthGuard';

// Route-split (2026-09-05 perf workstream): the authenticated shell and every
// non-landing public page load on demand behind the root Suspense fallback so
// the landing (/) initial chunk stays lean (LCP/TBT). PublicLayout +
// LandingPage remain eager; AppLayout (which pulls OmniSearchPalette ->
// algolia + firebase/ai + turf) only loads on /app/* routes.
const AppLayout = lazy(() => import('./layouts/AppLayout').then((m) => ({ default: m.AppLayout })));
const SignInPage = lazy(() =>
  import('@/pages/SignInPage').then((m) => ({ default: m.SignInPage }))
);
const SignUpPage = lazy(() =>
  import('@/pages/SignUpPage').then((m) => ({ default: m.SignUpPage }))
);
const RegisterTenantPage = lazy(() =>
  import('@/pages/RegisterTenantPage').then((m) => ({ default: m.RegisterTenantPage }))
);
const SourcesPage = lazy(() =>
  import('@/pages/SourcesPage').then((m) => ({ default: m.SourcesPage }))
);
const SourceDetailPage = lazy(() =>
  import('@/pages/SourceDetailPage').then((m) => ({ default: m.SourceDetailPage }))
);
const VerifyReportPage = lazy(() =>
  import('@/pages/VerifyReportPage').then((m) => ({ default: m.VerifyReportPage }))
);
const NotFoundPage = lazy(() =>
  import('@/pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage }))
);
const PrivacyPage = lazy(() =>
  import('@/pages/PrivacyPage').then((m) => ({ default: m.PrivacyPage }))
);
const SupportPage = lazy(() =>
  import('@/pages/SupportPage').then((m) => ({ default: m.SupportPage }))
);
const RatesCalculatorPage = lazy(() =>
  import('@/pages/RatesCalculatorPage').then((m) => ({ default: m.RatesCalculatorPage }))
);
const PaiaPage = lazy(() => import('@/pages/PaiaPage').then((m) => ({ default: m.PaiaPage })));
const TermsPage = lazy(() => import('@/pages/TermsPage').then((m) => ({ default: m.TermsPage })));
const PilotInterestPage = lazy(() =>
  import('@/pages/PilotInterestPage').then((m) => ({ default: m.PilotInterestPage }))
);
const CommercialSuccessPage = lazy(() =>
  import('@/pages/CommercialSuccessPage').then((m) => ({ default: m.CommercialSuccessPage }))
);
const CommercialCancelPage = lazy(() =>
  import('@/pages/CommercialCancelPage').then((m) => ({ default: m.CommercialCancelPage }))
);
const ReportRecoveryPage = lazy(() =>
  import('@/pages/ReportRecoveryPage').then((m) => ({ default: m.ReportRecoveryPage }))
);

const DashboardPage = lazy(() =>
  import('@/pages/app/DashboardPage').then((m) => ({ default: m.DashboardPage }))
);
const MapPage = lazy(() => import('@/pages/app/MapPage').then((m) => ({ default: m.MapPage })));
const ProjectsPage = lazy(() =>
  import('@/pages/app/ProjectsPage').then((m) => ({ default: m.ProjectsPage }))
);
const SavedMapsPage = lazy(() =>
  import('@/pages/app/SavedMapsPage').then((m) => ({ default: m.SavedMapsPage }))
);
const BookmarksPage = lazy(() =>
  import('@/pages/app/BookmarksPage').then((m) => ({ default: m.BookmarksPage }))
);
const WatchlistsPage = lazy(() =>
  import('@/pages/app/WatchlistsPage').then((m) => ({ default: m.WatchlistsPage }))
);
const ImportPage = lazy(() =>
  import('@/pages/app/ImportPage').then((m) => ({ default: m.ImportPage }))
);
const DrawingsPage = lazy(() =>
  import('@/pages/app/DrawingsPage').then((m) => ({ default: m.DrawingsPage }))
);
const AnnotationsPage = lazy(() =>
  import('@/pages/app/AnnotationsPage').then((m) => ({ default: m.AnnotationsPage }))
);
const Map3DPage = lazy(() =>
  import('@/pages/app/Map3DPage').then((m) => ({ default: m.default || m.Map3DPage }))
);
const ProjectDetailPage = lazy(() =>
  import('@/pages/app/ProjectDetailPage').then((m) => ({ default: m.ProjectDetailPage }))
);
const ParcelDetailPage = lazy(() =>
  import('@/pages/app/ParcelDetailPage').then((m) => ({ default: m.ParcelDetailPage }))
);
const AreaIndexPage = lazy(() =>
  import('@/pages/app/AreaIndexPage').then((m) => ({ default: m.AreaIndexPage }))
);
const SuburbIndexPage = lazy(() =>
  import('@/pages/app/SuburbIndexPage').then((m) => ({ default: m.SuburbIndexPage }))
);
const AreaDetailPage = lazy(() =>
  import('@/pages/app/AreaDetailPage').then((m) => ({ default: m.AreaDetailPage }))
);
const ComparePage = lazy(() =>
  import('@/pages/app/ComparePage').then((m) => ({ default: m.ComparePage }))
);
const ProfilePage = lazy(() =>
  import('@/pages/app/ProfilePage').then((m) => ({ default: m.ProfilePage }))
);
const TenantUsersPage = lazy(() =>
  import('@/pages/app/TenantUsersPage').then((m) => ({ default: m.TenantUsersPage }))
);
const TenantAddUserPage = lazy(() =>
  import('@/pages/app/TenantAddUserPage').then((m) => ({ default: m.TenantAddUserPage }))
);
const TenantUserRolePage = lazy(() =>
  import('@/pages/app/TenantUserRolePage').then((m) => ({ default: m.TenantUserRolePage }))
);
const TenantRolesPage = lazy(() =>
  import('@/pages/app/TenantRolesPage').then((m) => ({ default: m.TenantRolesPage }))
);
const TenantRoleEditPage = lazy(() =>
  import('@/pages/app/TenantRoleEditPage').then((m) => ({ default: m.TenantRoleEditPage }))
);
const TenantPermissionsPage = lazy(() =>
  import('@/pages/app/TenantPermissionsPage').then((m) => ({ default: m.TenantPermissionsPage }))
);
const TenantSettingsPage = lazy(() =>
  import('@/pages/app/TenantSettingsPage').then((m) => ({ default: m.TenantSettingsPage }))
);
const DataStatusDashboard = lazy(() =>
  import('@/pages/app/DataStatusDashboard').then((m) => ({ default: m.DataStatusDashboard }))
);
const TasksPage = lazy(() =>
  import('@/pages/app/TasksPage').then((m) => ({ default: m.TasksPage }))
);
const AnalyticsPage = lazy(() =>
  import('@/pages/app/AnalyticsPage').then((m) => ({ default: m.AnalyticsPage }))
);
const FeatureVerificationPage = lazy(() =>
  import('@/pages/app/FeatureVerificationPage').then((m) => ({
    default: m.FeatureVerificationPage,
  }))
);
const DealsPage = lazy(() => import('@/pages/app/DealsPage'));
const PlanningPage = lazy(() =>
  import('@/pages/app/PlanningPage').then((m) => ({ default: m.PlanningPage }))
);
const LibraryPage = lazy(() =>
  import('@/pages/app/LibraryPage').then((m) => ({ default: m.LibraryPage }))
);

const SuperAdminDashboard = lazy(() =>
  import('@/pages/app/SuperAdminDashboard').then((m) => ({ default: m.SuperAdminDashboard }))
);
const TenantsPage = lazy(() =>
  import('@/pages/app/TenantsPage').then((m) => ({ default: m.TenantsPage }))
);
const SuperAdminUsersPage = lazy(() =>
  import('@/pages/app/SuperAdminUsersPage').then((m) => ({ default: m.SuperAdminUsersPage }))
);
const SuperAdminRolesPage = lazy(() =>
  import('@/pages/app/SuperAdminRolesPage').then((m) => ({ default: m.SuperAdminRolesPage }))
);
const ImpersonationLogsPage = lazy(() =>
  import('@/pages/app/ImpersonationLogsPage').then((m) => ({ default: m.ImpersonationLogsPage }))
);
const TenantDashboard = lazy(() =>
  import('@/pages/app/TenantDashboard').then((m) => ({ default: m.TenantDashboard }))
);
const HeritagePage = lazy(() =>
  import('@/pages/app/HeritagePage').then((m) => ({ default: m.HeritagePage }))
);
const ValuationAppealsPage = lazy(() =>
  import('@/pages/app/ValuationAppealsPage').then((m) => ({ default: m.ValuationAppealsPage }))
);
const SolarPage = lazy(() =>
  import('@/pages/app/SolarPage').then((m) => ({ default: m.SolarPage }))
);
const RezoningWizard = lazy(() =>
  import('@/pages/planning/RezoningWizard').then((m) => ({ default: m.RezoningWizard }))
);
const WorkspacesPage = lazy(() =>
  import('@/pages/admin/WorkspacesPage').then((m) => ({ default: m.WorkspacesPage }))
);

const LoadingFallback = () => (
  <div
    role="status"
    aria-live="polite"
    className="flex items-center justify-center h-full w-full bg-surface-50"
  >
    <div className="flex flex-col items-center">
      <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600 mb-2"></div>
      <p className="text-xs text-surface-500">Loading module...</p>
    </div>
  </div>
);

import { ThemeProvider } from '@/contexts/ThemeContext';
import { OverlayRegistryProvider } from '@/contexts/OverlayRegistryContext';
import { Toaster } from '@/components/ui/Toaster';
import { WorkspaceProvider } from '@/contexts/WorkspaceContext';
// P7b (2026-09-05): do NOT statically import '@/utils/firestoreDiagnostics' or
// '@/utils/mapsDiagnostics' here — both are loaded dynamically below only when
// entering /app/* routes so the public landing chunk stays lean.

import { useProfile } from '@/contexts/useProfile';

const IndexRedirect = () => {
  const { isSuperAdmin, isTenantAdmin, browseMode } = useProfile();
  if (isSuperAdmin && browseMode === 'admin') {
    return <Navigate to="admin-dashboard" replace />;
  }
  if (isTenantAdmin && browseMode === 'admin') {
    return <Navigate to="tenant-dashboard" replace />;
  }
  return <Navigate to="map" replace />;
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

/**
 * Triggers `/app/*`-only lazy hydration (Firebase Auth listener + maps and
 * Firestore diagnostics) on both cold loads and client-side SPA transitions
 * into `/app/*`, without pulling any of those modules onto public routes.
 */
const AppRouteEffects = () => {
  const location = useLocation();
  const diagnosticsStartedRef = React.useRef(false);

  useEffect(() => {
    if (!location.pathname.startsWith('/app')) return;

    void ensureAuthInitialized();

    if (diagnosticsStartedRef.current) return;
    diagnosticsStartedRef.current = true;

    void import('@/utils/mapsDiagnostics')
      .then(({ initializeMapsDiagnosticMonitor }) => {
        initializeMapsDiagnosticMonitor();
      })
      .catch((e) => {
        console.error('Failed to initialize maps diagnostic monitor:', e);
      });

    // Firestore diagnostics: /app-only dynamic import (keeps vendor-firebase
    // out of the public landing chunk graph).
    void import('@/utils/firestoreDiagnostics').catch(() => {
      /* dev-only tool */
    });
  }, [location.pathname]);

  return null;
};

export default function App() {
  useEffect(() => {
    const el = document.getElementById('debug-initial-load');
    if (el) el.remove();
  }, []);

  return (
    <MotionConfig reducedMotion="user">
      <AuthProvider>
        <ProfileProvider>
          <WorkspaceProvider>
            <ConnectionHealthProvider>
              <CompareProvider>
                <EnvironmentalProvider>
                  <ImpersonationProvider>
                    <ThemeProvider defaultTheme="system" storageKey="vite-ui-theme">
                      <OverlayRegistryProvider>
                        <Toaster />
                        <BrowserRouter>
                          {/* CAPE-001 + ADM-009: suppress the static SEO hero band on every
                    non-home route, including client-side navigation. */}
                          <SeoHeroRouteGate />
                          <AppRouteEffects />
                          <Suspense fallback={<LoadingFallback />}>
                            <Routes>
                              {/* Public Routes */}
                              <Route element={<PublicLayout />}>
                                <Route path="/" element={<LandingPage />} />
                                <Route path="/sign-in" element={<SignInPage />} />
                                <Route
                                  path="/signin"
                                  element={<Navigate to="/sign-in" replace />}
                                />
                                <Route path="/login" element={<Navigate to="/sign-in" replace />} />
                                <Route path="/sign-up" element={<SignUpPage />} />
                                <Route
                                  path="/signup"
                                  element={<Navigate to="/sign-up" replace />}
                                />
                                <Route path="/register-tenant" element={<RegisterTenantPage />} />
                                <Route path="/sources" element={<SourcesPage />} />
                                <Route path="/sources/:sourceId" element={<SourceDetailPage />} />
                                {/* Public cryptographic seal verification (PBI-033 / FEAT-PERM-004) */}
                                <Route path="/verify" element={<VerifyReportPage />} />
                                <Route path="/verify/:sealId" element={<VerifyReportPage />} />
                                <Route path="/rates" element={<RatesCalculatorPage />} />
                                <Route path="/privacy" element={<PrivacyPage />} />
                                <Route path="/paia" element={<PaiaPage />} />
                                <Route path="/terms" element={<TermsPage />} />
                                <Route path="/support" element={<SupportPage />} />
                                <Route
                                  path="/support/report-recovery"
                                  element={<ReportRecoveryPage />}
                                />
                                <Route
                                  path="/commercial/success"
                                  element={<CommercialSuccessPage />}
                                />
                                <Route
                                  path="/commercial/cancel"
                                  element={<CommercialCancelPage />}
                                />
                                <Route path="/pilot" element={<PilotInterestPage />} />
                                {/* QA-F-006 / ADR-QA-013: unknown paths render an honest
                          404 instead of silently redirecting to the landing page. */}
                                <Route path="*" element={<NotFoundPage />} />
                              </Route>

                              {/* App Routes - Map is public-first with guest access; workspace/tenant suites are protected */}
                              <Route path="/app" element={<AppLayout />}>
                                <Route index element={<IndexRedirect />} />
                                <Route path="map" element={<MapPage />} />
                                {/* Guest-capable 3D explorer (ADR-QA-014/015). Map3DPage reads
                          only optional workspace/profile state, so it is safe
                          outside TenantAuthGuard. */}
                                <Route
                                  path="map3d"
                                  element={
                                    <Suspense
                                      fallback={
                                        <div className="flex h-screen w-full items-center justify-center bg-surface-900">
                                          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-500" />
                                        </div>
                                      }
                                    >
                                      <Map3DPage />
                                    </Suspense>
                                  }
                                />
                                {/* Analytics stays behind auth: its only data path,
                          POST /api/analytics/bigquery, is admin-gated at
                          server.ts:6080 (ADR-QA-015). */}

                                {/* Protected Tenant Workspace Routes */}
                                <Route
                                  element={
                                    <TenantAuthGuard>
                                      <Outlet />
                                    </TenantAuthGuard>
                                  }
                                >
                                  <Route
                                    path="analytics"
                                    element={
                                      <RequireAuth>
                                        <AnalyticsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="dashboard"
                                    element={
                                      <RequireAuth>
                                        <DashboardPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="planning"
                                    element={
                                      <RequireAuth>
                                        <PlanningPage />
                                      </RequireAuth>
                                    }
                                  />

                                  {/* SuperAdmin Specific Suites */}
                                  <Route
                                    path="admin-dashboard"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['super_admin']}>
                                          <SuperAdminDashboard />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="admin-tenants"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['super_admin']}>
                                          <TenantsPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="admin-users"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['super_admin']}>
                                          <SuperAdminUsersPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="admin-roles"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['super_admin']}>
                                          <SuperAdminRolesPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="admin-impersonation-logs"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['super_admin']}>
                                          <ImpersonationLogsPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />

                                  {/* TenantAdmin Specific Suites */}
                                  <Route
                                    path="tenant-dashboard"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantDashboard />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />

                                  <Route
                                    path="projects"
                                    element={
                                      <RequireAuth>
                                        <ProjectsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="projects/:projectId"
                                    element={
                                      <RequireAuth>
                                        <ProjectDetailPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="tasks"
                                    element={
                                      <RequireAuth>
                                        <TasksPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="team"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantUsersPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="team/invite"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantAddUserPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="team/:uid/edit"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantUserRolePage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="roles"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantRolesPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="roles/new"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantRoleEditPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="roles/:roleId/edit"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantRoleEditPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="permissions"
                                    element={
                                      <RequireAuth>
                                        <TenantPermissionsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="settings"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <TenantSettingsPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="drawings"
                                    element={
                                      <RequireAuth>
                                        <DrawingsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="annotations"
                                    element={
                                      <RequireAuth>
                                        <AnnotationsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="bookmarks"
                                    element={
                                      <RequireAuth>
                                        <BookmarksPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="watchlists"
                                    element={
                                      <RequireAuth>
                                        <WatchlistsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="import"
                                    element={
                                      <RequireAuth>
                                        <ImportPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="saved-maps"
                                    element={
                                      <RequireAuth>
                                        <SavedMapsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="parcel/:parcelId"
                                    element={
                                      <RequireAuth>
                                        <ParcelDetailPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="deals"
                                    element={
                                      <RequireAuth>
                                        <DealsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  {/* FUNC-003: /app/workspace legacy alias → /app/projects */}
                                  <Route
                                    path="workspace"
                                    element={<Navigate to="../projects" replace />}
                                  />
                                  <Route
                                    path="areas"
                                    element={
                                      <RequireAuth>
                                        <AreaIndexPage />
                                      </RequireAuth>
                                    }
                                  />
                                  {/* Suburb comparison dashboard — authenticated, live CoCT valuation roll.
                            Data is rights-UNVERIFIED for commercial redistribution; the page's
                            acknowledgement banner is the provenance gate. */}
                                  <Route
                                    path="suburbs"
                                    element={
                                      <RequireAuth>
                                        <SuburbIndexPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="areas/:areaId"
                                    element={
                                      <RequireAuth>
                                        <AreaDetailPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="compare"
                                    element={
                                      <RequireAuth>
                                        <ComparePage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="verification"
                                    element={
                                      <RequireAuth>
                                        <FeatureVerificationPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="profile"
                                    element={
                                      <RequireAuth>
                                        <ProfilePage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="data-status"
                                    element={
                                      <RequireAuth>
                                        <DataStatusDashboard />
                                      </RequireAuth>
                                    }
                                  />
                                  {/* TRACK Coherence R1 (hide-not-delete dedup): feature-verification is an exact duplicate of verification.
                            Keep the path mounted as a redirect so bookmarks/deep-links resolve to the single Diagnostics Lab.
                            Never delete either route; canonical lab lives at /app/verification. */}
                                  <Route
                                    path="feature-verification"
                                    element={<Navigate to="../verification" replace />}
                                  />
                                  {/* TRACK Coherence R4 (add-only): unified Library reuses the 5 Studio hooks.
                            The 5 thin routes below are preserved as deep-links; Library cross-links to them. */}
                                  <Route
                                    path="library"
                                    element={
                                      <RequireAuth>
                                        <LibraryPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="heritage"
                                    element={
                                      <RequireAuth>
                                        <HeritagePage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="appeals"
                                    element={
                                      <RequireAuth>
                                        <ValuationAppealsPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="solar"
                                    element={
                                      <RequireAuth>
                                        <SolarPage />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="rezoning-wizard"
                                    element={
                                      <RequireAuth>
                                        <RezoningWizard />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="planning/wizard"
                                    element={
                                      <RequireAuth>
                                        <RezoningWizard />
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="workspaces"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <WorkspacesPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                  <Route
                                    path="admin-workspaces"
                                    element={
                                      <RequireAuth>
                                        <RequireRole allowedRoles={['tenant_admin', 'super_admin']}>
                                          <WorkspacesPage />
                                        </RequireRole>
                                      </RequireAuth>
                                    }
                                  />
                                </Route>
                              </Route>

                              {/* Direct root aliases for admin routes */}
                              <Route
                                path="/admin-dashboard"
                                element={<Navigate to="/app/admin-dashboard" replace />}
                              />
                              <Route
                                path="/admin-tenants"
                                element={<Navigate to="/app/admin-tenants" replace />}
                              />
                              <Route
                                path="/admin-users"
                                element={<Navigate to="/app/admin-users" replace />}
                              />
                              <Route
                                path="/admin-roles"
                                element={<Navigate to="/app/admin-roles" replace />}
                              />
                              <Route
                                path="/admin-impersonation-logs"
                                element={<Navigate to="/app/admin-impersonation-logs" replace />}
                              />

                              {/* Catch-all now lives inside PublicLayout (QA-F-006). */}
                            </Routes>
                          </Suspense>
                        </BrowserRouter>
                      </OverlayRegistryProvider>
                    </ThemeProvider>
                  </ImpersonationProvider>
                </EnvironmentalProvider>
              </CompareProvider>
            </ConnectionHealthProvider>
          </WorkspaceProvider>
        </ProfileProvider>
      </AuthProvider>
    </MotionConfig>
  );
}
