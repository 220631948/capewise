/**
 * ============================================================
 * FILE: src/config/cctOpenDataConfig.ts
 * PURPOSE:
 *   Endpoint URLs and configuration constants for City of Cape Town
 *   (CoCT) open data services (Property cadastre and Zoning layers).
 *   Decoupled from client code to eliminate turf/geo bundling in root contexts.
 *
 * RESPONSIBILITIES:
 *   - Export statutory service endpoints for CoCT FeatureServers
 *
 * ARCHITECTURE ROLE:
 *   Shared configuration imported by ConnectionHealthContext, cctOpenDataClient,
 *   and spatial service connectors.
 *
 * KEY ELEMENTS:
 *   - CCT_OPEN_DATA_CONFIG (object with parcelsEndpoint, zoningEndpoint, openDataPortalQueryUrl)
 *
 * DEPENDENCIES:
 *   - None (zero external dependencies)
 *
 * DATA FLOW:
 *   Input: None
 *   Output: Endpoint strings
 *
 * CHANGE NOTES:
 *   - 2026-09-16: Created to decouple ConnectionHealthContext from cctOpenDataClient.ts,
 *     preventing @turf/* from leaking into root App bundle and lowering landing TBT.
 *
 * AI AGENT NOTES:
 *   - Must remain zero-dependency. Do not import turf, maplibre, or react here.
 * ============================================================
 */

export type CctMunicipalDataRights = 'approved' | 'restricted' | 'unverified';

export interface CctMunicipalTableDatasetConfig {
  readonly title: string;
  readonly currency: string;
  readonly grain: string;
  readonly rightsLayerId: string;
  readonly rights: CctMunicipalDataRights;
  readonly sourceNote: string;
  readonly queryUrl: string | null;
}

const MUNICIPAL_ARREARS_DATASET: CctMunicipalTableDatasetConfig = {
  title: 'Municipal Arrears by Suburb & Service Type',
  currency: '2025 to September 2026',
  grain: 'suburb × service type × ageing bucket',
  rightsLayerId: 'cct_municipal_arrears',
  rights: 'unverified',
  sourceNote: 'City of Cape Town Open Data Portal table dataset; ageing buckets; portal currency to Sep 2026.',
  queryUrl: null,
};

const PREPAID_ELECTRICITY_DATASET: CctMunicipalTableDatasetConfig = {
  title: 'Prepaid Electricity Sales by Suburb & Tariff',
  currency: 'January 2024 to November 2026',
  grain: 'suburb × tariff × month',
  rightsLayerId: 'cct_prepaid_electricity',
  rights: 'unverified',
  sourceNote: 'City of Cape Town Open Data Portal table dataset; suburb × tariff × month; portal currency to Nov 2026.',
  queryUrl: null,
};

export const CCT_OPEN_DATA_CONFIG = {
  parcelsEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Property/FeatureServer/0',
  zoningEndpoint: 'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Zoning/FeatureServer/0',
  openDataPortalQueryUrl: 'https://opendata.arcgis.com/api/v3/datasets',
  // ODP_SPLIT_5/layer 6: Cape Town wards / suburb boundaries (118 wards), esriGeometryPolygon (primary)
  suburbWardsEndpoint: 'https://esapqa.capetown.gov.za/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/6',
  // Official CoCT planning suburbs polygon layer via WCG SpatialDataWarehouse (secondary mirror)
  suburbWardsFallbackEndpoint: 'https://gis.westerncape.gov.za/server2/rest/services/SpatialDataWarehouse/CoCT_Management_Boundaries/MapServer/23',

  // CoCT Open Data Portal valuation roll — suburb level (services6.arcgis.com,
  // org nyYfO9SxHU2ChQd9). Carries OFFICIAL_SUBURB, GV2025_VAL, GV2022_VAL,
  // MED_LAND_EXTENT_m2, NUM_RES_PROP per suburb. Backs GV2025 valuation bands.
  valuationSuburbsEndpoint:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Valuations_Suburbs_for_2022_and_2025/FeatureServer/0',

  // CoCT Open Data Portal building-plan approvals register (services6.arcgis.com,
  // org nyYfO9SxHU2ChQd9). Carries Case_ID, ERF_Number, Suburb, case type,
  // work description, submission/approval/commencement/completion dates, area,
  // units, building-work value, financial year, district office. Backs the
  // building-plan approvals trend since 2014.
  buildingPlanApprovalsEndpoint:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Building_Plan_Approvals_2014_to_2025/FeatureServer/0',

  // Suburb-level municipal billing time series (CoCT ODP ArcGIS Online tables,
  // org nyYfO9SxHU2ChQd9): static fallbacks used when ArcGIS Hub item metadata
  // resolution is unreachable. Every consumer path degrades to "unavailable"
  // when upstream is unreachable — no billing values are ever fabricated.
  suburbElectricityBillingEndpoint:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Suburb_Level_Electricity_Billing_2021_to_March_2026/FeatureServer/0',
  suburbWaterBillingEndpoint:
    'https://services6.arcgis.com/nyYfO9SxHU2ChQd9/arcgis/rest/services/Suburb_Level_Water_Billing_2021_to_March_2026/FeatureServer/0',

  // CoCT Open Data Portal non-spatial municipal tables (ArcGIS Hub,
  // org nyYfO9SxHU2ChQd9; CW-NF-003 candidates 11 & 12, 2026-12-06 audit).
  // Rights class: unverified — fail-closed. No query endpoint is configured
  // until the per-layer rights audit approves the dataset; consumers degrade
  // to "unavailable" and render no values. No arrears/prepaid figures are
  // fabricated under any circumstance.
  municipalArrearsDataset: MUNICIPAL_ARREARS_DATASET,
  prepaidElectricityDataset: PREPAID_ELECTRICITY_DATASET,
} as const;
