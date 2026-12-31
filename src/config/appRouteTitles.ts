/**
 * ============================================================
 * FILE: src/config/appRouteTitles.ts
 * PURPOSE:
 *   Centralized route-title registry and resolver for all authenticated /app/*
 *   workspace routes mounted under AppLayout. Ensures every route has a
 *   descriptive, front-loaded browser tab title following WCAG 2.2 SC 2.4.2.
 *
 * RESPONSIBILITIES:
 *   - Map all non-redirect /app/* route patterns in src/App.tsx to unique titles
 *   - Order static routes before parameterized siblings for deterministic matching
 *   - Format page titles consistently with the CapeWise GIS site suffix
 *   - Provide a safe fallback title for unmatched /app/* paths
 *
 * ARCHITECTURE ROLE:
 *   Pure configuration and resolution module consumed by useAppRouteTitle in
 *   src/hooks/useAppRouteTitle.ts and verified statically against src/App.tsx
 *   by scripts/app-route-titles.static.test.ts.
 *
 * KEY ELEMENTS:
 *   - APP_TITLE_SUFFIX, APP_FALLBACK_TITLE
 *   - APP_ROUTE_TITLES (ordered route pattern registry)
 *   - formatAppTitle, resolveAppRouteTitle
 *
 * DEPENDENCIES:
 *   - react-router (matchPath)
 *
 * DATA FLOW:
 *   Input: current location pathname (e.g. '/app/parcel/cct-104958')
 *   Output: front-loaded page title string or full formatted document.title
 *
 * CHANGE NOTES:
 *   - 2026-12-31: Registered /app/wheeling (Energy Wheeling & IPP Workbench).
 *   - 2026-12-21: Created centralized registry covering all 45 non-redirect
 *     /app/* routes in src/App.tsx. Static routes precede parameterized routes
 *     (/app/team/invite before /app/team/:uid/edit; /app/roles/new before
 *     /app/roles/:roleId/edit).
 *
 * AI AGENT NOTES:
 *   - Whenever a new non-redirect /app/* route is added to src/App.tsx, add a
 *     corresponding entry here; scripts/app-route-titles.static.test.ts enforces
 *     100% parity.
 *   - Always import matchPath from 'react-router', never 'react-router-dom'.
 * ============================================================
 */
import { matchPath } from 'react-router';

export interface AppRouteTitleEntry {
  readonly pattern: string;
  readonly title: string;
}

export const APP_TITLE_SUFFIX = 'CapeWise GIS';
export const APP_FALLBACK_TITLE = 'Workspace';

/**
 * Ordered registry of all 45 non-redirect /app/* routes declared in src/App.tsx.
 * Static paths are declared before parameterized siblings so matchPath resolves
 * deterministically.
 */
export const APP_ROUTE_TITLES: readonly AppRouteTitleEntry[] = [
  // Guest-capable spatial surfaces
  { pattern: '/app/map', title: 'Map' },
  { pattern: '/app/map3d', title: '3D Map' },

  // Core workspace & analytics
  { pattern: '/app/analytics', title: 'Analytics' },
  { pattern: '/app/dashboard', title: 'Dashboard' },
  { pattern: '/app/planning', title: 'Planning & Zoning' },
  { pattern: '/app/planning/wizard', title: 'Planning Rezoning Wizard' },

  // SuperAdmin suites
  { pattern: '/app/admin-dashboard', title: 'Super Admin Dashboard' },
  { pattern: '/app/admin-tenants', title: 'Tenant Management' },
  { pattern: '/app/admin-users', title: 'Platform Users' },
  { pattern: '/app/admin-roles', title: 'Platform Roles' },
  { pattern: '/app/admin-impersonation-logs', title: 'Impersonation Logs' },
  { pattern: '/app/admin-workspaces', title: 'Admin Workspaces' },

  // TenantAdmin suites
  { pattern: '/app/tenant-dashboard', title: 'Tenant Dashboard' },
  { pattern: '/app/workspaces', title: 'Workspaces' },
  { pattern: '/app/team', title: 'Team' },
  { pattern: '/app/team/invite', title: 'Invite Team Member' },
  { pattern: '/app/team/:uid/edit', title: 'Edit Team Member' },
  { pattern: '/app/roles', title: 'Roles' },
  { pattern: '/app/roles/new', title: 'New Role' },
  { pattern: '/app/roles/:roleId/edit', title: 'Edit Role' },
  { pattern: '/app/permissions', title: 'Permissions' },
  { pattern: '/app/settings', title: 'Workspace Settings' },

  // Projects, deals, and tasks
  { pattern: '/app/projects', title: 'Projects' },
  { pattern: '/app/projects/:projectId', title: 'Project Details' },
  { pattern: '/app/tasks', title: 'Tasks' },
  { pattern: '/app/deals', title: 'Deals Pipeline' },

  // Spatial studio & saved artifacts
  { pattern: '/app/drawings', title: 'Drawings' },
  { pattern: '/app/annotations', title: 'Annotations' },
  { pattern: '/app/bookmarks', title: 'Bookmarks' },
  { pattern: '/app/watchlists', title: 'Watchlists' },
  { pattern: '/app/import', title: 'Import Data' },
  { pattern: '/app/saved-maps', title: 'Saved Maps' },
  { pattern: '/app/library', title: 'Library' },

  // Parcels, areas, suburbs, and comparison
  { pattern: '/app/parcel/:parcelId', title: 'Parcel Details' },
  { pattern: '/app/areas', title: 'Areas' },
  { pattern: '/app/areas/:areaId', title: 'Area Analysis' },
  { pattern: '/app/suburbs', title: 'Suburbs' },
  { pattern: '/app/services/billing', title: 'Municipal Billing' },
  { pattern: '/app/services/arrears', title: 'Municipal Arrears & Prepaid' },
  { pattern: '/app/services/valuations', title: 'Valuation Services' },
  { pattern: '/app/compare', title: 'Compare' },

  // Specialist modules
  { pattern: '/app/heritage', title: 'Heritage' },
  { pattern: '/app/appeals', title: 'Valuation Appeals' },
  { pattern: '/app/solar', title: 'Solar Analysis' },
  { pattern: '/app/wheeling', title: 'Energy Wheeling & IPP Workbench' },
  { pattern: '/app/rezoning-wizard', title: 'Rezoning Wizard' },

  // Diagnostics, status, and account
  { pattern: '/app/verification', title: 'Feature Verification' },
  { pattern: '/app/data-status', title: 'Data Status' },
  { pattern: '/app/profile', title: 'Profile & Settings' },
] as const;

/**
 * Formats a front-loaded page title with the standard CapeWise GIS site suffix.
 */
export function formatAppTitle(pageTitle: string): string {
  const trimmed = pageTitle.trim();
  if (!trimmed) {
    return `${APP_FALLBACK_TITLE} — ${APP_TITLE_SUFFIX}`;
  }
  const suffix = ` — ${APP_TITLE_SUFFIX}`;
  return trimmed.endsWith(suffix) ? trimmed : `${trimmed}${suffix}`;
}

/**
 * Resolves a location pathname to its registered front-loaded page title,
 * falling back to APP_FALLBACK_TITLE for any unmatched /app/* path.
 */
export function resolveAppRouteTitle(pathname: string): string {
  const normalized = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  for (const entry of APP_ROUTE_TITLES) {
    if (matchPath({ path: entry.pattern, end: true }, normalized)) {
      return entry.title;
    }
  }
  return APP_FALLBACK_TITLE;
}
