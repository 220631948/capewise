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
 *   - Fetch the paginated CoCT valuation roll and build a validated
 *     suburbKey -> OFFICIAL_SUBURB crosswalk (public/data/suburb-crosswalk.json)
 *   - Refuse to overwrite artifacts on missing numeric suburbKey, collisions,
 *     or incomplete upstream responses
 *
 * ARCHITECTURE ROLE:
 *   Build-time data pipeline. The runtime never calls the upstream
 *   boundary host: /api/suburbs/choropleth reads the committed GeoJSON and
 *   crosswalk artifacts, so a slow or unavailable upstream cannot break
 *   the dashboard.
 *
 * KEY ELEMENTS:
 *   - HOSTS: production citymaps host first, ESAP QA host as fallback.
 *     QA returns MapServer 503s intermittently and rejects unpaginated
 *     f=geojson queries; f=json + pages works on both.
 *   - OUTPUT: public/data/suburb-choropleth.geojson (EPSG:4326 lon/lat)
 *             public/data/suburb-crosswalk.json (suburbKey -> OFFICIAL_SUBURB)
 *
 * DEPENDENCIES:
 *   - node >= 22 (global fetch), node:fs/promises
 *   - ../../src/services/valuationRollReader.mjs
 *
 * DATA FLOW:
 *   Input: ArcGIS REST query (outSR=4326, f=json, 200-feature pages) +
 *          paginated CoCT valuation roll
 *   Output: FeatureCollection<Polygon|MultiPolygon> with { suburb, suburbKey }
 *           and synchronized suburb-crosswalk.json
 *
 * CHANGE NOTES:
 *   - 2026-11-11: Initial creation, then switched from f=geojson to f=json
 *     because the QA host rejects unpaginated geojson exports.
 *   - 2026-12-28: Added SL_OFC_SBRB_KEY to buildUrl outFields (with OBJECTID
 *     fallback if upstream omits the column), removed duplicate page-0 host
 *     probe, and added paginated valuation roll crosswalk validation.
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
import https from 'node:https';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  CURATED_SUBURB_ALIASES,
  VALUATION_SERVICE_URL,
  fetchAllValuationRollRows,
  normalizeSuburbName,
  resolveCanonicalSuburbName,
} from '../../src/services/valuationRollReader.mjs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const OUTPUT_PATH = resolve(__dirname, '../../public/data/suburb-choropleth.geojson');
const CROSSWALK_OUTPUT_PATH = resolve(__dirname, '../../public/data/suburb-crosswalk.json');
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
export const DEFAULT_OUT_FIELDS = 'OFC_SBRB_NAME,SL_OFC_SBRB_KEY';
export const FALLBACK_OUT_FIELDS = 'OBJECTID,OFC_SBRB_NAME';
const PAGE_SIZE = 200;
const EXPECTED_MIN_FEATURES = 700;
const REQUEST_TIMEOUT_MS = 120_000;
const PAGE_ATTEMPTS = 40;

export function buildUrl(host, offset, outFields = DEFAULT_OUT_FIELDS, pageSize = PAGE_SIZE) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields,
    returnGeometry: 'true',
    outSR: '4326',
    f: 'json',
    orderByFields: 'OBJECTID',
    resultOffset: String(offset),
    resultRecordCount: String(pageSize),
    // ~20 m at Cape Town latitude: enough for a city-scale choropleth and
    // it cuts the payload from tens of MB to a few hundred KB.
    maxAllowableOffset: '0.0002',
    geometryPrecision: '5',
  });
  return `${host}${SERVICE_PATH}?${params.toString()}`;
}

/**
 * CoCT's citymaps F5/IIS load balancer intermittently stalls on Node's undici
 * fetch pool; using node:https with explicit non-keepalive requests avoids
 * false timeouts while keeping fetchImpl injectable for hermetic unit tests.
 */
function nodeHttpsFetch(url, { signal } = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = https.get(url, { agent: false, signal }, (res) => {
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        const bodyText = Buffer.concat(chunks).toString('utf8');
        const status = res.statusCode ?? 0;
        resolvePromise({
          ok: status >= 200 && status < 300,
          status,
          json: async () => JSON.parse(bodyText),
        });
      });
      res.on('error', rejectPromise);
    });
    req.on('error', rejectPromise);
  });
}

async function fetchJson(url, fetchImpl = nodeHttpsFetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetchImpl(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`upstream HTTP ${response.status}`);
    const payload = await response.json();
    if (payload?.error) {
      const err = new Error(`upstream error ${payload.error.code}: ${payload.error.message}`);
      err.arcgisCode = payload.error.code;
      throw err;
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

/** Both City GIS hosts return transient 400/503s under load; retry with backoff.
 *  Pick one host for the entire run so pages are never mixed across two
 *  potentially-divergent snapshots. If the primary host can't serve the first
 *  page, fall back to host B for the whole run. Don't switch mid-collection. */
async function fetchPage(host, offset, options = {}) {
  const {
    outFields = DEFAULT_OUT_FIELDS,
    pageSize = PAGE_SIZE,
    pageAttempts = PAGE_ATTEMPTS,
    fetchImpl = nodeHttpsFetch,
    useCache = true,
    sleepImpl = sleep,
  } = options;

  if (useCache) {
    const cached = await readCachedPage(offset);
    if (cached) {
      console.log(`    @${offset} cached`);
      return cached;
    }
  }

  let lastError;
  for (let attempt = 0; attempt < pageAttempts; attempt++) {
    try {
      const payload = await fetchJson(buildUrl(host, offset, outFields, pageSize), fetchImpl);
      if (useCache) {
        await writeCachedPage(offset, payload);
      }
      return payload;
    } catch (error) {
      lastError = error;
      console.warn(`    @${offset} attempt ${attempt + 1} on ${new URL(host).host}: ${error.message}`);
      if (attempt + 1 < pageAttempts) {
        await sleepImpl(Math.min(20_000, 1500 * 2 ** Math.min(attempt, 5)));
      }
    }
  }
  throw lastError;
}

export async function fetchAllFeatures(options = {}) {
  const {
    hosts = HOSTS,
    outFields = DEFAULT_OUT_FIELDS,
    pageSize = PAGE_SIZE,
    pageAttempts = PAGE_ATTEMPTS,
    fetchImpl = nodeHttpsFetch,
    useCache = true,
    sleepImpl = sleep,
  } = options;

  // Fetch page 0 once (no duplicate probe): pick one host for the entire run
  // and reuse the page-0 payload directly so offset 0 is never fetched twice.
  let runHost = hosts[0];
  let activeOutFields = outFields;
  let firstPage;

  try {
    firstPage = await fetchJson(buildUrl(runHost, 0, activeOutFields, pageSize), fetchImpl);
    if (useCache) {
      await writeCachedPage(0, firstPage);
    }
  } catch (primaryError) {
    // CoCT citymaps ODP_SPLIT_5/FeatureServer/3 may omit SL_OFC_SBRB_KEY and
    // return ArcGIS error 400 when that column is requested. Fall back to
    // OBJECTID,OFC_SBRB_NAME if the primary host rejected the field list.
    if (primaryError?.arcgisCode === 400 && activeOutFields.includes('SL_OFC_SBRB_KEY')) {
      console.warn(
        `  upstream rejected SL_OFC_SBRB_KEY on ${new URL(runHost).host} (${primaryError.message}); ` +
          `falling back to ${FALLBACK_OUT_FIELDS}`,
      );
      activeOutFields = FALLBACK_OUT_FIELDS;
      firstPage = await fetchPage(runHost, 0, {
        outFields: activeOutFields,
        pageSize,
        pageAttempts,
        fetchImpl,
        useCache,
        sleepImpl,
      });
    } else {
      const fallbackHost = hosts.find((h) => h !== runHost);
      if (fallbackHost) {
        runHost = fallbackHost;
      }
      firstPage = await fetchPage(runHost, 0, {
        outFields: activeOutFields,
        pageSize,
        pageAttempts,
        fetchImpl,
        useCache,
        sleepImpl,
      });
    }
  }

  const features = [];
  let offset = 0;
  let page = firstPage;
  for (;;) {
    const batch = page.features ?? [];
    if (!Array.isArray(page.features)) {
      throw new Error(`upstream page at offset ${offset} returned no features array`);
    }
    features.push(...batch);
    const exceededTransferLimit = Boolean(page?.exceededTransferLimit);
    const exhausted = batch.length < pageSize && !exceededTransferLimit;
    // An empty page at offset > 0 means the upstream has no more data; this is
    // valid completion. An empty page with exceededTransferLimit is a transient
    // error - the upstream says there's more data but returned nothing.
    if (batch.length === 0 && offset > 0) {
      if (exceededTransferLimit) {
        throw new Error(`upstream returned an empty page at offset ${offset} but reported more data; aborting before writing an incomplete artifact`);
      }
      break;
    }
    process.stdout.write(
      `  @${offset}: ${batch.length} features${exhausted ? ' (final page)' : ''}\n`
    );
    if (exhausted) break;
    offset += batch.length;
    page = await fetchPage(runHost, offset, {
      outFields: activeOutFields,
      pageSize,
      pageAttempts,
      fetchImpl,
      useCache,
      sleepImpl,
    });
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
  if (
    ring.some(
      (pt) =>
        !Array.isArray(pt) || pt.length < 2 || !pt.every((n) => Number.isFinite(n))
    )
  ) {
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

export function toFeatureCollection(rawFeatures, { minFeatures = EXPECTED_MIN_FEATURES } = {}) {
  const featuresByName = new Map();
  for (const feature of rawFeatures) {
    const name = String(feature?.attributes?.OFC_SBRB_NAME ?? '').trim().toUpperCase();
    const rawKey =
      feature?.attributes?.SL_OFC_SBRB_KEY ?? feature?.attributes?.OBJECTID ?? null;
    const key = typeof rawKey === 'number' && Number.isFinite(rawKey) ? rawKey : null;
    const geometry = ringsToGeometry(feature?.geometry?.rings);
    if (!name || !geometry) continue;
    const existing = featuresByName.get(name);
    if (existing) {
      // Same suburb name appears in multiple upstream features: merge the
      // geometries into one MultiPolygon instead of discarding the second part.
      const merged = mergeGeometries(existing.geometry, geometry);
      existing.geometry = merged;
      existing.properties.suburbKey =
        key !== null ? key : existing.properties.suburbKey;
    } else {
      featuresByName.set(name, {
        type: 'Feature',
        properties: { suburb: name, suburbKey: key },
        geometry,
      });
    }
  }
  const features = Array.from(featuresByName.values());
  if (features.length < minFeatures) {
    throw new Error(`only ${features.length} usable polygons after filtering`);
  }
  return { type: 'FeatureCollection', features };
}

/**
 * Validates all polygon suburbKeys and builds a deterministic collision-free
 * crosswalk mapping each polygon's numeric suburbKey to its verified CoCT
 * valuation roll OFFICIAL_SUBURB.
 *
 * Fails before artifacts are written if:
 *   - Any polygon lacks a finite numeric suburbKey
 *   - Two distinct polygons share the same numeric suburbKey
 *   - Two distinct valuation roll rows collide under collision-safe normalization
 *   - Two distinct polygons map to the same canonical valuation key
 */
export function buildSuburbCrosswalk(
  collection,
  valuationRows,
  { aliases = CURATED_SUBURB_ALIASES, generatedAt = new Date().toISOString() } = {},
) {
  const features = collection?.features ?? [];

  const missingKeySuburbs = [];
  const seenKeys = new Map();
  for (const feature of features) {
    const suburb = String(feature?.properties?.suburb ?? '').trim();
    const key = feature?.properties?.suburbKey;
    if (typeof key !== 'number' || !Number.isFinite(key)) {
      missingKeySuburbs.push(suburb || '(unnamed)');
      continue;
    }
    if (seenKeys.has(key)) {
      throw new Error(
        `duplicate suburbKey ${key} shared by polygons "${seenKeys.get(key)}" and "${suburb}"`,
      );
    }
    seenKeys.set(key, suburb);
  }
  if (missingKeySuburbs.length > 0) {
    const preview = missingKeySuburbs.slice(0, 5).join(', ');
    throw new Error(
      `${missingKeySuburbs.length} polygon(s) lack a numeric suburbKey (e.g. ${preview}); aborting before overwriting artifacts`,
    );
  }

  const valuationByNormalized = new Map();
  for (const row of valuationRows ?? []) {
    const official = String(row?.OFFICIAL_SUBURB ?? '').trim();
    if (!official) continue;
    const normalized = normalizeSuburbName(official);
    if (!normalized) continue;
    const existing = valuationByNormalized.get(normalized);
    if (existing && existing !== official) {
      throw new Error(
        `valuation roll collision: "${existing}" and "${official}" both normalize to "${normalized}"`,
      );
    }
    valuationByNormalized.set(normalized, official);
  }

  const seenCanonicalToPolygon = new Map();
  const matchedEntries = [];
  let unmatchedCount = 0;

  for (const feature of features) {
    const suburb = String(feature.properties.suburb ?? '').trim();
    const key = feature.properties.suburbKey;
    const canonicalKey = resolveCanonicalSuburbName(suburb, aliases);
    if (!canonicalKey) {
      throw new Error(`polygon with suburbKey ${key} has an empty canonical name`);
    }
    const existingPolygon = seenCanonicalToPolygon.get(canonicalKey);
    if (existingPolygon && existingPolygon !== suburb) {
      throw new Error(
        `crosswalk collision: polygons "${existingPolygon}" and "${suburb}" both map to canonical key "${canonicalKey}"`,
      );
    }
    seenCanonicalToPolygon.set(canonicalKey, suburb);

    const officialSuburb = valuationByNormalized.get(canonicalKey);
    if (officialSuburb) {
      matchedEntries.push([key, officialSuburb]);
    } else {
      unmatchedCount += 1;
    }
  }

  matchedEntries.sort((a, b) => a[0] - b[0]);
  const bySuburbKey = Object.fromEntries(
    matchedEntries.map(([key, officialSuburb]) => [String(key), officialSuburb]),
  );

  return {
    version: 1,
    generatedAt,
    source: VALUATION_SERVICE_URL,
    polygonCount: features.length,
    matchedCount: matchedEntries.length,
    unmatchedCount,
    bySuburbKey,
  };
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
  const valuationRows = await fetchAllValuationRollRows({
    timeoutMs: REQUEST_TIMEOUT_MS,
  });
  const crosswalk = buildSuburbCrosswalk(collection, valuationRows);

  await mkdir(dirname(OUTPUT_PATH), { recursive: true });
  const serializedGeoJson = JSON.stringify(collection);
  const serializedCrosswalk = `${JSON.stringify(crosswalk, null, 2)}\n`;
  await writeFile(OUTPUT_PATH, serializedGeoJson);
  await writeFile(CROSSWALK_OUTPUT_PATH, serializedCrosswalk);
  await rm(PAGE_CACHE_DIR, { recursive: true, force: true });
  console.log(
    `wrote ${collection.features.length} suburb polygons ` +
      `(${(serializedGeoJson.length / 1024).toFixed(0)} KB) to ${OUTPUT_PATH} ` +
      `and ${crosswalk.matchedCount} crosswalk mappings (${crosswalk.unmatchedCount} unvalued) ` +
      `to ${CROSSWALK_OUTPUT_PATH} in ${((Date.now() - startedAt) / 1000).toFixed(1)}s`
  );
}

const isDirectRun = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isDirectRun) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
