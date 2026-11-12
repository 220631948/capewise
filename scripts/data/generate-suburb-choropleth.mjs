/**
 * ============================================================
 * FILE: scripts/data/generate-suburb-choropleth.mjs
 * PURPOSE:
 *   Regenerates public/data/suburb-choropleth.geojson from the
 *   City of Cape Town "Official Suburb" polygon layer.
 *
 * RESPONSIBILITIES:
 *   - Page through the CoCT FeatureServer for all suburb polygons
 *   - Simplify geometry (~20 m max offset) and round to 5 decimals
 *   - Convert Esri rings to GeoJSON Polygon/MultiPolygon
 *   - Refuse to overwrite the artifact on an incomplete response
 *
 * ARCHITECTURE ROLE:
 *   Build-time data pipeline. The runtime never calls the upstream
 *   host: /api/suburbs/choropleth reads the committed artifact, so a
 *   slow or unavailable upstream cannot break the dashboard.
 *
 * KEY ELEMENTS:
 *   - HOSTS: production citymaps host first, ESAP QA host as fallback.
 *     QA returns MapServer 503s intermittently and rejects unpaginated
 *     f=geojson queries; f=json + pages works on both.
 *   - OUTPUT: public/data/suburb-choropleth.geojson (EPSG:4326 lon/lat)
 *
 * DEPENDENCIES:
 *   - node >= 22 (global fetch), node:fs/promises
 *
 * DATA FLOW:
 *   Input: ArcGIS REST query (outSR=4326, f=json, 200-feature pages)
 *   Output: FeatureCollection<Polygon|MultiPolygon> with { suburb, suburbKey }
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation, then switched from f=geojson to f=json
 *     because the QA host rejects unpaginated geojson exports.
 *
 * AI AGENT NOTES:
 *   - Run with: npm run data:suburbs
 *   - Coordinates stay EPSG:4326 [longitude, latitude] per AGENTS.md.
 *   - Ring orientation is normalised with the shoelace formula: clockwise
 *     rings are outers, counter-clockwise rings become holes of the
 *     smallest outer that contains them. Islands that ArcGIS happens to
 *     encode counter-clockwise would render as holes; acceptable for a
 *     fill-only city-scale choropleth.
 * ============================================================
 */

import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '../../public/data/suburb-choropleth.geojson');
// Run-specific cache dir: a failed run must not leak stale pages into the next run,
// which could combine pages from two different upstream snapshots into one artifact.
const RUN_ID = String(Date.now());
const PAGE_CACHE_DIR = join(tmpdir(), 'capewise-suburb-choropleth-pages', RUN_ID);

const SERVICE_PATH =
  '/agsext/rest/services/Theme_Based/ODP_SPLIT_5/FeatureServer/3/query';
const HOSTS = [
  'https://citymaps.capetown.gov.za',
  'https://esapqa.capetown.gov.za',
];
const PAGE_SIZE = 200;
const EXPECTED_MIN_FEATURES = 700;
const REQUEST_TIMEOUT_MS = 120_000;
const PAGE_ATTEMPTS = 40;

function buildUrl(host, offset) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: 'OFC_SBRB_NAME',
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json',
    orderByFields: 'OBJECTID',
    resultOffset: String(offset),
    resultRecordCount: String(PAGE_SIZE),
    // ~20 m at Cape Town latitude: enough for a city-scale choropleth and
    // it cuts the payload from tens of MB to a few hundred KB.
    maxAllowableOffset: '0.0002',
    geometryPrecision: '5',
  });
  return `${host}${SERVICE_PATH}?${params.toString()}`;
}

async function fetchJson(url) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`upstream HTTP ${response.status}`);
    const payload = await response.json();
    if (payload?.error) {
      throw new Error(`upstream error ${payload.error.code}: ${payload.error.message}`);
    }
    return payload;
  } finally {
    clearTimeout(timer);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const pageCachePath = (offset) => join(PAGE_CACHE_DIR, `page-${offset}.json`);

async function readCachedPage(offset) {
  try {
    return JSON.parse(await readFile(pageCachePath(offset), 'utf8'));
  } catch {
    return null;
  }
}

async function writeCachedPage(offset, payload) {
  await mkdir(PAGE_CACHE_DIR, { recursive: true });
  await writeFile(pageCachePath(offset), JSON.stringify(payload));
}

let activeHost = HOSTS[0];
let featuresCollected = 0;

/** Both City GIS hosts return transient 400/503s under load; retry with backoff.
 *  One host is used for the entire run so pages are never mixed across two
 *  potentially-divergent snapshots. Fail over to the fallback host only when
 *  the primary host is completely unavailable for a page -- and if we do fail
 *  over, discard any pages already collected and restart pagination from offset
 *  0 so the artifact never mixes snapshots from two hosts. */
async function fetchPage(offset) {
  const cached = await readCachedPage(offset);
  if (cached) {
    console.log(`    @${offset} cached`);
    return cached;
  }
  let lastError;
  const otherHost = HOSTS.find((h) => h !== activeHost);
  for (let attempt = 0; attempt < PAGE_ATTEMPTS; attempt++) {
    const host = attempt < Math.ceil(PAGE_ATTEMPTS / 2) ? activeHost : otherHost;
    try {
      const payload = await fetchJson(buildUrl(host, offset));
      if (host !== activeHost) {
        // Host changed mid-run: invalidate every cached page so pages from
        // the previous host cannot leak into this run, and restart pagination
        // from offset 0 on the new host to avoid mixing snapshots.
        await rm(PAGE_CACHE_DIR, { recursive: true, force: true });
        featuresCollected = 0;
        activeHost = host;
      }
      await writeCachedPage(offset, payload);
      return payload;
    } catch (error) {
      lastError = error;
      console.warn(`    @${offset} attempt ${attempt + 1} on ${new URL(host).host}: ${error.message}`);
      await sleep(Math.min(20_000, 1500 * 2 ** Math.min(attempt, 5)));
    }
  }
  throw lastError;
}

async function fetchAllFeatures() {
  const features = [];
  let lastHost = activeHost;
  let offset = 0;
  for (;;) {
    const page = await fetchPage(offset);
    if (activeHost !== lastHost) {
      // Host changed mid-run: discard everything collected so far and
      // restart pagination from offset 0 on the new host to avoid mixing
      // snapshots from two hosts.
      features.length = 0;
      offset = 0;
      lastHost = activeHost;
      continue;
    }
    const batch = page.features ?? [];
    if (!Array.isArray(page.features)) {
      throw new Error(`upstream page at offset ${offset} returned no features array`);
    }
    features.push(...batch);
    featuresCollected += batch.length;
    const exhausted =
      batch.length < PAGE_SIZE && !(page?.exceededTransferLimit ?? false);
    // An empty page at offset > 0 is valid completion only when the previous
    // batch was a full page. An empty page after a short page means truncation;
    // refuse to write an incomplete artifact.
    if (batch.length === 0 && offset > 0 && !exhausted) {
      throw new Error(`upstream returned an empty page at offset ${offset}; aborting before writing an incomplete artifact`);
    }
    process.stdout.write(
      `  @${offset}: ${batch.length} features${exhausted ? ' (final page)' : ''}\n`
    );
    if (exhausted) break;
    offset += batch.length;
  }
  return features;
}

function signedArea(ring) {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return sum / 2;
}

/**
 * A GeoJSON ring must be closed (first point === last point) and hold only
 * finite coordinate pairs. ArcGIS sometimes returns an unclosed ring; writing
 * one produces invalid polygon geometry in the artifact.
 */
function isValidRing(ring) {
  if (!Array.isArray(ring) || ring.length < 4) return false;
  if (ring.some((pt) => !Array.isArray(pt) || pt.length < 2 || !pt.every((n) => Number.isFinite(n)))) {
    return false;
  }
  const first = ring[0];
  const last = ring[ring.length - 1];
  return first[0] === last[0] && first[1] === last[1];
}

/** Esri rings -> GeoJSON Polygon/MultiPolygon (clockwise = outer). */
export function ringsToGeometry(rings) {
  if (!Array.isArray(rings) || rings.length === 0) return null;
  const valid = rings.filter((ring) => isValidRing(ring));
  if (valid.length === 0) return null;

  const outers = [];
  const holes = [];
  for (const ring of valid) {
    // Shoelace positive area = counter-clockwise.
    (signedArea(ring) <= 0 ? outers : holes).push(ring);
  }
  // No consistent orientation upstream: treat every ring as its own part.
  if (outers.length === 0) {
    return valid.length === 1
      ? { type: 'Polygon', coordinates: [valid[0]] }
      : { type: 'MultiPolygon', coordinates: valid.map((ring) => [ring]) };
  }

  const polygons = outers.map((ring) => [ring]);
  for (const hole of holes) {
    polygons.sort(
      (a, b) => Math.abs(signedArea(a[0])) - Math.abs(signedArea(b[0]))
    );
    const target = polygons.find((polygon) => pointInRing(hole[0], polygon[0]));
    // A counter-clockwise ring that no outer ring contains is a disjoint part,
    // not a hole: keep it as its own polygon rather than dropping it.
    if (target) target.push(hole);
    else polygons.push([hole]);
  }
  return polygons.length === 1
    ? { type: 'Polygon', coordinates: polygons[0] }
    : { type: 'MultiPolygon', coordinates: polygons };
}

function pointInRing(point, ring) {
  const [x, y] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function toFeatureCollection(rawFeatures) {
  const featuresByName = new Map();
  for (const feature of rawFeatures) {
    const name = String(feature?.attributes?.OFC_SBRB_NAME ?? '').trim().toUpperCase();
    const key = feature?.attributes?.SL_OFC_SBRB_KEY ?? null;
    const geometry = ringsToGeometry(feature?.geometry?.rings);
    if (!name || !geometry) continue;
    const existing = featuresByName.get(name);
    if (existing) {
      // Same suburb name appears in multiple upstream features: merge the
      // geometries into one MultiPolygon instead of discarding the second part.
      const merged = mergeGeometries(existing.geometry, geometry);
      existing.geometry = merged;
      existing.properties.suburbKey =
        typeof key === 'number' ? key : existing.properties.suburbKey;
    } else {
      featuresByName.set(name, {
        type: 'Feature',
        properties: { suburb: name, suburbKey: typeof key === 'number' ? key : null },
        geometry,
      });
    }
  }
  const features = Array.from(featuresByName.values());
  if (features.length < EXPECTED_MIN_FEATURES) {
    throw new Error(`only ${features.length} usable polygons after filtering`);
  }
  return { type: 'FeatureCollection', features };
}

/** Merge two GeoJSON geometries into a MultiPolygon, preserving every ring. */
function mergeGeometries(a, b) {
  const parts = [];
  if (a.type === 'Polygon') parts.push(a.coordinates);
  else parts.push(...a.coordinates);
  if (b.type === 'Polygon') parts.push(b.coordinates);
  else parts.push(...b.coordinates);
  return { type: 'MultiPolygon', coordinates: parts };
}

async function main() {
  const startedAt = Date.now();
  const rawFeatures = await fetchAllFeatures();
  const collection = toFeatureCollection(rawFeatures);
  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  const serialized = JSON.stringify(collection);
  await writeFile(OUTPUT_PATH, serialized);
  await rm(PAGE_CACHE_DIR, { recursive: true, force: true });
  console.log(
    `wrote ${collection.features.length} suburb polygons ` +
      `(${(serialized.length / 1024).toFixed(0)} KB) to ${OUTPUT_PATH} ` +
      `in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
  );
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
