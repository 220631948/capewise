/**
 * ============================================================
 * FILE: src/db/ragSchema.ts
 * PURPOSE:
 *   Isolated Drizzle ORM schema declarations for the PostgreSQL `rag`
 *   schema (`rag.bylaw_clauses` and `rag.workspace_embeddings`).
 *   Mirrors `src/db/migrations/rag_schema.sql` without modifying any
 *   `public` schema tables.
 *
 * RESPONSIBILITIES:
 *   - Declare `ragSchema = pgSchema('rag')`
 *   - Expose `bylawClauses` and `workspaceEmbeddings` table descriptors
 *   - Define custom Drizzle column helpers for `vector(768)` and `geometry(Point, 4326)`
 *
 * ARCHITECTURE ROLE:
 *   Re-exported from `src/db/allSchemas.ts` and consumed by
 *   `src/server/rag/embeddingService.ts` and
 *   `src/server/rag/hybridRetrievalService.ts` when PostgreSQL is active.
 *
 * DEPENDENCIES:
 *   - drizzle-orm/pg-core
 *
 * AI AGENT NOTES:
 *   - Keep column definitions synchronized with `src/db/migrations/rag_schema.sql`.
 *   - Never add PII columns to `workspaceEmbeddings`; all text must be scrubbed
 *     via `scrubObject` before persistence.
 * ============================================================
 */

import { customType, date, jsonb, pgSchema, text, timestamp } from 'drizzle-orm/pg-core';

export const ragSchema = pgSchema('rag');

/**
 * Custom Drizzle column type for pgvector `vector(768)`.
 */
export const pgVector768 = customType<{ data: number[]; driverData: string }>({
  dataType() {
    return 'vector(768)';
  },
  toDriver(value: number[]): string {
    return `[${value.join(',')}]`;
  },
  fromDriver(value: string): number[] {
    if (Array.isArray(value)) return value.map(Number);
    const trimmed = String(value).replace(/^\[|\]$/g, '').trim();
    if (!trimmed) return [];
    return trimmed.split(',').map((n) => Number(n.trim()));
  },
});

/**
 * Custom Drizzle column type for PostGIS `geometry(Point, 4326)`.
 */
export const postgisPoint4326 = customType<{ data: string; driverData: string }>({
  dataType() {
    return 'geometry(Point, 4326)';
  },
});

export const bylawClauses = ragSchema.table('bylaw_clauses', {
  id: text('id').primaryKey(),
  statute: text('statute').notNull(),
  clauseRef: text('clause_ref').notNull(),
  title: text('title').notNull(),
  body: text('body').notNull(),
  zoningCodes: text('zoning_codes').array().notNull().default([]),
  sourceUrl: text('source_url'),
  effectiveDate: date('effective_date'),
  embedding: pgVector768('embedding'),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export const workspaceEmbeddings = ragSchema.table('workspace_embeddings', {
  id: text('id').primaryKey(),
  tenantId: text('tenant_id').notNull(),
  ownerUid: text('owner_uid').notNull(),
  sourceType: text('source_type').notNull(),
  sourceId: text('source_id').notNull(),
  propertyId: text('property_id'),
  title: text('title').notNull(),
  content: text('content').notNull(),
  geom: postgisPoint4326('geom'),
  embedding: pgVector768('embedding'),
  metadata: jsonb('metadata').notNull().default({}),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});

export type BylawClauseRow = typeof bylawClauses.$inferSelect;
export type NewBylawClauseRow = typeof bylawClauses.$inferInsert;
export type WorkspaceEmbeddingRow = typeof workspaceEmbeddings.$inferSelect;
