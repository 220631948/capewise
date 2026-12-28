/**
 * ============================================================
 * FILE: src/db/schema.ts
 * PURPOSE:
 *   Drizzle ORM schema for the application's PostgreSQL database.
 *   Declares the users, propertyNotes, fieldObservations and
 *   propertyLeads tables with their columns, types and foreign-key
 *   relations used by db/operations.ts.
 *
 * RESPONSIBILITIES:
 *   - Define all application tables with pgTable()
 *   - Declare column defaults, enums and relations
 *
 * ARCHITECTURE ROLE:
 *   Single source of truth for the SQL table structure; consumed by
 *   the Drizzle client and drizzle-kit migrations.
 *
 * KEY ELEMENTS:
 *   - users, propertyNotes, fieldObservations, propertyLeads tables
 *   - fieldImportBatches, fieldInspections, inspectionPhotos tables (QField offline survey integration)
 *   - SQL enums for risk rating and lead status
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core (pgTable, serial, text, integer, ...)
 *   - drizzle-orm (relations)
 *
 * DATA FLOW:
 *   Input:
 *     none (type declarations only)
 *   Output:
 *     Schema objects imported by db/index and db/operations
 *
 * CHANGE NOTES:
 *   - propertyLeads added for CRM intake.
 *   - fieldImportBatches, fieldInspections, inspectionPhotos added for QField surveying.
 *
 * AI AGENT NOTES:
 *   - Keep column names aligned with db/operations.ts queries.
 *   - Invariant: Lat/Lng coordinates in EPSG:4326.
 * ============================================================
 */
import { relations } from 'drizzle-orm';
import {
  bigint,
  boolean,
  date,
  geometry,
  index,
  integer,
  pgEnum,
  pgTable,
  serial,
  text,
  timestamp,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

// Define the 'users' table
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID
  email: text('email').notNull(),
  tenantId: text('tenant_id'), // Tenant isolation for multi-tenant SQL access
  createdAt: timestamp('created_at').defaultNow(),
});

// Define the 'property_notes' table for capturing research briefs and Keep-like notes
export const propertyNotes = pgTable('property_notes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tenantId: text('tenant_id').notNull(), // Tenant isolation for multi-tenant SQL access
  propertyId: text('property_id').notNull(), // Erf Number or Parcel ID
  title: text('title').notNull(),
  content: text('content').notNull(),
  color: text('color').default('white'), // Supporting Google Keep's visual color-coding
  isArchived: boolean('is_archived').default(false).notNull(),
  isPinned: boolean('is_pinned').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Define the 'field_observations' table for geospatial/property verified intelligence
export const fieldObservations = pgTable('field_observations', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tenantId: text('tenant_id').notNull(), // Tenant isolation for multi-tenant SQL access
  propertyId: text('property_id').notNull(),
  observationText: text('observation_text').notNull(),
  riskRating: text('risk_rating').notNull(), // 'low', 'medium', 'high'
  lat: text('lat'),
  lng: text('lng'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Define the 'property_leads' table for real estate/CRM intake
export const propertyLeads = pgTable('property_leads', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tenantId: text('tenant_id').notNull(), // Tenant isolation for multi-tenant SQL access
  propertyId: text('property_id').notNull(),
  clientName: text('client_name').notNull(),
  clientContact: text('client_contact').notNull(),
  interestLevel: text('interest_level').notNull(), // 'cold', 'warm', 'hot'
  notes: text('notes'),
  budgetZar: integer('budget_zar'),
  createdAt: timestamp('created_at').defaultNow(),
});

// Define relationships for 'users'
export const usersRelations = relations(users, ({ many }) => ({
  notes: many(propertyNotes),
  observations: many(fieldObservations),
  leads: many(propertyLeads),
}));

// Define relationships for 'propertyNotes'
export const propertyNotesRelations = relations(propertyNotes, ({ one }) => ({
  user: one(users, {
    fields: [propertyNotes.userId],
    references: [users.id],
  }),
}));

// Define relationships for 'fieldObservations'
export const fieldObservationsRelations = relations(fieldObservations, ({ one }) => ({
  user: one(users, {
    fields: [fieldObservations.userId],
    references: [users.id],
  }),
}));

// Define relationships for 'propertyLeads'
export const propertyLeadsRelations = relations(propertyLeads, ({ one }) => ({
  user: one(users, {
    fields: [propertyLeads.userId],
    references: [users.id],
  }),
}));

// ============================================================
// QField Offline Survey & Ground-Truthing Schemas
// ============================================================

// Define 'field_import_batches' table for tracking uploaded survey packages
export const fieldImportBatches = pgTable('field_import_batches', {
  id: text('id').primaryKey(), // UUID v4
  tenantId: text('tenant_id').notNull(),
  surveyorUserId: text('surveyor_user_id').notNull(),
  packageUuid: text('package_uuid').notNull(),
  archiveSha256: text('archive_sha256').notNull(),
  recordsCount: integer('records_count').notNull().default(0),
  photosCount: integer('photos_count').notNull().default(0),
  status: text('status').notNull().default('imported'), // 'imported', 'qa_in_progress', 'completed', 'rejected'
  importedAt: timestamp('imported_at').defaultNow(),
});

// Define 'field_inspections' table for QField offline observations
export const fieldInspections = pgTable('field_inspections', {
  id: text('id').primaryKey(), // UUID v4 from mobile
  batchId: text('batch_id')
    .references(() => fieldImportBatches.id, { onDelete: 'cascade' })
    .notNull(),
  tenantId: text('tenant_id').notNull(),
  parcelId: text('parcel_id').notNull(),
  surveyorUserId: text('surveyor_user_id').notNull(),
  accessStatus: text('access_status').notNull(), // 'full_access', 'perimeter_street_only', 'access_refused_blocked', 'vacant_erf'
  blockageReason: text('blockage_reason'),
  buildingCondition: text('building_condition'), // 'good', 'fair', 'poor', 'derelict', 'under_construction', 'not_applicable'
  observedLandUse: text('observed_land_use'),
  lat: text('lat').notNull(),
  lng: text('lng').notNull(),
  gnssAccuracyM: text('gnss_accuracy_m'),
  surveyTimestamp: timestamp('survey_timestamp').defaultNow(),
  notes: text('notes'),
  qaStatus: text('qa_status').notNull().default('pending_review'), // 'pending_review', 'approved', 'rejected'
  qaNotes: text('qa_notes'),
  qaReviewedBy: text('qa_reviewed_by'),
  qaReviewedAt: timestamp('qa_reviewed_at'),
  evidenceId: text('evidence_id'), // Minted VerifiedEvidenceItem ID
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

// Define 'inspection_photos' table for photos linked to field inspections
export const inspectionPhotos = pgTable('inspection_photos', {
  id: text('id').primaryKey(), // UUID v4
  inspectionId: text('inspection_id')
    .references(() => fieldInspections.id, { onDelete: 'cascade' })
    .notNull(),
  blobPath: text('blob_path').notNull(), // Azure Blob or local path
  caption: text('caption'),
  compassHeadingDeg: text('compass_heading_deg'),
  sha256Hash: text('sha256_hash').notNull(),
  photoTimestamp: timestamp('photo_timestamp').defaultNow(),
  createdAt: timestamp('created_at').defaultNow(),
});

// Define relationships for 'fieldImportBatches'
export const fieldImportBatchesRelations = relations(fieldImportBatches, ({ many }) => ({
  inspections: many(fieldInspections),
}));

// Define relationships for 'fieldInspections'
export const fieldInspectionsRelations = relations(fieldInspections, ({ one, many }) => ({
  batch: one(fieldImportBatches, {
    fields: [fieldInspections.batchId],
    references: [fieldImportBatches.id],
  }),
  photos: many(inspectionPhotos),
}));

// Define relationships for 'inspectionPhotos'
export const inspectionPhotosRelations = relations(inspectionPhotos, ({ one }) => ({
  inspection: one(fieldInspections, {
    fields: [inspectionPhotos.inspectionId],
    references: [fieldInspections.id],
  }),
}));

// ============================================================
// PostGIS Spatial Planning & Environmental Hazard Schemas
// Mirrors src/db/postgres-planning-schema.sql and
// src/db/migrations/environmental_hazards.sql so Drizzle and
// deployment migrations expose spatial tables + GIST indexes.
// ============================================================

export const zoningCodeEnum = pgEnum('zoning_code', [
  'RES',
  'COM',
  'MU',
  'IND',
  'GB1',
  'SR2-Commercial',
  'LI',
]);

export const riskRatingEnum = pgEnum('risk_rating', ['low', 'medium', 'high']);

export const valuationTierEnum = pgEnum('valuation_tier', ['A', 'B', 'C', 'D', 'E']);

// Primary spatial property inventory (tenant-scoped via user_id + PostgreSQL RLS)
export const properties = pgTable(
  'properties',
  {
    id: serial('id').primaryKey(),
    uuid: uuid('uuid').notNull().unique(),
    userId: text('user_id').notNull(),
    erfNumber: text('erf_number').notNull(),
    geom: geometry('geom', { type: 'point', mode: 'tuple', srid: 4326 }).notNull(),
    zoning: zoningCodeEnum('zoning').notNull(),
    currentValuationZar: bigint('current_valuation_zar', { mode: 'number' }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_properties_geom_gist').using('gist', table.geom),
    index('idx_properties_user_id').on(table.userId),
    index('idx_properties_erf_number').on(table.erfNumber),
  ]
);

// Spatial property observations linked to properties (tenant-scoped via user_id + RLS)
export const propertyObservations = pgTable(
  'property_observations',
  {
    id: serial('id').primaryKey(),
    userId: text('user_id').notNull(),
    propertyId: integer('property_id')
      .references(() => properties.id, { onDelete: 'cascade' })
      .notNull(),
    observationText: text('observation_text').notNull(),
    riskRating: riskRatingEnum('risk_rating').notNull(),
    geom: geometry('geom', { type: 'point', mode: 'tuple', srid: 4326 }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_property_observations_geom_gist').using('gist', table.geom),
  ]
);

// Statutory environmental hazard polygons (floodlines, coastal setbacks, HWM buffers)
export const planningEnvironmentalHazardZones = pgTable(
  'planning_environmental_hazard_zones',
  {
    id: varchar('id', { length: 64 }).primaryKey(),
    hazardType: varchar('hazard_type', { length: 32 }).notNull(),
    recurrenceInterval: integer('recurrence_interval'),
    watercourseOrReach: varchar('watercourse_or_reach', { length: 255 }).notNull(),
    sourceAuthority: varchar('source_authority', { length: 64 }).notNull(),
    gazetteRef: varchar('gazette_ref', { length: 255 }).notNull(),
    regulatoryNotice: text('regulatory_notice').notNull(),
    effectiveDate: date('effective_date'),
    sourceUrl: varchar('source_url', { length: 512 }),
    retrievedAt: timestamp('retrieved_at', { withTimezone: true }).defaultNow().notNull(),
    geom: geometry('geom', { type: 'polygon', mode: 'tuple', srid: 4326 }).notNull(),
  },
  (table) => [
    index('idx_env_hazards_geom').using('gist', table.geom),
  ]
);

// Municipal flood zone polygons referenced by risk_score() and spatial exclusion queries
export const floodZones = pgTable(
  'flood_zones',
  {
    id: serial('id').primaryKey(),
    zoneName: text('zone_name').notNull(),
    hazardType: varchar('hazard_type', { length: 32 }).notNull().default('flood_1_100'),
    recurrenceInterval: integer('recurrence_interval'),
    sourceAuthority: varchar('source_authority', { length: 64 }).notNull().default('City of Cape Town'),
    geom: geometry('geom', { type: 'multipolygon', mode: 'tuple', srid: 4326 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('idx_flood_zones_geom_gist').using('gist', table.geom),
  ]
);

export const propertiesRelations = relations(properties, ({ many }) => ({
  observations: many(propertyObservations),
}));

export const propertyObservationsRelations = relations(propertyObservations, ({ one }) => ({
  property: one(properties, {
    fields: [propertyObservations.propertyId],
    references: [properties.id],
  }),
}));

