/**
 * ============================================================
 * FILE: scripts/data/refresh-amenity-catalog.ts
 * PURPOSE:
 *   Scheduled refresh job that builds a local indexed amenity catalog
 *   combining OsmTransportProvider transit classifications and City of
 *   Cape Town municipal social facilities into a versioned JSON snapshot.
 *
 * RESPONSIBILITIES:
 *   - Ingest optional Western Cape OSM amenity/transit JSON extract
 *   - Merge with registered CoCT social facilities and public transit nodes
 *   - Validate all coordinates (EPSG:4326, Null Island rejection)
 *   - Write versioned snapshot JSON atomically for backend startup loading
 *
 * ARCHITECTURE ROLE:
 *   Offline/scheduled data pipeline script invoked quarterly or on cron
 *   to eliminate runtime Overpass API calls and throttling.
 *
 * KEY ELEMENTS:
 *   - buildAmenityCatalogSnapshot
 *   - writeAmenityCatalogSnapshot
 *
 * DEPENDENCIES:
 *   - node:fs, node:path
 *   - src/services/urban/LocalAmenityCatalog.ts
 *
 * DATA FLOW:
 *   Input: optional --osm-input=<path>, --version=<tag>, --output=<path>.
 *   Output: versioned LocalAmenityCatalogSnapshot JSON file.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 * ============================================================
 */

import fs from 'node:fs';
import path from 'node:path';
import {
  LocalAmenityCatalog,
  type LocalAmenityCatalogSnapshot,
  type OsmAmenityElement
} from '../../src/services/urban/LocalAmenityCatalog.ts';

export interface RefreshCatalogArgs {
  osmInputPath?: string;
  outputPath: string;
  version: string;
}

export async function buildAmenityCatalogSnapshot(options: {
  osmElements?: readonly OsmAmenityElement[];
  version?: string;
} = {}): Promise<LocalAmenityCatalogSnapshot> {
  const catalog = new LocalAmenityCatalog();
  return catalog.refresh({
    osmElements: options.osmElements,
    version: options.version ?? process.env.VALHALLA_NETWORK_VERSION ?? 'COCT_AMENITIES_2026_Q4'
  });
}

export function writeAmenityCatalogSnapshot(
  outputPath: string,
  snapshot: LocalAmenityCatalogSnapshot
): void {
  const resolved = path.resolve(outputPath);
  fs.mkdirSync(path.dirname(resolved), { recursive: true });
  const tmpPath = `${resolved}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  fs.renameSync(tmpPath, resolved);
}

function parseCliArgs(argv: string[]): RefreshCatalogArgs {
  let osmInputPath: string | undefined;
  let outputPath = 'artifacts/accessibility/amenity-catalog.json';
  let version = process.env.VALHALLA_NETWORK_VERSION || 'OSM_WESTERN_CAPE_2026_Q4';

  for (const arg of argv) {
    if (arg.startsWith('--osm-input=')) {
      osmInputPath = arg.slice('--osm-input='.length);
    } else if (arg.startsWith('--output=')) {
      outputPath = arg.slice('--output='.length);
    } else if (arg.startsWith('--version=')) {
      version = arg.slice('--version='.length);
    }
  }

  return { osmInputPath, outputPath, version };
}

async function runCli(): Promise<void> {
  const args = parseCliArgs(process.argv.slice(2));
  let osmElements: OsmAmenityElement[] = [];

  if (args.osmInputPath) {
    const raw = JSON.parse(fs.readFileSync(path.resolve(args.osmInputPath), 'utf8')) as
      | OsmAmenityElement[]
      | { elements?: OsmAmenityElement[] };
    osmElements = Array.isArray(raw) ? raw : Array.isArray(raw?.elements) ? raw.elements : [];
  }

  const snapshot = await buildAmenityCatalogSnapshot({
    osmElements,
    version: args.version
  });
  writeAmenityCatalogSnapshot(args.outputPath, snapshot);
  console.log(
    `Refreshed local amenity catalog (${snapshot.version}): ${snapshot.amenities.length} amenities written to ${args.outputPath}`
  );
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli().catch((error) => {
    console.error('Failed to refresh local amenity catalog:', error);
    process.exit(1);
  });
}
