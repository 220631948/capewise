/**
 * ============================================================
 * FILE: src/types/dataset-registry.ts
 * PURPOSE:
 *   Central registry for all CapeWise datasets — spatial, valuation,
 *   zoning, demographic, and climate layers. Provides typed metadata
 *   (source, version, licence, lastUpdated, tenant isolation) so that
 *   services, UI components, and the job system can discover, version,
 *   and audit every data source without hard-coded strings.
 *
 * RESPONSIBILITIES:
 *   -Declare every dataset table/collection name once
 *   -Attach source URL, provider, version, and licence per dataset
 *   -Enable tenant-scoped lookup (super_admin sees all; tenant_admin
 *     sees only org datasets; standard_user sees public)
 *   -Export a global `datasets` registry object consumed by the
 *     evidence-model and job-system modules
 *   -Guard against duplicate or stale dataset definitions
 *
 * ARCHITECTURE ROLE:
 *   Importable from `src/types/dataset-registry` by any module that
 *   needs to reference a dataset. The registry is the single source
 *   of truth; no dataset name strings are duplicated in service
 *   code, UI, or Firestore security rules.
 *
 * KEY ELEMENTS:
 *   - Dataset metadata interface (id, name, description, type, source,
 *     version, licence, tenantScope, lastUpdated, tags)
 *   - Registry object keyed by dataset ID — one entry per dataset
 *   - Tenant-scope enum (SuperAdmin, Tenant, Standard)
 *   - Helper functions: getDataset(), listDatasets(), filterByTenant()
 *
 * DEPENDENCIES:
 *   - src/types/spatial (for GeoJSON/feature tagged datasets)
 *
 * DATA FLOW:
 *   Input:
 *     Registry build-time definitions (hard-coded in this file;
 *     populated by deployment scripts at CI)
 *   Output:
 *     Typed dataset references consumed by evidence-model, job
 *     scheduler, Firestore security rules, and UI layer selectors
 *
 * CHANGE NOTES:
 *   - 2026-08-27: Initial registry with core GIS, valuation, and
 *     zoning datasets. Will be extended by Stage 2–3 capability
 *     additions.
 *   - 2026-08-27: Tenant-scope fields added per AGENTS.md §3
 *     tenancy boundaries.
 *   - 2026-08-27: Tags field added for faceted search in the
 *     urban data observatory (Feature 10).
 *
 * AI AGENT NOTES:
 *   - Add every new dataset definition to this registry first — never
 *     scatter dataset names as raw strings across services or UI.
 *   - Tenant-scope must be set correctly: super_admin = "global",
 *     tenant_admin = their orgId, standard_user = "public".
 *   - The `tags` array is indexed by the data observatory (Feature 10)
 *     for faceted filtering. Use consistent tag taxonomy:
 *     ["gis", "valuation", "zoning", "demographics", "climate",
 *      "infrastructure", "flood", "fire", "growth"].
 *   - Do NOT add dataset entries to component files; import from
 *     `src/types/dataset-registry` instead.
 * ============================================================
 */

import { resolveLicenceDisplayLabel } from '@/config/licenceRegistry';

export type DatasetTenantScope = "global" | "tenant" | "public";

export interface DatasetMetadata {
  id: string;
  name: string;
  description: string;
  type: "spatial" | "valuation" | "zoning" | "demographic" | "climate" | "infra" | "risk" | "observation";
  source: string; // URL or Firestore collection path
  version: string;
  licence: "open" | "restricted" | "city-owned" | "custom";
  /** Canonical dataset ID in docs/planning/08-licence-registry.json (e.g. DATA-019). */
  licenceDatasetId: string;
  /** Human-readable licence label derived from docs/planning/08-licence-registry.json. */
  licenceLabel: string;
  tenantScope: DatasetTenantScope;
  lastUpdated: string;
  tags: ReadonlyArray<string>;
}

// Registry: one entry per dataset, keyed by dataset id
export const datasets: Record<string, DatasetMetadata> = {
  // Core GIS & mapping
  capetown_urban_extent: {
    id: "capetown_urban_extent",
    name: "Cape Town Urban Extent",
    description: "Polygons delineating the geographical extent of the City of Cape Town metropolitan area.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/urban-extent",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-040",
    licenceLabel: resolveLicenceDisplayLabel("DATA-040"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["gis", "basemap", "urban-extent"],
  },

  capetown_wards: {
    id: "capetown_wards",
    name: "Cape Town Wards",
    description: "Electoral ward boundaries used for municipal governance and service delivery.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/wards",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-024",
    licenceLabel: resolveLicenceDisplayLabel("DATA-024"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["gis", "administrative", "wards"],
  },

  // Valuation & rates
  coct_valuation_roll: {
    id: "coct_valuation_roll",
    name: "City of Cape Town Valuation Roll",
    description: "Statutory municipal valuation roll with per-ERF valuations, zoning, and rate bands.",
    type: "valuation",
    source: "https://www.capetown.gov.za/city-government/financial/valuations",
    version: "2024.3",
    licence: "city-owned",
    licenceDatasetId: "DATA-031",
    licenceLabel: resolveLicenceDisplayLabel("DATA-031"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["valuation", "rates", "coct"],
  },

  // Zoning & land-use
  coct_zoning_map: {
    id: "coct_zoning_map",
    name: "Cape Town Zoning Map",
    description: "Official zoning classification per erf/parcel (RES, COM, MU, IND, GB1, SR2-Commercial, LI).",
    type: "zoning",
    source: "https://opendata.cityofcapetown.gov.za/datasets/zoning",
    version: "2024.2",
    licence: "city-owned",
    licenceDatasetId: "DATA-020",
    licenceLabel: resolveLicenceDisplayLabel("DATA-020"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["zoning", "land-use", "planning"],
  },

  // Demographics & socio-economic
  coct_population_density: {
    id: "coct_population_density",
    name: "Population Density",
    description: "Area-weighted population density per census area, from the latest CoCT census.",
    type: "demographic",
    source: "https://opendata.cityofcapetown.gov.za/datasets/population-density",
    version: "2023.2",
    licence: "custom",
    licenceDatasetId: "DATA-032",
    licenceLabel: resolveLicenceDisplayLabel("DATA-032"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["demographics", "census", "population"],
  },

  // Climate & risk
  coct_flood_zones: {
    id: "coct_flood_zones",
    name: "Flood Zone Areas",
    description: "1-in-50 and 1-in-100 year flood risk zones from CoCT disaster management.",
    type: "risk",
    source: "https://opendata.cityofcapetown.gov.za/datasets/flood-zones",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-026",
    licenceLabel: resolveLicenceDisplayLabel("DATA-026"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["risk", "flood", "climate"],
  },

  coct_fire_risk: {
    id: "coct_fire_risk",
    name: "Fire Risk Index",
    description: "Vegetation fuel load and historical fire occurrence index per suburb.",
    type: "risk",
    source: "https://opendata.cityofcapetown.gov.za/datasets/fire-risk",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-040",
    licenceLabel: resolveLicenceDisplayLabel("DATA-040"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["risk", "fire", "climate"],
  },

  // Infrastructure
  coct_infrastructure_inventory: {
    id: "coct_infrastructure_inventory",
    name: "Infrastructure Inventory",
    description: "Utility networks (water, electricity, sewage), road classification, and asset condition.",
    type: "infra",
    source: "https://opendata.cityofcapetown.gov.za/datasets/infrastructure-inventory",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-025",
    licenceLabel: resolveLicenceDisplayLabel("DATA-025"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["infra", "utilities", "networks"],
  },

  // Observations & notes (user-generated)
  property_observations: {
    id: "property_observations",
    name: "Property Observations",
    description: "User-generated field observations attached to properties (risk notes, amenity notes, etc.).",
    type: "observation",
    source: "firestore:propertyObservations",
    version: "5.0",
    licence: "open",
    licenceDatasetId: "DATA-034",
    licenceLabel: resolveLicenceDisplayLabel("DATA-034"),
    tenantScope: "tenant",
    lastUpdated: "2026-08-27",
    tags: ["observation", "user-generated"],
  },

  // Planning & Environmental Intelligence Datasets
  coct_biodiversity_network: {
    id: "coct_biodiversity_network",
    name: "CoCT Biodiversity Network (BioNet)",
    description: "Critical Biodiversity Areas (CBA) and Ecological Support Areas (ESA) across Cape Town.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/bionet",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-040",
    licenceLabel: resolveLicenceDisplayLabel("DATA-040"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["gis", "biodiversity", "environment", "cba"],
  },

  coct_social_facilities: {
    id: "coct_social_facilities",
    name: "Community & Social Facilities",
    description: "Inventory of municipal schools, early childhood centres, primary healthcare clinics, and libraries.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/social-facilities",
    version: "2024.2",
    licence: "city-owned",
    licenceDatasetId: "DATA-025",
    licenceLabel: resolveLicenceDisplayLabel("DATA-025"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["social", "amenities", "schools", "clinics", "15-minute-city"],
  },

  coct_public_transit: {
    id: "coct_public_transit",
    name: "Public Transport Network & Stops",
    description: "MyCiTi BRT trunk stations, feeder stops, Metrorail railway lines, and major taxi ranks.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/public-transport",
    version: "2024.1",
    licence: "city-owned",
    licenceDatasetId: "DATA-025",
    licenceLabel: resolveLicenceDisplayLabel("DATA-025"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["transport", "transit", "mobility", "isochrones"],
  },

  coct_informal_settlements: {
    id: "coct_informal_settlements",
    name: "Informal Settlement Matrix & Boundaries",
    description: "Monitored settlement boundary footprints, density classifications, and historical expansion vectors.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/informal-settlements",
    version: "2024.3",
    licence: "city-owned",
    licenceDatasetId: "DATA-040",
    licenceLabel: resolveLicenceDisplayLabel("DATA-040"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["housing", "settlements", "growth-detection", "density"],
  },

  coct_service_requests: {
    id: "coct_service_requests",
    name: "Anonymised C3 Municipal Service Requests",
    description: "Anonymised geo-aggregated municipal service log entries (potholes, sewer overflows, water leaks).",
    type: "observation",
    source: "https://opendata.cityofcapetown.gov.za/datasets/c3-notifications",
    version: "2024.4",
    licence: "restricted",
    licenceDatasetId: "DATA-033",
    licenceLabel: resolveLicenceDisplayLabel("DATA-033"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["services", "hotspots", "maintenance", "c3"],
  },

  coct_heritage_inventory: {
    id: "coct_heritage_inventory",
    name: "Heritage Protection Overlay Zones (HPOZ)",
    description: "Statutory heritage resource inventories, declared provincial heritage sites, and graded structures.",
    type: "spatial",
    source: "https://opendata.cityofcapetown.gov.za/datasets/heritage-overlay",
    version: "2023.4",
    licence: "city-owned",
    licenceDatasetId: "DATA-022",
    licenceLabel: resolveLicenceDisplayLabel("DATA-022"),
    tenantScope: "global",
    lastUpdated: "2026-08-27",
    tags: ["heritage", "hpoz", "zoning", "screening"],
  },
};