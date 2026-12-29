/**
 * ============================================================
 * FILE: scripts/sync-spatial-mirror.ts
 * PURPOSE:
 *   CLI / cron entrypoint for the CapeWise scheduled municipal
 *   spatial mirror worker. Paginates production City of Cape Town
 *   Building Plan Approvals, HPOZ polygons, and optional Cadastre
 *   parcels into the durable spatial database.
 *
 * RESPONSIBILITIES:
 *   - Parse CLI flags (`--once`, `--include-cadastre`, `--interval-ms=<n>`)
 *   - Initialize `DurableSpatialMirrorDb`
 *   - Execute `runFullMirrorSync()` or start `startSpatialMirrorScheduler()`
 *   - Exit non-zero in `--once` mode when any required sync fails
 *
 * ARCHITECTURE ROLE:
 *   Standalone worker script invoked by scheduled jobs / cron.
 *
 * KEY ELEMENTS:
 *   - main()
 *
 * DEPENDENCIES:
 *   - ../src/services/mirror/durableSpatialMirrorDb
 *   - ../src/services/mirror/spatialMirrorSyncWorker
 *
 * DATA FLOW:
 *   Input:  CLI flags & env vars (SPATIAL_MIRROR_DB_PATH, COCT_*_FEATURESERVER_URL)
 *   Output: Durable spatial mirror snapshots + JSON audit log lines
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial creation for scheduled municipal spatial mirror.
 * ============================================================
 */

import { DurableSpatialMirrorDb } from '../src/services/mirror/durableSpatialMirrorDb';
import {
  runFullMirrorSync,
  startSpatialMirrorScheduler,
} from '../src/services/mirror/spatialMirrorSyncWorker';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const runOnce = args.includes('--once') || !args.some((a) => a.startsWith('--interval-ms='));
  const includeCadastre = args.includes('--include-cadastre');
  const intervalArg = args.find((a) => a.startsWith('--interval-ms='));
  const intervalMs = intervalArg ? Number(intervalArg.split('=')[1]) : 6 * 60 * 60 * 1000;

  const db = new DurableSpatialMirrorDb();

  if (runOnce) {
    const result = await runFullMirrorSync(db, { includeCadastre });
    const failed =
      !result.buildingPlans.success ||
      !result.hpoz.success ||
      (includeCadastre && result.cadastre && !result.cadastre.success);
    if (failed) {
      process.exitCode = 1;
    }
    return;
  }

  const handle = startSpatialMirrorScheduler(db, {
    intervalMs: Number.isFinite(intervalMs) && intervalMs > 0 ? intervalMs : 6 * 60 * 60 * 1000,
    runImmediately: true,
    includeCadastre,
  });

  process.on('SIGINT', () => {
    handle.stop();
    process.exit(0);
  });
  process.on('SIGTERM', () => {
    handle.stop();
    process.exit(0);
  });
}

void main();
