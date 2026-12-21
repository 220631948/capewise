/**
 * ============================================================
 * FILE: scripts/solar-bake.ts
 * PURPOSE:
 *   Phase 3 pilot bake tool for Google Solar dataLayers coverage. Defines a
 *   documentative pilot extent (Cape Town CBD + Bellville + Claremont),
 *   optionally describes Google Solar dataLayers availability for each site,
 *   and emits a SolarCoverageBoundary manifest to disk. It never invents
 *   solar values; the PMTiles conversion and Azure Blob upload are documented
 *   next steps, not performed here.
 *
 * RESPONSIBILITIES:
 *   - Declare PILOT extent polygons (EPSG:4326 [lon,lat], approximate).
 *   - Gate on GOOGLE_SOLAR_API_KEY / GOOGLE_MAPS_API_KEY (else bail honestly).
 *   - Describe Google Solar dataLayers availability per site over HTTPS.
 *   - Write SolarCoverageBoundary manifest to scripts/output/.
 *   - Probe for GDAL/rasterio/pmtiles binaries (documentation-only, skip-safe).
 *
 * ARCHITECTURE ROLE:
 *   Developer-facing CLI run via `npx tsx scripts/solar-bake.ts`. Produces the
 *   coverage-boundary manifest consumed by the solar tab / dossier assembler,
 *   and documents the tile-baking handoff (GDAL -> PMTiles -> Azure Blob).
 *
 * KEY ELEMENTS:
 *   - PilotSite, PILOT_SITES, computeEnvelope
 *   - describeDataLayers (Google Solar dataLayers:get)
 *   - probeRasterTooling (gdal_translate / rio / pmtiles)
 *   - main()
 *
 * DEPENDENCIES:
 *   - node:child_process (spawnSync, tooling probe)
 *   - node:fs/promises (mkdir, writeFile)
 *   - ../src/types/environmental (SolarCoverageBoundary, type only)
 *   - Env: GOOGLE_SOLAR_API_KEY or GOOGLE_MAPS_API_KEY
 *   - global fetch (Node 18+)
 *
 * DATA FLOW:
 *   Input:
 *     Google API key from env; pilot site polygons (documentative coords).
 *   Output:
 *     scripts/output/solar-coverage-boundary.json (SolarCoverageBoundary).
 *
 * CHANGE NOTES:
 *   - Pilot polygons are approximate, NOT surveyed cadastral extents.
 *   - validUntil = bakedAt + 25 days (Google ToS ~30-day cache-retention).
 *   - PMTiles conversion and Azure Blob upload are TODO documentation only.
 *
 * AI AGENT NOTES:
 *   - Never print the API key. Never fabricate solar imagery dates or URLs.
 *   - EPSG:4326 [lon,lat]; reject Null Island before any request.
 *   - Keep default tile scheme 'PMTiles', sourceProvider 'google-solar-dataLayers'.
 * ============================================================
 */
import { spawnSync } from 'node:child_process';
import { existsSync, unlinkSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { mkdir, writeFile } from 'node:fs/promises';
import type { SolarCoverageBoundary } from '../src/types/environmental';

interface PilotSite {
  name: string;
  center: [number, number];
  polygon: GeoJSON.Polygon;
}

/**
 * Documentative pilot extents. Coordinates are approximate WGS84 [lon,lat]
 * placements for the named suburbs; they are not surveyed cadastral bounds.
 */
const PILOT_SITES: PilotSite[] = [
  {
    name: 'Cape Town CBD',
    center: [18.4241, -33.9249],
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [18.4041, -33.9449],
          [18.4441, -33.9449],
          [18.4441, -33.9049],
          [18.4041, -33.9049],
          [18.4041, -33.9449],
        ],
      ],
    },
  },
  {
    name: 'Bellville',
    center: [18.6333, -33.9],
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [18.6133, -33.92],
          [18.6533, -33.92],
          [18.6533, -33.88],
          [18.6133, -33.88],
          [18.6133, -33.92],
        ],
      ],
    },
  },
  {
    name: 'Claremont',
    center: [18.465, -33.98],
    polygon: {
      type: 'Polygon',
      coordinates: [
        [
          [18.445, -34.0],
          [18.485, -34.0],
          [18.485, -33.96],
          [18.445, -33.96],
          [18.445, -34.0],
        ],
      ],
    },
  },
];

function computeEnvelope(sites: PilotSite[]): GeoJSON.Polygon {
  let minLon = Infinity;
  let maxLon = -Infinity;
  let minLat = Infinity;
  let maxLat = -Infinity;
  for (const site of sites) {
    for (const ring of site.polygon.coordinates) {
      for (const [lon, lat] of ring) {
        if (lon < minLon) minLon = lon;
        if (lon > maxLon) maxLon = lon;
        if (lat < minLat) minLat = lat;
        if (lat > maxLat) maxLat = lat;
      }
    }
  }
  return {
    type: 'Polygon',
    coordinates: [
      [
        [minLon, minLat],
        [maxLon, minLat],
        [maxLon, maxLat],
        [minLon, maxLat],
        [minLon, minLat],
      ],
    ],
  };
}

/**
 * Describes Google Solar dataLayers availability for a single site center.
 * Reports only what the provider actually returned (imagery date + which
 * raster URLs are present). Never synthesizes availability when absent.
 */
async function describeDataLayers(
  name: string,
  center: [number, number],
  apiKey: string
): Promise<void> {
  const [lon, lat] = center;
  const url =
    'https://solar.googleapis.com/v1/dataLayers:get' +
    `?location.latitude=${lat}&location.longitude=${lon}` +
    `&radiusMeters=100&requiredQuality=HIGH&key=${apiKey}`;
  try {
    const res = await fetch(url);
    const body: unknown = await res.json().catch(() => null);
    if (!res.ok) {
      const msg =
        body && typeof body === 'object' && 'error' in body
          ? String((body as { error: unknown }).error)
          : `HTTP ${res.status}`;
      console.log(`[solar-bake] ${name}: unavailable (${msg})`);
      return;
    }
    const layers = (body ?? {}) as Record<string, unknown>;
    const present = [
      'dsmUrl',
      'rgbUrl',
      'maskUrl',
      'annualFluxUrl',
      'monthlyFluxUrl',
      'hourlyShadeUrls',
    ].filter((k) => layers[k] !== undefined && layers[k] !== null);
    const imageryDate =
      typeof layers.imageryDate === 'string' ? layers.imageryDate : 'not provided';
    console.log(
      `[solar-bake] ${name}: available — imageryDate=${imageryDate}, ` +
        `layerViews=[${present.join(', ') || 'none'}]`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.log(`[solar-bake] ${name}: unavailable (${message})`);
  }
}

export interface ToolingProbe {
  gdalTranslate: boolean;
  rio: boolean;
  pmtiles: boolean;
  gdalRasterConvert: boolean;
}

export function probeRasterTooling(): ToolingProbe {
  const has = (bin: string, args: string[] = ['--version']): boolean => {
    const r = spawnSync(bin, args, { stdio: 'ignore' });
    return r.error === undefined && r.status === 0;
  };

  const gdalTranslate = has('gdal_translate');
  const rio = has('rio');
  const pmtiles = has('pmtiles');
  const gdalRasterConvert = has('gdal', ['raster', 'convert', '--help']);

  return { gdalTranslate, rio, pmtiles, gdalRasterConvert };
}

export interface ConvertOptions {
  tooling?: ToolingProbe;
  tempMbTilesPath?: string;
  keepIntermediateMbTiles?: boolean;
}

/**
 * Converts a GeoTIFF raster file to PMTiles using available system binaries.
 * Supported strategies (in preference order):
 * 1. gdal_translate -of MBTILES in.tif out.mbtiles followed by pmtiles convert out.mbtiles out.pmtiles
 * 2. rio pmtiles in.tif -o out.pmtiles
 * 3. gdal raster convert in.tif out.pmtiles
 *
 * Cleans up intermediate .mbtiles artifacts after conversion unless keepIntermediateMbTiles is true.
 * Returns true if conversion succeeded, false if conversion tooling is absent or execution failed.
 */
export function convertGeoTiffToPmTiles(
  inputTifPath: string,
  outputPmTilesPath: string,
  options: ConvertOptions = {}
): boolean {
  const tooling = options.tooling ?? probeRasterTooling();

  // Strategy 1: gdal_translate + pmtiles CLI
  if (tooling.gdalTranslate && tooling.pmtiles) {
    const tempMbTiles =
      options.tempMbTilesPath || outputPmTilesPath.replace(/\.pmtiles$/i, '.mbtiles');
    try {
      console.log(
        `[solar-bake] converting ${inputTifPath} -> ${tempMbTiles} via gdal_translate...`
      );
      const gdalRes = spawnSync('gdal_translate', ['-of', 'MBTILES', inputTifPath, tempMbTiles], {
        stdio: 'inherit',
      });
      if (gdalRes.error || gdalRes.status !== 0) {
        console.warn(`[solar-bake] gdal_translate failed for ${inputTifPath}`);
        return false;
      }

      console.log(
        `[solar-bake] converting ${tempMbTiles} -> ${outputPmTilesPath} via pmtiles convert...`
      );
      const pmtilesRes = spawnSync('pmtiles', ['convert', tempMbTiles, outputPmTilesPath], {
        stdio: 'inherit',
      });
      if (pmtilesRes.error || pmtilesRes.status !== 0) {
        console.warn(`[solar-bake] pmtiles convert failed for ${tempMbTiles}`);
        return false;
      }

      return true;
    } finally {
      if (!options.keepIntermediateMbTiles && tempMbTiles && tempMbTiles !== outputPmTilesPath) {
        if (existsSync(tempMbTiles)) {
          try {
            unlinkSync(tempMbTiles);
          } catch {
            // Ignore cleanup errors
          }
        }
      }
    }
  }

  // Strategy 2: rio pmtiles CLI
  if (tooling.rio) {
    try {
      console.log(
        `[solar-bake] converting ${inputTifPath} -> ${outputPmTilesPath} via rio pmtiles...`
      );
      const rioRes = spawnSync('rio', ['pmtiles', inputTifPath, '-o', outputPmTilesPath], {
        stdio: 'inherit',
      });
      if (rioRes.error || rioRes.status !== 0) {
        console.warn(`[solar-bake] rio pmtiles failed for ${inputTifPath}`);
        return false;
      }
      return true;
    } catch {
      console.warn(`[solar-bake] rio pmtiles exception for ${inputTifPath}`);
      return false;
    }
  }

  // Strategy 3: GDAL direct driver (GDAL 3.8+)
  if (tooling.gdalRasterConvert) {
    try {
      console.log(
        `[solar-bake] converting ${inputTifPath} -> ${outputPmTilesPath} via gdal raster convert...`
      );
      const gdalRes = spawnSync('gdal', ['raster', 'convert', inputTifPath, outputPmTilesPath], {
        stdio: 'inherit',
      });
      if (gdalRes.error || gdalRes.status !== 0) {
        console.warn(`[solar-bake] gdal raster convert failed for ${inputTifPath}`);
        return false;
      }
      return true;
    } catch {
      console.warn(`[solar-bake] gdal raster convert exception for ${inputTifPath}`);
      return false;
    }
  }

  console.warn(
    `[solar-bake] PMTiles conversion skipped for ${inputTifPath}: required tools missing ` +
      `(gdal_translate+pmtiles, rio, or gdal CLI)`
  );
  return false;
}

async function main(): Promise<void> {
  const apiKey = process.env.GOOGLE_SOLAR_API_KEY || process.env.GOOGLE_MAPS_API_KEY || '';

  console.log('[solar-bake] pilot extent:');
  for (const site of PILOT_SITES) {
    console.log(`  - ${site.name}: center=${JSON.stringify(site.center)}`);
  }

  if (!apiKey || apiKey.trim() === '' || apiKey.includes('YOUR_')) {
    console.log('bake skipped: GOOGLE_MAPS_API_KEY not set — no data fetched');
    console.log(
      'next step: export GOOGLE_SOLAR_API_KEY (or GOOGLE_MAPS_API_KEY), then re-run ' +
        '`npx tsx scripts/solar-bake.ts` to describe dataLayers availability.'
    );
    return;
  }

  for (const site of PILOT_SITES) {
    await describeDataLayers(site.name, site.center, apiKey);
  }

  const bakedAt = new Date();
  const validUntil = new Date(bakedAt.getTime() + 25 * 24 * 60 * 60 * 1000);
  const manifest: SolarCoverageBoundary = {
    extentPolygon: computeEnvelope(PILOT_SITES),
    bakedAt: bakedAt.toISOString(),
    validUntil: validUntil.toISOString(),
    tileScheme: 'PMTiles',
    sourceProvider: 'google-solar-dataLayers',
    attribution:
      'Google Maps Platform — Solar API dataLayers (pilot bake). ' +
      'Subject to Google Maps Platform Terms of Service.',
  };

  // PMTiles conversion for downloaded dataLayers rasters:
  const tooling = probeRasterTooling();
  console.log(
    `[solar-bake] raster tooling — gdal_translate=${tooling.gdalTranslate}, ` +
      `rio=${tooling.rio}, pmtiles=${tooling.pmtiles}, gdalRasterConvert=${tooling.gdalRasterConvert}`
  );

  const solarDataDir = new URL('./output/solar/', import.meta.url);
  try {
    const dirPath = fileURLToPath(solarDataDir);

    if (existsSync(dirPath)) {
      const files = readdirSync(dirPath) as string[];
      const tiffFiles = files.filter((f) => f.endsWith('.tif') || f.endsWith('.tiff'));

      if (tiffFiles.length > 0) {
        console.log(
          `[solar-bake] found ${tiffFiles.length} GeoTIFF raster(s) in ${dirPath} for PMTiles conversion`
        );
        for (const tifFile of tiffFiles) {
          const inputPath = `${dirPath}/${tifFile}`;
          const outputPath = inputPath.replace(/\.tiff?$/i, '.pmtiles');
          console.log(`[solar-bake] processing GeoTIFF: ${tifFile}`);
          const success = convertGeoTiffToPmTiles(inputPath, outputPath, { tooling });
          if (success) {
            console.log(`[solar-bake] successfully converted ${tifFile} -> ${outputPath}`);
          } else {
            console.log(`[solar-bake] skipped or failed PMTiles conversion for ${tifFile}`);
          }
        }
      } else {
        console.log(`[solar-bake] no .tif rasters found in ${dirPath} to convert`);
      }
    } else {
      console.log(
        `[solar-bake] solar raster directory ${dirPath} does not exist yet (rasters not downloaded)`
      );
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.warn(`[solar-bake] error scanning or converting rasters: ${msg}`);
  }

  // TODO(Azure Blob upload): upload the resulting .pmtiles archive to
  //   container `app-uploads`, prefix `tiles/solar/`, via the server-minted
  //   SAS endpoint (POST /api/storage/azure/sas). Keep manifest extent here
  //   in sync with the uploaded PMTiles bounds.

  const outDir = new URL('./output/', import.meta.url);
  const outFile = new URL('solar-coverage-boundary.json', outDir);
  await mkdir(outDir, { recursive: true });
  await writeFile(outFile, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  console.log(`[solar-bake] wrote manifest: ${outFile.pathname}`);
  console.log(
    '[solar-bake] next steps: (1) download dataLayers rasters; (2) convert to ' +
      'PMTiles; (3) upload to app-uploads/tiles/solar/; (4) register coverage boundary.'
  );
}

if (process.argv[1] && process.argv[1].endsWith('solar-bake.ts')) {
  main().catch((err) => {
    console.error('[solar-bake] failed:', err instanceof Error ? err.message : err);
    process.exitCode = 1;
  });
}
