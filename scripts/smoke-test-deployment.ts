/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.ts
 * PURPOSE:
 *   Production and staging-slot deployment smoke test and health
 *   verification suite for CapeWise. Validates live Firebase Hosting
 *   and Azure App Service endpoints following CI/CD or manual release.
 *
 * RESPONSIBILITIES:
 *   - Probe Azure App Service health endpoint with retry & backoff for cold-starts
 *   - Probe Firebase Hosting production URL for valid SPA document delivery
 *   - Probe live Places API proxy on Azure with fixture mode to test full pipeline
 *   - Verify spatial safety guards (Null-Island and invalid radius rejection) on live API
 *   - Probe GET /api/suburbs/choropleth for HTTP 200 application/json GeoJSON FeatureCollection
 *   - Output structured pass/fail metrics and exit with non-zero code on failure
 *
 * ARCHITECTURE ROLE:
 *   Pre-swap staging verification gate and post-deployment verification gate
 *   in CI/CD pipeline and operator CLI tool.
 *   Run via `npx tsx scripts/smoke-test-deployment.ts`.
 *
 * KEY ELEMENTS:
 *   - probeWithRetry: Handles HTTP requests with exponential backoff
 *   - runSmokeTests: Main orchestrator executing all probes in sequence
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+), node:url
 *
 * DATA FLOW:
 *   Input: Target URLs via env vars or default production endpoints
 *   Output: Terminal assertion logs, exit code 0 (success) or 1 (failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *   - 2026-12-28: Added GET /api/suburbs/choropleth HTTP 200 GeoJSON FeatureCollection
 *     probe, preserved last HTTP status/content-type on retry exhaustion, and exported
 *     runSmokeTests for deterministic unit testing.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST and FIREBASE_SPA_HOST overrides if provided in env
 * ============================================================
 */

import { pathToFileURL } from 'node:url';
import { runConnectorContractProbes } from './probe-connector-contracts.ts';

export interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  contentType?: string;
  data?: any;
  error?: string;
}

export interface SmokeTestOptions {
  azureApiHost?: string;
  firebaseSpaHost?: string;
  maxRetries?: number;
  initialDelayMs?: number;
  quiet?: boolean;
}

export interface SmokeTestSummary {
  passed: boolean;
  passedTests: number;
  totalTests: number;
}

const DEFAULT_AZURE_API_HOST = 'https://capewise-fd-dev-api.azurewebsites.net';
const DEFAULT_FIREBASE_SPA_HOST = 'https://capewise-fd-dev.web.app';

export async function probeWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = Number(process.env.SMOKE_MAX_RETRIES) || 5,
  initialDelayMs = Number(process.env.SMOKE_INITIAL_DELAY_MS) || 2000,
  quiet = false
): Promise<ProbeResult> {
  let attempt = 0;
  let delay = initialDelayMs;
  let lastStatus = 0;
  let lastDurationMs = 0;
  let lastContentType = '';
  let lastData: any;

  while (attempt < maxRetries) {
    attempt++;
    const startTime = Date.now();
    try {
      const response = await fetch(url, {
        ...options,
        signal: AbortSignal.timeout(15000),
      });
      const durationMs = Date.now() - startTime;
      const contentType = response.headers.get('content-type') || '';
      const isJson = contentType.toLowerCase().includes('application/json');
      const data = isJson ? await response.json() : await response.text();

      if (response.ok) {
        return { ok: true, status: response.status, durationMs, contentType, data };
      }

      // If client error (4xx), return immediately without retrying unless 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, durationMs, contentType, data };
      }

      lastStatus = response.status;
      lastDurationMs = durationMs;
      lastContentType = contentType;
      lastData = data;
      if (!quiet) {
        console.warn(`    [RETRY ${attempt}/${maxRetries}] Server returned HTTP ${response.status}. Retrying in ${delay}ms...`);
      }
    } catch (err: any) {
      const durationMs = Date.now() - startTime;
      if (!quiet) {
        console.warn(`    [RETRY ${attempt}/${maxRetries}] Request failed (${err?.message || err}). Retrying in ${delay}ms...`);
      }
      if (attempt === maxRetries) {
        return { ok: false, status: 0, durationMs, error: err?.message || String(err) };
      }
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, 10000);
    }
  }

  return {
    ok: false,
    status: lastStatus,
    durationMs: lastDurationMs,
    contentType: lastContentType || undefined,
    data: lastData,
    error: 'Max retries exhausted',
  };
}

export async function runSmokeTests(opts: SmokeTestOptions = {}): Promise<SmokeTestSummary> {
  const azureApiHost = (opts.azureApiHost || process.env.AZURE_API_HOST || DEFAULT_AZURE_API_HOST).replace(/\/+$/, '');
  const firebaseSpaHost = (opts.firebaseSpaHost || process.env.FIREBASE_SPA_HOST || DEFAULT_FIREBASE_SPA_HOST).replace(/\/+$/, '');
  const maxRetries = opts.maxRetries ?? (Number(process.env.SMOKE_MAX_RETRIES) || 5);
  const initialDelayMs = opts.initialDelayMs ?? (Number(process.env.SMOKE_INITIAL_DELAY_MS) || 2000);
  const quiet = opts.quiet ?? false;

  const log = (...args: unknown[]) => {
    if (!quiet) console.log(...args);
  };
  const logErr = (...args: unknown[]) => {
    if (!quiet) console.error(...args);
  };

  let totalTests = 0;
  let passedTests = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    totalTests++;
    if (condition) {
      passedTests++;
      log(`  ✓ [PASS] ${testName}`);
    } else {
      logErr(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    }
  }

  log('====================================================');
  log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  log(`Azure API Host:    ${azureApiHost}`);
  log(`Firebase SPA Host: ${firebaseSpaHost}`);
  log('====================================================\n');

  // --- 1. Azure App Service API Health Probe ---
  log('--- 1. Azure App Service Health Probe ---');
  const healthUrl = `${azureApiHost}/api/health`;
  const healthRes = await probeWithRetry(healthUrl, {}, maxRetries, initialDelayMs, quiet);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Firebase Hosting SPA Probe ---
  log('\n--- 2. Firebase Hosting SPA Probe ---');
  const spaRes = await probeWithRetry(firebaseSpaHost, {}, maxRetries, initialDelayMs, quiet);
  assert(spaRes.ok, `GET ${firebaseSpaHost} returned HTTP 200`, `got HTTP ${spaRes.status}`);
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('CapeWise'),
    `SPA HTML document contains 'CapeWise'`,
    'HTML body missing CapeWise title or branding'
  );
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('id="root"'),
    `SPA HTML document contains #root mount element`
  );
  log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 3. Live Places API Proxy Smoke Test (Fixture Mode) ---
  log('\n--- 3. Places API Proxy (CBD Fixture Verification) ---');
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
    quiet
  );

  assert(placesRes.ok, `POST ${placesUrl} returned HTTP 200`, `got HTTP ${placesRes.status}`);
  assert(Array.isArray(placesRes.data?.places), `Response contains places array`);
  assert(
    (placesRes.data?.places?.length || 0) > 0,
    `Places array is non-empty in fixture mode (${placesRes.data?.places?.length || 0} returned)`
  );
  const samplePlace = placesRes.data?.places?.[0];
  assert(samplePlace && typeof samplePlace.id === 'string', `Sample place has valid id string`);
  assert(samplePlace && typeof samplePlace.name === 'string', `Sample place has name string (${samplePlace?.name})`);
  assert(
    samplePlace && Array.isArray(samplePlace.location) && samplePlace.location.length === 2,
    `Sample place location is [lon, lat]`
  );
  log(`    Places proxy response time: ${placesRes.durationMs}ms`);

  // --- 4. Spatial Safety Guards on Live API ---
  log('\n--- 4. Live API Spatial Guardrails ---');
  // Null-Island rejection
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
    quiet
  );
  assert(
    nullIslandRes.status === 400,
    `Rejects Null-Island [0, 0] with HTTP 400`,
    `got HTTP ${nullIslandRes.status}`
  );
  assert(
    nullIslandRes.data?.code === 'spatial_threshold_failure' || nullIslandRes.data?.code === 'invalid_coordinates',
    `Null-Island error code is 'spatial_threshold_failure'`,
    `got ${nullIslandRes.data?.code}`
  );

  // Invalid radius rejection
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
        radiusMeters: 500, // Not in {800, 1500, 3000}
        categories: ['education'],
      }),
    },
    maxRetries,
    initialDelayMs,
    quiet
  );
  assert(
    invalidRadiusRes.status === 400,
    `Rejects unallowlisted radius (500m) with HTTP 400`,
    `got HTTP ${invalidRadiusRes.status}`
  );
  assert(
    invalidRadiusRes.data?.code === 'invalid_radius',
    `Invalid radius error code is 'invalid_radius'`,
    `got ${invalidRadiusRes.data?.code}`
  );

  // --- 5. Suburb Choropleth GeoJSON Artifact Probe ---
  log('\n--- 5. Suburb Choropleth GeoJSON Probe ---');
  const choroplethUrl = `${azureApiHost}/api/suburbs/choropleth`;
  const choroplethRes = await probeWithRetry(choroplethUrl, {}, maxRetries, initialDelayMs, quiet);
  assert(
    choroplethRes.ok && choroplethRes.status === 200,
    `GET ${choroplethUrl} returned HTTP 200`,
    `got HTTP ${choroplethRes.status}${choroplethRes.data?.error ? ` (${choroplethRes.data.error})` : ''}`
  );
  assert(
    typeof choroplethRes.contentType === 'string' && choroplethRes.contentType.toLowerCase().includes('application/json'),
    `Choropleth response has application/json content-type`,
    `got ${choroplethRes.contentType || 'none'}`
  );
  assert(
    choroplethRes.data?.type === 'FeatureCollection',
    `Choropleth payload is a GeoJSON FeatureCollection`,
    `got type=${JSON.stringify(choroplethRes.data?.type)}`
  );
  const featureCount = Array.isArray(choroplethRes.data?.features) ? choroplethRes.data.features.length : 0;
  assert(
    Array.isArray(choroplethRes.data?.features) && featureCount > 0,
    `Choropleth FeatureCollection has non-empty features array (${featureCount} features)`,
    `got ${Array.isArray(choroplethRes.data?.features) ? '0 features' : typeof choroplethRes.data?.features}`
  );
  log(`    Choropleth response time: ${choroplethRes.durationMs}ms`);
  // --- 6. Upstream Connector Contract Probes (BigQuery dryRun & OpenAQ v3 Schema) ---
  console.log('\n--- 6. Upstream Connector Contract Probes ---');
  const contractSummary = await runConnectorContractProbes();
  for (const outcome of contractSummary.outcomes) {
    if (outcome.status === 'skipped') {
      console.log(`  ○ [SKIP] ${outcome.name} — ${outcome.detail}`);
    } else {
      assert(
        outcome.status === 'passed',
        `Contract probe ${outcome.name}`,
        outcome.detail,
      );
    }
  }

  console.log('\n====================================================');
  console.log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('====================================================\n');

  log('\n====================================================');
  log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  log('====================================================\n');

  return {
    passed: passedTests === totalTests,
    passedTests,
    totalTests,
  };
}

const isDirectExecution =
  typeof process.argv[1] === 'string' && import.meta.url === pathToFileURL(process.argv[1]).href;

if (isDirectExecution) {
  runSmokeTests()
    .then((summary) => {
      if (!summary.passed) {
        process.exit(1);
      }
    })
    .catch((err) => {
      console.error('Fatal error executing smoke tests:', err);
      process.exit(1);
    });
}
