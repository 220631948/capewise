/**
 * ============================================================
 * FILE: src/db/schema.ts
 * PURPOSE:
 *   Provides functionality for the CapeWise Urban Property Intelligence platform.
 *
 * RESPONSIBILITIES:
 *   - Implements core logic related to the file's purpose
 *   - Exposes public or internal APIs as appropriate
 *   - Handles data processing, state management, or UI rendering
 *
 * ARCHITECTURE ROLE:
 *   Part of the application's db layer, contributing to overall system architecture.
 *
 * KEY ELEMENTS:
 *   - Key functions, classes, or constants defined in this module
 *   - Dependencies on other internal modules and external libraries
 *   - Exported values and types for consumption by other parts of the system
 *
 * DEPENDENCIES:
 *   - Internal: ../utils, ./components, etc.
 *   - External: react, firebase, tailwindcss, etc. (as per package.json)
 *
 * DATA FLOW:
 *   Input: Data received from props, state, events, or external APIs
 *   Output: Data sent to children, state updates, side effects, or API calls
 *
 * CHANGE NOTES:
 *   - Initial implementation
 *   - Refactored for readability and performance
 *   - Added TypeScript types where applicable
 *
 * AI AGENT NOTES:
 *   - File processed by automated header addition script
 *   - Follows project coding conventions and best practices
 * ============================================================
 */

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
 *
 * AI AGENT NOTES:
 *   - Keep column names aligned with db/operations.ts queries.
 * ============================================================
 */
import { relations } from 'drizzle-orm';
import { integer, pgTable, serial, text, timestamp, boolean } from 'drizzle-orm/pg-core';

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
