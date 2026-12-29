/**
 * ============================================================
 * FILE: scripts/seed-rag-bylaws.ts
 * PURPOSE:
 *   Repeatable CLI script to seed and embed Cape Town statutory clauses
 *   (DMS 2015, MPBL 2015, SPLUMA 2013, NHRA 1999) into `rag.bylaw_clauses`.
 *
 * USAGE:
 *   npx tsx scripts/seed-rag-bylaws.ts
 * ============================================================
 */

import { seedBylawClauses } from '../src/server/rag/embeddingService.ts';
import { STATUTORY_BYLAW_CORPUS } from '../src/server/rag/statutoryCorpus.ts';

async function main() {
  console.log(`[RAG-SEED] Seeding ${STATUTORY_BYLAW_CORPUS.length} statutory clauses...`);
  const summary = await seedBylawClauses();
  console.log('[RAG-SEED] Completed:', summary);
}

main().catch((err) => {
  console.error('[RAG-SEED] Failed:', err);
  process.exitCode = 1;
});
