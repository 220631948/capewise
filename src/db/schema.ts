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
