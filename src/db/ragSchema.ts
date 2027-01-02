/**
 * ============================================================
 * FILE: src/db/ragSchema.ts
 * PURPOSE:
 *   Drizzle ORM schema definition for the isolated `rag` PostgreSQL
 *   schema (`rag.bylaw_clauses`) used by zero-extension lexical RAG
 *   retrieval of City of Cape Town DMS 2015, MPBL 2015, and SPLUMA
 *   2013 statutory clauses.
 *
 * RESPONSIBILITIES:
 *   - Declare `ragSchema` via `pgSchema('rag')`
 *   - Declare `bylawClauses` table matching `lexical_rag_schema.sql`
 *
 * ARCHITECTURE ROLE:
 *   Re-exported from `src/db/allSchemas.ts` for Drizzle client typing
 *   and consumed by `src/server/rag/lexicalRagService.ts`.
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * CHANGE NOTES:
 *   - Created for zero-extension PostgreSQL lexical RAG for bylaws and notes.
 * ============================================================
 */
import { sql } from 'drizzle-orm';
import { date, pgSchema, serial, text, timestamp } from 'drizzle-orm/pg-core';

export const ragSchema = pgSchema('rag');

export const bylawClauses = ragSchema.table('bylaw_clauses', {
  id: serial('id').primaryKey(),
  clauseCode: text('clause_key').notNull().unique(),
  instrument: text('instrument').notNull(), // 'DMS 2015' | 'MPBL 2015' | 'SPLUMA 2013'
  sectionNumber: text('section_number').notNull(),
  title: text('title').notNull(),
  zoningTags: text('zoning_tags')
    .array()
    .notNull()
    .default(sql`ARRAY[]::text[]`),
  keywords: text('keywords')
    .array()
    .notNull()
    .default(sql`ARRAY[]::text[]`),
  excerpt: text('excerpt').notNull(),
  sourceUrl: text('source_url').notNull(),
  effectiveDate: date('effective_date').notNull(),
  amendmentSource: text('amendment_source').notNull().default(''),
  verificationStatus: text('verification_status').notNull().default('unverified'),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type BylawClauseRow = typeof bylawClauses.$inferSelect;
export type NewBylawClauseRow = typeof bylawClauses.$inferInsert;
