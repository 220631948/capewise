/**
 * ============================================================
 * FILE: src/db/allSchemas.ts
 * PURPOSE:
 *   Combined Drizzle schema entry point for drizzle-kit migrations.
 *   Re-exports the application schema (schema.ts) and the isolated
 *   energy schema (energySchema.ts) so drizzle-kit generates migrations
 *   covering both domains in a single migration stream.
 *
 * ARCHITECTURE ROLE:
 *   Migration entry point only. Runtime imports should use schema.ts
 *   and energySchema.ts directly per their domain boundaries.
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 P0-C so energy tables participate in
 *     drizzle-kit migration generation alongside existing tables.
 */

export * from './schema';
export * from './energySchema';
export * from './spatialMirrorSchema';
export * from './ragSchema';
export * from './sectionalTitleSchema';
