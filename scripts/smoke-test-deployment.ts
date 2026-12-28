/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.ts
 * PURPOSE:
 *   Production deployment smoke test and health verification suite
 *   for CapeWise. Validates live Firebase Hosting and Azure App Service
 *   endpoints — including HEL-48 gate-aware GIS tile and suburb choropleth
 *   routes — following CI/CD or manual release.
 *
 * RESPONSIBILITIES:
 *   - Probe Azure App Service health endpoint with retry & backoff for cold-starts
 *   - Probe Firebase Hosting production URL for valid SPA document delivery
 *   - Probe live Places API proxy on Azure with fixture mode to test full pipeline
 *   - Verify spatial safety guards (Null-Island and invalid radius rejection) on live API
 *   - Probe GIS routes (/api/tiles/pmtiles/cadastre, /api/tiles/cadastre/health,
 *     /api/suburbs/choropleth) honoring the HEL-48 PMTILES_CADASTRE_ENABLED gate
 *   - Output structured pass/fail metrics and exit with non-zero code on failure
 *
 * ARCHITECTURE ROLE:
 *   Post-deployment verification gate in CI/CD pipeline and operator CLI tool.
 *   Run via `npm run smoke` (`npx tsx scripts/smoke-test-deployment.ts`).
 *
 * KEY ELEMENTS:
 *   - probeWithRetry: Handles HTTP requests with exponential backoff
 *   - runSmokeTests: Main orchestrator executing all probes in sequence
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+), node:path, node:url
 *
 * DATA FLOW:
 *   Input: Target URLs and gate expectation via env vars or defaults
 *   Output: Terminal assertion logs, exit code 0 (success) or 1 (failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *   - 2026-12-28: Added HEL-48 gate-aware GIS probes for /api/tiles/pmtiles/cadastre,
 *     /api/tiles/cadastre/health, and /api/suburbs/choropleth, and exported
 *     runSmokeTests for unit testing.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST, FIREBASE_SPA_HOST, and EXPECT_PMTILES_CADASTRE_ENABLED
 *   - Under HEL-48 Mode A, EXPECT_PMTILES_CADASTRE_ENABLED defaults to 'false'
 * ============================================================
 */

import path from 'node:path';
import { pathToFileURL } from 'node:url';

export interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  data?: any;
  error?: string;
}

export interface SmokeTestLogger {
  log: (line: string) => void;
  warn: (line: string) => void;
  error: (line: string) => void;
}

export interface SmokeTestOptions {
  azureApiHost?: string;
  firebaseSpaHost?: string;
  expectPmtilesEnabled?: boolean;
  maxRetries?: number;
  initialDelayMs?: number;
  logger?: SmokeTestLogger;
}

export interface SmokeTestSummary {
  ok: boolean;
  passedTests: number;
  totalTests: number;
}

export async function probeWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = 5,
  initialDelayMs = 2000,
  acceptedStatuses: ReadonlySet<number> = new Set(),
): Promise<ProbeResult> {
  let attempt = 0;
  let delay = initialDelayMs;

  while (attempt < maxRetries) {
    attempt++;
    const startTime = Date.now();
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(15000),
      });
      const durationMs = Date.now() - startTime;
      const isJson = response.headers.get('content-type')?.includes('application/json');
      const data = isJson ? await response.json() : await response.text();

      if (response.ok) {
        return { ok: true, status: response.status, durationMs, data };
      }

      if (acceptedStatuses.has(response.status)) {
        return { ok: false, status: response.status, durationMs, data };
      }

      // If client error (4xx), return immediately without retrying unless 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, durationMs, data };
      }

      if (attempt === maxRetries) {
        return { ok: false, status: response.status, durationMs, data };
      }

      console.warn(`    [RETRY ${attempt}/${maxRetries}] Server returned HTTP ${response.status}. Retrying in ${delay}ms...`);
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      console.warn(`    [RETRY ${attempt}/${maxRetries}] Request failed (${err?.message || err}). Retrying in ${delay}ms...`);
      if (attempt === maxRetries) {
        return { ok: false, status: 0, durationMs, error: err?.message || String(err) };
      }
    }

    await new Promise((resolve) => setTimeout(resolve, delay));
    delay = Math.min(delay * 1.5, 10000);
  }

  return { ok: false, status: 0, durationMs: 0, error: 'Max retries exhausted' };
}

export async function runSmokeTests(options: SmokeTestOptions = {}): Promise<SmokeTestSummary> {
  const azureApiHost = options.azureApiHost ?? process.env.AZURE_API_HOST ?? 'https://capewise-fd-dev-api.azurewebsites.net';
  const firebaseSpaHost = options.firebaseSpaHost ?? process.env.FIREBASE_SPA_HOST ?? 'https://capewise-fd-dev.web.app';
  const expectPmtilesEnabled =
    options.expectPmtilesEnabled ?? process.env.EXPECT_PMTILES_CADASTRE_ENABLED === 'true';
  const maxRetries = options.maxRetries ?? 5;
  const initialDelayMs = options.initialDelayMs ?? 2000;
  const logger: SmokeTestLogger = options.logger ?? {
    log: (line) => console.log(line),
    warn: (line) => console.warn(line),
    error: (line) => console.error(line),
  };

  let totalTests = 0;
  let passedTests = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    totalTests++;
    if (condition) {
      passedTests++;
      logger.log(`  ✓ [PASS] ${testName}`);
    } else {
      logger.error(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    }
  }

  logger.log('====================================================');
  logger.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  logger.log(`Azure API Host:        ${azureApiHost}`);
  logger.log(`Firebase SPA Host:     ${firebaseSpaHost}`);
  logger.log(`HEL-48 PMTiles Gate:   ${expectPmtilesEnabled ? 'ENABLED (expecting 200 descriptor)' : 'DISABLED / Mode A (expecting 404 PMTILES_DISABLED)'}`);
  logger.log('====================================================\n');

  // --- 1. Azure App Service API Health Probe ---
  logger.log('--- 1. Azure App Service Health Probe ---');
  const healthUrl = `${azureApiHost}/api/health`;
  const healthRes = await probeWithRetry(healthUrl, {}, maxRetries, initialDelayMs);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  logger.log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Firebase Hosting SPA Probe ---
  logger.log('\n--- 2. Firebase Hosting SPA Probe ---');
  const spaRes = await probeWithRetry(firebaseSpaHost, {}, maxRetries, initialDelayMs);
  assert(spaRes.ok, `GET ${firebaseSpaHost} returned HTTP 200`, `got HTTP ${spaRes.status}`);
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('CapeWise'),
    `SPA HTML document contains 'CapeWise'`,
    'HTML body missing CapeWise title or branding',
  );
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('id="root"'),
    `SPA HTML document contains #root mount element`,
  );
  logger.log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 3. Live Places API Proxy Smoke Test (Fixture Mode) ---
  logger.log('\n--- 3. Places API Proxy (CBD Fixture Verification) ---');
  const placesUrl = `${azureApiHost}/api/places/nearbySearch`;
  const placesRes = await probeWithRetry(
    placesUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-places-fixture': 'true',
      },
      body: JSON.stringify({
        center: [18.4241, -33.9249],
        radiusMeters: 1500,
        categories: ['education', 'healthcare'],
      }),
    },
    maxRetries,
    initialDelayMs,
  );

  assert(placesRes.ok, `POST ${placesUrl} returned HTTP 200`, `got HTTP ${placesRes.status}`);
  assert(Array.isArray(placesRes.data?.places), `Response contains places array`);
  assert(
    (placesRes.data?.places?.length || 0) > 0,
    `Places array is non-empty in fixture mode (${placesRes.data?.places?.length || 0} returned)`,
  );
  const samplePlace = placesRes.data?.places?.[0];
  assert(samplePlace && typeof samplePlace.id === 'string', `Sample place has valid id string`);
  assert(samplePlace && typeof samplePlace.name === 'string', `Sample place has name string (${samplePlace?.name})`);
  assert(
    samplePlace && Array.isArray(samplePlace.location) && samplePlace.location.length === 2,
    `Sample place location is [lon, lat]`,
  );
  logger.log(`    Places proxy response time: ${placesRes.durationMs}ms`);

  // --- 4. Spatial Safety Guards on Live API ---
  logger.log('\n--- 4. Live API Spatial Guardrails ---');
  const nullIslandRes = await probeWithRetry(
    placesUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-places-fixture': 'true',
      },
      body: JSON.stringify({
        center: [0, 0],
        radiusMeters: 1500,
        categories: ['education'],
      }),
    },
    maxRetries,
    initialDelayMs,
  );
  assert(
    nullIslandRes.status === 400,
    `Rejects Null-Island [0, 0] with HTTP 400`,
    `got HTTP ${nullIslandRes.status}`,
  );
  assert(
    nullIslandRes.data?.code === 'spatial_threshold_failure' || nullIslandRes.data?.code === 'invalid_coordinates',
    `Null-Island error code is 'spatial_threshold_failure'`,
    `got ${nullIslandRes.data?.code}`,
  );

  const invalidRadiusRes = await probeWithRetry(
    placesUrl,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-places-fixture': 'true',
      },
      body: JSON.stringify({
        center: [18.4241, -33.9249],
        radiusMeters: 500,
        categories: ['education'],
      }),
    },
    maxRetries,
    initialDelayMs,
  );
  assert(
    invalidRadiusRes.status === 400,
    `Rejects unallowlisted radius (500m) with HTTP 400`,
    `got HTTP ${invalidRadiusRes.status}`,
  );
  assert(
    invalidRadiusRes.data?.code === 'invalid_radius',
    `Invalid radius error code is 'invalid_radius'`,
    `got ${invalidRadiusRes.data?.code}`,
  );

  // --- 5. GIS Routes (HEL-48 Gate-Aware Verification) ---
  logger.log('\n--- 5. GIS Routes (PMTiles Descriptor, Cadastre Health & Suburb Choropleth) ---');

  // 5a. /api/tiles/pmtiles/cadastre
  const pmtilesDescriptorUrl = `${azureApiHost}/api/tiles/pmtiles/cadastre`;
  const descriptorRes = await probeWithRetry(
    pmtilesDescriptorUrl,
    {},
    maxRetries,
    initialDelayMs,
    expectPmtilesEnabled ? new Set() : new Set([404]),
  );

  if (expectPmtilesEnabled) {
    assert(
      descriptorRes.status === 200,
      `GET ${pmtilesDescriptorUrl} returned HTTP 200 (HEL-48 gate enabled)`,
      `got HTTP ${descriptorRes.status}`,
    );
    assert(
      descriptorRes.data?.schemaVersion === '1.0.0' && descriptorRes.data?.layerId === 'coct-cadastre',
      `PMTiles descriptor has schemaVersion '1.0.0' and layerId 'coct-cadastre'`,
      `got ${JSON.stringify(descriptorRes.data)}`,
    );
    const archiveUrl = descriptorRes.data?.archiveUrl;
    assert(
      typeof archiveUrl === 'string' && archiveUrl.startsWith('https://') && !archiveUrl.includes('?'),
      `PMTiles descriptor archiveUrl is a clean HTTPS URL without query parameters`,
      `got ${typeof archiveUrl === 'string' ? archiveUrl.replace(/\?.*$/, '?<redacted>') : String(archiveUrl)}`,
    );
    assert(
      typeof descriptorRes.data?.minzoom === 'number' &&
        typeof descriptorRes.data?.maxzoom === 'number' &&
        descriptorRes.data.minzoom < descriptorRes.data.maxzoom,
      `PMTiles descriptor has valid zoom range`,
      `got ${descriptorRes.data?.minzoom}-${descriptorRes.data?.maxzoom}`,
    );
    assert(
      typeof descriptorRes.data?.sha256 === 'string' && /^[a-f0-9]{64}$/i.test(descriptorRes.data.sha256),
      `PMTiles descriptor includes valid 64-hex sha256`,
    );
  } else {
    assert(
      descriptorRes.status === 404,
      `GET ${pmtilesDescriptorUrl} returned HTTP 404 under HEL-48 Mode A gate`,
      `got HTTP ${descriptorRes.status}`,
    );
    assert(
      descriptorRes.data?.code === 'PMTILES_DISABLED',
      `PMTiles descriptor error code is 'PMTILES_DISABLED'`,
      `got ${JSON.stringify(descriptorRes.data)}`,
    );
  }

  // 5b. /api/tiles/cadastre/health
  const cadastreHealthUrl = `${azureApiHost}/api/tiles/cadastre/health`;
  const cadastreHealthRes = await probeWithRetry(
    cadastreHealthUrl,
    {},
    maxRetries,
    initialDelayMs,
    expectPmtilesEnabled ? new Set() : new Set([503]),
  );

  if (expectPmtilesEnabled) {
    assert(
      cadastreHealthRes.status === 200,
      `GET ${cadastreHealthUrl} returned HTTP 200 (HEL-48 gate enabled)`,
      `got HTTP ${cadastreHealthRes.status}`,
    );
    assert(
      cadastreHealthRes.data?.healthy === true,
      `Cadastre tile health reports healthy: true`,
      `got ${JSON.stringify(cadastreHealthRes.data)}`,
    );
  } else {
    const validGatedHealth =
      (cadastreHealthRes.status === 200 && cadastreHealthRes.data?.healthy === true) ||
      (cadastreHealthRes.status === 503 &&
        cadastreHealthRes.data?.healthy === false &&
        typeof cadastreHealthRes.data?.error === 'string');
    assert(
      validGatedHealth,
      `GET ${cadastreHealthUrl} returned valid HEL-48 gated health contract (200 healthy or 503 unavailable)`,
      `got HTTP ${cadastreHealthRes.status} ${JSON.stringify(cadastreHealthRes.data)}`,
    );
  }

  // 5c. /api/suburbs/choropleth
  const choroplethUrl = `${azureApiHost}/api/suburbs/choropleth?metric=medianValueZar`;
  const choroplethRes = await probeWithRetry(choroplethUrl, {}, maxRetries, initialDelayMs);
  assert(
    choroplethRes.status === 200,
    `GET ${choroplethUrl} returned HTTP 200`,
    `got HTTP ${choroplethRes.status}`,
  );
  assert(
    choroplethRes.data?.type === 'FeatureCollection' && choroplethRes.data?.metric === 'medianValueZar',
    `Suburb choropleth returns GeoJSON FeatureCollection for metric 'medianValueZar'`,
    `got type=${choroplethRes.data?.type} metric=${choroplethRes.data?.metric}`,
  );
  assert(
    Array.isArray(choroplethRes.data?.features) && choroplethRes.data.features.length > 0,
    `Suburb choropleth features array is non-empty (${choroplethRes.data?.features?.length || 0} suburbs)`,
  );
  const sampleSuburb = choroplethRes.data?.features?.[0];
  assert(
    sampleSuburb?.type === 'Feature' &&
      typeof sampleSuburb?.properties?.suburb === 'string' &&
      Boolean(sampleSuburb?.geometry),
    `Sample choropleth feature has geometry and suburb name`,
  );

  // Invalid choropleth metric guardrail
  const invalidMetricUrl = `${azureApiHost}/api/suburbs/choropleth?metric=invalid_metric_probe`;
  const invalidMetricRes = await probeWithRetry(invalidMetricUrl, {}, maxRetries, initialDelayMs);
  assert(
    invalidMetricRes.status === 400,
    `Rejects invalid choropleth metric with HTTP 400`,
    `got HTTP ${invalidMetricRes.status}`,
  );
  assert(
    invalidMetricRes.data?.error === 'invalid_metric',
    `Invalid choropleth metric returns error 'invalid_metric'`,
    `got ${JSON.stringify(invalidMetricRes.data)}`,
  );

  logger.log('\n====================================================');
  logger.log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  logger.log('====================================================\n');

  return {
    ok: passedTests === totalTests,
    passedTests,
    totalTests,
  };
}

const invokedDirectly =
  process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;

if (invokedDirectly) {
  runSmokeTests()
    .then((summary) => {
      if (!summary.ok) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('Fatal error executing smoke tests:', err);
      process.exit(1);
    });
}
