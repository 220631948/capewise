# CapeWise Route Inventory

**Generated:** 2026-11-02  
**Source of truth:** `src/App.tsx` route declarations (lines 214-310)  
**Router:** react-router v8 (BrowserRouter, Routes/Route)  
**Auth guards:** `RequireAuth`, `RequireRole`, `TenantAuthGuard`  
**Code splitting:** All pages lazy-loaded via `React.lazy()` except LandingPage and PublicLayout (eager for LCP)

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

### Authenticated Routes (under `/app`, all `RequireAuth` unless noted)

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
| A37 | `/app/library` | `LibraryPage` | `tenant_admin`/`super_admin` | Unified library |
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

### Internal Redirects (hide-not-delete dedup)

| # | URL | Target | Notes |
|---|-----|--------|-------|
| D1 | `/app/feature-verification` | `../verification` | Exact duplicate of `/app/verification` |
| D2 | `/app/planning/wizard` | `RezoningWizard` | Duplicate deep-link of `/app/rezoning-wizard` |

### Catch-all

| # | URL | Behavior |
|---|-----|----------|
| C1 | `*` | `Navigate` to `/` |

---

## Route Access Matrix (by Role)

### Guest (unauthenticated)
- ✅ Accessible: P1-P10
- ✅ Accessible: A2 (`/app/map` — public-first guest access)
- ❌ Blocked/redirect: All other `/app/*` routes → `/sign-in`

### Standard User (`standard_user`)
- ✅ Accessible: P1-P10, A2-A42 (except role-guarded)
- ❌ Blocked: A5-A9 (super_admin only)
- ❌ Blocked: A10 (tenant_admin/super_admin)
- ❌ Blocked: A16-A22 (tenant_admin/super_admin)
- ❌ Blocked: A42 (tenant_admin/super_admin)

### Tenant Admin (`tenant_admin`)
- ✅ Accessible: P1-P10, A2-A9 (except super_admin only)
- ✅ Accessible: A10, A16-A22, A42
- ❌ Blocked: A5-A9 (super_admin only)

### Super Admin (`super_admin`)
- ✅ Accessible: All routes

---

## Auth Guard Architecture

- `RequireAuth` — Wraps routes requiring authentication (checks `user` presence)
- `RequireRole` — Wraps routes requiring specific roles (checks custom claims `role`, `tenantId`, never email)
- `TenantAuthGuard` — Outer wrapper for tenant workspace suites; scopes to `tenantId`
- `IndexRedirect` — Routes `/app` index based on `isSuperAdmin`/`isTenantAdmin`/`browseMode` profile claims
- Claims source: Firebase custom claims (verified via `useProfile`), never email addresses

---

## Code Splitting Strategy

**Eager (initial chunk):**
- `LandingPage`, `PublicLayout`

**Lazy-loaded (React.lazy + Suspense with `LoadingFallback`):**
- All auth pages: `SignInPage`, `SignUpPage`, `RegisterTenantPage`, `SourcesPage`, `SourceDetailPage`, `VerifyReportPage`
- All app pages: `AppLayout`, `DashboardPage`, `MapPage`, `ProjectsPage`, `SavedMapsPage`, `BookmarksPage`, `WatchlistsPage`, `DrawingsPage`, `AnnotationsPage`, `Map3DPage`, `ProjectDetailPage`, `ParcelDetailPage`, `AreaIndexPage`, `AreaDetailPage`, `ComparePage`, `ProfilePage`, `TenantUsersPage`, `TenantAddUserPage`, `TenantUserRolePage`, `TenantRolesPage`, `TenantRoleEditPage`, `TenantPermissionsPage`, `TenantSettingsPage`, `DataStatusDashboard`, `TasksPage`, `AnalyticsPage`, `FeatureVerificationPage`, `DealsPage`, `PlanningPage`, `LibraryPage`, `SuperAdminDashboard`, `TenantsPage`, `SuperAdminUsersPage`, `SuperAdminRolesPage`, `ImpersonationLogsPage`, `TenantDashboard`, `HeritagePage`, `ValuationAppealsPage`, `RezoningWizard`, `WorkspacesPage`

**Diagnostics / health probes (gated to `/app/*` only):**
- `initializeMapsDiagnosticMonitor()` — Google Maps Platform diagnostics
- `import('@/utils/firestoreDiagnostics')` — dev-only Firestore diagnostics (kept out of public landing chunk)

---

## Known Route Anomalies / Dedup

- **D1:** `/app/feature-verification` is an exact duplicate of `/app/verification` — kept as redirect for bookmark/deep-link resolution
- **D2:** `/app/planning/wizard` is a duplicate deep-link of `/app/rezoning-wizard`
- **Root aliases** (`/admin-*`) exist for direct navigation convenience; all redirect to `/app/admin-*`
