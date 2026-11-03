<!--
FILE: docs/qa/ROUTE_INVENTORY.md
PURPOSE: Inventory the current React Router declarations, page targets, redirect aliases, and source-defined access boundaries for CapeWise.
LAST-VERIFIED: 2026-11-02
CHANGE NOTES: Reconciled declaration counts, route guard descriptions, and role access matrix against src/App.tsx; added a pointer to the route test evidence matrix.
-->

# CapeWise Route Inventory

**Generated:** 2026-11-02  
**Source of truth:** `src/App.tsx` route declarations (lines 214-310)  
**Router:** react-router v8 (BrowserRouter, Routes/Route)  
**Auth guards:** `RequireAuth`, `RequireRole`, `TenantAuthGuard`  
**Code splitting:** All pages lazy-loaded via `React.lazy()` except LandingPage and PublicLayout (eager for LCP)

**Declaration count (source-derived):** 61 `<Route>` nodes with a `path` or `index` prop, plus 2 pathless layout nodes, for 63 route elements total. This is not the number of distinct pages or concrete parameter URLs. See [ROUTE_TEST_MATRIX.md](ROUTE_TEST_MATRIX.md) for test denominators and recorded outcomes.

---

## Route Taxonomy

### Public Routes (no auth required, under `PublicLayout`)

| # | URL | Component | Auth Guard | Notes |
|---|-----|-----------|------------|-------|
| P1 | `/` | `LandingPage` | None | Public marketing homepage, cinematic WebGL canvas |
| P2 | `/sign-in` | `SignInPage` | None | Email/password + Google OAuth |
| P3 | `/signin` | `Navigate` to `/sign-in` | None | Alias redirect |
| P4 | `/sign-up` | `SignUpPage` | None | Account creation |
| P5 | `/signup` | `Navigate` to `/sign-up` | None | Alias redirect |
| P6 | `/register-tenant` | `RegisterTenantPage` | None | Tenant provisioning |
| P7 | `/sources` | `SourcesPage` | None | Data source catalog |
| P8 | `/sources/:sourceId` | `SourceDetailPage` | None | Source detail view |
| P9 | `/verify` | `VerifyReportPage` | None | Cryptographic seal verification (PBI-033) |
| P10 | `/verify/:sealId` | `VerifyReportPage` | None | Seal-specific verification |

### Application Routes (under `/app`; role guard and route-specific auth element noted)

Except `/app/map` and the `/app` index, every child route is nested under `TenantAuthGuard`; route entries marked `RequireAuth` apply that additional guard. An authenticated user without a resolved tenant can be sent to `/register-tenant` rather than directly to sign-in. `/app/map3d` has `RequireAuth` inside that tenant boundary.

| # | URL | Component | Role Guard | Notes |
|---|-----|-----------|------------|-------|
| A1 | `/app` | `IndexRedirect` | None | Redirects based on profile/browseMode |
| A2 | `/app/map` | `MapPage` | None (guest) | Public-first map workspace |
| A3 | `/app/dashboard` | `DashboardPage` | `RequireAuth` | Tenant workspace dashboard |
| A4 | `/app/planning` | `PlanningPage` | `RequireAuth` | Planning workflow |
| A5 | `/app/admin-dashboard` | `SuperAdminDashboard` | `super_admin` | Platform admin |
| A6 | `/app/admin-tenants` | `TenantsPage` | `super_admin` | Tenant directory |
| A7 | `/app/admin-users` | `SuperAdminUsersPage` | `super_admin` | Global user registry |
| A8 | `/app/admin-roles` | `SuperAdminRolesPage` | `super_admin` | Global role schemas |
| A9 | `/app/admin-impersonation-logs` | `ImpersonationLogsPage` | `super_admin` | Impersonation audit |
| A10 | `/app/tenant-dashboard` | `TenantDashboard` | `tenant_admin`/`super_admin` | Tenant overview |
| A11 | `/app/map3d` | `Map3DPage` | `RequireAuth` | 3D explorer |
| A12 | `/app/projects` | `ProjectsPage` | `RequireAuth` | Projects workbench |
| A13 | `/app/projects/:projectId` | `ProjectDetailPage` | `RequireAuth` | Project detail |
| A14 | `/app/tasks` | `TasksPage` | `RequireAuth` | Tasks & field ops |
| A15 | `/app/team` | `TenantUsersPage` | `RequireAuth` | Team members |
| A16 | `/app/team/invite` | `TenantAddUserPage` | `tenant_admin`/`super_admin` | Invite user |
| A17 | `/app/team/:uid/edit` | `TenantUserRolePage` | `tenant_admin`/`super_admin` | Edit user role |
| A18 | `/app/roles` | `TenantRolesPage` | `tenant_admin`/`super_admin` | Role management |
| A19 | `/app/roles/new` | `TenantRoleEditPage` | `tenant_admin`/`super_admin` | New role |
| A20 | `/app/roles/:roleId/edit` | `TenantRoleEditPage` | `tenant_admin`/`super_admin` | Edit role |
| A21 | `/app/permissions` | `TenantPermissionsPage` | `RequireAuth` | Permissions matrix |
| A22 | `/app/settings` | `TenantSettingsPage` | `tenant_admin`/`super_admin` | Org settings |
| A23 | `/app/drawings` | `DrawingsPage` | `RequireAuth` | Saved drawings |
| A24 | `/app/annotations` | `AnnotationsPage` | `RequireAuth` | Spatial annotations |
| A25 | `/app/bookmarks` | `BookmarksPage` | `RequireAuth` | Bookmarks library |
| A26 | `/app/watchlists` | `WatchlistsPage` | `RequireAuth` | Watchlists & alerts |
| A27 | `/app/saved-maps` | `SavedMapsPage` | `RequireAuth` | Saved map views |
| A28 | `/app/parcel/:parcelId` | `ParcelDetailPage` | `RequireAuth` | Parcel detail |
| A29 | `/app/deals` | `DealsPage` | `RequireAuth` | Deal pipeline |
| A30 | `/app/areas` | `AreaIndexPage` | `RequireAuth` | Areas & precincts |
| A31 | `/app/areas/:areaId` | `AreaDetailPage` | `RequireAuth` | Area detail |
| A32 | `/app/analytics` | `AnalyticsPage` | `RequireAuth` | Spatial analytics |
| A33 | `/app/compare` | `ComparePage` | `RequireAuth` | Property comparison |
| A34 | `/app/verification` | `FeatureVerificationPage` | `RequireAuth` | Diagnostics lab |
| A35 | `/app/profile` | `ProfilePage` | `RequireAuth` | User profile |
| A36 | `/app/data-status` | `DataStatusDashboard` | `RequireAuth` | Data health |
| A37 | `/app/library` | `LibraryPage` | `RequireAuth` | Unified library; no route-level `RequireRole` |
| A38 | `/app/heritage` | `HeritagePage` | `RequireAuth` | Heritage |
| A39 | `/app/appeals` | `ValuationAppealsPage` | `RequireAuth` | Valuation appeals |
| A40 | `/app/rezoning-wizard` | `RezoningWizard` | `RequireAuth` | Rezoning wizard |
| A41 | `/app/planning/wizard` | `RezoningWizard` | `RequireAuth` | Duplicate deep-link |
| A42 | `/app/workspaces` | `WorkspacesPage` | `tenant_admin`/`super_admin` | Workspaces |
| A43 | `/app/admin-workspaces` | `WorkspacesPage` | `tenant_admin`/`super_admin` | Admin workspaces |

### Root Alias Redirects

| # | URL | Target | Notes |
|---|-----|--------|-------|
| R1 | `/admin-dashboard` | `/app/admin-dashboard` | Root alias |
| R2 | `/admin-tenants` | `/app/admin-tenants` | Root alias |
| R3 | `/admin-users` | `/app/admin-users` | Root alias |
| R4 | `/admin-roles` | `/app/admin-roles` | Root alias |
| R5 | `/admin-impersonation-logs` | `/app/admin-impersonation-logs` | Root alias |

### Additional App Redirect

| # | URL | Target | Notes |
|---|-----|--------|-------|
| D1 | `/app/feature-verification` | `../verification` | Exact duplicate of `/app/verification` |

`/app/planning/wizard` is an alternate direct route to the same `RezoningWizard` component as `/app/rezoning-wizard` (A41), not a redirect.

### Catch-all

| # | URL | Behavior |
|---|-----|----------|
| C1 | `*` | `Navigate` to `/` |

---

## Route Access Matrix (by Role)

### Guest (unauthenticated)
- ✅ Accessible: P1-P10
- ✅ Accessible: A2 (`/app/map` — public-first guest access)
- ➡️ `/app` (A1) replaces to `/app/map` by default; admin profile/browse-mode destinations are selected only when those profile claims resolve.
- ❌ Blocked/redirect: Other protected `/app/*` destinations require sign-in. After authentication, users without a resolved tenant may be redirected to `/register-tenant`.
- ⚠️ Sidebar navigation marks `/app/map3d` and `/app/analytics` as public, while both routes require authentication in `src/App.tsx`.

### Standard User (`standard_user`)
- ✅ Accessible: P1-P10, A2, and authenticated tenant routes without an additional `RequireRole`, when a tenant is resolved.
- ❌ Blocked: A5-A9 (super_admin only)
- ❌ Blocked: A10, A16-A20, A22, A42-A43 (`tenant_admin`/`super_admin` required; A21 Permissions has no `RequireRole`).
- Note: A34 Diagnostics Lab and A36 Data Status have no route-level `RequireRole`; the ordinary sidebar hides their group, but direct routes remain available after auth/tenant checks.
- Note: A37 Library requires sign-in and resolved tenancy, not `tenant_admin`/`super_admin` specifically.

### Tenant Admin (`tenant_admin`)
- ✅ Accessible: P1-P10, A2, and routes that require authentication but no specific role, when a tenant is resolved.
- ✅ Accessible: A10, A16-A20, A22, A42-A43 (`tenant_admin`/`super_admin` allowed).
- ❌ Blocked: A5-A9 (super_admin only)

### Super Admin (`super_admin`)
- ✅ Accessible: All routes

---

## Auth Guard Architecture

- `RequireAuth` — Wraps routes requiring authentication (checks `user` presence)
- `RequireRole` — Wraps routes requiring specific roles (checks recognized custom-claim role values; never email).
- `TenantAuthGuard` — Wraps `/app` child routes except `/app/map` and the `/app` index; super-admin bypasses tenant lookup, while other authenticated users without a resolved `tenantId` are redirected to `/register-tenant`.
- `IndexRedirect` — Routes `/app` index based on `isSuperAdmin`/`isTenantAdmin`/`browseMode` profile claims
- Claims source: Firebase custom claims (verified via `useProfile`), never email addresses. These client route guards do not prove API, Firestore, or database authorization.

---

## Code Splitting Strategy

**Eager (initial chunk):**
- `LandingPage`, `PublicLayout`

**Lazy-loaded (`React.lazy`):**
- All auth pages: `SignInPage`, `SignUpPage`, `RegisterTenantPage`, `SourcesPage`, `SourceDetailPage`, `VerifyReportPage`
- All app pages: `AppLayout`, `DashboardPage`, `MapPage`, `ProjectsPage`, `SavedMapsPage`, `BookmarksPage`, `WatchlistsPage`, `DrawingsPage`, `AnnotationsPage`, `Map3DPage`, `ProjectDetailPage`, `ParcelDetailPage`, `AreaIndexPage`, `AreaDetailPage`, `ComparePage`, `ProfilePage`, `TenantUsersPage`, `TenantAddUserPage`, `TenantUserRolePage`, `TenantRolesPage`, `TenantRoleEditPage`, `TenantPermissionsPage`, `TenantSettingsPage`, `DataStatusDashboard`, `TasksPage`, `AnalyticsPage`, `FeatureVerificationPage`, `DealsPage`, `PlanningPage`, `LibraryPage`, `SuperAdminDashboard`, `TenantsPage`, `SuperAdminUsersPage`, `SuperAdminRolesPage`, `ImpersonationLogsPage`, `TenantDashboard`, `HeritagePage`, `ValuationAppealsPage`, `RezoningWizard`, `WorkspacesPage`

**Diagnostics / health probes (gated to `/app/*` only):**
- `initializeMapsDiagnosticMonitor()` — Google Maps Platform diagnostics
- `import('@/utils/firestoreDiagnostics')` — dev-only Firestore diagnostics (kept out of public landing chunk)

Suspense fallbacks are nested: the route tree has an app-wide fallback, `AppLayout` has an outlet fallback, and `/app/map3d` has an additional route fallback. The router tree does not show an error boundary for rejected lazy imports. No route-level feature-flag condition was found in `src/App.tsx`; role and browse-mode changes in the sidebar are navigation visibility rules.

---

## Known Route Anomalies / Dedup

- **D1:** `/app/feature-verification` redirects to `/app/verification` with history replacement for bookmark/deep-link resolution.
- `/app/planning/wizard` is a direct alternate path to the same `RezoningWizard` component at `/app/rezoning-wizard`; it is not a redirect.
- **Root aliases** (`/admin-*`) exist for direct navigation convenience; all redirect to `/app/admin-*`

The `/app/map3d` and `/app/analytics` sidebar entries are flagged `public: true` in `src/components/layout/CollapsibleSidebar.tsx`, although their route elements require authentication. Treat this as a nav/guard mismatch pending product decision and runtime confirmation.
