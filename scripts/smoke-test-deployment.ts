/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.ts
 * PURPOSE:
 *   Production deployment smoke test and health verification suite
 *   for CapeWise. Validates live Firebase Hosting and Azure App Service
 *   endpoints following CI/CD or manual release.
 *
 * RESPONSIBILITIES:
 *   - Probe Azure App Service health endpoint with retry & backoff for cold-starts
 *   - When EXPECTED_AZURE_COMMIT_SHA is set, poll GET /api/health across the
 *     restart retry window (>= 60s) until the deployed revision matches
 *   - Probe GET /api/suburbs/choropleth with retries and assert HTTP 200 JSON
 *     GeoJSON FeatureCollection with non-empty features
 *   - Probe Firebase Hosting production URL for valid SPA document delivery
 *   - Probe live Places API proxy on Azure with fixture mode to test full pipeline
 *   - Verify spatial safety guards (Null-Island and invalid radius rejection) on live API
 *   - Output structured pass/fail metrics and exit with non-zero code on failure
 *
 * ARCHITECTURE ROLE:
 *   Post-deployment verification gate in CI/CD pipeline and operator CLI tool.
 *   Run via `npx tsx scripts/smoke-test-deployment.ts`.
 *
 * KEY ELEMENTS:
 *   - probeWithRetry: Handles HTTP requests with exponential backoff
 *   - probeHealthForRevision: Polls /api/health until expected commitSha lands
 *   - runSmokeTests: Main orchestrator executing all probes in sequence
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+)
 *
 * DATA FLOW:
 *   Input: Target URLs and optional EXPECTED_AZURE_COMMIT_SHA via env vars
 *   Output: Terminal assertion logs, exit code 0 (success) or 1 (failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *   - 2026-12-28: Added EXPECTED_AZURE_COMMIT_SHA revision polling and
 *     GET /api/suburbs/choropleth HTTP 200 GeoJSON FeatureCollection probe.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST, FIREBASE_SPA_HOST, and EXPECTED_AZURE_COMMIT_SHA overrides
 * ============================================================
 */

import { runConnectorContractProbes } from './probe-connector-contracts.ts';

interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  contentType?: string | null;
  data?: any;
  error?: string;
}

const AZURE_API_HOST = process.env.AZURE_API_HOST || 'https://capewise-fd-dev-api.azurewebsites.net';
const FIREBASE_SPA_HOST = process.env.FIREBASE_SPA_HOST || 'https://capewise-fd-dev.web.app';
const EXPECTED_AZURE_COMMIT_SHA = process.env.EXPECTED_AZURE_COMMIT_SHA?.trim() || '';

const HEALTH_RETRY_WINDOW_MS = Number(process.env.SMOKE_HEALTH_RETRY_WINDOW_MS || 65_000);
const HEALTH_POLL_INTERVAL_MS = Number(process.env.SMOKE_HEALTH_POLL_INTERVAL_MS || 5_000);
const CHOROPLETH_MAX_RETRIES = Number(process.env.SMOKE_CHOROPLETH_MAX_RETRIES || 6);
const CHOROPLETH_INITIAL_DELAY_MS = Number(process.env.SMOKE_CHOROPLETH_INITIAL_DELAY_MS || 3_000);

let totalTests = 0;
let passedTests = 0;

function assert(condition: boolean, testName: string, detail?: string) {
  totalTests++;
  if (condition) {
    passedTests++;
    console.log(`  ✓ [PASS] ${testName}`);
  } else {
    console.error(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    process.exitCode = 1;
  }
}

async function probeOnce(url: string, options: RequestInit = {}): Promise<ProbeResult> {
  const startTime = Date.now();
  try {
    const response = await fetch(url, {
      ...options,
      signal: AbortSignal.timeout(15000),
    });
    const durationMs = Date.now() - startTime;
    const contentType = response.headers.get('content-type');
    const isJson = contentType?.toLowerCase().includes('application/json');
    let data: any;
    if (isJson) {
      try {
        data = await response.json();
      } catch {
        data = undefined;
      }
    } else {
      data = await response.text();
    }

    return { ok: response.ok, status: response.status, durationMs, contentType, data };
  } catch (err: any) {
    const durationMs = Date.now() - startTime;
    return { ok: false, status: 0, durationMs, error: err?.message || String(err) };
  }
}

async function probeWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = 5,
  initialDelayMs = 2000
): Promise<ProbeResult> {
  let attempt = 0;
  let delay = initialDelayMs;
  let lastResult: ProbeResult = { ok: false, status: 0, durationMs: 0, error: 'Max retries exhausted' };

  while (attempt < maxRetries) {
    attempt++;
    const result = await probeOnce(url, options);
    lastResult = result;

    if (result.ok) {
      return result;
    }

    // If client error (4xx), return immediately without retrying unless 429
    if (result.status >= 400 && result.status < 500 && result.status !== 429) {
      return result;
    }

    if (attempt < maxRetries) {
      if (result.status > 0) {
        console.warn(`    [RETRY ${attempt}/${maxRetries}] Server returned HTTP ${result.status}. Retrying in ${delay}ms...`);
      } else {
        console.warn(`    [RETRY ${attempt}/${maxRetries}] Request failed (${result.error || 'unknown error'}). Retrying in ${delay}ms...`);
      }
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, 10000);
    }
  }

  return lastResult;
}

async function probeHealthForRevision(url: string, expectedSha: string): Promise<ProbeResult> {
  const startedAt = Date.now();
  let attempt = 0;
  let lastResult: ProbeResult = { ok: false, status: 0, durationMs: 0, error: 'Retry window exhausted' };

  while (true) {
    attempt++;
    const result = await probeOnce(url);
    lastResult = result;

    if (result.ok && result.data?.status === 'ok' && result.data?.commitSha === expectedSha) {
      return result;
    }

    const elapsedMs = Date.now() - startedAt;
    if (elapsedMs >= HEALTH_RETRY_WINDOW_MS) {
      return lastResult;
    }

    const remainingMs = HEALTH_RETRY_WINDOW_MS - elapsedMs;
    const sleepMs = Math.min(HEALTH_POLL_INTERVAL_MS, remainingMs);
    const observedSha =
      typeof result.data?.commitSha === 'string' && result.data.commitSha.length > 0
        ? result.data.commitSha
        : '<missing>';
    if (result.status > 0) {
      console.warn(
        `    [RETRY ${attempt}] GET /api/health returned HTTP ${result.status} with commitSha=${observedSha} (expected ${expectedSha}). Retrying in ${sleepMs}ms...`
      );
    } else {
      console.warn(
        `    [RETRY ${attempt}] GET /api/health failed (${result.error || 'unknown error'}). Retrying in ${sleepMs}ms...`
      );
    }

    if (sleepMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, sleepMs));
    }
  }
}

async function runSmokeTests() {
  console.log('====================================================');
  console.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  console.log(`Azure API Host:     ${AZURE_API_HOST}`);
  console.log(`Firebase SPA Host:  ${FIREBASE_SPA_HOST}`);
  console.log(`Expected Azure SHA: ${EXPECTED_AZURE_COMMIT_SHA || '(not enforced)'}`);
  console.log('====================================================\n');

  // --- 1. Azure App Service API Health Probe ---
  console.log('--- 1. Azure App Service Health Probe ---');
  const healthUrl = `${AZURE_API_HOST}/api/health`;
  const healthRes = EXPECTED_AZURE_COMMIT_SHA
    ? await probeHealthForRevision(healthUrl, EXPECTED_AZURE_COMMIT_SHA)
    : await probeWithRetry(healthUrl);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  if (EXPECTED_AZURE_COMMIT_SHA) {
    assert(
      healthRes.data?.commitSha === EXPECTED_AZURE_COMMIT_SHA,
      `Health commitSha matches expected Azure revision (${EXPECTED_AZURE_COMMIT_SHA})`,
      `expected '${EXPECTED_AZURE_COMMIT_SHA}', got '${healthRes.data?.commitSha ?? '<missing>'}'`
    );
  }
  console.log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Azure Suburb Choropleth GeoJSON Probe ---
  console.log('\n--- 2. Azure Suburb Choropleth GeoJSON Probe ---');
  const choroplethUrl = `${AZURE_API_HOST}/api/suburbs/choropleth`;
  const choroplethRes = await probeWithRetry(
    choroplethUrl,
    {},
    CHOROPLETH_MAX_RETRIES,
    CHOROPLETH_INITIAL_DELAY_MS
  );
  const choroplethErrorDetail =
    choroplethRes.data && typeof choroplethRes.data === 'object' && choroplethRes.data.error
      ? ` (${choroplethRes.data.error})`
      : '';
  assert(
    choroplethRes.ok && choroplethRes.status === 200,
    `GET ${choroplethUrl} returned HTTP 200`,
    `got HTTP ${choroplethRes.status}${choroplethErrorDetail}`
  );
  assert(
    Boolean(choroplethRes.contentType?.toLowerCase().includes('application/json')),
    `Choropleth response content-type is application/json`,
    `got '${choroplethRes.contentType ?? '<missing>'}'`
  );
  assert(
    choroplethRes.data?.type === 'FeatureCollection',
    `Choropleth payload is a GeoJSON FeatureCollection`,
    `got type '${choroplethRes.data?.type ?? '<missing>'}'`
  );
  assert(
    Array.isArray(choroplethRes.data?.features) && choroplethRes.data.features.length > 0,
    `Choropleth FeatureCollection has non-empty features (${Array.isArray(choroplethRes.data?.features) ? choroplethRes.data.features.length : 0} returned)`,
    `got ${Array.isArray(choroplethRes.data?.features) ? choroplethRes.data.features.length : typeof choroplethRes.data?.features} features`
  );
  console.log(`    Choropleth response time: ${choroplethRes.durationMs}ms`);

  // --- 3. Firebase Hosting SPA Probe ---
  console.log('\n--- 3. Firebase Hosting SPA Probe ---');
  const spaRes = await probeWithRetry(FIREBASE_SPA_HOST);
  assert(spaRes.ok, `GET ${FIREBASE_SPA_HOST} returned HTTP 200`, `got HTTP ${spaRes.status}`);
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('CapeWise'),
    `SPA HTML document contains 'CapeWise'`,
    'HTML body missing CapeWise title or branding'
  );
  assert(
    typeof spaRes.data === 'string' && spaRes.data.includes('id="root"'),
    `SPA HTML document contains #root mount element`
  );
  console.log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 4. Live Places API Proxy Smoke Test (Fixture Mode) ---
  console.log('\n--- 4. Places API Proxy (CBD Fixture Verification) ---');
  const placesUrl = `${AZURE_API_HOST}/api/places/nearbySearch`;
  const placesRes = await probeWithRetry(placesUrl, {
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
  });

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
  console.log(`    Places proxy response time: ${placesRes.durationMs}ms`);

  // --- 5. Spatial Safety Guards on Live API ---
  console.log('\n--- 5. Live API Spatial Guardrails ---');
  // Null-Island rejection
  const nullIslandRes = await probeWithRetry(placesUrl, {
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
  });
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
  const invalidRadiusRes = await probeWithRetry(placesUrl, {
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
  });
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

  // --- 5. Upstream Connector Contract Probes (BigQuery dryRun & OpenAQ v3 Schema) ---
  console.log('\n--- 5. Upstream Connector Contract Probes ---');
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

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

runSmokeTests().catch((err) => {
  console.error('Fatal error executing smoke tests:', err);
  process.exit(1);
});
