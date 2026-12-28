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
 *   - 2026-12-28: Request SL_OFC_SBRB_KEY in buildUrl (with OBJECTID schema
 *     fallback on ArcGIS 400), reuse page 0 from host selection, and guard
 *     toFeatureCollection against missing numeric suburbKey values.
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
export const DEFAULT_OUT_FIELDS = 'OFC_SBRB_NAME,SL_OFC_SBRB_KEY';
const FALLBACK_OUT_FIELDS = 'OFC_SBRB_NAME,OBJECTID';
const PAGE_SIZE = 200;
const EXPECTED_MIN_FEATURES = 700;
const REQUEST_TIMEOUT_MS = 120_000;
const PAGE_ATTEMPTS = 40;

export function buildUrl(host, offset, outFields = DEFAULT_OUT_FIELDS) {
  const params = new URLSearchParams({
    where: '1=1',
    outFields,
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
  return new Promise((resolvePromise, reject) => {
    const req = https.get(url, { timeout: REQUEST_TIMEOUT_MS }, (res) => {
      const status = res.statusCode ?? 0;
      if (status < 200 || status >= 300) {
        res.resume();
        reject(new Error(`upstream HTTP ${status}`));
        return;
      }
      const chunks = [];
      res.on('data', (chunk) => chunks.push(chunk));
      res.on('end', () => {
        try {
          const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (payload?.error) {
            reject(new Error(`upstream error ${payload.error.code}: ${payload.error.message}`));
            return;
          }
          resolvePromise(payload);
        } catch (error) {
          reject(error);
        }
      });
      res.on('error', reject);
    });
    req.on('timeout', () => {
      req.destroy(new Error(`upstream request timed out after ${REQUEST_TIMEOUT_MS}ms`));
    });
    req.on('error', reject);
  });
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

function isUnsupportedFieldError(error) {
  return error instanceof Error && /upstream error 400\b/.test(error.message);
}

/** Both City GIS hosts return transient 400/503s under load; retry with backoff.
 *  Pick one host for the entire run so pages are never mixed across two
 *  potentially-divergent snapshots. If the primary host can't serve the first
 *  page, fall back to host B for the whole run. Don't switch mid-collection. */
async function fetchPage(
  host,
  offset,
  {
    outFields = DEFAULT_OUT_FIELDS,
    fetchJsonImpl = fetchJson,
    useCache = true,
    pageAttempts = PAGE_ATTEMPTS,
    sleepImpl = sleep,
  } = {}
) {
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
      const payload = await fetchJsonImpl(buildUrl(host, offset, outFields));
      if (useCache) {
        await writeCachedPage(offset, payload);
      }
      return payload;
    } catch (error) {
      lastError = error;
      console.warn(`    @${offset} attempt ${attempt + 1} on ${new URL(host).host}: ${error.message}`);
      await sleepImpl(Math.min(20_000, 1500 * 2 ** Math.min(attempt, 5)));
    }
  }
  throw lastError;
}

async function probeInitialPage(host, { fetchJsonImpl, useCache }) {
  try {
    const payload = await fetchJsonImpl(buildUrl(host, 0, DEFAULT_OUT_FIELDS));
    if (useCache) await writeCachedPage(0, payload);
    return { host, outFields: DEFAULT_OUT_FIELDS, page: payload };
  } catch (error) {
    if (isUnsupportedFieldError(error)) {
      const payload = await fetchJsonImpl(buildUrl(host, 0, FALLBACK_OUT_FIELDS));
      if (useCache) await writeCachedPage(0, payload);
      return { host, outFields: FALLBACK_OUT_FIELDS, page: payload };
    }
    throw error;
  }
}

export async function fetchAllFeatures({
  fetchJsonImpl = fetchJson,
  hosts = HOSTS,
  useCache = true,
  pageAttempts = PAGE_ATTEMPTS,
  sleepImpl = sleep,
} = {}) {
  // Pick one host for the entire run and reuse its offset-0 response instead of
  // discarding a probe response and re-fetching offset 0.
  let runHost = hosts[0];
  let runOutFields = DEFAULT_OUT_FIELDS;
  let initialPage = null;

  if (useCache) {
    initialPage = await readCachedPage(0);
  }

  if (!initialPage) {
    let lastProbeError;
    for (let attempt = 0; attempt < pageAttempts && !initialPage; attempt++) {
      for (const candidateHost of hosts) {
        try {
          const result = await probeInitialPage(candidateHost, { fetchJsonImpl, useCache });
          runHost = result.host;
          runOutFields = result.outFields;
          initialPage = result.page;
          break;
        } catch (error) {
          lastProbeError = error;
          console.warn(
            `    @0 probe attempt ${attempt + 1} on ${new URL(candidateHost).host}: ${error.message}`
          );
        }
      }
      if (!initialPage && attempt + 1 < pageAttempts) {
        await sleepImpl(Math.min(20_000, 1500 * 2 ** Math.min(attempt, 5)));
      }
    }
    if (!initialPage) {
      throw lastProbeError ?? new Error('unable to fetch initial suburb polygon page');
    }
  }

  const features = [];
  let offset = 0;
  for (;;) {
    const page =
      offset === 0 && initialPage
        ? initialPage
        : await fetchPage(runHost, offset, {
            outFields: runOutFields,
            fetchJsonImpl,
            useCache,
            pageAttempts,
            sleepImpl,
          });
    if (offset === 0) initialPage = null;
    const batch = page.features ?? [];
    if (!Array.isArray(page.features)) {
      throw new Error(`upstream page at offset ${offset} returned no features array`);
    }
    features.push(...batch);
    const exceededTransferLimit = Boolean(page?.exceededTransferLimit);
    const exhausted = batch.length < PAGE_SIZE && !exceededTransferLimit;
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
    const rawKey = feature?.attributes?.SL_OFC_SBRB_KEY ?? feature?.attributes?.OBJECTID ?? null;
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
  const missingKeyFeatures = features.filter(
    (f) => typeof f.properties.suburbKey !== 'number' || !Number.isFinite(f.properties.suburbKey)
  );
  if (missingKeyFeatures.length > 0) {
    throw new Error(
      `refusing to write suburb choropleth: ${missingKeyFeatures.length} of ${features.length} features are missing a numeric suburbKey`
    );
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
