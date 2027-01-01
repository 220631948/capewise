/**
 * ============================================================
 * FILE: scripts/seed-lexical-rag.ts
 * PURPOSE:
 *   Idempotent PostgreSQL migration and seed runner for CapeWise's
 *   zero-extension lexical RAG subsystem. Applies
 *   `src/db/migrations/lexical_rag_schema.sql` and upserts the
 *   canonical 18-clause `BYLAW_CLAUSES_CORPUS` into `rag.bylaw_clauses`.
 *
 * RESPONSIBILITIES:
 *   - Read and execute `src/db/migrations/lexical_rag_schema.sql`
 *     (zero new extensions, zero superuser privileges, idempotent)
 *   - Run `seedBylawClausesToSql()` to idempotently upsert all 18
 *     DMS 2015, MPBL 2015, and SPLUMA 2013 statutory clauses
 *   - Expose `applyLexicalRagMigration()` and
 *     `runLexicalRagMigrationAndSeed()` for programmatic and test use
 *
 * ARCHITECTURE ROLE:
 *   Operator CLI script invoked via `npm run seed:rag`.
 *
 * KEY ELEMENTS:
 *   - applyLexicalRagMigration()
 *   - runLexicalRagMigrationAndSeed()
 *
 * DEPENDENCIES:
 *   - node:fs, node:path, node:url
 *   - drizzle-orm (`sql`)
 *   - ../src/db/index.ts (`db`)
 *   - ../src/db/operations.ts (`isSqlActive`)
 *   - ../src/server/rag/lexicalRagService.ts (`seedBylawClausesToSql`)
 *
 * DATA FLOW:
 *   Input:  env (`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`)
 *   Output: Applied `rag` schema + GIN indexes + 18 upserted rows in `rag.bylaw_clauses`
 *
 * CHANGE NOTES:
 *   - 2026-12-30: Created idempotent lexical RAG migration & seed runner.
 *
 * AI AGENT NOTES:
 *   - Never introduce `POSTGRES_URL`; honour `SQL_HOST`/`SQL_DB_NAME`/`SQL_USER`/`SQL_PASSWORD`.
 *   - Never execute `CREATE EXTENSION`; `lexical_rag_schema.sql` is zero-extension and non-superuser safe.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql, type SQL } from 'drizzle-orm';
import { db as sqlDb } from '../src/db/index.ts';
import { isSqlActive } from '../src/db/operations.ts';
import { seedBylawClausesToSql } from '../src/server/rag/lexicalRagService.ts';
import { BYLAW_CLAUSES_CORPUS, type BylawClauseRecord } from '../src/data/bylawClausesCorpus.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const LEXICAL_RAG_MIGRATION_PATH = path.resolve(
  __dirname,
  '../src/db/migrations/lexical_rag_schema.sql'
);

export interface LexicalRagSeedDeps {
  checkSqlActive?: () => Promise<boolean>;
  executeSql?: (query: SQL) => Promise<unknown>;
  migrationPath?: string;
  corpus?: readonly BylawClauseRecord[];
}

export interface LexicalRagSeedResult {
  migrated: boolean;
  seeded: number;
  skipped: boolean;
}

/**
 * Reads and executes `src/db/migrations/lexical_rag_schema.sql` idempotently.
 */
export async function applyLexicalRagMigration(
  deps: Pick<LexicalRagSeedDeps, 'executeSql' | 'migrationPath'> = {}
): Promise<string> {
  const targetPath = deps.migrationPath ?? LEXICAL_RAG_MIGRATION_PATH;
  const migrationSql = fs.readFileSync(targetPath, 'utf8');
  const execute = deps.executeSql ?? ((q: SQL) => sqlDb.execute(q));
  await execute(sql.raw(migrationSql));
  return migrationSql;
}

/**
 * Idempotently applies the lexical RAG PostgreSQL schema migration and seeds
 * all statutory clauses in `BYLAW_CLAUSES_CORPUS` into `rag.bylaw_clauses`.
 */
export async function runLexicalRagMigrationAndSeed(
  deps: LexicalRagSeedDeps = {}
): Promise<LexicalRagSeedResult> {
  const checkActive = deps.checkSqlActive ?? isSqlActive;
  if (!(await checkActive())) {
    return { migrated: false, seeded: 0, skipped: true };
  }

  await applyLexicalRagMigration({
    executeSql: deps.executeSql,
    migrationPath: deps.migrationPath,
  });

  const seedResult = await seedBylawClausesToSql(deps.corpus ?? BYLAW_CLAUSES_CORPUS, {
    checkSqlActive: checkActive,
    executeSql: deps.executeSql,
  });

  return {
    migrated: true,
    seeded: seedResult.seeded,
    skipped: seedResult.skipped,
  };
}

async function main() {
  const allowSkip = process.argv.includes('--allow-skip');
  console.log('[RAG-SEED] Applying lexical_rag_schema.sql and seeding rag.bylaw_clauses...');

  const result = await runLexicalRagMigrationAndSeed();
  if (result.skipped) {
    const message =
      '[RAG-SEED] SQL_HOST is not configured. Set SQL_HOST, SQL_USER, SQL_PASSWORD, and SQL_DB_NAME before running `npm run seed:rag`.';
    if (allowSkip) {
      console.warn(message);
      process.exit(0);
    }
    console.error(message);
    process.exit(1);
  }

  console.log(
    `[RAG-SEED] Migration applied and ${result.seeded} statutory clauses upserted into rag.bylaw_clauses.`
  );
  process.exit(0);
}

const isDirectExecution =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[RAG-SEED] Migration/seed failed:', err instanceof Error ? err.message : err);
    process.exit(1);
  });
}
