/**
 * ============================================================
 * FILE: src/config/appRouteTable.ts
 * PURPOSE:
 *   Zero-dependency routing table for all /app/* workspace routes consumed
 *   by src/App.tsx. Keeps the eager public landing bundle free of
 *   lucide-react workspace icons and Cmd+K/sidebar metadata defined in
 *   src/config/routeManifest.ts.
 *
 * RESPONSIBILITIES:
 *   - Export canonical path, fullPath, canonicalTarget, disposition, guard,
 *     allowedRoles, and redirectTo for every /app/* route
 *   - Export shared route typing primitives (RouteRole, RouteGuard,
 *     RouteDisposition, AppRouteTableEntry)
 *
 * ARCHITECTURE ROLE:
 *   Lightweight routing slice of the unified route manifest, keeping the
 *   root entry bundle well within the landing eager JS gzip-6 budget.
 *
 * KEY ELEMENTS:
 *   - APP_ROUTE_TABLE
 *   - RouteRole, RouteGuard, RouteDisposition, AppRouteTableEntry
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data and types; zero runtime imports)
 *
 * DATA FLOW:
 *   Input: Static route declarations
 *   Output: Consumed by src/App.tsx for <Route> mounting and verified for
 *     strict 1:1 parity against APP_ROUTE_MANIFEST by routeManifest.unit.test.ts
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Converted /app/services/arrears to a public redirect alias
 *     targeting /app/services/billing while arrears and prepaid datasets await
 *     publication.
 *   - 2026-12-28: Opened /app/suburbs, /app/areas/:areaId, /app/parcel/:parcelId,
 *     and /app/areas redirect to guard: 'public' for guest discovery previews.
 *   - 2026-12-23: Split zero-dependency routing table out of routeManifest.ts
 *     so src/App.tsx does not pull 40+ workspace Lucide icons and search
 *     metadata into the eager `/` landing chunk.
 *
 * AI AGENT NOTES:
 *   - Never add icon, React, or UI imports to this file.
 *   - Keep APP_ROUTE_TABLE strictly synchronized with APP_ROUTE_MANIFEST in
 *     src/config/routeManifest.ts (enforced by routeManifest.unit.test.ts).
 * ============================================================
 */

export type RouteRole = 'tenant_admin' | 'super_admin';
export type RouteGuard = 'public' | 'auth' | 'role';
export type RouteDisposition = 'nav' | 'subroute' | 'redirect';

export interface AppRouteTableEntry {
  /** Path relative to /app (e.g. 'map', 'planning/wizard', 'projects/:projectId'). */
  path: string;
  /** Full absolute path (e.g. '/app/planning/wizard'). */
  fullPath: string;
  /** Canonical destination path (equals fullPath except for redirect aliases). */
  canonicalTarget: string;
  /** How this route participates in navigation and routing. */
  disposition: RouteDisposition;
  /** Auth guard tier applied by src/App.tsx. */
  guard: RouteGuard;
  /** Role requirement when guard === 'role' or admin visibility is restricted. */
  allowedRoles?: readonly RouteRole[];
  /** Redirect target when disposition === 'redirect'. */
  redirectTo?: string;
}

const TENANT_OR_SUPER_ADMIN: readonly RouteRole[] = ['tenant_admin', 'super_admin'];
const SUPER_ADMIN_ONLY: readonly RouteRole[] = ['super_admin'];

export const APP_ROUTE_TABLE: readonly AppRouteTableEntry[] = [
  // Public-first / guest-capable spatial routes
  { path: 'map', fullPath: '/app/map', canonicalTarget: '/app/map', disposition: 'nav', guard: 'public' },
  { path: 'map3d', fullPath: '/app/map3d', canonicalTarget: '/app/map3d', disposition: 'nav', guard: 'public' },

  // Spatial & Planning
  { path: 'planning', fullPath: '/app/planning', canonicalTarget: '/app/planning', disposition: 'nav', guard: 'auth' },
  { path: 'planning/wizard', fullPath: '/app/planning/wizard', canonicalTarget: '/app/planning/wizard', disposition: 'nav', guard: 'auth' },
  { path: 'heritage', fullPath: '/app/heritage', canonicalTarget: '/app/heritage', disposition: 'nav', guard: 'public' },
  { path: 'solar', fullPath: '/app/solar', canonicalTarget: '/app/solar', disposition: 'nav', guard: 'auth' },
  { path: 'energy-wheeling', fullPath: '/app/energy-wheeling', canonicalTarget: '/app/energy-wheeling', disposition: 'nav', guard: 'auth' },
  { path: 'suburbs', fullPath: '/app/suburbs', canonicalTarget: '/app/suburbs', disposition: 'nav', guard: 'public' },
  { path: 'services/billing', fullPath: '/app/services/billing', canonicalTarget: '/app/services/billing', disposition: 'nav', guard: 'public' },
  { path: 'services/valuations', fullPath: '/app/services/valuations', canonicalTarget: '/app/services/valuations', disposition: 'nav', guard: 'public' },
  { path: 'appeals', fullPath: '/app/appeals', canonicalTarget: '/app/appeals', disposition: 'nav', guard: 'auth' },

  // Pipelines & Work
  { path: 'dashboard', fullPath: '/app/dashboard', canonicalTarget: '/app/dashboard', disposition: 'nav', guard: 'auth' },
  { path: 'deals', fullPath: '/app/deals', canonicalTarget: '/app/deals', disposition: 'nav', guard: 'auth' },
  { path: 'projects', fullPath: '/app/projects', canonicalTarget: '/app/projects', disposition: 'nav', guard: 'auth' },
  { path: 'tasks', fullPath: '/app/tasks', canonicalTarget: '/app/tasks', disposition: 'nav', guard: 'auth' },
  { path: 'compare', fullPath: '/app/compare', canonicalTarget: '/app/compare', disposition: 'nav', guard: 'auth' },
  { path: 'analytics', fullPath: '/app/analytics', canonicalTarget: '/app/analytics', disposition: 'nav', guard: 'auth' },

  // Workspace Library
  { path: 'library', fullPath: '/app/library', canonicalTarget: '/app/library', disposition: 'nav', guard: 'auth' },
  { path: 'import', fullPath: '/app/import', canonicalTarget: '/app/import', disposition: 'nav', guard: 'auth' },

  // Verification Lab
  { path: 'data-status', fullPath: '/app/data-status', canonicalTarget: '/app/data-status', disposition: 'nav', guard: 'auth' },
  { path: 'verification', fullPath: '/app/verification', canonicalTarget: '/app/verification', disposition: 'nav', guard: 'auth' },

  // Tenant Admin Suite
  { path: 'tenant-dashboard', fullPath: '/app/tenant-dashboard', canonicalTarget: '/app/tenant-dashboard', disposition: 'nav', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'workspaces', fullPath: '/app/workspaces', canonicalTarget: '/app/workspaces', disposition: 'nav', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'team', fullPath: '/app/team', canonicalTarget: '/app/team', disposition: 'nav', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'roles', fullPath: '/app/roles', canonicalTarget: '/app/roles', disposition: 'nav', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'permissions', fullPath: '/app/permissions', canonicalTarget: '/app/permissions', disposition: 'nav', guard: 'auth' },
  { path: 'settings', fullPath: '/app/settings', canonicalTarget: '/app/settings', disposition: 'nav', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },

  // Super Admin Suite
  { path: 'admin-dashboard', fullPath: '/app/admin-dashboard', canonicalTarget: '/app/admin-dashboard', disposition: 'nav', guard: 'role', allowedRoles: SUPER_ADMIN_ONLY },
  { path: 'admin-tenants', fullPath: '/app/admin-tenants', canonicalTarget: '/app/admin-tenants', disposition: 'nav', guard: 'role', allowedRoles: SUPER_ADMIN_ONLY },
  { path: 'admin-users', fullPath: '/app/admin-users', canonicalTarget: '/app/admin-users', disposition: 'nav', guard: 'role', allowedRoles: SUPER_ADMIN_ONLY },
  { path: 'admin-roles', fullPath: '/app/admin-roles', canonicalTarget: '/app/admin-roles', disposition: 'nav', guard: 'role', allowedRoles: SUPER_ADMIN_ONLY },
  { path: 'admin-impersonation-logs', fullPath: '/app/admin-impersonation-logs', canonicalTarget: '/app/admin-impersonation-logs', disposition: 'nav', guard: 'role', allowedRoles: SUPER_ADMIN_ONLY },

  // Subroutes & deep links
  { path: 'profile', fullPath: '/app/profile', canonicalTarget: '/app/profile', disposition: 'subroute', guard: 'auth' },
  { path: 'drawings', fullPath: '/app/drawings', canonicalTarget: '/app/drawings', disposition: 'subroute', guard: 'auth' },
  { path: 'annotations', fullPath: '/app/annotations', canonicalTarget: '/app/annotations', disposition: 'subroute', guard: 'auth' },
  { path: 'bookmarks', fullPath: '/app/bookmarks', canonicalTarget: '/app/bookmarks', disposition: 'subroute', guard: 'auth' },
  { path: 'watchlists', fullPath: '/app/watchlists', canonicalTarget: '/app/watchlists', disposition: 'subroute', guard: 'auth' },
  { path: 'saved-maps', fullPath: '/app/saved-maps', canonicalTarget: '/app/saved-maps', disposition: 'subroute', guard: 'auth' },
  { path: 'team/invite', fullPath: '/app/team/invite', canonicalTarget: '/app/team/invite', disposition: 'subroute', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'roles/new', fullPath: '/app/roles/new', canonicalTarget: '/app/roles/new', disposition: 'subroute', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'projects/:projectId', fullPath: '/app/projects/:projectId', canonicalTarget: '/app/projects/:projectId', disposition: 'subroute', guard: 'auth' },
  { path: 'team/:uid/edit', fullPath: '/app/team/:uid/edit', canonicalTarget: '/app/team/:uid/edit', disposition: 'subroute', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'roles/:roleId/edit', fullPath: '/app/roles/:roleId/edit', canonicalTarget: '/app/roles/:roleId/edit', disposition: 'subroute', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN },
  { path: 'parcel/:parcelId', fullPath: '/app/parcel/:parcelId', canonicalTarget: '/app/parcel/:parcelId', disposition: 'subroute', guard: 'public' },
  { path: 'areas/:areaId', fullPath: '/app/areas/:areaId', canonicalTarget: '/app/areas/:areaId', disposition: 'subroute', guard: 'public' },

  // Legacy redirect aliases
  { path: 'areas', fullPath: '/app/areas', canonicalTarget: '/app/suburbs', disposition: 'redirect', guard: 'public', redirectTo: '/app/suburbs' },
  { path: 'services/arrears', fullPath: '/app/services/arrears', canonicalTarget: '/app/services/billing', disposition: 'redirect', guard: 'public', redirectTo: '/app/services/billing' },
  { path: 'workspace', fullPath: '/app/workspace', canonicalTarget: '/app/projects', disposition: 'redirect', guard: 'auth', redirectTo: '/app/projects' },
  { path: 'feature-verification', fullPath: '/app/feature-verification', canonicalTarget: '/app/verification', disposition: 'redirect', guard: 'auth', redirectTo: '/app/verification' },
  { path: 'rezoning-wizard', fullPath: '/app/rezoning-wizard', canonicalTarget: '/app/planning/wizard', disposition: 'redirect', guard: 'auth', redirectTo: '/app/planning/wizard' },
  { path: 'admin-workspaces', fullPath: '/app/admin-workspaces', canonicalTarget: '/app/workspaces', disposition: 'redirect', guard: 'role', allowedRoles: TENANT_OR_SUPER_ADMIN, redirectTo: '/app/workspaces' },
] as const;

/**
 * Top-level interactive public tools mounted under the guest-compatible
 * adaptive AppLayout shell (preserving their canonical root URLs).
 */
export const PUBLIC_TOOL_ROUTE_TABLE: readonly AppRouteTableEntry[] = [
  { path: 'rates', fullPath: '/rates', canonicalTarget: '/rates', disposition: 'nav', guard: 'public' },
  { path: 'second-dwelling', fullPath: '/second-dwelling', canonicalTarget: '/second-dwelling', disposition: 'nav', guard: 'public' },
  { path: 'micro-developer', fullPath: '/micro-developer', canonicalTarget: '/micro-developer', disposition: 'nav', guard: 'public' },
  { path: 'str-screener', fullPath: '/str-screener', canonicalTarget: '/str-screener', disposition: 'nav', guard: 'public' },
  { path: 'hospitality-screener', fullPath: '/hospitality-screener', canonicalTarget: '/hospitality-screener', disposition: 'nav', guard: 'public' },
  { path: 'liquor-screener', fullPath: '/liquor-screener', canonicalTarget: '/liquor-screener', disposition: 'nav', guard: 'public' },
  { path: 'water-resilience', fullPath: '/water-resilience', canonicalTarget: '/water-resilience', disposition: 'nav', guard: 'public' },
  { path: 'semigration-screener', fullPath: '/semigration-screener', canonicalTarget: '/semigration-screener', disposition: 'nav', guard: 'public' },
  { path: 'wayleave-screener', fullPath: '/wayleave-screener', canonicalTarget: '/wayleave-screener', disposition: 'nav', guard: 'public' },
  { path: 'inclusionary-housing', fullPath: '/inclusionary-housing', canonicalTarget: '/inclusionary-housing', disposition: 'nav', guard: 'public' },
  { path: 'verify', fullPath: '/verify', canonicalTarget: '/verify', disposition: 'nav', guard: 'public' },
  { path: 'verify/:sealId', fullPath: '/verify/:sealId', canonicalTarget: '/verify/:sealId', disposition: 'subroute', guard: 'public' },
] as const;

export const UNIFIED_ROUTE_TABLE: readonly AppRouteTableEntry[] = [
  ...APP_ROUTE_TABLE,
  ...PUBLIC_TOOL_ROUTE_TABLE,
] as const;
