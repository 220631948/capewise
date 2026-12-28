/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.ts
 * PURPOSE:
 *   Production deployment smoke test and health verification suite
 *   for CapeWise. Validates live Firebase Hosting and Azure App Service
 *   endpoints following CI/CD or manual release, including gate-aware
 *   GIS probes for PMTiles cadastre, cadastre health, and suburb choropleth.
 *
 * RESPONSIBILITIES:
 *   - Probe Azure App Service health endpoint with retry & backoff for cold-starts
 *   - Probe Firebase Hosting production URL for valid SPA document delivery
 *   - Probe live Places API proxy on Azure with fixture mode to test full pipeline
 *   - Verify spatial safety guards (Null-Island and invalid radius rejection) on live API
 *   - Probe GET /api/tiles/pmtiles/cadastre honoring the HEL-48 production gate
 *     (404 PMTILES_DISABLED/PMTILES_MANIFEST_ABSENT by default; 200 + live PMTiles
 *     archive verification when PMTILES_SMOKE_EXPECT_ENABLED=true)
 *   - Probe GET /api/tiles/cadastre/health for healthy MVT header response
 *   - Probe GET /api/suburbs/choropleth for valid FeatureCollection and 400 invalid_metric guard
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
 *   - Global fetch (Node 18+)
 *   - src/services/tiles/pmtilesDescriptor (parseCadastrePmtilesDescriptor)
 *   - scripts/pmtiles-smoke-test (runPmtilesSmokeTest)
 *
 * DATA FLOW:
 *   Input: Target URLs and gate flags via env vars or options
 *   Output: Terminal assertion logs, exit code 0 (success) or 1 (failure)
 *
 * CHANGE NOTES:
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *   - 2026-12-28: Added gate-aware probes for /api/tiles/pmtiles/cadastre,
 *     /api/tiles/cadastre/health, and /api/suburbs/choropleth (with invalid_metric
 *     guard), preserving the HEL-48 Mode A production gate by default.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST, FIREBASE_SPA_HOST, and PMTILES_SMOKE_EXPECT_ENABLED
 * ============================================================
 */

import { pathToFileURL } from 'node:url';
import { parseCadastrePmtilesDescriptor } from '../src/services/tiles/pmtilesDescriptor';
import { runPmtilesSmokeTest, type PmtilesSmokeResult } from './pmtiles-smoke-test';

interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  data?: any;
  error?: string;
}

export interface DeploymentSmokeOptions {
  azureApiHost?: string;
  firebaseSpaHost?: string;
  expectPmtilesEnabled?: boolean;
  maxRetries?: number;
  initialDelayMs?: number;
  pmtilesSmokeProbe?: (url: string) => Promise<PmtilesSmokeResult>;
}

export interface DeploymentSmokeSummary {
  passedTests: number;
  totalTests: number;
  ok: boolean;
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

export async function runSmokeTests(options: DeploymentSmokeOptions = {}): Promise<DeploymentSmokeSummary> {
  const azureApiHost = (options.azureApiHost ?? process.env.AZURE_API_HOST ?? 'https://capewise-fd-dev-api.azurewebsites.net').replace(/\/+$/, '');
  const firebaseSpaHost = (options.firebaseSpaHost ?? process.env.FIREBASE_SPA_HOST ?? 'https://capewise-fd-dev.web.app').replace(/\/+$/, '');
  const expectPmtilesEnabled = options.expectPmtilesEnabled ?? (process.env.PMTILES_SMOKE_EXPECT_ENABLED === 'true');
  const maxRetries = options.maxRetries ?? 5;
  const initialDelayMs = options.initialDelayMs ?? 2000;
  const pmtilesSmokeProbe =
    options.pmtilesSmokeProbe ?? ((url: string) => runPmtilesSmokeTest({ url }));

  let totalTests = 0;
  let passedTests = 0;

  function assert(condition: boolean, testName: string, detail?: string) {
    totalTests++;
    if (condition) {
      passedTests++;
      console.log(`  ✓ [PASS] ${testName}`);
    } else {
      console.error(`  ✗ [FAIL] ${testName}${detail ? ` — ${detail}` : ''}`);
    }
  }

  console.log('====================================================');
  console.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  console.log(`Azure API Host:    ${azureApiHost}`);
  console.log(`Firebase SPA Host: ${firebaseSpaHost}`);
  console.log(`PMTiles Gate Mode: ${expectPmtilesEnabled ? 'ENABLED (opt-in)' : 'GATED OFF (HEL-48 default)'}`);
  console.log('====================================================\n');

  // --- 1. Azure App Service API Health Probe ---
  console.log('--- 1. Azure App Service Health Probe ---');
  const healthUrl = `${azureApiHost}/api/health`;
  const healthRes = await probeWithRetry(healthUrl, {}, maxRetries, initialDelayMs);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  console.log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Firebase Hosting SPA Probe ---
  console.log('\n--- 2. Firebase Hosting SPA Probe ---');
  const spaRes = await probeWithRetry(firebaseSpaHost, {}, maxRetries, initialDelayMs);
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
  console.log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 3. Live Places API Proxy Smoke Test (Fixture Mode) ---
  console.log('\n--- 3. Places API Proxy (CBD Fixture Verification) ---');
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
    initialDelayMs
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
  console.log(`    Places proxy response time: ${placesRes.durationMs}ms`);

  // --- 4. Spatial Safety Guards on Live API ---
  console.log('\n--- 4. Live API Spatial Guardrails ---');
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
    initialDelayMs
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
    initialDelayMs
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

  // --- 5. Cadastral PMTiles Descriptor Probe (HEL-48 Gate-Aware) ---
  console.log('\n--- 5. Cadastral PMTiles Descriptor Probe ---');
  const pmtilesDescriptorUrl = `${azureApiHost}/api/tiles/pmtiles/cadastre`;
  const pmtilesRes = await probeWithRetry(pmtilesDescriptorUrl, {}, maxRetries, initialDelayMs);
  const pmtilesPayloadStr = JSON.stringify(pmtilesRes.data ?? '');
  assert(
    !/sig=|AccountKey|SharedAccessSignature/i.test(pmtilesPayloadStr),
    `GET ${pmtilesDescriptorUrl} leaks no storage credentials`
  );

  if (!expectPmtilesEnabled) {
    assert(
      pmtilesRes.status === 404,
      `Gated PMTiles descriptor returns HTTP 404 (HEL-48 default)`,
      `got HTTP ${pmtilesRes.status}`
    );
    assert(
      pmtilesRes.data?.code === 'PMTILES_DISABLED' || pmtilesRes.data?.code === 'PMTILES_MANIFEST_ABSENT',
      `Gated PMTiles error code is PMTILES_DISABLED or PMTILES_MANIFEST_ABSENT`,
      `got ${pmtilesRes.data?.code}`
    );
  } else {
    assert(
      pmtilesRes.status === 200,
      `Enabled PMTiles descriptor returns HTTP 200`,
      `got HTTP ${pmtilesRes.status}`
    );
    const parsedDescriptor = parseCadastrePmtilesDescriptor(pmtilesRes.data);
    assert(
      parsedDescriptor.ok,
      `Enabled PMTiles descriptor passes strict public credential-free contract`,
      parsedDescriptor.ok ? undefined : `${parsedDescriptor.code}: ${parsedDescriptor.message}`
    );
    if (parsedDescriptor.ok) {
      const archiveSmoke = await pmtilesSmokeProbe(parsedDescriptor.value.archiveUrl);
      assert(
        archiveSmoke.ok,
        `Live PMTiles archive Range header + MVT tile probe passed`,
        archiveSmoke.error
      );
    }
  }
  console.log(`    PMTiles descriptor response time: ${pmtilesRes.durationMs}ms`);

  // --- 6. Cadastre Tiles Health Probe ---
  console.log('\n--- 6. Cadastre Tiles Health Probe ---');
  const cadastreHealthUrl = `${azureApiHost}/api/tiles/cadastre/health`;
  const cadastreHealthRes = await probeWithRetry(cadastreHealthUrl, {}, maxRetries, initialDelayMs);
  assert(
    cadastreHealthRes.ok,
    `GET ${cadastreHealthUrl} returned HTTP 200`,
    `got HTTP ${cadastreHealthRes.status}`
  );
  assert(
    cadastreHealthRes.data?.healthy === true,
    `Cadastre tiles health reports healthy: true`,
    `got ${JSON.stringify(cadastreHealthRes.data)}`
  );
  assert(
    cadastreHealthRes.data?.tileType === 'mvt',
    `Cadastre tiles health reports tileType: 'mvt'`,
    `got ${cadastreHealthRes.data?.tileType}`
  );
  assert(
    typeof cadastreHealthRes.data?.rootDirectoryLength === 'number' && cadastreHealthRes.data.rootDirectoryLength > 0,
    `Cadastre tiles health reports positive rootDirectoryLength`,
    `got ${cadastreHealthRes.data?.rootDirectoryLength}`
  );
  console.log(`    Cadastre health response time: ${cadastreHealthRes.durationMs}ms`);

  // --- 7. Suburb Choropleth Probe + Invalid-Metric Guard ---
  console.log('\n--- 7. Suburb Choropleth Probe ---');
  const choroplethValidUrl = `${azureApiHost}/api/suburbs/choropleth?metric=medianValueZar`;
  const choroplethRes = await probeWithRetry(choroplethValidUrl, {}, maxRetries, initialDelayMs);
  assert(
    choroplethRes.ok,
    `GET ${choroplethValidUrl} returned HTTP 200`,
    `got HTTP ${choroplethRes.status}`
  );
  assert(
    choroplethRes.data?.type === 'FeatureCollection',
    `Suburb choropleth returns a GeoJSON FeatureCollection`,
    `got ${choroplethRes.data?.type}`
  );
  assert(
    Array.isArray(choroplethRes.data?.features) && choroplethRes.data.features.length > 0,
    `Suburb choropleth contains non-empty features array (${choroplethRes.data?.features?.length || 0} returned)`
  );
  assert(
    choroplethRes.data?.metric === 'medianValueZar',
    `Suburb choropleth echoes requested metric 'medianValueZar'`,
    `got ${choroplethRes.data?.metric}`
  );

  const choroplethInvalidUrl = `${azureApiHost}/api/suburbs/choropleth?metric=invalid_metric_probe`;
  const choroplethInvalidRes = await probeWithRetry(choroplethInvalidUrl, {}, maxRetries, initialDelayMs);
  assert(
    choroplethInvalidRes.status === 400,
    `Rejects invalid choropleth metric with HTTP 400`,
    `got HTTP ${choroplethInvalidRes.status}`
  );
  assert(
    choroplethInvalidRes.data?.error === 'invalid_metric',
    `Invalid choropleth metric error code is 'invalid_metric'`,
    `got ${choroplethInvalidRes.data?.error}`
  );
  console.log(`    Suburb choropleth response time: ${choroplethRes.durationMs}ms`);

  console.log('\n====================================================');
  console.log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('====================================================\n');

  return {
    passedTests,
    totalTests,
    ok: passedTests === totalTests,
  };
}

const invokedDirectly = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url;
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
