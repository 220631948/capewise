/**
 * ============================================================
 * FILE: src/db/schema_sectional_title.ts
 * PURPOSE:
 *   Drizzle ORM schema definition for the `sectional_title` schema.
 *   Provides type-safe models for schemes, sections, and EUAs.
 *
 * RESPONSIBILITIES:
 *   - Declare sectionalTitleSchema pgSchema('sectional_title')
 *   - Define schemes, sections, exclusiveUseAreas tables
 *   - Define relations across schemes, sections, and EUAs
 *
 * ARCHITECTURE ROLE:
 *   Drizzle ORM model definition conforming to QDR-081 isolated
 *   persistence precedent.
 *
 * KEY ELEMENTS:
 *   - sectionalTitleSchema
 *   - schemes
 *   - sections
 *   - exclusiveUseAreas
 *   - schemesRelations, sectionsRelations, exclusiveUseAreasRelations
 *
 * DEPENDENCIES:
 *   - drizzle-orm, drizzle-orm/pg-core
 *
 * DATA FLOW:
 *   Type declarations consumed by Drizzle ORM operations.
 *
 * CHANGE NOTES:
 *   - 2026-11-01: Initial creation for PBI-015 (FEAT-PROP-001)
 * ============================================================
 */

import { relations } from 'drizzle-orm';
import {
  pgSchema,
  uuid,
  text,
  integer,
  numeric,
  date,
  timestamp,
  jsonb,
} from 'drizzle-orm/pg-core';

// 1. Declare isolated schema
export const sectionalTitleSchema = pgSchema('sectional_title');

// 2. Schemes Table
export const schemes = sectionalTitleSchema.table('schemes', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeNumber: text('scheme_number').notNull().unique(),
  name: text('name').notNull(),
  parentErfId: text('parent_erf_id').notNull(),
  totalSections: integer('total_sections').notNull(),
  totalFloorAreaSqm: numeric('total_floor_area_sqm', { precision: 12, scale: 2 }).notNull(),
  registrationDate: date('registration_date').notNull(),
  status: text('status', { enum: ['DRAFT', 'REGISTERED', 'AMENDED', 'CANCELLED'] })
    .default('REGISTERED')
    .notNull(),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 3. Sections Table
export const sections = sectionalTitleSchema.table('sections', {
  id: uuid('id').defaultRandom().primaryKey(),
  schemeId: uuid('scheme_id')
    .notNull()
    .references(() => schemes.id, { onDelete: 'cascade' }),
  sectionNumber: integer('section_number').notNull(),
  doorNumber: text('door_number'),
  floorAreaM2: numeric('floor_area_m2', { precision: 10, scale: 2 }).notNull(),
  participationQuota: numeric('participation_quota', { precision: 6, scale: 4 }).notNull(),
  floorLevel: text('floor_level'),
  useType: text('use_type', {
    enum: ['residential', 'commercial', 'retail', 'industrial', 'mixed'],
  })
    .default('residential')
    .notNull(),
  valuationZar: numeric('valuation_zar', { precision: 14, scale: 2 }),
  tenantId: text('tenant_id').notNull().default('system'),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 4. Exclusive Use Areas Table
export const exclusiveUseAreas = sectionalTitleSchema.table('exclusive_use_areas', {
  id: uuid('id').defaultRandom().primaryKey(),
  sectionId: uuid('section_id')
    .notNull()
    .references(() => sections.id, { onDelete: 'cascade' }),
  euaType: text('eua_type', {
    enum: ['parking', 'storeroom', 'garden', 'balcony', 'terrace', 'yard'],
  }).notNull(),
  euaIdentifier: text('eua_identifier').notNull(),
  floorAreaM2: numeric('floor_area_m2', { precision: 8, scale: 2 }),
  metadata: jsonb('metadata').default({}).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

// 5. Relations
export const schemesRelations = relations(schemes, ({ many }) => ({
  sections: many(sections),
}));

export const sectionsRelations = relations(sections, ({ one, many }) => ({
  scheme: one(schemes, {
    fields: [sections.schemeId],
    references: [schemes.id],
  }),
  exclusiveUseAreas: many(exclusiveUseAreas),
}));

export const exclusiveUseAreasRelations = relations(exclusiveUseAreas, ({ one }) => ({
  section: one(sections, {
    fields: [exclusiveUseAreas.sectionId],
    references: [sections.id],
  }),
}));
