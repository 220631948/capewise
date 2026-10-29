/**
 * ============================================================
 * FILE: src/db/schema.ts
 * PURPOSE:
 *   Drizzle ORM schema for the application's PostgreSQL database.
 *   Declares the users, propertyNotes, fieldObservations,
 *   propertyLeads and energyReadings tables with their columns,
 *   types and foreign-key relations used by db/operations.ts.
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
 *   - energyReadings table (PBI-043 solar/storage telemetry)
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
 *   - PBI-043: energyReadings added; kWh columns are double precision
 *     because meter readings are fractional.
 *
 * AI AGENT NOTES:
 *   - Keep column names aligned with db/operations.ts queries.
 *   - drizzle/meta/0000_snapshot.json is the migration baseline; regenerate
 *     a migration after any column change here.
 * ============================================================
 */
import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp, boolean, doublePrecision } from 'drizzle-orm/pg-core';

// Define the 'users' table
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(), // Firebase Auth UID
  email: text('email').notNull(),
  createdAt: timestamp('created_at').defaultNow(),
});

// Define the 'property_notes' table for capturing research briefs and Keep-like notes
export const propertyNotes = pgTable('property_notes', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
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
  energyReadings: many(energyReadings),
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

// Define the 'energy_readings' table for solar/storage telemetry (PBI-043).
// Additive-only: appends a new table without altering existing tables.
export const energyReadings = pgTable('energy_readings', {
  id: serial('id').primaryKey(),
  propertyId: text('property_id').notNull(), // Erf Number or Parcel ID
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  readingAt: timestamp('reading_at').notNull(), // When the reading was taken
  source: text('source').notNull(), // 'grid', 'solar', 'battery'
  consumptionKwh: doublePrecision('consumption_kwh').notNull(), // Energy consumed in kWh
  productionKwh: doublePrecision('production_kwh'), // Energy produced (solar)
  storedKwh: doublePrecision('stored_kwh'), // Energy stored in battery
  createdAt: timestamp('created_at').defaultNow(),
});

// Define relationships for 'energyReadings'
export const energyReadingsRelations = relations(energyReadings, ({ one }) => ({
  user: one(users, {
    fields: [energyReadings.userId],
    references: [users.id],
  }),
}));
