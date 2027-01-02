/**
 * ============================================================
 * FILE: src/config/routeManifest.ts
 * PURPOSE:
 *   Single typed route manifest for all authenticated and guest-capable
 *   /app/* workspace routes. Drives route mounting and legacy redirects in
 *   src/App.tsx, sidebar navigation groups and unique icons in
 *   CollapsibleSidebar.tsx, and role-filtered page search in
 *   OmniSearchPalette.tsx.
 *
 * RESPONSIBILITIES:
 *   - Declare canonical path, disposition, guard, allowed roles, nav group,
 *     unique Lucide icon, and search keywords for every /app/* route
 *   - Enforce claims-first role filtering for sidebar and Cmd+K search
 *   - Build unified sidebar groups with inline admin sections
 *   - Rank and filter searchable workspace pages for OmniSearchPalette
 *
 * ARCHITECTURE ROLE:
 *   Canonical navigation and route metadata registry preventing orphaned
 *   pages, duplicate icon assignments, and router/inventory drift.
 *
 * KEY ELEMENTS:
 *   - APP_ROUTE_MANIFEST, BOTTOM_UTILITY_NAV_ITEMS, NAV_GROUP_DEFINITIONS
 *   - canAccessManifestRoute, getSidebarGroups, searchManifestRoutes
 *   - AppRouteManifestEntry, RouteAccessContext, SidebarNavGroup
 *
 * DEPENDENCIES:
 *   - lucide-react icons
 *   - @/components/RequireRole (hasAllowedRouteRole)
 *   - @/config/cctOpenDataConfig (CCT_OPEN_DATA_CONFIG)
 *   - @/registry/mapLayerRegistry (layerDataRights)
 *
 * DATA FLOW:
 *   Input:
 *     User auth/claims/profile role state and optional search query
 *   Output:
 *     Filtered sidebar nav groups, ranked Cmd+K page results, and route
 *     metadata consumed by App.tsx
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Converted /app/services/arrears to a hidden redirect alias
 *     targeting /app/services/billing (showInSidebar: false, searchable: false)
 *     while arrears and prepaid datasets await publication.
 *   - 2026-12-30: Split Municipal Services and Public Tools sidebar groups,
 *     added PUBLIC_TOOL_MANIFEST_ENTRIES from publicNavCatalog.ts with unique
 *     Lucide icons, and extended getSidebarGroups and searchManifestRoutes.
 *   - 2026-12-30: Gated /app/services/arrears out of default sidebar and
 *     OmniSearch (showInSidebar: false, searchable: false, previewFlag: 'arrears')
 *     until at least one backing CoCT dataset is approved and configured with a
 *     queryUrl, or the explicit arrears preview flag is enabled, while keeping
 *     the route mounted for direct URLs and bookmarks.
 *   - 2026-12-28: Opened /app/suburbs, /app/areas/:areaId, /app/parcel/:parcelId,
 *     and /app/areas redirect to guard: 'public' for guest discovery previews.
 *   - 2026-12-25: Moved experimental statutory pre-screeners (/app/planning/wizard
 *     and /app/heritage) from navGroup 'spatial' to 'lab' with explicit 'Preview'
 *     badges while keeping both routes mounted, reachable, and searchable.
 *   - 2026-12-25: Demoted /app/solar from default Spatial sidebar and OmniSearch
 *     (showInSidebar: false, searchable: false) behind the explicit solar preview
 *     flag (VITE_SOLAR_PREVIEW=true or localStorage capewise_solar_preview=true)
 *     while keeping the route mounted and registered for direct URLs.
 *   - 2026-12-21: Initial unified route manifest covering all 47 /app/*
 *     routes, restoring discoverability for /app/tasks, /app/planning/wizard,
 *     /app/import, /app/workspaces, /app/heritage, /app/suburbs, and /app/solar,
 *     and canonicalizing /app/rezoning-wizard and /app/admin-workspaces as redirects.
 *
 * AI AGENT NOTES:
 *   - Every mounted /app/* route in src/App.tsx must exist in APP_ROUTE_MANIFEST.
 *   - Every sidebar item (including BOTTOM_UTILITY_NAV_ITEMS) must use a unique iconName.
 *   - Never delete legacy routes; mark aliases with disposition: 'redirect' and redirectTo.
 * ============================================================
 */
import {
  Activity,
  Banknote,
  BedDouble,
  Bookmark,
  Boxes,
  Briefcase,
  Building,
  Building2,
  Calculator,
  Compass,
  Crown,
  Database,
  Droplets,
  FileCheck2,
  FilePenLine,
  FileText,
  FlaskConical,
  FolderKanban,
  Gauge,
  GitCompareArrows,
  Globe,
  HelpCircle,
  Home,
  KeyRound,
  Landmark,
  Layers,
  LayoutDashboard,
  Library,
  LineChart,
  ListTodo,
  Map,
  MapPin,
  MapPinned,
  MessageSquare,
  Network,
  PiggyBank,
  Radar,
  Route,
  Save,
  Scale,
  ScrollText,
  Shield,
  ShieldCheck,
  SlidersHorizontal,
  Sun,
  TrendingUp,
  Upload,
  User,
  UserCog,
  UserPlus,
  Users,
  UtensilsCrossed,
  Wand2,
  Wine,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import { hasAllowedRouteRole } from '@/components/RequireRole';
import { CCT_OPEN_DATA_CONFIG } from '@/config/cctOpenDataConfig';
import { layerDataRights } from '@/registry/mapLayerRegistry';
import type {
  AppRouteTableEntry,
  RouteDisposition,
  RouteGuard,
  RouteRole,
} from '@/config/appRouteTable';

export type { RouteDisposition, RouteGuard, RouteRole };
export type NavGroupKey =
  | 'spatial'
  | 'services'
  | 'publictools'
  | 'pipelines'
  | 'studio'
  | 'lab'
  | 'tenantadmin'
  | 'superadmin';

export interface AppRouteManifestEntry extends AppRouteTableEntry {
  /** Path relative to /app (e.g. 'map', 'planning/wizard', 'projects/:projectId'). */
  path: string;
  /** Full absolute path (e.g. '/app/planning/wizard'). */
  fullPath: string;
  /** Canonical destination path (equals fullPath except for redirect aliases). */
  canonicalTarget: string;
  /** How this route participates in navigation and routing. */
  disposition: RouteDisposition;
  /** Display label in sidebar and Cmd+K search. */
  label: string;
  /** Short description shown in Cmd+K results. */
  description: string;
  /** Lucide icon component for sidebar and search rendering. */
  icon: LucideIcon;
  /** Canonical Lucide icon identifier used to guarantee sidebar icon uniqueness. */
  iconName: string;
  /** Navigation group in CollapsibleSidebar (undefined for redirects or detail subroutes). */
  navGroup?: NavGroupKey;
  /** Auth guard tier applied by src/App.tsx. */
  guard: RouteGuard;
  /** Roles enforced by RequireRole when guard === 'role' (and for UI visibility). */
  allowedRoles?: readonly RouteRole[];
  /** Restricts sidebar/search visibility to tenant_admin or super_admin while preserving direct URL access. */
  adminOnly?: boolean;
  /** Whether the route renders in CollapsibleSidebar main navigation groups. */
  showInSidebar: boolean;
  /** Whether the route is indexed in OmniSearchPalette ('all' and 'pages' modes). */
  searchable: boolean;
  /** Optional preview feature flag that can opt a hidden route into sidebar & search. */
  previewFlag?: 'solar' | 'arrears';
  /** Optional live-data readiness gate that hides a route from sidebar & search until cleared and configured. */
  readinessGate?: 'municipal_arrears';
  /** Search keywords for Cmd+K matching. */
  keywords: readonly string[];
  /** Optional short badge label (e.g. 'Preview') shown next to the sidebar item. */
  badge?: string;
  /** Redirect destination when disposition === 'redirect'. */
  redirectTo?: string;
}

export const SOLAR_PREVIEW_STORAGE_KEY = 'capewise_solar_preview';
export const ARREARS_PREVIEW_STORAGE_KEY = 'capewise_arrears_preview';

/**
 * Returns true when the internal Solar Analysis preview flag is explicitly enabled
 * via build-time VITE_SOLAR_PREVIEW=true or runtime localStorage toggle.
 */
export function isSolarPreviewEnabled(): boolean {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  if (env?.VITE_SOLAR_PREVIEW === 'true') {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage?.getItem(SOLAR_PREVIEW_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * Returns true when the internal Municipal Arrears & Prepaid preview flag is
 * explicitly enabled via build-time VITE_ARREARS_PREVIEW=true or runtime
 * localStorage toggle.
 */
export function isArrearsPreviewEnabled(): boolean {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  if (env?.VITE_ARREARS_PREVIEW === 'true') {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      return window.localStorage?.getItem(ARREARS_PREVIEW_STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  }
  return false;
}

export interface ArrearsDatasetReadinessDescriptor {
  readonly rightsLayerId: string;
  readonly queryUrl?: string;
}

/**
 * Returns true once at least one backing arrears/prepaid dataset is approved
 * in the layer data-rights registry and has a configured live query endpoint.
 */
export function isArrearsDatasetReady(
  datasets: readonly ArrearsDatasetReadinessDescriptor[] = [
    CCT_OPEN_DATA_CONFIG.municipalArrearsDataset,
    CCT_OPEN_DATA_CONFIG.prepaidElectricityDataset,
  ],
  getRights: (layerId: string) => ReturnType<typeof layerDataRights> = layerDataRights,
): boolean {
  return datasets.some((dataset) => {
    const hasQueryUrl =
      typeof dataset.queryUrl === 'string' && dataset.queryUrl.trim().length > 0;
    return hasQueryUrl && getRights(dataset.rightsLayerId) === 'approved';
  });
}

/**
 * Returns true when at least one municipal arrears or prepaid electricity dataset
 * is both approved in mapLayerRegistry and configured with a live queryUrl.
 */
export function isMunicipalArrearsServiceReady(): boolean {
  return isArrearsDatasetReady();
}

export interface BottomUtilityNavItem {
  to: string;
  label: string;
  icon: LucideIcon;
  iconName: string;
  public: boolean;
}

export interface NavGroupDefinition {
  key: NavGroupKey;
  label: string;
  isAdminSection?: boolean;
  defaultExpanded: boolean;
}

export interface RouteAccessContext {
  isAuthenticated: boolean;
  claims?: Record<string, unknown> | null;
  isSuperAdmin?: boolean;
  isTenantAdmin?: boolean;
  /** Optional override for the Solar Analysis preview flag (defaults to isSolarPreviewEnabled()). */
  solarPreviewEnabled?: boolean;
  /** Optional override for the Arrears & Prepaid preview flag (defaults to isArrearsPreviewEnabled()). */
  arrearsPreviewEnabled?: boolean;
  /** Optional override for arrears/prepaid dataset readiness (defaults to isArrearsDatasetReady()). */
  arrearsDatasetsReady?: boolean;
  /** Optional override for municipal arrears/prepaid dataset readiness (defaults to isMunicipalArrearsServiceReady()). */
  municipalArrearsReady?: boolean;
}

export interface SidebarNavGroup {
  key: NavGroupKey;
  label: string;
  isAdminSection: boolean;
  items: AppRouteManifestEntry[];
}

export const NAV_GROUP_DEFINITIONS: readonly NavGroupDefinition[] = [
  { key: 'spatial', label: 'Spatial & Planning', defaultExpanded: true },
  { key: 'services', label: 'Municipal Services', defaultExpanded: false },
  { key: 'publictools', label: 'Public Tools', defaultExpanded: false },
  { key: 'pipelines', label: 'Pipelines & Work', defaultExpanded: false },
  { key: 'studio', label: 'Workspace Library', defaultExpanded: false },
  { key: 'lab', label: 'Diagnostics Lab', isAdminSection: true, defaultExpanded: false },
  { key: 'tenantadmin', label: 'Tenant Admin Suite', isAdminSection: true, defaultExpanded: true },
  { key: 'superadmin', label: 'Super Admin Suite', isAdminSection: true, defaultExpanded: true },
] as const;

export const BOTTOM_UTILITY_NAV_ITEMS: readonly BottomUtilityNavItem[] = [
  { to: '/sources', icon: Database, iconName: 'Database', label: 'Source Catalog', public: true },
  { to: '/support', icon: HelpCircle, iconName: 'HelpCircle', label: 'Help & Support', public: true },
  { to: '/app/profile', icon: User, iconName: 'User', label: 'Profile Settings', public: false },
] as const;

export const APP_ROUTE_MANIFEST: readonly AppRouteManifestEntry[] = [
  // =========================================================================
  // Public / Guest-Capable Map Routes (mounted outside TenantAuthGuard)
  // =========================================================================
  {
    path: 'map',
    fullPath: '/app/map',
    canonicalTarget: '/app/map',
    disposition: 'nav',
    label: 'Interactive Map',
    description: '2D Cape Town cadastral GIS map, layers, and parcel inspector',
    icon: Map,
    iconName: 'Map',
    navGroup: 'spatial',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['map', '2d', 'gis', 'cadastre', 'parcels', 'erf', 'layers', 'explorer'],
  },
  {
    path: 'map3d',
    fullPath: '/app/map3d',
    canonicalTarget: '/app/map3d',
    disposition: 'nav',
    label: '3D Explorer',
    description: 'Photorealistic 3D terrain and elevation view of Cape Town',
    icon: Globe,
    iconName: 'Globe',
    navGroup: 'spatial',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['3d', 'map3d', 'explorer', 'terrain', 'elevation', 'satellite', 'table mountain'],
  },

  // =========================================================================
  // Spatial & Planning
  // =========================================================================
  {
    path: 'planning',
    fullPath: '/app/planning',
    canonicalTarget: '/app/planning',
    disposition: 'nav',
    label: 'Planning Observatory',
    description: 'Urban planning, MPBL zoning, and development feasibility studio',
    icon: Building2,
    iconName: 'Building2',
    navGroup: 'spatial',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['planning', 'observatory', 'zoning', 'mpbl', 'development', 'feasibility', 'permit'],
  },
  {
    path: 'planning/wizard',
    fullPath: '/app/planning/wizard',
    canonicalTarget: '/app/planning/wizard',
    disposition: 'nav',
    label: 'Rezoning Wizard',
    description: 'Guided MPBL rezoning and departure application workflow',
    icon: Wand2,
    iconName: 'Wand2',
    navGroup: 'lab',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    badge: 'Preview',
    keywords: ['rezoning', 'wizard', 'departure', 'mpbl', 'planning', 'application', 'consent'],
  },
  {
    path: 'heritage',
    fullPath: '/app/heritage',
    canonicalTarget: '/app/heritage',
    disposition: 'nav',
    label: 'Heritage & Environmental',
    description: 'NHRA heritage overlays, HPOZ zones, and environmental constraints',
    icon: Landmark,
    iconName: 'Landmark',
    navGroup: 'spatial',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['heritage', 'environmental', 'studio', 'nhra', 'hpoz', 'conservation', 'biodiversity'],
  },
  {
    path: 'solar',
    fullPath: '/app/solar',
    canonicalTarget: '/app/solar',
    disposition: 'nav',
    label: 'Solar Analysis',
    description: 'Rooftop solar irradiance, PVGIS yield modeling, and dispatch economics (Preview)',
    icon: Sun,
    iconName: 'Sun',
    navGroup: 'spatial',
    guard: 'auth',
    showInSidebar: false,
    searchable: false,
    previewFlag: 'solar',
    keywords: ['solar', 'pv', 'pvgis', 'rooftop', 'irradiance', 'energy', 'renewable'],
  },
  {
    path: 'energy-wheeling',
    fullPath: '/app/energy-wheeling',
    canonicalTarget: '/app/energy-wheeling',
    disposition: 'nav',
    label: 'Energy Wheeling',
    description: 'City of Cape Town municipal energy wheeling screening, Large User TOU savings, and IPP offtaker clusters',
    icon: Zap,
    iconName: 'Zap',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['wheeling', 'ipp', 'offtaker', 'electricity', 'substation', 'tou', 'energy', 'eskom', 'large user'],
  },
  {
    path: 'suburbs',
    fullPath: '/app/suburbs',
    canonicalTarget: '/app/suburbs',
    disposition: 'nav',
    label: 'Suburbs & Areas',
    description: 'Suburb and area valuation roll metrics, profiles, and comparisons',
    icon: MapPinned,
    iconName: 'MapPinned',
    navGroup: 'spatial',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: [
      'suburbs',
      'areas',
      'precincts',
      'neighbourhoods',
      'regions',
      'comparison',
      'choropleth',
      'valuation',
      'wards',
      'suburb index',
      'index',
    ],
  },
  {
    path: 'services/billing',
    fullPath: '/app/services/billing',
    canonicalTarget: '/app/services/billing',
    disposition: 'nav',
    label: 'Municipal Billing',
    description: 'Suburb-level electricity (kWh) and water (kL) billing time series — consumption and billed amount (ZAR), 2021 to September 2026, from City of Cape Town open data',
    icon: Banknote,
    iconName: 'Banknote',
    navGroup: 'services',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['billing', 'electricity', 'water', 'municipal', 'suburb', 'consumption', 'tariff', 'rates'],
  },
  {
    path: 'services/valuations',
    fullPath: '/app/services/valuations',
    canonicalTarget: '/app/services/valuations',
    disposition: 'nav',
    label: 'Valuation Services',
    description: 'GV2025 valuation-roll bands across Cape Town suburbs and building-plan approval trends since 2014, from City of Cape Town open data',
    icon: PiggyBank,
    iconName: 'PiggyBank',
    navGroup: 'services',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['valuations', 'gv2025', 'valuation roll', 'building plans', 'approvals', 'suburbs'],
  },
  {
    path: 'appeals',
    fullPath: '/app/appeals',
    canonicalTarget: '/app/appeals',
    disposition: 'nav',
    label: 'Valuation Appeals',
    description: 'MPRA Section 49 municipal valuation objection dossiers and comparables',
    icon: Scale,
    iconName: 'Scale',
    navGroup: 'spatial',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['appeals', 'valuation', 'mpra', 'objection', 'rates', 'comparables'],
  },

  // =========================================================================
  // Pipelines & Work
  // =========================================================================
  {
    path: 'dashboard',
    fullPath: '/app/dashboard',
    canonicalTarget: '/app/dashboard',
    disposition: 'nav',
    label: 'Command Center',
    description: 'Executive workspace overview, active projects, and alerts',
    icon: LayoutDashboard,
    iconName: 'LayoutDashboard',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['dashboard', 'command center', 'home', 'overview', 'summary'],
  },
  {
    path: 'deals',
    fullPath: '/app/deals',
    canonicalTarget: '/app/deals',
    disposition: 'nav',
    label: 'Deal Board',
    description: 'Acquisition pipeline and property deal tracking board',
    icon: Briefcase,
    iconName: 'Briefcase',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['deals', 'deal board', 'pipeline', 'acquisitions', 'kanban'],
  },
  {
    path: 'projects',
    fullPath: '/app/projects',
    canonicalTarget: '/app/projects',
    disposition: 'nav',
    label: 'Projects',
    description: 'Spatial projects, dossiers, and site assembly workspaces',
    icon: FolderKanban,
    iconName: 'FolderKanban',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['projects', 'workspace', 'folders', 'dossiers'],
  },
  {
    path: 'tasks',
    fullPath: '/app/tasks',
    canonicalTarget: '/app/tasks',
    disposition: 'nav',
    label: 'Tasks',
    description: 'Due diligence checklists, assignments, and workflow tasks',
    icon: ListTodo,
    iconName: 'ListTodo',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['tasks', 'todo', 'checklist', 'assignments', 'workflow', 'due diligence'],
  },
  {
    path: 'compare',
    fullPath: '/app/compare',
    canonicalTarget: '/app/compare',
    disposition: 'nav',
    label: 'Compare Parcels',
    description: 'Side-by-side parcel zoning, extent, and valuation comparison',
    icon: GitCompareArrows,
    iconName: 'GitCompareArrows',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['compare', 'comparison', 'parcels', 'side by side', 'matrix'],
  },
  {
    path: 'analytics',
    fullPath: '/app/analytics',
    canonicalTarget: '/app/analytics',
    disposition: 'nav',
    label: 'Market Analytics',
    description: 'BigQuery market trends, area summaries, and valuation analytics',
    icon: LineChart,
    iconName: 'LineChart',
    navGroup: 'pipelines',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['analytics', 'market', 'trends', 'charts', 'bigquery', 'metrics'],
  },

  // =========================================================================
  // Workspace Library
  // =========================================================================
  {
    path: 'library',
    fullPath: '/app/library',
    canonicalTarget: '/app/library',
    disposition: 'nav',
    label: 'Library — All Saved',
    description: 'Unified library for saved maps, bookmarks, drawings, annotations, and watchlists',
    icon: Library,
    iconName: 'Library',
    navGroup: 'studio',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['library', 'saved', 'studio', 'bookmarks', 'drawings', 'annotations', 'watchlists'],
  },
  {
    path: 'import',
    fullPath: '/app/import',
    canonicalTarget: '/app/import',
    disposition: 'nav',
    label: 'Data Import',
    description: 'Import GeoJSON, CSV, KML, and spatial survey datasets',
    icon: Upload,
    iconName: 'Upload',
    navGroup: 'studio',
    guard: 'auth',
    showInSidebar: true,
    searchable: true,
    keywords: ['import', 'upload', 'geojson', 'csv', 'kml', 'shapefile', 'data'],
  },

  // =========================================================================
  // Diagnostics Lab (Admin-gated in navigation, deep-linkable by auth users)
  // =========================================================================
  {
    path: 'data-status',
    fullPath: '/app/data-status',
    canonicalTarget: '/app/data-status',
    disposition: 'nav',
    label: 'Source Health',
    description: 'Live municipal gateway and spatial data source health status',
    icon: Activity,
    iconName: 'Activity',
    navGroup: 'lab',
    guard: 'auth',
    adminOnly: true,
    showInSidebar: true,
    searchable: true,
    keywords: ['data status', 'source health', 'gateways', 'monitoring', 'uptime'],
  },
  {
    path: 'verification',
    fullPath: '/app/verification',
    canonicalTarget: '/app/verification',
    disposition: 'nav',
    label: 'Diagnostics Lab',
    description: 'Feature verification checks and platform diagnostics',
    icon: FlaskConical,
    iconName: 'FlaskConical',
    navGroup: 'lab',
    guard: 'auth',
    adminOnly: true,
    showInSidebar: true,
    searchable: true,
    keywords: ['verification', 'diagnostics', 'lab', 'qa', 'feature verification'],
  },

  // =========================================================================
  // Tenant Admin Suite
  // =========================================================================
  {
    path: 'tenant-dashboard',
    fullPath: '/app/tenant-dashboard',
    canonicalTarget: '/app/tenant-dashboard',
    disposition: 'nav',
    label: 'Tenant Dashboard',
    description: 'Organization overview, seats, usage, and tenant controls',
    icon: Gauge,
    iconName: 'Gauge',
    navGroup: 'tenantadmin',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['tenant', 'dashboard', 'organization', 'admin', 'overview'],
  },
  {
    path: 'workspaces',
    fullPath: '/app/workspaces',
    canonicalTarget: '/app/workspaces',
    disposition: 'nav',
    label: 'Workspaces',
    description: 'Manage tenant workspaces, partitions, and access boundaries',
    icon: Boxes,
    iconName: 'Boxes',
    navGroup: 'tenantadmin',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['workspaces', 'admin workspaces', 'partitions', 'tenant', 'teams'],
  },
  {
    path: 'team',
    fullPath: '/app/team',
    canonicalTarget: '/app/team',
    disposition: 'nav',
    label: 'Organization Team',
    description: 'Manage organization members, invitations, and role assignments',
    icon: Users,
    iconName: 'Users',
    navGroup: 'tenantadmin',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['team', 'users', 'members', 'invite', 'organization'],
  },
  {
    path: 'roles',
    fullPath: '/app/roles',
    canonicalTarget: '/app/roles',
    disposition: 'nav',
    label: 'Roles & Security',
    description: 'Configure organization roles and access control policies',
    icon: Shield,
    iconName: 'Shield',
    navGroup: 'tenantadmin',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['roles', 'security', 'rbac', 'access control'],
  },
  {
    path: 'permissions',
    fullPath: '/app/permissions',
    canonicalTarget: '/app/permissions',
    disposition: 'nav',
    label: 'Permissions Catalog',
    description: 'Review workspace capabilities and permission definitions',
    icon: KeyRound,
    iconName: 'KeyRound',
    navGroup: 'tenantadmin',
    guard: 'auth',
    adminOnly: true,
    showInSidebar: true,
    searchable: true,
    keywords: ['permissions', 'catalog', 'capabilities', 'rbac', 'security'],
  },
  {
    path: 'settings',
    fullPath: '/app/settings',
    canonicalTarget: '/app/settings',
    disposition: 'nav',
    label: 'Org Settings',
    description: 'Organization branding, billing configuration, and workspace defaults',
    icon: SlidersHorizontal,
    iconName: 'SlidersHorizontal',
    navGroup: 'tenantadmin',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['settings', 'organization', 'branding', 'configuration', 'tenant settings'],
  },

  // =========================================================================
  // Super Admin Suite
  // =========================================================================
  {
    path: 'admin-dashboard',
    fullPath: '/app/admin-dashboard',
    canonicalTarget: '/app/admin-dashboard',
    disposition: 'nav',
    label: 'SuperAdmin Dashboard',
    description: 'Global platform administration and telemetry console',
    icon: Crown,
    iconName: 'Crown',
    navGroup: 'superadmin',
    guard: 'role',
    allowedRoles: ['super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['superadmin', 'super admin', 'admin dashboard', 'platform'],
  },
  {
    path: 'admin-tenants',
    fullPath: '/app/admin-tenants',
    canonicalTarget: '/app/admin-tenants',
    disposition: 'nav',
    label: 'Tenants Directory',
    description: 'Directory of all multi-tenant organizations on the platform',
    icon: Network,
    iconName: 'Network',
    navGroup: 'superadmin',
    guard: 'role',
    allowedRoles: ['super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['tenants', 'directory', 'organizations', 'superadmin'],
  },
  {
    path: 'admin-users',
    fullPath: '/app/admin-users',
    canonicalTarget: '/app/admin-users',
    disposition: 'nav',
    label: 'All Platform Users',
    description: 'Platform-wide user accounts and claim management',
    icon: UserCog,
    iconName: 'UserCog',
    navGroup: 'superadmin',
    guard: 'role',
    allowedRoles: ['super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['admin users', 'platform users', 'accounts', 'superadmin'],
  },
  {
    path: 'admin-roles',
    fullPath: '/app/admin-roles',
    canonicalTarget: '/app/admin-roles',
    disposition: 'nav',
    label: 'Platform Security & Roles',
    description: 'Global role templates and platform security governance',
    icon: ShieldCheck,
    iconName: 'ShieldCheck',
    navGroup: 'superadmin',
    guard: 'role',
    allowedRoles: ['super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['admin roles', 'platform roles', 'security', 'superadmin'],
  },
  {
    path: 'admin-impersonation-logs',
    fullPath: '/app/admin-impersonation-logs',
    canonicalTarget: '/app/admin-impersonation-logs',
    disposition: 'nav',
    label: 'Impersonation Logs',
    description: 'Audit trail of administrative impersonation sessions',
    icon: ScrollText,
    iconName: 'ScrollText',
    navGroup: 'superadmin',
    guard: 'role',
    allowedRoles: ['super_admin'],
    showInSidebar: true,
    searchable: true,
    keywords: ['impersonation', 'audit logs', 'logs', 'superadmin'],
  },

  // =========================================================================
  // Deep-Link Subroutes & Detail Views (not top-level sidebar groups)
  // =========================================================================
  {
    path: 'profile',
    fullPath: '/app/profile',
    canonicalTarget: '/app/profile',
    disposition: 'subroute',
    label: 'Profile Settings',
    description: 'Personal account preferences, default map center, and notifications',
    icon: User,
    iconName: 'User',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['profile', 'account', 'preferences', 'settings'],
  },
  {
    path: 'drawings',
    fullPath: '/app/drawings',
    canonicalTarget: '/app/drawings',
    disposition: 'subroute',
    label: 'Saved Drawings',
    description: 'Custom spatial polygons, buffers, and measurement sketches',
    icon: FilePenLine,
    iconName: 'FilePenLine',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['drawings', 'sketches', 'polygons', 'library'],
  },
  {
    path: 'annotations',
    fullPath: '/app/annotations',
    canonicalTarget: '/app/annotations',
    disposition: 'subroute',
    label: 'Map Annotations',
    description: 'Saved parcel notes and spatial map callouts',
    icon: MessageSquare,
    iconName: 'MessageSquare',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['annotations', 'notes', 'callouts', 'library'],
  },
  {
    path: 'bookmarks',
    fullPath: '/app/bookmarks',
    canonicalTarget: '/app/bookmarks',
    disposition: 'subroute',
    label: 'Bookmarks',
    description: 'Saved map viewports and parcel bookmarks',
    icon: Bookmark,
    iconName: 'Bookmark',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['bookmarks', 'saved views', 'favorites', 'library'],
  },
  {
    path: 'watchlists',
    fullPath: '/app/watchlists',
    canonicalTarget: '/app/watchlists',
    disposition: 'subroute',
    label: 'Watchlists',
    description: 'Monitored parcels, zoning alerts, and watchlist notifications',
    icon: Radar,
    iconName: 'Radar',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['watchlists', 'alerts', 'monitoring', 'notifications', 'library'],
  },
  {
    path: 'saved-maps',
    fullPath: '/app/saved-maps',
    canonicalTarget: '/app/saved-maps',
    disposition: 'subroute',
    label: 'Saved Maps',
    description: 'Saved map configurations and layer snapshots',
    icon: Save,
    iconName: 'Save',
    guard: 'auth',
    showInSidebar: false,
    searchable: true,
    keywords: ['saved maps', 'snapshots', 'configurations', 'library'],
  },
  {
    path: 'team/invite',
    fullPath: '/app/team/invite',
    canonicalTarget: '/app/team/invite',
    disposition: 'subroute',
    label: 'Invite Team Member',
    description: 'Send an organization workspace invitation',
    icon: UserPlus,
    iconName: 'UserPlus',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: false,
    searchable: true,
    keywords: ['invite', 'add user', 'team', 'member'],
  },
  {
    path: 'roles/new',
    fullPath: '/app/roles/new',
    canonicalTarget: '/app/roles/new',
    disposition: 'subroute',
    label: 'Create Role',
    description: 'Define a new organization role',
    icon: Shield,
    iconName: 'Shield',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: false,
    searchable: true,
    keywords: ['new role', 'create role', 'rbac'],
  },
  {
    path: 'projects/:projectId',
    fullPath: '/app/projects/:projectId',
    canonicalTarget: '/app/projects/:projectId',
    disposition: 'subroute',
    label: 'Project Detail',
    description: 'Individual spatial project detail view',
    icon: FolderKanban,
    iconName: 'FolderKanban',
    guard: 'auth',
    showInSidebar: false,
    searchable: false,
    keywords: ['project', 'detail'],
  },
  {
    path: 'team/:uid/edit',
    fullPath: '/app/team/:uid/edit',
    canonicalTarget: '/app/team/:uid/edit',
    disposition: 'subroute',
    label: 'Edit Team Member Role',
    description: 'Update an organization user role',
    icon: Users,
    iconName: 'Users',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: false,
    searchable: false,
    keywords: ['team', 'edit user'],
  },
  {
    path: 'roles/:roleId/edit',
    fullPath: '/app/roles/:roleId/edit',
    canonicalTarget: '/app/roles/:roleId/edit',
    disposition: 'subroute',
    label: 'Edit Role',
    description: 'Edit an existing organization role',
    icon: Shield,
    iconName: 'Shield',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: false,
    searchable: false,
    keywords: ['roles', 'edit role'],
  },
  {
    path: 'parcel/:parcelId',
    fullPath: '/app/parcel/:parcelId',
    canonicalTarget: '/app/parcel/:parcelId',
    disposition: 'subroute',
    label: 'Parcel Detail',
    description: 'Detailed cadastral parcel dossier',
    icon: MapPin,
    iconName: 'MapPin',
    guard: 'public',
    showInSidebar: false,
    searchable: false,
    keywords: ['parcel', 'erf', 'detail'],
  },
  {
    path: 'areas/:areaId',
    fullPath: '/app/areas/:areaId',
    canonicalTarget: '/app/areas/:areaId',
    disposition: 'subroute',
    label: 'Area Detail',
    description: 'Detailed precinct and suburb profile',
    icon: Layers,
    iconName: 'Layers',
    guard: 'public',
    showInSidebar: false,
    searchable: false,
    keywords: ['area', 'precinct', 'detail'],
  },

  // =========================================================================
  // Legacy Redirect Aliases (hide-not-delete; bookmarks resolve cleanly)
  // =========================================================================
  {
    path: 'areas',
    fullPath: '/app/areas',
    canonicalTarget: '/app/suburbs',
    disposition: 'redirect',
    label: 'Areas & Precincts (Redirect)',
    description: 'Legacy alias redirecting to Suburbs & Areas',
    icon: Layers,
    iconName: 'Layers',
    guard: 'public',
    showInSidebar: false,
    searchable: false,
    keywords: ['areas', 'precincts'],
    redirectTo: '/app/suburbs',
  },
  {
    path: 'services/arrears',
    fullPath: '/app/services/arrears',
    canonicalTarget: '/app/services/billing',
    disposition: 'redirect',
    label: 'Municipal Arrears & Prepaid (Redirect)',
    description: 'Redirect alias to Municipal Billing while arrears and prepaid datasets await publication',
    icon: FileText,
    iconName: 'FileText',
    guard: 'public',
    showInSidebar: false,
    searchable: false,
    keywords: ['arrears', 'prepaid'],
    redirectTo: '/app/services/billing',
  },
  {
    path: 'workspace',
    fullPath: '/app/workspace',
    canonicalTarget: '/app/projects',
    disposition: 'redirect',
    label: 'Workspace (Redirect)',
    description: 'Legacy alias redirecting to Projects',
    icon: FolderKanban,
    iconName: 'FolderKanban',
    guard: 'auth',
    showInSidebar: false,
    searchable: false,
    keywords: ['workspace'],
    redirectTo: '/app/projects',
  },
  {
    path: 'feature-verification',
    fullPath: '/app/feature-verification',
    canonicalTarget: '/app/verification',
    disposition: 'redirect',
    label: 'Feature Verification (Redirect)',
    description: 'Legacy alias redirecting to Diagnostics Lab',
    icon: FlaskConical,
    iconName: 'FlaskConical',
    guard: 'auth',
    showInSidebar: false,
    searchable: false,
    keywords: ['feature verification'],
    redirectTo: '/app/verification',
  },
  {
    path: 'rezoning-wizard',
    fullPath: '/app/rezoning-wizard',
    canonicalTarget: '/app/planning/wizard',
    disposition: 'redirect',
    label: 'Rezoning Wizard (Redirect)',
    description: 'Legacy alias redirecting to Planning Rezoning Wizard',
    icon: Wand2,
    iconName: 'Wand2',
    guard: 'auth',
    showInSidebar: false,
    searchable: false,
    keywords: ['rezoning wizard'],
    redirectTo: '/app/planning/wizard',
  },
  {
    path: 'admin-workspaces',
    fullPath: '/app/admin-workspaces',
    canonicalTarget: '/app/workspaces',
    disposition: 'redirect',
    label: 'Admin Workspaces (Redirect)',
    description: 'Legacy alias redirecting to Workspaces',
    icon: Boxes,
    iconName: 'Boxes',
    guard: 'role',
    allowedRoles: ['tenant_admin', 'super_admin'],
    showInSidebar: false,
    searchable: false,
    keywords: ['admin workspaces'],
    redirectTo: '/app/workspaces',
  },
] as const;

export const PUBLIC_TOOL_MANIFEST: readonly AppRouteManifestEntry[] = [
  {
    path: 'rates',
    fullPath: '/rates',
    canonicalTarget: '/rates',
    disposition: 'nav',
    label: 'Rates Calculator',
    description: 'Estimate City of Cape Town FY2026/27 post-SAPOA municipal property rates and utility availability charges',
    icon: Calculator,
    iconName: 'Calculator',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['rates', 'calculator', 'municipal', 'sapoa', 'tariff', 'property tax', 'rebate', 'valuation'],
  },
  {
    path: 'second-dwelling',
    fullPath: '/second-dwelling',
    canonicalTarget: '/second-dwelling',
    disposition: 'nav',
    label: 'Second-Dwelling Screener',
    description: 'Screen indicative City of Cape Town SR1 and SR2 second-dwelling floor caps, coverage, setbacks, and PT2 parking relief',
    icon: Home,
    iconName: 'Home',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['second dwelling', 'granny flat', 'sr1', 'sr2', 'mpbl', 'mpbl 35', 'dms', 'setback', 'coverage', 'pt2', 'screener'],
  },
  {
    path: 'micro-developer',
    fullPath: '/micro-developer',
    canonicalTarget: '/micro-developer',
    disposition: 'nav',
    label: 'Micro-Developer Yield',
    description: 'Screen indicative City of Cape Town SSRU capacity across SR1, SR2, and GR1-GR6 zones with PT1/PT2 parking relief and development charges',
    icon: TrendingUp,
    iconName: 'TrendingUp',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['micro developer', 'micro-developer', 'ssru', 'small-scale rental', 'yield', 'gr1', 'gr2', 'pt1', 'pt2', 'development charges', 'screener'],
  },
  {
    path: 'str-screener',
    fullPath: '/str-screener',
    canonicalTarget: '/str-screener',
    disposition: 'nav',
    label: 'STR Screener',
    description: 'Screen indicative DMS 2015 short-term rental zoning pathways and FY2026/27 residential-to-commercial rates shock',
    icon: BedDouble,
    iconName: 'BedDouble',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['str', 'airbnb', 'short-term rental', 'holiday letting', 'guest house', 'rates shock', 'dms', 'screener'],
  },
  {
    path: 'hospitality-screener',
    fullPath: '/hospitality-screener',
    canonicalTarget: '/hospitality-screener',
    disposition: 'nav',
    label: 'Hospitality Screener',
    description: 'Screen commercial retail, restaurant, and liquor hospitality zoning, 500m proximity, and parking',
    icon: UtensilsCrossed,
    iconName: 'UtensilsCrossed',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['hospitality', 'hospitality-screener', 'restaurant', 'liquor', 'retail', 'proximity', 'parking', 'zoning'],
  },
  {
    path: 'liquor-screener',
    fullPath: '/liquor-screener',
    canonicalTarget: '/liquor-screener',
    disposition: 'nav',
    label: 'WCLA Liquor Screener',
    description: 'Screen indicative Cape Town liquor-licence zoning rights, CoCT 2013 trading hours, and 500m sensitive-site counts',
    icon: Wine,
    iconName: 'Wine',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['liquor', 'liquor-screener', 'wcla', 'trading hours', '500m', 'sensitive sites', 'bar', 'restaurant', 'bottle store'],
  },
  {
    path: 'water-resilience',
    fullPath: '/water-resilience',
    canonicalTarget: '/water-resilience',
    disposition: 'nav',
    label: 'Water Resilience',
    description: 'Screen Cape Town aquifer context, borehole compliance steps, and indicative stepped water and sanitation tariffs',
    icon: Droplets,
    iconName: 'Droplets',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['water resilience', 'water', 'water-resilience', 'borehole', 'aquifer', 'warms', 'water bylaw', 'tariff', 'drought', 'screener'],
  },
  {
    path: 'semigration-screener',
    fullPath: '/semigration-screener',
    canonicalTarget: '/semigration-screener',
    disposition: 'nav',
    label: 'Semigration Screener',
    description: 'Screen Cape Town erven for 15-minute walking access to schools, clinics, groceries, parks, MyCiTi buses, and rail stations',
    icon: Compass,
    iconName: 'Compass',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['semigration', 'semigration-screener', 'relocation', 'schools', 'commute', 'myciti', 'transit', 'walkability', '15-minute'],
  },
  {
    path: 'wayleave-screener',
    fullPath: '/wayleave-screener',
    canonicalTarget: '/wayleave-screener',
    disposition: 'nav',
    label: 'Wayleave Screener',
    description: 'Screen linear fibre and civil trench corridors for trench length, homes passed, and CoCT wayleave conflicts',
    icon: Route,
    iconName: 'Route',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['wayleave', 'wayleave-screener', 'corridor', 'fibre', 'trench', 'homes passed', 'civil', 'ducting'],
  },
  {
    path: 'inclusionary-housing',
    fullPath: '/inclusionary-housing',
    canonicalTarget: '/inclusionary-housing',
    disposition: 'nav',
    label: 'Inclusionary Housing',
    description: 'Screen Cape Town inclusionary housing bonus bulk, SHRZ & UDZ overlap, PT1/PT2 parking savings, DC rebates, and Section 13quat tax NPV',
    icon: Building,
    iconName: 'Building',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['inclusionary', 'inclusionary-housing', 'shrz', 'udz', 'social housing', 'bonus bulk', 'dc rebate', '13quat', 'screener'],
  },
  {
    path: 'verify',
    fullPath: '/verify',
    canonicalTarget: '/verify',
    disposition: 'nav',
    label: 'Verify Report',
    description: 'Cryptographically verify CapeWise feasibility dossiers and due diligence report seals by shortcode or SHA-256 digest',
    icon: FileCheck2,
    iconName: 'FileCheck2',
    navGroup: 'publictools',
    guard: 'public',
    showInSidebar: true,
    searchable: true,
    keywords: ['verify', 'seal', 'certificate', 'dossier', 'sha-256', 'trust', 'report', 'integrity'],
  },
  {
    path: 'verify/:sealId',
    fullPath: '/verify/:sealId',
    canonicalTarget: '/verify/:sealId',
    disposition: 'subroute',
    label: 'Verify Report Seal',
    description: 'Direct cryptographic seal verification detail route',
    icon: FileCheck2,
    iconName: 'FileCheck2',
    guard: 'public',
    showInSidebar: false,
    searchable: false,
    keywords: ['verify', 'seal', 'certificate'],
  },
] as const;

export const PUBLIC_TOOL_MANIFEST_ENTRIES: readonly AppRouteManifestEntry[] =
  PUBLIC_TOOL_MANIFEST.filter((entry) => entry.showInSidebar);

export const UNIFIED_ROUTE_MANIFEST: readonly AppRouteManifestEntry[] = [
  ...APP_ROUTE_MANIFEST,
  ...PUBLIC_TOOL_MANIFEST,
] as const;

export const APP_ROUTE_MANIFEST_BY_PATH: Readonly<Record<string, AppRouteManifestEntry>> =
  Object.fromEntries(APP_ROUTE_MANIFEST.map((entry) => [entry.path, entry]));

export const UNIFIED_ROUTE_MANIFEST_BY_FULL_PATH: Readonly<Record<string, AppRouteManifestEntry>> =
  Object.fromEntries(UNIFIED_ROUTE_MANIFEST.map((entry) => [entry.fullPath, entry]));

function hasResolvedClaimRole(claims: Record<string, unknown> | null | undefined): boolean {
  if (!claims) return false;
  return typeof claims.role === 'string' || claims.superadmin === true;
}

function checkAllowedRoles(
  allowedRoles: readonly RouteRole[],
  access: RouteAccessContext,
): boolean {
  if (!access.isAuthenticated) return false;
  if (hasResolvedClaimRole(access.claims)) {
    return hasAllowedRouteRole(access.claims, allowedRoles);
  }
  if (access.isSuperAdmin && allowedRoles.includes('super_admin')) return true;
  if (access.isTenantAdmin && allowedRoles.includes('tenant_admin')) return true;
  return false;
}

function isUserAdmin(access: RouteAccessContext): boolean {
  return checkAllowedRoles(['tenant_admin', 'super_admin'], access);
}

/**
 * Determines whether a user with the given access context is authorized to
 * see/open a manifest route in Cmd+K search or role-gated navigation.
 * Claims are authoritative when present; profile flags serve only as fallback
 * when claims have not yet been populated.
 */
export function canAccessManifestRoute(
  entry: AppRouteManifestEntry,
  access: RouteAccessContext,
  options?: { allowLockedPreview?: boolean },
): boolean {
  if (entry.guard === 'public') return true;
  if (entry.allowedRoles && entry.allowedRoles.length > 0) {
    return checkAllowedRoles(entry.allowedRoles, access);
  }
  if (entry.adminOnly) {
    return isUserAdmin(access);
  }
  if (options?.allowLockedPreview) {
    return true;
  }
  return access.isAuthenticated;
}

function isPreviewRouteEnabled(
  entry: AppRouteManifestEntry,
  access: RouteAccessContext,
): boolean {
  if (entry.previewFlag === 'solar') {
    return access.solarPreviewEnabled ?? isSolarPreviewEnabled();
  }
  if (entry.previewFlag === 'arrears') {
    return (
      (access.arrearsPreviewEnabled ?? isArrearsPreviewEnabled()) ||
      (access.arrearsDatasetsReady ?? access.municipalArrearsReady ?? isArrearsDatasetReady())
    );
  }
  return false;
}

function isRouteReady(
  entry: AppRouteManifestEntry,
  access: RouteAccessContext,
): boolean {
  if (entry.readinessGate === 'municipal_arrears') {
    return (
      (access.arrearsPreviewEnabled ?? isArrearsPreviewEnabled()) ||
      (access.arrearsDatasetsReady ?? access.municipalArrearsReady ?? isMunicipalArrearsServiceReady())
    );
  }
  return true;
}

/**
 * Builds the sidebar navigation groups directly from APP_ROUTE_MANIFEST.
 * Workspace groups remain visible for admins regardless of browseMode;
 * permitted admin groups are rendered inline rather than swapping out the tree.
 */
export function getSidebarGroups(
  access: RouteAccessContext,
  browseMode: 'admin' | 'general' = 'general',
): SidebarNavGroup[] {
  const orderedDefs =
    browseMode === 'admin'
      ? [
          ...NAV_GROUP_DEFINITIONS.filter((g) => g.isAdminSection),
          ...NAV_GROUP_DEFINITIONS.filter((g) => !g.isAdminSection),
        ]
      : [...NAV_GROUP_DEFINITIONS];

  const groups: SidebarNavGroup[] = [];

  for (const def of orderedDefs) {
    const items = UNIFIED_ROUTE_MANIFEST.filter(
      (entry) =>
        (entry.showInSidebar || isPreviewRouteEnabled(entry, access)) &&
        isRouteReady(entry, access) &&
        entry.disposition === 'nav' &&
        entry.navGroup === def.key &&
        canAccessManifestRoute(entry, access, { allowLockedPreview: !def.isAdminSection }),
    );
    if (items.length > 0) {
      groups.push({
        key: def.key,
        label: def.label,
        isAdminSection: Boolean(def.isAdminSection),
        items,
      });
    }
  }

  return groups;
}

const GUEST_MAP_RAIL_QUICK_JUMP_PATHS = [
  '/app/suburbs',
  '/app/heritage',
  '/app/services/billing',
  '/app/services/valuations',
  '/rates',
  '/app/dashboard',
] as const;

const AUTH_MAP_RAIL_QUICK_JUMP_PATHS = [
  '/app/dashboard',
  '/app/planning',
  '/app/appeals',
  '/app/library',
] as const;

/**
 * Returns auth-aware quick-jump shortcuts for LeftDiscoveryRail on /app/map,
 * derived directly from UNIFIED_ROUTE_MANIFEST. Guests see public municipal
 * explorers and tools plus a clearly lock-badged planning shortcut instead of
 * four unbadged sign-in traps.
 */
export function getMapRailQuickJumps(isAuthenticated: boolean): AppRouteManifestEntry[] {
  const paths = isAuthenticated
    ? AUTH_MAP_RAIL_QUICK_JUMP_PATHS
    : GUEST_MAP_RAIL_QUICK_JUMP_PATHS;

  const resolved: AppRouteManifestEntry[] = [];
  for (const fullPath of paths) {
    const entry = UNIFIED_ROUTE_MANIFEST_BY_FULL_PATH[fullPath];
    if (entry) {
      resolved.push(entry);
    }
  }
  return resolved;
}

/**
 * Searches manifest routes permitted for the current user.
 * Includes both /app/* workspace routes and public tool routes.
 * When query is empty, returns all permitted searchable routes (useful in 'pages' mode).
 */
export function searchManifestRoutes(
  query: string,
  access: RouteAccessContext,
): AppRouteManifestEntry[] {
  const permitted = UNIFIED_ROUTE_MANIFEST.filter(
    (entry) =>
      (entry.searchable || isPreviewRouteEnabled(entry, access)) &&
      isRouteReady(entry, access) &&
      entry.disposition !== 'redirect' &&
      canAccessManifestRoute(entry, access),
  );

  const q = query.trim().toLowerCase();
  if (!q) return permitted;

  const scored: Array<{ entry: AppRouteManifestEntry; score: number }> = [];

  for (const entry of permitted) {
    const label = entry.label.toLowerCase();
    const path = entry.fullPath.toLowerCase();
    const desc = entry.description.toLowerCase();
    const keywords = entry.keywords.map((k) => k.toLowerCase());

    let score = 0;
    if (label === q) score += 200;
    else if (label.startsWith(q)) score += 140;
    else if (label.includes(q)) score += 100;

    if (path === q || path.endsWith(`/${q}`)) score += 130;
    else if (path.includes(q)) score += 80;

    if (keywords.some((k) => k === q)) score += 110;
    else if (keywords.some((k) => k.startsWith(q))) score += 75;
    else if (keywords.some((k) => k.includes(q))) score += 50;

    if (desc.includes(q)) score += 30;

    if (score > 0) {
      scored.push({ entry, score });
    }
  }

  scored.sort((a, b) => b.score - a.score || a.entry.label.localeCompare(b.entry.label));
  return scored.map((item) => item.entry);
}
