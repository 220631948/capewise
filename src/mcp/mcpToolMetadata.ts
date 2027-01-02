/**
 * ============================================================
 * FILE: src/mcp/mcpToolMetadata.ts
 * PURPOSE:
 *   Single browser-safe source of truth for the CapeWise Geospatial MCP v2
 *   41-tool catalog, tier allowlist (core vs all), category taxonomy,
 *   sandbox availability, and authentication requirements.
 *
 * RESPONSIBILITIES:
 *   - Enumerate all 41 MCP v2 tools with exact runtime names, tier classification,
 *     user-facing descriptions, sandboxReady flags, and requiresAuth flags
 *   - Export derived counts and lists consumed by DevelopersPage.tsx,
 *     capewiseMcpServer.ts, and manifest/portal parity tests
 *   - Remain strictly free of Node built-ins and server-only imports so Vite
 *     can bundle the developer portal cleanly
 *
 * ARCHITECTURE ROLE:
 *   Shared pure-data contract between the React developer portal (/developers),
 *   the MCP server (src/mcp/capewiseMcpServer.ts), and static manifest parity tests.
 *
 * KEY ELEMENTS:
 *   - McpToolTier, McpToolMetadataItem
 *   - MCP_TOOL_METADATA (41 tools)
 *   - CORE_MCP_TOOL_LIST (7 core tools)
 *   - MCP_REQUIRES_AUTH_TOOL_LIST (26 verified-actor tools)
 *   - MCP_PUBLIC_TOOL_LIST (15 public/unbound-eligible tools)
 *   - MCP_TOOL_CATEGORIES, MCP_TOTAL_TOOL_COUNT, MCP_CORE_TOOL_COUNT
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript data module; browser- and Node-safe)
 *
 * DATA FLOW:
 *   Input: None (static authoritative metadata)
 *   Output: Readonly arrays and counts imported by UI, MCP server, and tests
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Created to unify MCP tool metadata across /developers,
 *     public/.well-known/mcp.json, and src/mcp/capewiseMcpServer.ts.
 *
 * AI AGENT NOTES:
 *   - Never import Node built-ins or src/server/* modules here; Vite bundles
 *     this file into the public /developers client chunk.
 *   - Whenever a tool is added, removed, or reclassified in capewiseMcpServer.ts,
 *     update this module and public/.well-known/mcp.json together.
 * ============================================================
 */

export type McpToolTier = 'core' | 'all';

export interface McpToolMetadataItem {
  name: string;
  tier: McpToolTier;
  category: string;
  description: string;
  sandboxReady: boolean;
  requiresAuth: boolean;
}

export const MCP_TOOL_METADATA: readonly McpToolMetadataItem[] = [
  // Core tier (7 tools — unlocked on Free Sandbox and all paid plans)
  {
    name: 'capewise_health',
    tier: 'core',
    category: 'Diagnostics',
    description:
      'Reports MCP v2 server version, active tool tier, WGS84 coordinate invariants, and City of Cape Town open-data mirror status.',
    sandboxReady: true,
    requiresAuth: false,
  },
  {
    name: 'search_parcels',
    tier: 'core',
    category: 'Cadastre',
    description:
      'Sub-5ms search across Cape Town erf numbers, street addresses, and suburb allotments.',
    sandboxReady: true,
    requiresAuth: false,
  },
  {
    name: 'get_property_dossier',
    tier: 'core',
    category: 'Property Intelligence',
    description:
      'Aggregates parcel zoning, municipal valuation, weather, fire risk, seismic context, transit, and Sentinel-2 metrics with provenance envelopes.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'compute_zoning_envelope',
    tier: 'core',
    category: 'Planning & Bulk',
    description:
      'Calculates Cape Town DMS 2015 floor factor, coverage, height, setbacks, and statutory 3D bulk limits.',
    sandboxReady: true,
    requiresAuth: false,
  },
  {
    name: 'calculate_municipal_rates',
    tier: 'core',
    category: 'Municipal Rates & Tax',
    description:
      'Computes City of Cape Town MPRA property rates, statutory rebates, and municipal utility availability estimates.',
    sandboxReady: true,
    requiresAuth: false,
  },
  {
    name: 'query_overpass_transit',
    tier: 'core',
    category: 'Mobility & Access',
    description:
      'Queries nearby MyCiTi, Metrorail, and public transit stops around WGS84 parcel coordinates.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'get_satellite_ndvi',
    tier: 'core',
    category: 'Earth Observation',
    description:
      'Retrieves Sentinel-2 L2A spectral vegetation (NDVI) telemetry with 90-day low-cloud fallback.',
    sandboxReady: false,
    requiresAuth: false,
  },

  // All-tier public tools (8 tools — available on Pro, Team, and Enterprise plans; no verified actor required)
  {
    name: 'env_solar',
    tier: 'all',
    category: 'Earth Observation',
    description:
      'Evaluates rooftop solar irradiance and photovoltaic potential with explicit unavailable reporting.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'env_airquality',
    tier: 'all',
    category: 'Earth Observation',
    description:
      'Combines modelled and measured ambient air-quality indices with Cape Town historical context.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'tax_udz_simulator',
    tier: 'all',
    category: 'Municipal Rates & Tax',
    description:
      'Simulates SARS Section 13quad accelerated tax depreciation and evaluates Cape Town Urban Development Zone eligibility.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'flood_risk',
    tier: 'all',
    category: 'Risk & Compliance',
    description:
      'Screens parcel coordinates against promulgated 1:50/1:100 floodlines, coastal management setback lines, and high-water buffers.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'coct_municipal_rates',
    tier: 'all',
    category: 'Municipal Rates & Tax',
    description:
      'Estimates City of Cape Town FY2026/27 municipal property rates with FY2025 comparison and zoning-to-category inference.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'run_spatial_agent',
    tier: 'all',
    category: 'Orchestration & AI',
    description:
      'Executes a budget-governed multi-step spatial workflow plan with deduplicated evidence provenance.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'c3_service_velocity',
    tier: 'all',
    category: 'Suburb Analytics',
    description:
      'Measures aggregate City of Cape Town C3 open service request counts per suburb with explicit provenance.',
    sandboxReady: false,
    requiresAuth: false,
  },
  {
    name: 'suburb_stress_profile',
    tier: 'all',
    category: 'Suburb Analytics',
    description:
      'Aggregates City of Cape Town valuation roll metrics and C3 service request velocity with sample-size guardrails.',
    sandboxReady: false,
    requiresAuth: false,
  },

  // All-tier auth-gated bridged tools (26 tools — unlocked by verified cw_live_* API keys or Firebase Bearer tokens on all-tier plans)
  {
    name: 'spatial_buffer',
    tier: 'all',
    category: 'Spatial Geometry',
    description:
      'Computes a radial WGS84 buffer polygon around a coordinate center for a specified radius in metres.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'spatial_corridor_buffer',
    tier: 'all',
    category: 'Spatial Geometry',
    description:
      'Computes geodesic corridor length and a buffered polygon around a WGS84 line geometry.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'spatial_intersection',
    tier: 'all',
    category: 'Spatial Geometry',
    description:
      'Filters parcel feature collections to those intersecting a target buffer polygon locally.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'cct_parcels',
    tier: 'all',
    category: 'Cadastre',
    description:
      'Queries live City of Cape Town land parcels by point or polygon geometry.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'cct_zoning',
    tier: 'all',
    category: 'Planning & Bulk',
    description:
      'Resolves the official City of Cape Town DMS 2015 zoning scheme code for a WGS84 point.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'cct_valuations',
    tier: 'all',
    category: 'Valuation & Comps',
    description:
      'Resolves the City of Cape Town parcel registry record (erf, zoning, address, ward) for a coordinate.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'parcel_lookup',
    tier: 'all',
    category: 'Cadastre',
    description:
      'Looks up a single Cape Town land parcel by erf number or WGS84 coordinates.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'osm_query',
    tier: 'all',
    category: 'Mobility & Access',
    description:
      'Queries OpenStreetMap amenities, land-use, buildings, and roads via Overpass QL.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'osm_geocoder',
    tier: 'all',
    category: 'Mobility & Access',
    description:
      'Performs forward place/address geocoding or reverse coordinate lookup with OpenStreetMap attribution.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'stac_sentinel_ndvi',
    tier: 'all',
    category: 'Earth Observation',
    description:
      'Samples Sentinel-2 L2A Cloud Optimized GeoTIFF pixels to compute measured NDVI, NDWI, and NBR with cloud masking.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'gemini_area_summary',
    tier: 'all',
    category: 'Orchestration & AI',
    description:
      'Synthesises a privacy-scrubbed Cape Town parcel area summary grounded in assembled dossier evidence.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'neighborhood_profile',
    tier: 'all',
    category: 'Suburb Analytics',
    description:
      'Evaluates neighborhood amenities and 15-minute accessibility across education, healthcare, transit, retail, and parks.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'evidence_compile',
    tier: 'all',
    category: 'Orchestration & AI',
    description:
      'Collects and de-duplicates structured evidence items from prior workflow steps into a single audit block.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'cct_comparables',
    tier: 'all',
    category: 'Valuation & Comps',
    description:
      'Finds comparable nearby Cape Town parcels within a search radius with erf, zoning, and address metadata.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'development_precedent',
    tier: 'all',
    category: 'Development & Infrastructure',
    description:
      'Queries the City of Cape Town Building Plan Approvals (2014–2026) register for an erf number and suburb.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'heritage_lookup',
    tier: 'all',
    category: 'Risk & Compliance',
    description:
      'Evaluates Heritage Protection Overlay Zone status and NHRA Section 34 structure-age protection at a parcel.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'development_pipeline',
    tier: 'all',
    category: 'Development & Infrastructure',
    description:
      'Queries live City of Cape Town submitted building plans and land-use management pipeline cases near a coordinate.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'grid_capacity',
    tier: 'all',
    category: 'Development & Infrastructure',
    description:
      'Checks live City of Cape Town 132kV/66kV transmission and distribution substation capacity zones.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'infrastructure_siting_screen',
    tier: 'all',
    category: 'Development & Infrastructure',
    description:
      'Screens a parcel for 5G mast, EV fast-charging hub, or grid-scale battery storage siting feasibility.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'bylaw_rag_search',
    tier: 'all',
    category: 'Risk & Compliance',
    description:
      'Searches City of Cape Town DMS 2015, MPBL 2015, and SPLUMA statutory clauses alongside workspace parcel notes.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'valuation_estimate',
    tier: 'all',
    category: 'Valuation & Comps',
    description:
      'Estimates indicative market value from comparable sales and municipal roll inputs using distance-weighted ZAR/m² modeling.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'site_assembly_evaluate',
    tier: 'all',
    category: 'Planning & Bulk',
    description:
      'Merges multi-parcel site geometries and compares As-Is vs Proposed Cape Town bulk envelopes and yield lift.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'parcel_mcda_compare',
    tier: 'all',
    category: 'Property Intelligence',
    description:
      'Assembles a multi-parcel comparison dossier for up to 4 candidates and ranks them by weighted criteria.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'coct_development_charges',
    tier: 'all',
    category: 'Municipal Rates & Tax',
    description:
      'Estimates City of Cape Town six-service Development Charges (MPBL Item 139) for net new residential units or floor area.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'permitwise_prescreen',
    tier: 'all',
    category: 'Risk & Compliance',
    description:
      'Runs deterministic statutory hard-blocker screening and 27-zone Cape Town DMS 2015 proposal checks.',
    sandboxReady: false,
    requiresAuth: true,
  },
  {
    name: 'parcel_potential_score',
    tier: 'all',
    category: 'Property Intelligence',
    description:
      'Scores 0–100 urban development potential across zoning capacity, accessibility, infrastructure, and climate resilience.',
    sandboxReady: false,
    requiresAuth: true,
  },
] as const;

export const CORE_MCP_TOOL_LIST: readonly string[] = Object.freeze(
  MCP_TOOL_METADATA.filter((tool) => tool.tier === 'core').map((tool) => tool.name),
);

export const MCP_REQUIRES_AUTH_TOOL_LIST: readonly string[] = Object.freeze(
  MCP_TOOL_METADATA.filter((tool) => tool.requiresAuth).map((tool) => tool.name),
);

export const MCP_PUBLIC_TOOL_LIST: readonly string[] = Object.freeze(
  MCP_TOOL_METADATA.filter((tool) => !tool.requiresAuth).map((tool) => tool.name),
);

export const MCP_TOOL_CATEGORIES: readonly string[] = Object.freeze(
  Array.from(new Set(MCP_TOOL_METADATA.map((tool) => tool.category))),
);

export const MCP_TOTAL_TOOL_COUNT: number = MCP_TOOL_METADATA.length;
export const MCP_CORE_TOOL_COUNT: number = CORE_MCP_TOOL_LIST.length;
