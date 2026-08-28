# Phase 2 — Repository + Routing Discovery Artifact

- **Phase ID**: 2
- **Objective**: Map complete application architecture, route inventory, route guards, layouts, and data boundaries.
- **Timestamp**: 2026-08-27T13:49:30+02:00
- **Owner**: Principal QA Orchestrator

## 1. Route Inventory & Navigation Hierarchy

### Public Routes (`PublicLayout`)
- `/` → `LandingPage`
- `/sign-in` → `SignInPage`
- `/sign-up` → `SignUpPage`
- `/register-tenant` → `RegisterTenantPage`
- `/sources` → `SourcesPage`
- `/sources/:sourceId` → `SourceDetailPage`

### Authenticated Onboarding
- `/auth/onboard` → `OnboardPage` (`RequireAuth`)

### Standard User Workspace (`TenantAuthGuard` > `AppLayout`)
- `/app` → `IndexRedirect`
- `/app/map` → `MapPage` (PRIMARY AUDIT TARGET)
- `/app/map3d` → `Map3DPage`
- `/app/projects` → `ProjectsPage`
- `/app/projects/:projectId` → `ProjectDetailPage`
- `/app/tasks` → `TasksPage`
- `/app/drawings` → `DrawingsPage`
- `/app/annotations` → `AnnotationsPage`
- `/app/bookmarks` → `BookmarksPage`
- `/app/watchlists` → `WatchlistsPage`
- `/app/saved-maps` → `SavedMapsPage`
- `/app/parcel/:parcelId` → `ParcelDetailPage`
- `/app/deals` → `DealsPage`
- `/app/areas` → `AreaIndexPage`
- `/app/areas/:areaId` → `AreaDetailPage`
- `/app/analytics` → `AnalyticsPage`
- `/app/compare` → `ComparePage`
- `/app/verification` → `FeatureVerificationPage`
- `/app/profile` → `ProfilePage`

### Tenant Admin Suite
- `/app/tenant-dashboard` → `TenantDashboard`
- `/app/team` → `TenantUsersPage`
- `/app/team/invite` → `TenantAddUserPage`
- `/app/team/:uid/edit` → `TenantUserRolePage`
- `/app/roles` → `TenantRolesPage`
- `/app/roles/new` → `TenantRoleEditPage`
- `/app/roles/:roleId/edit` → `TenantRoleEditPage`
- `/app/permissions` → `TenantPermissionsPage`
- `/app/settings` → `TenantSettingsPage`
- `/app/data-status` → `DataStatusDashboard`

### Super Admin Suite
- `/app/admin-dashboard` → `SuperAdminDashboard`
- `/app/admin-tenants` → `TenantsPage`
- `/app/admin-users` → `SuperAdminUsersPage`
- `/app/admin-roles` → `SuperAdminRolesPage`
- `/app/admin-impersonation-logs` → `ImpersonationLogsPage`

## 2. Spatial Invariants & Data Flow
- **EPSG:4326 (WGS84 `[lng, lat]`)**: Enforced at Firestore, API, and GeoJSON data interchange boundaries.
- **EPSG:3857 (Spherical Mercator)**: Enforced at MapLibre visual canvas rendering.
- **Design Tokens**: Single source of truth is `src/index.css` (`primary-500` #0e98d9, `surface-*` tokens).

## 3. Phase 2 Gate Check
- [x] Full route inventory identified (35+ routes across Public, Standard, Tenant Admin, Super Admin)
- [x] Route guards mapped (`RequireAuth`, `TenantAuthGuard`, `SuperAdminRoute`)
- [x] Architecture dependencies traced

**Gate Result**: `PASS` → Transitioning to **Phase 3: Authenticated Browser Baseline**.
