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
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  boolean,
  doublePrecision,
  jsonb,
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
// City of Cape Town Electoral Wards (116 Wards — StatsSA Census 2022)
// ============================================================

export const capeTownWards = pgTable('cape_town_wards', {
  wardCode: text('ward_code').primaryKey(), // e.g. '19100001'..'19100116'
  wardNumber: integer('ward_number').notNull().unique(), // 1..116
  wardName: text('ward_name').notNull(),
  subcouncil: text('subcouncil').notNull(),
  population: integer('population').notNull(),
  populationDensityPerKm2: doublePrecision('population_density_per_km2').notNull(),
  averageHouseholdSize: doublePrecision('average_household_size').notNull(),
  medianAge: doublePrecision('median_age').notNull(),
  employmentRate: doublePrecision('employment_rate').notNull(),
  censusYear: integer('census_year').notNull().default(2022),
  attribution: text('attribution').notNull().default('StatsSA Census 2022'),
  geometryGeoJson: jsonb('geometry_geojson').notNull(), // EPSG:4326 Polygon / MultiPolygon
  bbox: jsonb('bbox').notNull(), // [minLng, minLat, maxLng, maxLat]
  centroidLng: doublePrecision('centroid_lng').notNull(),
  centroidLat: doublePrecision('centroid_lat').notNull(),
  areaKm2: doublePrecision('area_km2').notNull(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

