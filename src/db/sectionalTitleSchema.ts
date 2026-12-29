/**
 * ============================================================
 * FILE: src/db/sectionalTitleSchema.ts
 * PURPOSE:
 *   Isolated Drizzle ORM schema for the PostgreSQL `sectional_title`
 *   schema (schemes, sections, exclusive_use_areas) matching
 *   src/db/migrations/sectional_title_schema.sql.
 *
 * RESPONSIBILITIES:
 *   - Define sectional_title.schemes, sectional_title.sections, and
 *     sectional_title.exclusive_use_areas via Drizzle pgSchema
 *   - Enforce tenant_id column presence on schemes and sections
 *   - Support per-EUA statutory_origin persistence
 *
 * ARCHITECTURE ROLE:
 *   Database schema module consumed by src/db/sectionalTitleOperations.ts
 *   and re-exported by src/db/allSchemas.ts for Drizzle client registration.
 *
 * KEY ELEMENTS:
 *   - sectionalTitlePgSchema
 *   - sectionalSchemesTable
 *   - sectionalSectionsTable
 *   - sectionalExclusiveUseAreasTable
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * DATA FLOW:
 *   Input:  None (schema declarations)
 *   Output: Typed Drizzle table definitions for sectional_title schema
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation backing SectionalTitleStore with PostgreSQL.
 * ============================================================
 */

import {
  pgSchema,
  uuid,
  text,
  integer,
  numeric,
  date,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

export const sectionalTitlePgSchema = pgSchema('sectional_title');

export const sectionalSchemesTable = sectionalTitlePgSchema.table('schemes', {
  id: uuid('id').primaryKey().defaultRandom(),
  schemeNumber: text('scheme_number').notNull().unique(),
  name: text('name').notNull(),
  parentErfId: text('parent_erf_id').notNull(),
  totalSections: integer('total_sections').notNull(),
  totalFloorAreaSqm: numeric('total_floor_area_sqm', { precision: 12, scale: 2 }).notNull(),
  registrationDate: date('registration_date').notNull(),
  status: text('status').notNull().default('REGISTERED'),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sectionalSectionsTable = sectionalTitlePgSchema.table('sections', {
  id: uuid('id').primaryKey().defaultRandom(),
  schemeId: uuid('scheme_id')
    .notNull()
    .references(() => sectionalSchemesTable.id, { onDelete: 'cascade' }),
  sectionNumber: integer('section_number').notNull(),
  doorNumber: text('door_number'),
  floorAreaM2: numeric('floor_area_m2', { precision: 10, scale: 2 }).notNull(),
  participationQuota: numeric('participation_quota', { precision: 6, scale: 4 }).notNull(),
  floorLevel: text('floor_level'),
  useType: text('use_type').notNull().default('residential'),
  valuationZar: numeric('valuation_zar', { precision: 14, scale: 2 }),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sectionalExclusiveUseAreasTable = sectionalTitlePgSchema.table('exclusive_use_areas', {
  id: uuid('id').primaryKey().defaultRandom(),
  sectionId: uuid('section_id')
    .notNull()
    .references(() => sectionalSectionsTable.id, { onDelete: 'cascade' }),
  euaType: text('eua_type').notNull(),
  euaIdentifier: text('eua_identifier').notNull(),
  floorAreaM2: numeric('floor_area_m2', { precision: 8, scale: 2 }),
  statutoryOrigin: text('statutory_origin').notNull().default('NOTARIAL_DEED_OF_CESSION'),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
