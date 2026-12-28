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
 *   - probeEndpointWithRetry: Handles HTTP requests with exponential backoff
 *   - runSmokeTests: Main orchestrator executing all probes in sequence
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+)
 *
 * DATA FLOW:
 *   Input: Target URLs via env vars or default production endpoints
 *   Output: Terminal assertion logs, exit code 0 (success) or 1 (failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST and FIREBASE_SPA_HOST overrides if provided in env
 * ============================================================
 */

import { pathToFileURL } from 'node:url';

interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  data?: any;
  error?: string;
}

const SENTRY_DSN_BUNDLE_RE = /https:\/\/[a-zA-Z0-9]+@[^"'\s]*sentry\.io\/\d+/;

export function extractSpaEntryAssetPath(html: string): string | null {
  const moduleScriptRe = /<script\b[^>]*\btype=["']module["'][^>]*\bsrc=["']([^"']+\.js)["'][^>]*>/i;
  const reverseAttrRe = /<script\b[^>]*\bsrc=["']([^"']+\.js)["'][^>]*\btype=["']module["'][^>]*>/i;
  const match = html.match(moduleScriptRe) ?? html.match(reverseAttrRe);
  return match?.[1] ?? null;
}

export function bundleContainsSentryDsn(bundleSource: string): boolean {
  return SENTRY_DSN_BUNDLE_RE.test(bundleSource);
}

const AZURE_API_HOST = process.env.AZURE_API_HOST || 'https://capewise-fd-dev-api.azurewebsites.net';
const FIREBASE_SPA_HOST = process.env.FIREBASE_SPA_HOST || 'https://capewise-fd-dev.web.app';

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

async function probeWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = 5,
  initialDelayMs = 2000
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

      // If client error (4xx), return immediately without retrying unless 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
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

async function runSmokeTests() {
  console.log('====================================================');
  console.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  console.log(`Azure API Host:    ${AZURE_API_HOST}`);
  console.log(`Firebase SPA Host: ${FIREBASE_SPA_HOST}`);
  console.log('====================================================\n');

  // --- 1. Azure App Service API Health Probe ---
  console.log('--- 1. Azure App Service Health Probe ---');
  const healthUrl = `${AZURE_API_HOST}/api/health`;
  const healthRes = await probeWithRetry(healthUrl);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  assert(
    healthRes.data?.telemetryEnabled === true,
    `Health telemetryEnabled is true`,
    `got ${JSON.stringify(healthRes.data?.telemetryEnabled)}`
  );
  console.log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Firebase Hosting SPA Probe ---
  console.log('\n--- 2. Firebase Hosting SPA Probe ---');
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
  const entryAssetPath = typeof spaRes.data === 'string' ? extractSpaEntryAssetPath(spaRes.data) : null;
  assert(
    Boolean(entryAssetPath),
    `SPA HTML document declares module entry script (${entryAssetPath || 'missing'})`,
    'No <script type="module" src="...js"> entry asset found in SPA HTML'
  );
  if (entryAssetPath) {
    const entryAssetUrl = new URL(entryAssetPath, FIREBASE_SPA_HOST).toString();
    const entryAssetRes = await probeWithRetry(entryAssetUrl);
    assert(
      entryAssetRes.ok,
      `GET ${entryAssetUrl} returned HTTP 200`,
      `got HTTP ${entryAssetRes.status}`
    );
    assert(
      typeof entryAssetRes.data === 'string' && bundleContainsSentryDsn(entryAssetRes.data),
      `SPA entry asset includes a configured Sentry DSN`,
      `No sentry.io DSN found in ${entryAssetUrl}`
    );
  }
  console.log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 3. Live Places API Proxy Smoke Test (Fixture Mode) ---
  console.log('\n--- 3. Places API Proxy (CBD Fixture Verification) ---');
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

  // --- 4. Spatial Safety Guards on Live API ---
  console.log('\n--- 4. Live API Spatial Guardrails ---');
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

  console.log('\n====================================================');
  console.log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('====================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  runSmokeTests().catch((err) => {
    console.error('Fatal error executing smoke tests:', err);
    process.exit(1);
  });
}
