/**
 * ============================================================
 * FILE: src/db/sectionalTitleSchema.ts
 * PURPOSE:
 *   Isolated Drizzle ORM schema for the PostgreSQL `sectional_title`
 *   schema (schemes, sections, exclusive_use_areas). Mirrors
 *   `src/db/migrations/sectional_title_schema.sql` strictly additively
 *   without touching `public` tables.
 *
 * RESPONSIBILITIES:
 *   - Define `sectionalTitlePgSchema` (`pgSchema('sectional_title')`)
 *   - Map `sectional_title.schemes`, `sectional_title.sections`, and
 *     `sectional_title.exclusive_use_areas` with full column fidelity
 *   - Include `sta_s32_4_altered_quota`, `municipal_roll_year`,
 *     `valuation_source`, and `statutory_origin`
 *
 * ARCHITECTURE ROLE:
 *   Consumed by `src/db/sectionalTitleRepository.ts` and re-exported by
 *   `src/db/allSchemas.ts` so `src/db/index.ts` binds the schema to Drizzle.
 *
 * KEY ELEMENTS:
 *   - sectionalTitlePgSchema
 *   - sectionalTitleSchemes
 *   - sectionalTitleSections
 *   - sectionalTitleExclusiveUseAreas
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * DATA FLOW:
 *   Input: Drizzle typed inserts / queries
 *   Output: PostgreSQL `sectional_title.*` rows
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Created to back SectionalTitleService and
 *     SectionalTitleIngestService directly in PostgreSQL.
 * ============================================================
 */

import {
  pgSchema,
  uuid,
  text,
  integer,
  numeric,
  date,
  boolean,
  jsonb,
  timestamp,
} from 'drizzle-orm/pg-core';

export const sectionalTitlePgSchema = pgSchema('sectional_title');

export const sectionalTitleSchemes = sectionalTitlePgSchema.table('schemes', {
  id: uuid('id').primaryKey().defaultRandom(),
  schemeNumber: text('scheme_number').notNull().unique(),
  name: text('name').notNull(),
  parentErfId: text('parent_erf_id').notNull(),
  totalSections: integer('total_sections').notNull(),
  totalFloorAreaSqm: numeric('total_floor_area_sqm', { precision: 12, scale: 2 }).notNull(),
  registrationDate: date('registration_date').notNull(),
  status: text('status').notNull().default('REGISTERED'),
  staS32_4AlteredQuota: boolean('sta_s32_4_altered_quota').notNull().default(false),
  idempotencyKey: text('idempotency_key'),
  provenance: text('provenance').notNull().default('DEEDS_OFFICE_OFFICIAL'),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sectionalTitleSections = sectionalTitlePgSchema.table('sections', {
  id: uuid('id').primaryKey().defaultRandom(),
  schemeId: uuid('scheme_id')
    .notNull()
    .references(() => sectionalTitleSchemes.id, { onDelete: 'cascade' }),
  sectionNumber: integer('section_number').notNull(),
  doorNumber: text('door_number'),
  floorAreaM2: numeric('floor_area_m2', { precision: 10, scale: 2 }).notNull(),
  participationQuota: numeric('participation_quota', { precision: 6, scale: 4 }).notNull(),
  floorLevel: text('floor_level'),
  useType: text('use_type').notNull().default('residential'),
  valuationZar: numeric('valuation_zar', { precision: 14, scale: 2 }),
  municipalRollYear: integer('municipal_roll_year'),
  valuationSource: text('valuation_source'),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sectionalTitleExclusiveUseAreas = sectionalTitlePgSchema.table('exclusive_use_areas', {
  id: uuid('id').primaryKey().defaultRandom(),
  sectionId: uuid('section_id')
    .notNull()
    .references(() => sectionalTitleSections.id, { onDelete: 'cascade' }),
  euaType: text('eua_type').notNull(),
  euaIdentifier: text('eua_identifier').notNull(),
  floorAreaM2: numeric('floor_area_m2', { precision: 8, scale: 2 }),
  statutoryOrigin: text('statutory_origin').notNull().default('BODY_CORPORATE_RULE_UNRECORDED'),
  metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
