/**
 * ============================================================
 * FILE: src/config/publicNavCatalog.ts
 * PURPOSE:
 *   Zero-dependency shared public navigation catalog bridging the public
 *   marketing/tool shell (PublicLayout) and the /app/* workspace shell
 *   (appRouteTable, routeManifest, CollapsibleSidebar, OmniSearchPalette).
 *
 * RESPONSIBILITIES:
 *   - Export the five public /app/* municipal and suburb explorer routes
 *   - Export the single declarative PUBLIC_TOOL_CATALOG covering all fourteen
 *     public interactive tools plus /verify/:sealId
 *   - Derive PUBLIC_TOOL_ROUTES directly from PUBLIC_TOOL_CATALOG
 *   - Stay strictly dependency-free so importing this module from
 *     PublicLayout, appRouteTable, or App.tsx never pulls Lucide workspace
 *     icons or Radix primitives into the eager landing bundle
 *
 * ARCHITECTURE ROLE:
 *   Single declarative source of truth for public tool routes, labels,
 *   descriptions, search keywords, icon identifiers, and public nav placement.
 *
 * KEY ELEMENTS:
 *   - PublicNavReadinessGate
 *   - PublicNavReadinessFlags
 *   - PublicNavCatalogEntry
 *   - PublicToolCatalogEntry, PublicToolDisposition, PublicNavPlacement, PublicToolIconName
 *   - PUBLIC_EXPLORER_ROUTES
 *   - PUBLIC_TOOL_CATALOG
 *   - PUBLIC_TOOL_ROUTES
 *   - getReadyPublicExplorerRoutes
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data and types; zero runtime imports)
 *
 * DATA FLOW:
 *   Input: Static cross-shell public route metadata and readiness flags
 *   Output: Consumed by src/layouts/PublicLayout.tsx,
 *     src/config/appRouteTable.ts, and src/config/routeManifest.ts
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Consolidated all eleven public interactive tools and
 *     /verify/:sealId into PUBLIC_TOOL_CATALOG and derived PUBLIC_TOOL_ROUTES
 *     from it to eliminate cross-catalog drift.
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

export interface PublicNavReadinessFlags {
  /** Whether at least one municipal arrears or prepaid electricity dataset is live and approved. */
  municipalArrearsReady?: boolean;
}

export type PublicToolDisposition = 'nav' | 'subroute';
export type PublicNavPlacement = 'tools-menu' | 'top-nav' | 'none';
export type PublicToolIconName =
  | 'Calculator'
  | 'Home'
  | 'Blocks'
  | 'BedDouble'
  | 'UtensilsCrossed'
  | 'Wine'
  | 'Droplets'
  | 'Compass'
  | 'DraftingCompass'
  | 'ClipboardCheck'
  | 'Terminal'
  | 'Route'
  | 'Building'
  | 'FileCheck2';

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
  /** Optional placement in PublicLayout desktop navigation. */
  publicNavPlacement?: PublicNavPlacement;
  /** Optional dataset readiness gate hiding unreleased explorers from public navigation. */
  readinessGate?: PublicNavReadinessGate;
}

export interface PublicToolCatalogEntry {
  /** Route path without leading slash (e.g. 'rates', 'verify/:sealId'), matching APP_ROUTE_TABLE. */
  path: string;
  /** Full absolute route path (e.g. '/rates', '/verify/:sealId'). */
  fullPath: string;
  /** Canonical destination path for SPA navigation. */
  canonicalTarget: string;
  /** How this route participates in navigation and routing. */
  disposition: PublicToolDisposition;
  /** Primary display label used in menus, sidebar, and search. */
  label: string;
  /** Compact label for dense header/footer contexts. */
  shortLabel: string;
  /** Concise description shown in dropdowns and Cmd+K search results. */
  description: string;
  /** Search keywords for Cmd+K matching. */
  keywords: readonly string[];
  /** Canonical Lucide icon identifier mapped in routeManifest.ts. */
  iconName: PublicToolIconName;
  /** Placement in PublicLayout navigation ('tools-menu', 'top-nav', or 'none' for subroutes). */
  publicNavPlacement: PublicNavPlacement;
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
 * Single declarative catalog for all fourteen interactive public tools plus the
 * /verify/:sealId seal detail subroute. Drives PUBLIC_TOOL_ROUTES,
 * PUBLIC_TOOL_ROUTE_TABLE, PUBLIC_TOOL_MANIFEST, App.tsx mounting,
 * PublicLayout menus, CollapsibleSidebar, and OmniSearchPalette.
 */
export const PUBLIC_TOOL_CATALOG: readonly PublicToolCatalogEntry[] = [
  {
    path: 'rates',
    fullPath: '/rates',
    canonicalTarget: '/rates',
    disposition: 'nav',
    label: 'Rates Calculator',
    shortLabel: 'Rates',
    description: 'Estimate City of Cape Town FY2026/27 post-SAPOA municipal property rates and utility availability charges',
    keywords: ['rates', 'calculator', 'municipal', 'property rates', 'sapoa', 'tariff', 'property tax', 'rebate', 'gv2025', 'mpra', 'valuation'],
    iconName: 'Calculator',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'second-dwelling',
    fullPath: '/second-dwelling',
    canonicalTarget: '/second-dwelling',
    disposition: 'nav',
    label: 'Second-Dwelling Screener',
    shortLabel: '2nd Dwelling',
    description: 'Screen indicative City of Cape Town SR1 and SR2 second-dwelling floor caps, coverage, setbacks, and PT2 parking relief',
    keywords: ['second dwelling', 'second-dwelling', 'granny flat', 'adu', 'sr1', 'sr2', 'mpbl', 'mpbl 35', 'dms', 'setback', 'coverage', 'pt2', 'zoning', 'screener'],
    iconName: 'Home',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'micro-developer',
    fullPath: '/micro-developer',
    canonicalTarget: '/micro-developer',
    disposition: 'nav',
    label: 'Micro-Developer Screener',
    shortLabel: 'Micro-Dev',
    description: 'Screen Cape Town small-scale rental unit (SSRU) yield, GR zoning envelopes, development charges, and PT1/PT2 parking relief',
    keywords: ['micro-developer', 'micro developer', 'ssru', 'small-scale rental', 'gr1', 'gr2', 'pt1', 'pt2', 'yield', 'development charges', 'infill', 'screener'],
    iconName: 'Blocks',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'str-screener',
    fullPath: '/str-screener',
    canonicalTarget: '/str-screener',
    disposition: 'nav',
    label: 'STR Screener',
    shortLabel: 'STR Screener',
    description: 'Screen indicative DMS 2015 short-term rental zoning pathways and FY2026/27 residential-to-commercial rates shock',
    keywords: ['str', 'str-screener', 'airbnb', 'short-term rental', 'holiday letting', 'guest house', 'rates shock', 'dms', 'zoning', 'screener'],
    iconName: 'BedDouble',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'hospitality-screener',
    fullPath: '/hospitality-screener',
    canonicalTarget: '/hospitality-screener',
    disposition: 'nav',
    label: 'Hospitality Screener',
    shortLabel: 'Hospitality',
    description: 'Screen commercial retail, restaurant, and liquor hospitality zoning, 500m proximity, and parking',
    keywords: ['hospitality', 'hospitality-screener', 'restaurant', 'liquor', 'retail', 'proximity', 'parking', 'zoning'],
    iconName: 'UtensilsCrossed',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'liquor-screener',
    fullPath: '/liquor-screener',
    canonicalTarget: '/liquor-screener',
    disposition: 'nav',
    label: 'WCLA Liquor Screener',
    shortLabel: 'Liquor Screener',
    description: 'Screen Cape Town liquor-licence zoning rights, CoCT 2013 trading hours, and 500m sensitive-site counts',
    keywords: ['liquor', 'liquor-screener', 'wcla', 'trading hours', '500m', 'sensitive sites', 'bar', 'restaurant', 'bottle store'],
    iconName: 'Wine',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'water-resilience',
    fullPath: '/water-resilience',
    canonicalTarget: '/water-resilience',
    disposition: 'nav',
    label: 'Water Resilience Screener',
    shortLabel: 'Water Resilience',
    description: 'Model City of Cape Town stepped water tariffs, borehole and rainwater payback, and off-grid resilience metrics',
    keywords: ['water', 'water-resilience', 'water resilience', 'borehole', 'rainwater', 'tariff', 'payback', 'utility', 'drought', 'screener'],
    iconName: 'Droplets',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'semigration-screener',
    fullPath: '/semigration-screener',
    canonicalTarget: '/semigration-screener',
    disposition: 'nav',
    label: 'Semigration Screener',
    shortLabel: 'Semigration',
    description: 'Screen Cape Town erven for 15-minute walking access to schools, clinics, groceries, parks, MyCiTi buses, and rail stations',
    keywords: ['semigration', 'semigration-screener', 'relocation', 'schools', 'commute', 'myciti', 'transit', 'walkability', '15-minute'],
    iconName: 'Compass',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'cad-preview',
    fullPath: '/cad-preview',
    canonicalTarget: '/cad-preview',
    disposition: 'nav',
    label: 'CAD Preview',
    shortLabel: 'CAD Preview',
    description: 'Preview 2D parcel setbacks and export AutoCAD DXF massing envelopes under Cape Town DMS 2015 rules',
    keywords: ['cad', 'cad-preview', 'dxf', 'autocad', 'setbacks', 'massing', 'envelope', '2d', '3d', 'architect'],
    iconName: 'DraftingCompass',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'sell-ready',
    fullPath: '/sell-ready',
    canonicalTarget: '/sell-ready',
    disposition: 'nav',
    label: 'Sell Ready',
    shortLabel: 'Sell Ready',
    description: 'Estimate Section 118 advance rates clearance buffer and screen the five transfer Compliance Certificates (CoCs)',
    keywords: ['sell-ready', 'sell ready', 'section 118', 'rates clearance', 'coc', 'compliance certificate', 'transfer', 'conveyancer', 'seller'],
    iconName: 'ClipboardCheck',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'developers',
    fullPath: '/developers',
    canonicalTarget: '/developers',
    disposition: 'nav',
    label: 'Developers',
    shortLabel: 'Developers',
    description: 'Explore the CapeWise Geospatial MCP v2 tool catalog, client configs, ZAR quotas, and live API sandbox',
    keywords: ['developers', 'mcp', 'api', 'sandbox', 'claude', 'cursor', 'sdk', 'geospatial', 'integration'],
    iconName: 'Terminal',
    publicNavPlacement: 'top-nav',
  },
  {
    path: 'wayleave-screener',
    fullPath: '/wayleave-screener',
    canonicalTarget: '/wayleave-screener',
    disposition: 'nav',
    label: 'Wayleave Screener',
    shortLabel: 'Wayleave',
    description: 'Screen linear fibre and civil trench corridors for trench length, homes passed, and CoCT wayleave conflicts',
    keywords: ['wayleave', 'wayleave-screener', 'corridor', 'fibre', 'trench', 'homes passed', 'civil', 'ducting'],
    iconName: 'Route',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'inclusionary-housing',
    fullPath: '/inclusionary-housing',
    canonicalTarget: '/inclusionary-housing',
    disposition: 'nav',
    label: 'Inclusionary Housing',
    shortLabel: 'Inclusionary',
    description: 'Screen Cape Town inclusionary housing bonus bulk, SHRZ & UDZ overlap, PT1/PT2 parking savings, DC rebates, and Section 13quat tax NPV',
    keywords: ['inclusionary', 'inclusionary-housing', 'shrz', 'udz', 'social housing', 'bonus bulk', 'dc rebate', '13quat', 'screener'],
    iconName: 'Building',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'verify',
    fullPath: '/verify',
    canonicalTarget: '/verify',
    disposition: 'nav',
    label: 'Verify Report',
    shortLabel: 'Verify',
    description: 'Cryptographically verify CapeWise feasibility dossiers and due diligence report seals by shortcode or SHA-256 digest',
    keywords: ['verify', 'report', 'seal', 'cryptographic', 'verification', 'certificate', 'dossier', 'sha-256', 'trust', 'integrity', 'audit'],
    iconName: 'FileCheck2',
    publicNavPlacement: 'tools-menu',
  },
  {
    path: 'verify/:sealId',
    fullPath: '/verify/:sealId',
    canonicalTarget: '/verify/:sealId',
    disposition: 'subroute',
    label: 'Verify Report Seal',
    shortLabel: 'Verify Seal',
    description: 'Direct cryptographic seal verification detail route',
    keywords: ['verify', 'seal', 'certificate'],
    iconName: 'FileCheck2',
    publicNavPlacement: 'none',
  },
] as const;

/**
 * Navigation-visible public interactive tools derived directly from PUBLIC_TOOL_CATALOG.
 */
export const PUBLIC_TOOL_ROUTES: readonly PublicNavCatalogEntry[] = PUBLIC_TOOL_CATALOG
  .filter((entry) => entry.disposition === 'nav')
  .map((entry) => ({
    path: entry.fullPath,
    fullPath: entry.fullPath,
    canonicalTarget: entry.canonicalTarget,
    label: entry.label,
    shortLabel: entry.shortLabel,
    description: entry.description,
    keywords: entry.keywords,
    publicNavPlacement: entry.publicNavPlacement,
  }));
