/**
 * ============================================================
 * FILE: src/db/spatialMirrorSchema.ts
 * PURPOSE:
 *   Drizzle ORM PostgreSQL schema for the CapeWise scheduled
 *   municipal spatial mirror (`spatial_mirror` schema) and
 *   durable tenant-scoped sectional title tables (`sectional_title`
 *   schema).
 *
 * RESPONSIBILITIES:
 *   - Define `spatial_mirror.sync_snapshots` for atomic snapshot
 *     promotion, audit logging, and dataset freshness tracking
 *   - Define `spatial_mirror.building_plan_approvals` indexed on
 *     `(erf_number, suburb)` and `(snapshot_id, erf_number, normalized_suburb)`
 *   - Define `spatial_mirror.hpoz_polygons` and `spatial_mirror.cadastre_parcels`
 *     with EPSG:4326 bounding-box and GeoJSON geometry storage
 *     (paired with PostGIS GiST indexes in spatial_mirror_schema.sql)
 *   - Define Drizzle bindings for `sectional_title.schemes` and
 *     `sectional_title.sections` with strict tenant isolation columns
 *
 * ARCHITECTURE ROLE:
 *   Canonical Drizzle schema re-exported by `src/db/allSchemas.ts`
 *   and consumed by `src/services/mirror/durableSpatialMirrorDb.ts`.
 *
 * KEY ELEMENTS:
 *   - spatialMirrorSchema, syncSnapshots, buildingPlanApprovals
 *   - hpozPolygons, cadastreParcels
 *   - sectionalTitleSchema, sectionalSchemes, sectionalUnits
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * DATA FLOW:
 *   Input:  none (schema declarations)
 *   Output: Drizzle table definitions for PostgreSQL + PostGIS
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created for scheduled municipal spatial mirror.
 *
 * AI AGENT NOTES:
 *   - All geometry coordinates are strictly EPSG:4326 [longitude, latitude].
 *   - Never store owner PII in building plans, cadastre, or sectional tables.
 * ============================================================
 */

import {
  pgSchema,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  index,
} from 'drizzle-orm/pg-core';

export const spatialMirrorSchema = pgSchema('spatial_mirror');

export const syncSnapshots = spatialMirrorSchema.table(
  'sync_snapshots',
  {
    id: text('id').primaryKey(),
    datasetKey: text('dataset_key').notNull(), // 'building_plan_approvals' | 'hpoz_polygons' | 'cadastre_parcels'
    status: text('status').notNull().default('staging'), // 'staging' | 'active' | 'failed' | 'superseded'
    isActive: boolean('is_active').notNull().default(false),
    rowCount: integer('row_count').notNull().default(0),
    pageCount: integer('page_count').notNull().default(0),
    sourceHost: text('source_host').notNull(),
    sourceUrl: text('source_url').notNull(),
    startedAt: timestamp('started_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
    syncedAt: timestamp('synced_at', { withTimezone: true }),
    errorMessage: text('error_message'),
  },
  (table) => [
    index('idx_mirror_snapshots_dataset_active').on(table.datasetKey, table.isActive),
    index('idx_mirror_snapshots_dataset_synced').on(table.datasetKey, table.syncedAt),
  ],
);

export const buildingPlanApprovals = spatialMirrorSchema.table(
  'building_plan_approvals',
  {
    id: text('id').primaryKey(),
    snapshotId: text('snapshot_id')
      .notNull()
      .references(() => syncSnapshots.id, { onDelete: 'cascade' }),
    caseId: text('case_id').notNull(),
    erfNumber: text('erf_number').notNull(),
    suburb: text('suburb').notNull(),
    normalizedSuburb: text('normalized_suburb').notNull(),
    caseType: text('case_type'),
    typeOfWorkDescription: text('type_of_work_description'),
    submissionDate: text('submission_date'),
    approvalDate: text('approval_date'),
    commencementDate: text('commencement_date'),
    completionDate: text('completion_date'),
    areaOfNewWorkM2: doublePrecision('area_of_new_work_m2'),
    numberOfUnits: integer('number_of_units'),
    buildingWorkValueZar: doublePrecision('building_work_value_zar'),
    financialYear: text('financial_year'),
    districtOffice: text('district_office'),
    stage: text('stage').notNull(),
  },
  (table) => [
    index('idx_mirror_bpa_erf_suburb').on(table.erfNumber, table.suburb),
    index('idx_mirror_bpa_snapshot_erf_norm_suburb').on(
      table.snapshotId,
      table.erfNumber,
      table.normalizedSuburb,
    ),
  ],
);

export const hpozPolygons = spatialMirrorSchema.table(
  'hpoz_polygons',
  {
    id: text('id').primaryKey(),
    snapshotId: text('snapshot_id')
      .notNull()
      .references(() => syncSnapshots.id, { onDelete: 'cascade' }),
    zoneId: text('zone_id').notNull(),
    zoneName: text('zone_name').notNull(),
    grading: text('grading').notNull(),
    proclamationGazette: text('proclamation_gazette').notNull(),
    protectionTier: text('protection_tier').notNull(),
    regulatoryNotice: text('regulatory_notice').notNull(),
    managementLevel: text('management_level'),
    statementOfSignificance: text('statement_of_significance'),
    specialProvisions: text('special_provisions'),
    planNumber: text('plan_number'),
    fileNumber: text('file_number'),
    minLng: doublePrecision('min_lng').notNull(),
    minLat: doublePrecision('min_lat').notNull(),
    maxLng: doublePrecision('max_lng').notNull(),
    maxLat: doublePrecision('max_lat').notNull(),
    geometryGeojson: jsonb('geometry_geojson').notNull(),
  },
  (table) => [
    index('idx_mirror_hpoz_snapshot').on(table.snapshotId),
    index('idx_mirror_hpoz_bbox').on(
      table.snapshotId,
      table.minLng,
      table.maxLng,
      table.minLat,
      table.maxLat,
    ),
  ],
);

export const cadastreParcels = spatialMirrorSchema.table(
  'cadastre_parcels',
  {
    id: text('id').primaryKey(),
    snapshotId: text('snapshot_id')
      .notNull()
      .references(() => syncSnapshots.id, { onDelete: 'cascade' }),
    prclKey: text('prcl_key').notNull(),
    sg26: text('sg26'),
    sg21: text('sg21'),
    erfNumber: text('erf_number').notNull(),
    suburb: text('suburb').notNull(),
    normalizedSuburb: text('normalized_suburb').notNull(),
    minLng: doublePrecision('min_lng').notNull(),
    minLat: doublePrecision('min_lat').notNull(),
    maxLng: doublePrecision('max_lng').notNull(),
    maxLat: doublePrecision('max_lat').notNull(),
    geometryGeojson: jsonb('geometry_geojson').notNull(),
  },
  (table) => [
    index('idx_mirror_cadastre_erf_suburb').on(table.erfNumber, table.suburb),
    index('idx_mirror_cadastre_snapshot_prcl_key').on(table.snapshotId, table.prclKey),
    index('idx_mirror_cadastre_bbox').on(
      table.snapshotId,
      table.minLng,
      table.maxLng,
      table.minLat,
      table.maxLat,
    ),
  ],
);

export const sectionalTitleSchema = pgSchema('sectional_title');

export const sectionalSchemes = sectionalTitleSchema.table(
  'schemes',
  {
    id: text('id').primaryKey(),
    schemeNumber: text('scheme_number').notNull(),
    name: text('name').notNull(),
    parentErfId: text('parent_erf_id').notNull(),
    totalSections: integer('total_sections').notNull(),
    totalFloorAreaSqm: doublePrecision('total_floor_area_sqm').notNull(),
    registrationDate: text('registration_date').notNull(),
    status: text('status').notNull().default('REGISTERED'),
    tenantId: text('tenant_id').notNull(),
    provenance: text('provenance'),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_st_schemes_tenant_erf').on(table.tenantId, table.parentErfId),
    index('idx_st_schemes_tenant_number').on(table.tenantId, table.schemeNumber),
  ],
);

export const sectionalUnits = sectionalTitleSchema.table(
  'sections',
  {
    id: text('id').primaryKey(),
    schemeId: text('scheme_id')
      .notNull()
      .references(() => sectionalSchemes.id, { onDelete: 'cascade' }),
    sectionNumber: integer('section_number').notNull(),
    doorNumber: text('door_number'),
    floorAreaM2: doublePrecision('floor_area_m2').notNull(),
    participationQuota: doublePrecision('participation_quota').notNull(),
    floorLevel: text('floor_level'),
    useType: text('use_type').notNull().default('residential'),
    valuationZar: doublePrecision('valuation_zar'),
    tenantId: text('tenant_id').notNull(),
    metadata: jsonb('metadata').notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_st_sections_scheme').on(table.schemeId),
    index('idx_st_sections_tenant').on(table.tenantId),
  ],
);
