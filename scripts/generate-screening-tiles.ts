/**
 * ============================================================
 * FILE: scripts/generate-screening-tiles.ts
 * PURPOSE:
 *   Nightly batch CLI script for pre-computed solar screening tiles
 *   (PMTiles/vector tiles). Runs at 02:00 UTC via cron or GitHub Actions.
 *   Generates suburb-level opportunity scores using cached PVGIS TMY
 *   + estimated roof area + active tariff rate. Zero live PVGIS calls
 *   for anonymous users (quota-safe per D-36 / cost-1).
 *
 * RESPONSIBILITIES:
 *   - Invoke screeningTileService.generateScreeningTiles()
 *   - Log results: suburb count, tile count, duration, PVGIS cache hit rate
 *   - Exit non-zero on failure (cron/GitHub Actions will alert)
 *
 * ARCHITECTURE ROLE:
 *   Nightly batch job consumed by cron or GitHub Actions workflow.
 *   Storage: populates in-memory screening snapshot (no PMTiles file written yet).
 *
 * DEPENDENCIES:
 *   - ./../src/services/solar/screeningTileService (generateScreeningTiles)
 *   - dotenv for local dev env loading
 *
 * CHANGE NOTES:
 *   - Created for FEAT-SOL-001 S2 (pre-computed screening tiles).
 *   - OQ1 pending: PMTiles vs vector tiles format decision — currently runs in
 *     in-memory storage mode with outputPath: null until archive writing is added.
 * ============================================================
 */

import { generateScreeningTiles } from '../src/services/solar/screeningTileService';

async function main(): Promise<void> {
  console.log('[generate-screening-tiles] Starting nightly batch job...');

  try {
    const result = await generateScreeningTiles();

    console.log('[generate-screening-tiles] Batch completed successfully:');
    console.log(`  Suburbs: ${result.suburbCount}`);
    console.log(`  Tiles: ${result.tileCount}`);
    console.log(`  Duration: ${result.generationDurationMs}ms`);
    console.log(`  PVGIS cache hit rate: ${result.pvgisCacheHitRate.toFixed(1)}%`);
    console.log(`  Storage mode: ${result.storageMode}`);
    if (result.outputPath) {
      console.log(`  Output path: ${result.outputPath}`);
    }

    process.exit(0);
  } catch (err) {
    console.error('[generate-screening-tiles] Batch failed:', err);
    process.exit(1);
  }
}

void main();
