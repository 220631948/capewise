/**
 * ============================================================
 * FILE: src/db/agricultureSchema.ts
 * PURPOSE:
 *   Isolated Drizzle ORM PostgreSQL schema for Western Cape agricultural
 *   intelligence: mirrored provincial farm parcels, CapeNature protected
 *   areas, DWS quaternary catchments, WCG agro-climatic soil layers,
 *   3-year Sentinel-2 NDVI time series, tenant-isolated SALA/WARMS
 *   compliance records, and provincial ingestion provenance runs.
 *
 * RESPONSIBILITIES:
 *   - Declare PostgreSQL tables with pgTable() for mirrored provincial GIS feeds
 *   - Enforce tenant_id scoping on tenant-owned compliance and evidence tables
 *   - Track verifiable ingestion provenance (source URL, status, fetched timestamp)
 *
 * ARCHITECTURE ROLE:
 *   Isolated domain schema re-exported by src/db/allSchemas.ts so drizzle-kit
 *   and src/db/index.ts include agricultural tables without modifying existing tables.
 *
 * KEY ELEMENTS:
 *   - provincialFarmParcels, capeNatureProtectedAreas, dwsQuaternaryCatchments,
 *     wcgAgroClimaticSoils, farmNdviTimeSeries, agricultureComplianceRecords,
 *     provincialIngestionRuns
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * DATA FLOW:
 *   Input: Provincial ingestion connectors, NDVI worker, compliance API routes
 *   Output: Type-safe Drizzle table definitions for PostgreSQL persistence
 *
 * AI AGENT NOTES:
 *   - All coordinates are stored in EPSG:4326 [longitude, latitude].
 *   - Production PostGIS geometry columns and GiST indexes are declared in
 *     src/db/postgres-agriculture-schema.sql.
 * ============================================================
 */

import {
  boolean,
  doublePrecision,
  index,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const provincialFarmParcels = pgTable(
  'provincial_farm_parcels',
  {
    id: serial('id').primaryKey(),
    prclKey: text('prcl_key').notNull().unique(), // SG 21/26-digit PRCL_KEY
    farmName: text('farm_name').notNull(),
    portionNo: text('portion_no').notNull(),
    rdName: text('rd_name').notNull(), // Registration Division
    district: text('district').notNull(),
    municipality: text('municipality').notNull(),
    areaM2: doublePrecision('area_m2').notNull(),
    csgLink: text('csg_link'),
    centroidLng: doublePrecision('centroid_lng').notNull(),
    centroidLat: doublePrecision('centroid_lat').notNull(),
    geometryGeoJson: jsonb('geometry_geojson').notNull(),
    sourceProvider: text('source_provider').notNull(),
    sourceUrl: text('source_url').notNull(),
    provenanceStatus: text('provenance_status').notNull().default('live'), // 'live' | 'cached_seed' | 'degraded_offline' | 'stale'
    fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_provincial_farm_parcels_rd_name').on(table.rdName),
    index('idx_provincial_farm_parcels_district').on(table.district),
    index('idx_provincial_farm_parcels_farm_name').on(table.farmName),
  ],
);

export const capeNatureProtectedAreas = pgTable(
  'capenature_protected_areas',
  {
    id: serial('id').primaryKey(),
    siteCode: text('site_code').notNull().unique(),
    siteName: text('site_name').notNull(),
    category: text('category').notNull(), // 'Nature Reserve' | 'Wilderness Area' | 'CBA' | 'Fynbos Corridor'
    biome: text('biome').notNull(),
    centroidLng: doublePrecision('centroid_lng').notNull(),
    centroidLat: doublePrecision('centroid_lat').notNull(),
    geometryGeoJson: jsonb('geometry_geojson').notNull(),
    sourceProvider: text('source_provider').notNull(),
    sourceUrl: text('source_url').notNull(),
    provenanceStatus: text('provenance_status').notNull().default('live'),
    fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_capenature_protected_areas_category').on(table.category),
  ],
);

export const dwsQuaternaryCatchments = pgTable(
  'dws_quaternary_catchments',
  {
    id: serial('id').primaryKey(),
    quaternaryCode: text('quaternary_code').notNull().unique(), // e.g., G22E, G10C, G10D
    waterManagementArea: text('water_management_area').notNull(), // e.g., Berg-Olifants, Breede-Gouritz
    riverBasin: text('river_basin').notNull(),
    meanAnnualRunoffMm: doublePrecision('mean_annual_runoff_mm').notNull(),
    groundwaterYieldLps: doublePrecision('groundwater_yield_lps').notNull(),
    aquiferType: text('aquifer_type').notNull(),
    waterStressTier: text('water_stress_tier').notNull(), // 'Low' | 'Moderate' | 'High' | 'Critical'
    centroidLng: doublePrecision('centroid_lng').notNull(),
    centroidLat: doublePrecision('centroid_lat').notNull(),
    geometryGeoJson: jsonb('geometry_geojson').notNull(),
    sourceProvider: text('source_provider').notNull(),
    sourceUrl: text('source_url').notNull(),
    provenanceStatus: text('provenance_status').notNull().default('live'),
    fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_dws_quaternary_catchments_wma').on(table.waterManagementArea),
  ],
);

export const wcgAgroClimaticSoils = pgTable(
  'wcg_agro_climatic_soils',
  {
    id: serial('id').primaryKey(),
    soilCode: text('soil_code').notNull().unique(),
    soilAssociation: text('soil_association').notNull(),
    capabilityClass: text('capability_class').notNull(), // 'Class I' .. 'Class VII'
    dominantTexture: text('dominant_texture').notNull(),
    effectiveDepthCm: integer('effective_depth_cm').notNull(),
    annualRainfallMm: integer('annual_rainfall_mm').notNull(),
    chillUnits: integer('chill_units').notNull(),
    viticultureSuitability: text('viticulture_suitability').notNull(),
    centroidLng: doublePrecision('centroid_lng').notNull(),
    centroidLat: doublePrecision('centroid_lat').notNull(),
    geometryGeoJson: jsonb('geometry_geojson').notNull(),
    sourceProvider: text('source_provider').notNull(),
    sourceUrl: text('source_url').notNull(),
    provenanceStatus: text('provenance_status').notNull().default('live'),
    fetchedAt: timestamp('fetched_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_wcg_agro_climatic_soils_capability').on(table.capabilityClass),
  ],
);

export const farmNdviTimeSeries = pgTable(
  'farm_ndvi_time_series',
  {
    id: serial('id').primaryKey(),
    prclKey: text('prcl_key').notNull(),
    seasonLabel: text('season_label').notNull(), // e.g., '2024-Q1-Summer'
    year: integer('year').notNull(),
    quarter: integer('quarter').notNull(),
    meanNdvi: doublePrecision('mean_ndvi'),
    minNdvi: doublePrecision('min_ndvi'),
    maxNdvi: doublePrecision('max_ndvi'),
    cloudCoverPercent: doublePrecision('cloud_cover_percent'),
    sceneId: text('scene_id'),
    acquisitionDate: text('acquisition_date'),
    dataAvailability: text('data_availability').notNull().default('available'), // 'available' | 'unavailable'
    sourceProvider: text('source_provider').notNull(),
    computedAt: timestamp('computed_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_farm_ndvi_time_series_prcl_key').on(table.prclKey),
    index('idx_farm_ndvi_time_series_year_quarter').on(table.year, table.quarter),
  ],
);

export const agricultureComplianceRecords = pgTable(
  'agriculture_compliance_records',
  {
    id: text('id').primaryKey(), // `${tenantId}:${prclKey}`
    tenantId: text('tenant_id').notNull(),
    prclKey: text('prcl_key').notNull(),
    dealId: text('deal_id'),
    salaStatus: text('sala_status').notNull().default('screening_required'), // 'screening_required' | 'consent_required' | 'consent_verified' | 'exempt'
    salaSubdivisionProposed: boolean('sala_subdivision_proposed').notNull().default(false),
    salaConsentNumber: text('sala_consent_number'),
    salaNotes: text('sala_notes'),
    warmsStatus: text('warms_status').notNull().default('unverified'), // 'unverified' | 'registered_elu' | 'general_authorisation' | 'wul_verified' | 'non_compliant'
    warmsRegistrationNumber: text('warms_registration_number'),
    warmsSection21Uses: jsonb('warms_section21_uses').notNull(), // string[]
    warmsAnnualVolumeM3: doublePrecision('warms_annual_volume_m3'),
    evidenceDocuments: jsonb('evidence_documents').notNull(), // AgriculturalEvidenceDocument[]
    updatedByUid: text('updated_by_uid').notNull(),
    updatedAt: timestamp('updated_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_agriculture_compliance_tenant_id').on(table.tenantId),
    index('idx_agriculture_compliance_prcl_key').on(table.prclKey),
  ],
);

export const provincialIngestionRuns = pgTable(
  'provincial_ingestion_runs',
  {
    id: text('id').primaryKey(), // UUID
    feedId: text('feed_id').notNull(), // 'wcg-farm-cadastre' | 'capenature-protected-areas' | 'dws-quaternary-catchments' | 'wcg-agro-soils'
    status: text('status').notNull(), // 'succeeded' | 'degraded_offline' | 'failed'
    recordsUpserted: integer('records_upserted').notNull().default(0),
    sourceUrl: text('source_url').notNull(),
    errorMessage: text('error_message'),
    startedAt: timestamp('started_at').defaultNow().notNull(),
    completedAt: timestamp('completed_at').defaultNow().notNull(),
  },
  (table) => [
    index('idx_provincial_ingestion_runs_feed_id').on(table.feedId),
  ],
);
