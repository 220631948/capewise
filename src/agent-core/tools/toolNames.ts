/**
 * ============================================================
 * FILE: src/agent-core/tools/toolNames.ts
 * PURPOSE:
 *   Dependency-free single source of truth for the canonical set of
 *   registered agent-core tool names (REGISTERED_TOOL_NAMES). Kept
 *   separate from tool implementations so both server registries and
 *   browser UI components (e.g. PlanningAgentLauncher) can reference
 *   the active tool allowlist without bundling server-side tool code.
 *
 * RESPONSIBILITIES:
 *   - Export REGISTERED_TOOL_NAMES containing all 31 active agent-core tools.
 *
 * ARCHITECTURE ROLE:
 *   Imported and re-exported by src/agent-core/tools/registry.ts and
 *   consumed by Planning Studio UI and workspace APIs.
 *
 * KEY ELEMENTS:
 *   - REGISTERED_TOOL_NAMES
 *
 * DEPENDENCIES:
 *   - None (pure TypeScript constant set).
 *
 * DATA FLOW:
 *   Input: None
 *   Output: ReadonlySet<string> of registered tool identifiers
 *
 * CHANGE NOTES:
 *   - 2027-01-01: Extracted from src/agent-core/tools/registry.ts to allow
 *     browser-safe imports without pulling tool implementations into client chunks.
 *
 * AI AGENT NOTES:
 *   - Any tool added to or removed from createDefaultRegistry in registry.ts
 *     must be updated here; createDefaultRegistry enforces bidirectional parity.
 * ============================================================
 */

export const REGISTERED_TOOL_NAMES: ReadonlySet<string> = new Set<string>([
  'spatial_buffer',
  'spatial_corridor_buffer',
  'spatial_intersection',
  // createCctFeatureTools(deps) builds three tools sharing one factory
  'cct_parcels',
  'cct_zoning',
  'cct_valuations',
  'parcel_lookup',
  'osm_query',
  'osm_geocoder',
  'stac_sentinel_ndvi',
  'env_solar',
  'env_airquality',
  'gemini_area_summary',
  'neighborhood_profile',
  'tax_udz_simulator',
  'evidence_compile',
  'cct_comparables',
  'flood_risk',
  'development_precedent',
  'heritage_lookup',
  'development_pipeline',
  'grid_capacity',
  'infrastructure_siting_screen',
  'coct_municipal_rates',
  'bylaw_rag_search',
  'valuation_estimate',
  'site_assembly_evaluate',
  'parcel_mcda_compare',
  'coct_development_charges',
  'permitwise_prescreen',
  'parcel_potential_score',
]);
