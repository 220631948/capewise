/**
 * ============================================================
 * FILE: scripts/pmtiles-smoke-test.ts
 * PURPOSE:
 *   Smoke test for Azure Blob Storage Range + SAS authentication
 *   against a PMTiles archive. Verifies that MapLibre can read
 *   arbitrary byte ranges from a PMTiles archive via SAS-authenticated
 *   HTTP requests — the core assumption behind PBI-051's direct-to-blob
 *   tile delivery architecture.
 *
 * RESPONSIBILITIES:
 *   - Accept a PMTiles archive SAS URL as a command-line argument
 *   - Fetch the archive header via HTTP Range request
 *   - Fetch a sample tile (z=0, x=0, y=0) via HTTP Range request
 *   - Report success/failure with clear exit codes
 *
 * ARCHITECTURE ROLE:
 *   Pre-implementation validation script for PBI-051. Run before
 *   committing to direct-to-blob tile delivery vs Express API proxy.
 *
 * KEY ELEMENTS:
 *   - PMTiles client from the `pmtiles` npm package
 *   - Command-line argument parsing for the SAS URL
 *
 * DEPENDENCIES:
 *   - pmtiles (^4.5.0)
 *
 * DATA FLOW:
 *   Input:  SAS URL (CLI arg)
 *   Output: Header metadata + tile data presence, exit code
 *
 * CHANGE NOTES:
 *   - 2026-11-04: Created for PBI-051 smoke testing
 *
 * AI AGENT NOTES:
 *   - Run with: npx tsx scripts/pmtiles-smoke-test.ts <sas-url>
 *   - Requires Azure Blob Storage to honor Range headers with SAS auth
 *   - Exit 0 = Range+SAS works; exit 1 = failure (use Express proxy fallback)
 * ============================================================
 */
import { PMTiles } from 'pmtiles';

const sasUrl = process.argv[2];

if (!sasUrl) {
  console.error('Usage: npx tsx scripts/pmtiles-smoke-test.ts <sas-url>');
  console.error('');
  console.error('Example:');
  console.error(
    '  npx tsx scripts/pmtiles-smoke-test.ts "https://capewisefddev.blob.core.windows.net/app-uploads/parcels.pmtiles?sp=r&st=...&sig=..."'
  );
  process.exit(1);
}

async function main(): Promise<void> {
  console.log(`[SMOKE] Testing PMTiles archive at: ${sasUrl}`);
  console.log('');

  // Test 1: Fetch archive header
  console.log('[SMOKE] Test 1: Fetching archive header...');
  let client: PMTiles;
  try {
    client = new PMTiles(sasUrl);
    const header = await client.getHeader();
    console.log(`[SMOKE]   Header fetched successfully:`);
    console.log(`[SMOKE]     tileType: ${header.tileType}`);
    console.log(`[SMOKE]     minZoom: ${header.minZoom}, maxZoom: ${header.maxZoom}`);
    console.log(`[SMOKE]     numTileContents: ${header.numTileContents}`);
    console.log(
      `[SMOKE]     bounds: [${header.minLon}, ${header.minLat}] - [${header.maxLon}, ${header.maxLat}]`
    );
  } catch (err) {
    console.error(
      `[SMOKE]   FAILED to fetch archive header:`,
      err instanceof Error ? err.message : err
    );
    console.error('[SMOKE]   Range + SAS authentication is NOT working.');
    process.exit(1);
  }

  // Test 2: Fetch a sample tile
  console.log('[SMOKE] Test 2: Fetching tile z=0 x=0 y=0...');
  let tileData: ArrayBuffer | null = null;
  try {
    const result = await client.getZxy(0, 0, 0);
    if (!result) {
      console.error(`[SMOKE]   Tile z=0 x=0 y=0 not found in archive (may be empty at this zoom).`);
      console.log(
        '[SMOKE]   Header fetch succeeded — Range + SAS auth works, but archive may be empty at z=0.'
      );
      process.exit(0);
    }
    tileData = result.data;
    console.log(`[SMOKE]   Tile fetched: ${tileData.byteLength} bytes`);
  } catch (err) {
    console.error(`[SMOKE]   FAILED to fetch tile:`, err instanceof Error ? err.message : err);
    console.error('[SMOKE]   Range + SAS authentication is NOT working for tile requests.');
    process.exit(1);
  }

  // Test 3: Validate MVT magic bytes
  if (tileData && tileData.byteLength > 0) {
    const view = new Uint8Array(tileData.slice(0, 4));
    const magic = String.fromCharCode(...view);
    if (magic === 'MVT\x02' || magic === 'MVT\x03') {
      console.log('[SMOKE]   Tile data appears to be valid MVT (vector tile).');
    } else {
      console.log(
        `[SMOKE]   Tile data starts with bytes: ${Array.from(view)
          .map((b) => b.toString(16).padStart(2, '0'))
          .join(' ')}`
      );
      console.log('[SMOKE]   (May not be MVT — check archive tile type.)');
    }
  }

  console.log('');
  console.log('[SMOKE] All tests passed — Range + SAS authentication works with PMTiles archive.');
  process.exit(0);
}

main().catch((err) => {
  console.error('[SMOKE] Unexpected error:', err);
  process.exit(1);
});
