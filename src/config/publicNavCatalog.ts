/**
 * ============================================================
 * FILE: src/config/publicNavCatalog.ts
 * PURPOSE:
 *   Zero-dependency shared public navigation catalog bridging the public
 *   marketing/tool shell (PublicLayout) and the /app/* workspace shell
 *   (routeManifest, CollapsibleSidebar, OmniSearchPalette).
 *
 * RESPONSIBILITIES:
 *   - Export the five public /app/* municipal and suburb explorer routes
 *   - Export all AppRouteShell public interactive tools (/rates, /second-dwelling,
 *     /micro-developer, /str-screener, /hospitality-screener, /liquor-screener,
 *     /water-resilience, /semigration-screener, /wayleave-screener,
 *     /inclusionary-housing, /verify)
 *   - Export PublicLayout public acquisition pages (/cad-preview, /sell-ready,
 *     /grid-capacity, /developers) and the unified PUBLIC_ACQUISITION_ROUTES catalog
 *   - Stay strictly dependency-free so importing this module from
 *     PublicLayout or App.tsx never pulls Lucide workspace icons or
 *     Radix primitives into the eager landing bundle
 *
 * ARCHITECTURE ROLE:
 *   Lightweight cross-shell navigation catalog complementing
 *   src/config/appRouteTable.ts.
 *
 * KEY ELEMENTS:
 *   - PublicNavReadinessGate
 *   - PublicNavReadinessFlags
 *   - PublicAcquisitionShell
 *   - PublicNavPlacement
 *   - PublicNavCatalogEntry
 *   - PUBLIC_EXPLORER_ROUTES
 *   - PUBLIC_TOOL_ROUTES
 *   - PUBLIC_LAYOUT_ACQUISITION_ROUTES
 *   - PUBLIC_ACQUISITION_ROUTES
 *   - PUBLIC_TOOLS_MENU_ROUTES
 *   - PUBLIC_HEADER_PRIMARY_ACQUISITION_ROUTES
 *   - getReadyPublicExplorerRoutes
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data and types; zero runtime imports)
 *
 * DATA FLOW:
 *   Input: Static cross-shell public route metadata and readiness flags
 *   Output: Consumed by src/layouts/PublicLayout.tsx,
 *     src/config/routeManifest.ts, landing discovery sections, and QA parity guards
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Unified public acquisition catalog covering /micro-developer,
 *     /water-resilience, and PublicLayout acquisition routes (/cad-preview,
 *     /sell-ready, /grid-capacity, /developers) with zero runtime imports.
 *   - 2026-12-31: Added optional readinessGate on PublicNavCatalogEntry, gated
 *     services/arrears behind 'municipal_arrears', and exported pure
 *     getReadyPublicExplorerRoutes() filter helper.
 *   - 2026-12-30: Created zero-dependency shared public navigation catalog
 *     exposing all five public /app/* explorers and four public tool routes.
 *
 * AI AGENT NOTES:
 *   - Never add React, Lucide, Radix, or UI imports to this file.
 * ============================================================
 */

export type PublicNavReadinessGate = 'municipal_arrears';
export type PublicAcquisitionShell = 'app-shell' | 'public-layout';
export type PublicNavPlacement = 'tools-menu' | 'header-primary';

export interface PublicNavReadinessFlags {
  /** Whether at least one municipal arrears or prepaid electricity dataset is live and approved. */
  municipalArrearsReady?: boolean;
}

export interface PublicNavCatalogEntry {
  /** Route identifier (relative to /app for explorers, or leading-slash path for public tools). */
  path: string;
  /** Full absolute route path. */
  fullPath: string;
  /** Canonical destination path for SPA navigation. */
  canonicalTarget: string;
  /** Primary display label used in menus, sidebar, and search. */
  label: string;
  /** Compact label for dense header/footer contexts. */
  shortLabel: string;
  /** Concise description shown in dropdowns and Cmd+K search results. */
  description: string;
  /** Search keywords for Cmd+K matching. */
  keywords: readonly string[];
  /** Optional dataset readiness gate hiding unreleased explorers from public navigation. */
  readinessGate?: PublicNavReadinessGate;
  /** Layout shell mounting this public acquisition route. */
  shell?: PublicAcquisitionShell;
  /** Placement in PublicLayout header navigation (Tools dropdown vs primary header link). */
  navPlacement?: PublicNavPlacement;
  /** Whether this route accepts non-PII PublicParcelContext URL parameters. */
  parcelAware?: boolean;
}

/**
 * The five public /app/* municipal and suburb explorers accessible without sign-in.
 */
export const PUBLIC_EXPLORER_ROUTES: readonly PublicNavCatalogEntry[] = [
  {
    path: 'suburbs',
    fullPath: '/app/suburbs',
    canonicalTarget: '/app/suburbs',
    label: 'Suburbs & Areas',
    shortLabel: 'Suburbs & Areas',
    description: 'Suburb and area valuation roll metrics, profiles, and comparisons',
    keywords: ['suburbs', 'areas', 'precincts', 'neighbourhoods', 'valuation', 'profiles'],
  },
  {
    path: 'heritage',
    fullPath: '/app/heritage',
    canonicalTarget: '/app/heritage',
    label: 'Heritage & Environmental',
    shortLabel: 'Heritage & Env',
    description: 'NHRA heritage overlays, HPOZ zones, and environmental constraints',
    keywords: ['heritage', 'environmental', 'nhra', 'hpoz', 'conservation', 'biodiversity'],
  },
  {
    path: 'services/billing',
    fullPath: '/app/services/billing',
    canonicalTarget: '/app/services/billing',
    label: 'Municipal Billing',
    shortLabel: 'Municipal Billing',
    description: 'Suburb-level electricity and water billing time series from CoCT open data',
    keywords: ['billing', 'electricity', 'water', 'municipal', 'consumption', 'tariff'],
  },
  {
    path: 'services/arrears',
    fullPath: '/app/services/arrears',
    canonicalTarget: '/app/services/arrears',
    label: 'Municipal Arrears & Prepaid',
    shortLabel: 'Arrears & Prepaid',
    description: 'Suburb-level municipal arrears ageing and prepaid electricity sales',
    keywords: ['arrears', 'prepaid', 'electricity', 'municipal', 'ageing', 'tariff'],
    readinessGate: 'municipal_arrears',
  },
  {
    path: 'services/valuations',
    fullPath: '/app/services/valuations',
    canonicalTarget: '/app/services/valuations',
    label: 'Valuation Services',
    shortLabel: 'Valuation Services',
    description: 'GV2025 valuation-roll bands and building-plan approval trends',
    keywords: ['valuations', 'gv2025', 'valuation roll', 'building plans', 'approvals'],
  },
] as const;

/**
 * Pure filter returning only public explorer routes whose readiness gates are satisfied.
 */
export function getReadyPublicExplorerRoutes(
  readiness: PublicNavReadinessFlags,
): readonly PublicNavCatalogEntry[] {
  return PUBLIC_EXPLORER_ROUTES.filter((entry) => {
    if (entry.readinessGate === 'municipal_arrears') {
      return Boolean(readiness.municipalArrearsReady);
    }
    return true;
  });
}

/**
 * Top-level interactive public tools mounted under AppRouteShell.
 */
export const PUBLIC_TOOL_ROUTES: readonly PublicNavCatalogEntry[] = [
  {
    path: '/rates',
    fullPath: '/rates',
    canonicalTarget: '/rates',
    label: 'Rates Calculator',
    shortLabel: 'Rates',
    description: 'Estimate City of Cape Town property rates, rebates, and indicative municipal tariff charges',
    keywords: ['rates', 'calculator', 'municipal', 'property rates', 'tariff', 'rebate', 'gv2025', 'mpra'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/second-dwelling',
    fullPath: '/second-dwelling',
    canonicalTarget: '/second-dwelling',
    label: 'Second Dwelling',
    shortLabel: '2nd Dwelling',
    description: 'Screen erf eligibility for a second dwelling or granny flat under Cape Town MPBL rules',
    keywords: ['second dwelling', 'second-dwelling', 'granny flat', 'adu', 'mpbl', 'zoning', 'screener'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/micro-developer',
    fullPath: '/micro-developer',
    canonicalTarget: '/micro-developer',
    label: 'Micro-Developer Yield',
    shortLabel: 'Micro-Dev',
    description: 'Screen indicative Cape Town SSRU capacity, PT1/PT2 parking relief, and development charges',
    keywords: ['micro-developer', 'ssru', 'small-scale rental', 'yield', 'gr1', 'gr2', 'pt1', 'pt2', 'development charges', 'screener'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/str-screener',
    fullPath: '/str-screener',
    canonicalTarget: '/str-screener',
    label: 'STR Screener',
    shortLabel: 'STR Screener',
    description: 'Check short-term rental (Airbnb) compliance, zoning, and overlay rules for a Cape Town erf',
    keywords: ['str', 'str-screener', 'short-term rental', 'airbnb', 'screener', 'zoning'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/hospitality-screener',
    fullPath: '/hospitality-screener',
    canonicalTarget: '/hospitality-screener',
    label: 'Hospitality Screener',
    shortLabel: 'Hospitality',
    description: 'Screen commercial retail, restaurant, and liquor hospitality zoning, 500m proximity, and parking',
    keywords: ['hospitality', 'hospitality-screener', 'restaurant', 'liquor', 'retail', 'proximity', 'parking', 'zoning'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/liquor-screener',
    fullPath: '/liquor-screener',
    canonicalTarget: '/liquor-screener',
    label: 'WCLA Liquor Screener',
    shortLabel: 'Liquor Screener',
    description: 'Screen Cape Town liquor-licence zoning rights, CoCT 2013 trading hours, and 500m sensitive-site counts',
    keywords: ['liquor', 'liquor-screener', 'wcla', 'trading hours', '500m', 'sensitive sites', 'bar', 'restaurant', 'bottle store'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/water-resilience',
    fullPath: '/water-resilience',
    canonicalTarget: '/water-resilience',
    label: 'Water Resilience',
    shortLabel: 'Water & Borehole',
    description: 'Screen Cape Town aquifer context, borehole compliance steps, and indicative stepped water tariffs',
    keywords: ['water', 'water-resilience', 'borehole', 'aquifer', 'warms', 'water bylaw', 'tariff', 'drought', 'screener'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/semigration-screener',
    fullPath: '/semigration-screener',
    canonicalTarget: '/semigration-screener',
    label: 'Semigration Screener',
    shortLabel: 'Semigration',
    description: 'Screen Cape Town properties for 15-minute walking access to schools, clinics, parks, groceries, MyCiTi, and rail',
    keywords: ['semigration', 'semigration-screener', 'relocation', 'schools', 'commute', 'myciti', 'transit', 'walkability'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/wayleave-screener',
    fullPath: '/wayleave-screener',
    canonicalTarget: '/wayleave-screener',
    label: 'Wayleave Screener',
    shortLabel: 'Wayleave',
    description: 'Screen linear fibre and civil trench corridors for trench length, homes passed, and wayleave conflicts',
    keywords: ['wayleave', 'wayleave-screener', 'corridor', 'fibre', 'trench', 'homes passed', 'civil', 'ducting'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: false,
  },
  {
    path: '/inclusionary-housing',
    fullPath: '/inclusionary-housing',
    canonicalTarget: '/inclusionary-housing',
    label: 'Inclusionary Housing',
    shortLabel: 'Inclusionary',
    description: 'Screen Cape Town inclusionary bonus bulk, SHRZ & UDZ overlap, parking relief, DC rebates, and Section 13quat tax NPV',
    keywords: ['inclusionary', 'inclusionary-housing', 'shrz', 'udz', 'social housing', 'bonus bulk', 'dc rebate', '13quat', 'screener'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/verify',
    fullPath: '/verify',
    canonicalTarget: '/verify',
    label: 'Verify Report',
    shortLabel: 'Verify',
    description: 'Verify the cryptographic seal and provenance of a CapeWise statutory or property report',
    keywords: ['verify', 'report', 'seal', 'cryptographic', 'verification', 'certificate', 'audit'],
    shell: 'app-shell',
    navPlacement: 'tools-menu',
    parcelAware: false,
  },
] as const;

/**
 * Public acquisition tools and landing pages mounted under PublicLayout.
 */
export const PUBLIC_LAYOUT_ACQUISITION_ROUTES: readonly PublicNavCatalogEntry[] = [
  {
    path: '/cad-preview',
    fullPath: '/cad-preview',
    canonicalTarget: '/cad-preview',
    label: 'CAD Preview',
    shortLabel: 'CAD Preview',
    description: 'Preview indicative 2D parcel setbacks and export AutoCAD DXF massing envelopes',
    keywords: ['cad', 'cad-preview', 'dxf', 'setbacks', 'massing', 'autocad', 'architect'],
    shell: 'public-layout',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/sell-ready',
    fullPath: '/sell-ready',
    canonicalTarget: '/sell-ready',
    label: 'Sell Ready',
    shortLabel: 'Sell Ready',
    description: 'Estimate indicative Section 118 clearance buffers and screen transfer Compliance Certificates',
    keywords: ['sell-ready', 'section 118', 'rates clearance', 'coc', 'transfer', 'seller', 'conveyancer'],
    shell: 'public-layout',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/grid-capacity',
    fullPath: '/grid-capacity',
    canonicalTarget: '/grid-capacity',
    label: 'Grid Capacity',
    shortLabel: 'Grid Capacity',
    description: 'Screen indicative City of Cape Town electrical substation and grid energizability context',
    keywords: ['grid', 'grid-capacity', 'electricity', 'substation', 'energizability', 'solar', 'infrastructure'],
    shell: 'public-layout',
    navPlacement: 'tools-menu',
    parcelAware: true,
  },
  {
    path: '/developers',
    fullPath: '/developers',
    canonicalTarget: '/developers',
    label: 'Developers',
    shortLabel: 'Developers',
    description: 'Explore CapeWise API documentation, spatial endpoints, and developer integration guides',
    keywords: ['developers', 'api', 'docs', 'sdk', 'integration', 'endpoints', 'webhooks'],
    shell: 'public-layout',
    navPlacement: 'header-primary',
    parcelAware: false,
  },
] as const;

/**
 * Unified catalog of all public acquisition tools and pages across AppRouteShell
 * and PublicLayout.
 */
export const PUBLIC_ACQUISITION_ROUTES: readonly PublicNavCatalogEntry[] = [
  ...PUBLIC_TOOL_ROUTES,
  ...PUBLIC_LAYOUT_ACQUISITION_ROUTES,
] as const;

/**
 * Public acquisition routes rendered in the PublicLayout Tools dropdown, mobile
 * tools group, and footer Public Tools column.
 */
export const PUBLIC_TOOLS_MENU_ROUTES: readonly PublicNavCatalogEntry[] =
  PUBLIC_ACQUISITION_ROUTES.filter((entry) => entry.navPlacement !== 'header-primary');

/**
 * Public acquisition routes rendered as top-level primary navigation links
 * alongside Catalog in PublicLayout.
 */
export const PUBLIC_HEADER_PRIMARY_ACQUISITION_ROUTES: readonly PublicNavCatalogEntry[] =
  PUBLIC_ACQUISITION_ROUTES.filter((entry) => entry.navPlacement === 'header-primary');
