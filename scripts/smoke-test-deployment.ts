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

import { fileURLToPath } from 'node:url';

export interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  data?: any;
  error?: string;
}

export interface ReadinessCheckEntry {
  status?: string;
  required?: boolean;
  reason?: string;
}

export interface ReadinessValidationResult {
  ok: boolean;
  failures: string[];
}

export function validateLivenessPayload(status: number, data: any): ReadinessValidationResult {
  const failures: string[] = [];
  if (status !== 200) failures.push(`expected HTTP 200, got HTTP ${status}`);
  if (data?.status !== 'alive') failures.push(`expected status 'alive', got ${JSON.stringify(data?.status)}`);
  if (typeof data?.timestamp !== 'string' || Number.isNaN(Date.parse(data.timestamp))) {
    failures.push('liveness timestamp is not a valid ISO string');
  }
  return { ok: failures.length === 0, failures };
}

export function validateReadinessPayload(status: number, data: any): ReadinessValidationResult {
  const failures: string[] = [];
  if (status !== 200) failures.push(`expected HTTP 200, got HTTP ${status}`);
  if (data?.ready !== true) failures.push(`expected ready === true, got ${JSON.stringify(data?.ready)}`);
  if (data?.draining !== false) failures.push(`expected draining === false, got ${JSON.stringify(data?.draining)}`);
  if (data?.status !== 'ok' && data?.status !== 'degraded') {
    failures.push(`expected status 'ok' or 'degraded', got ${JSON.stringify(data?.status)}`);
  }
  if (data?.hasAdmin !== true) failures.push(`expected hasAdmin === true, got ${JSON.stringify(data?.hasAdmin)}`);
  if (typeof data?.timestamp !== 'string' || Number.isNaN(Date.parse(data.timestamp))) {
    failures.push('readiness timestamp is not a valid ISO string');
  }

  const checks = data?.checks as Record<string, ReadinessCheckEntry> | undefined;
  if (!checks || typeof checks !== 'object' || Object.keys(checks).length === 0) {
    failures.push('readiness payload missing checks map');
  } else {
    for (const requiredName of ['firebaseAdmin', 'firestore']) {
      if (!checks[requiredName]) {
        failures.push(`missing required dependency check '${requiredName}'`);
      }
    }
    for (const [name, entry] of Object.entries(checks)) {
      if (entry?.required && entry.status !== 'ok') {
        failures.push(`required dependency '${name}' is ${entry.status ?? 'unknown'}${entry.reason ? ` (${entry.reason})` : ''}`);
      }
    }
  }

  return { ok: failures.length === 0, failures };
}

const DEFAULT_AZURE_API_HOST = process.env.AZURE_API_HOST || 'https://capewise-fd-dev-api.azurewebsites.net';
const DEFAULT_FIREBASE_SPA_HOST = process.env.FIREBASE_SPA_HOST || 'https://capewise-fd-dev.web.app';

export interface SmokeTestOptions {
  apiHost?: string;
  spaHost?: string;
  fetchImpl?: typeof fetch;
  maxRetries?: number;
  initialDelayMs?: number;
  silent?: boolean;
}

export interface SmokeTestSummary {
  passedTests: number;
  totalTests: number;
  ok: boolean;
  failures: string[];
}

export async function probeWithRetry(
  url: string,
  options: RequestInit = {},
  maxRetries = 5,
  initialDelayMs = 2000,
  fetchImpl: typeof fetch = globalThis.fetch,
): Promise<ProbeResult> {
  let attempt = 0;
  let delay = initialDelayMs;
  let lastStatus = 0;
  let lastDurationMs = 0;
  let lastData: any;

  while (attempt < maxRetries) {
    attempt++;
    const startTime = Date.now();
    try {
      const response = await fetchImpl(url, {
        ...options,
        signal: AbortSignal.timeout(15000),
      });
      const durationMs = Date.now() - startTime;
      const isJson = response.headers.get('content-type')?.includes('application/json');
      const data = isJson ? await response.json() : await response.text();
      lastStatus = response.status;
      lastDurationMs = durationMs;
      lastData = data;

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
      lastDurationMs = durationMs;
      console.warn(`    [RETRY ${attempt}/${maxRetries}] Request failed (${err?.message || err}). Retrying in ${delay}ms...`);
      if (attempt === maxRetries) {
        return { ok: false, status: 0, durationMs, error: err?.message || String(err) };
      }
    }

    if (attempt < maxRetries) {
      await new Promise((resolve) => setTimeout(resolve, delay));
      delay = Math.min(delay * 1.5, 10000);
    }
  }

  return { ok: false, status: lastStatus, durationMs: lastDurationMs, data: lastData, error: 'Max retries exhausted' };
}

export async function runSmokeTests(opts: SmokeTestOptions = {}): Promise<SmokeTestSummary> {
  const apiHost = opts.apiHost ?? DEFAULT_AZURE_API_HOST;
  const spaHost = opts.spaHost ?? DEFAULT_FIREBASE_SPA_HOST;
  const fetchImpl = opts.fetchImpl ?? globalThis.fetch;
  const maxRetries = opts.maxRetries ?? 5;
  const initialDelayMs = opts.initialDelayMs ?? 2000;
  const log = opts.silent ? () => {} : console.log;
  const logErr = opts.silent ? () => {} : console.error;

  let totalTests = 0;
  let passedTests = 0;
  const failures: string[] = [];

  function assertCheck(condition: boolean, testName: string, detail?: string) {
    totalTests++;
    if (condition) {
      passedTests++;
      log(`  ✓ [PASS] ${testName}`);
    } else {
      const message = `${testName}${detail ? ` — ${detail}` : ''}`;
      failures.push(message);
      logErr(`  ✗ [FAIL] ${message}`);
    }
  }

  log('====================================================');
  log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  log(`Azure API Host:    ${apiHost}`);
  log(`Firebase SPA Host: ${spaHost}`);
  log('====================================================\n');

  // --- 1. Azure App Service Liveness, Readiness & Aggregate Health Probes ---
  log('--- 1. Azure App Service Liveness & Readiness Probes ---');
  const liveUrl = `${apiHost}/api/live`;
  const liveRes = await probeWithRetry(liveUrl, {}, maxRetries, initialDelayMs, fetchImpl);
  const liveValidation = validateLivenessPayload(liveRes.status, liveRes.data);
  assertCheck(liveRes.ok, `GET ${liveUrl} returned HTTP 200`, `got HTTP ${liveRes.status}`);
  assertCheck(liveValidation.ok, `Liveness payload is valid ('alive')`, liveValidation.failures.join('; '));
  log(`    Liveness response time: ${liveRes.durationMs}ms`);

  const readyUrl = `${apiHost}/api/ready`;
  const readyRes = await probeWithRetry(readyUrl, {}, maxRetries, initialDelayMs, fetchImpl);
  const readyValidation = validateReadinessPayload(readyRes.status, readyRes.data);
  assertCheck(readyRes.ok, `GET ${readyUrl} returned HTTP 200`, `got HTTP ${readyRes.status}`);
  assertCheck(readyValidation.ok, `Readiness payload confirms all required dependencies are healthy`, readyValidation.failures.join('; '));
  log(`    Readiness response time: ${readyRes.durationMs}ms`);

  const healthUrl = `${apiHost}/api/health`;
  const healthRes = await probeWithRetry(healthUrl, {}, maxRetries, initialDelayMs, fetchImpl);
  assertCheck(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assertCheck(
    healthRes.data?.status === 'ok' || healthRes.data?.status === 'degraded',
    `Aggregate health status is 'ok' or 'degraded'`,
    `got ${JSON.stringify(healthRes.data)}`,
  );
  assertCheck(healthRes.data?.hasAdmin === true, `Health reports hasAdmin === true`, `got ${JSON.stringify(healthRes.data?.hasAdmin)}`);
  assertCheck(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  log(`    API response time: ${healthRes.durationMs}ms`);

  // --- 2. Firebase Hosting SPA Probe ---
  log('\n--- 2. Firebase Hosting SPA Probe ---');
  const spaRes = await probeWithRetry(spaHost, {}, maxRetries, initialDelayMs, fetchImpl);
  assertCheck(spaRes.ok, `GET ${spaHost} returned HTTP 200`, `got HTTP ${spaRes.status}`);
  assertCheck(
    typeof spaRes.data === 'string' && spaRes.data.includes('CapeWise'),
    `SPA HTML document contains 'CapeWise'`,
    'HTML body missing CapeWise title or branding',
  );
  assertCheck(
    typeof spaRes.data === 'string' && spaRes.data.includes('id="root"'),
    `SPA HTML document contains #root mount element`,
  );
  log(`    SPA response time: ${spaRes.durationMs}ms`);

  // --- 3. Live Places API Proxy Smoke Test (Fixture Mode) ---
  log('\n--- 3. Places API Proxy (CBD Fixture Verification) ---');
  const placesUrl = `${apiHost}/api/places/nearbySearch`;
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
    fetchImpl,
  );

  assertCheck(placesRes.ok, `POST ${placesUrl} returned HTTP 200`, `got HTTP ${placesRes.status}`);
  assertCheck(Array.isArray(placesRes.data?.places), `Response contains places array`);
  assertCheck(
    (placesRes.data?.places?.length || 0) > 0,
    `Places array is non-empty in fixture mode (${placesRes.data?.places?.length || 0} returned)`,
  );
  const samplePlace = placesRes.data?.places?.[0];
  assertCheck(samplePlace && typeof samplePlace.id === 'string', `Sample place has valid id string`);
  assertCheck(samplePlace && typeof samplePlace.name === 'string', `Sample place has name string (${samplePlace?.name})`);
  assertCheck(
    samplePlace && Array.isArray(samplePlace.location) && samplePlace.location.length === 2,
    `Sample place location is [lon, lat]`,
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
    fetchImpl,
  );
  assertCheck(
    nullIslandRes.status === 400,
    `Rejects Null-Island [0, 0] with HTTP 400`,
    `got HTTP ${nullIslandRes.status}`,
  );
  assertCheck(
    nullIslandRes.data?.code === 'spatial_threshold_failure' || nullIslandRes.data?.code === 'invalid_coordinates',
    `Null-Island error code is 'spatial_threshold_failure'`,
    `got ${nullIslandRes.data?.code}`,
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
    fetchImpl,
  );
  assertCheck(
    invalidRadiusRes.status === 400,
    `Rejects unallowlisted radius (500m) with HTTP 400`,
    `got HTTP ${invalidRadiusRes.status}`,
  );
  assertCheck(
    invalidRadiusRes.data?.code === 'invalid_radius',
    `Invalid radius error code is 'invalid_radius'`,
    `got ${invalidRadiusRes.data?.code}`,
  );

  log('\n====================================================');
  log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  log('====================================================\n');

  return {
    passedTests,
    totalTests,
    ok: passedTests === totalTests,
    failures,
  };
}

const isDirectExecution =
  process.argv[1] !== undefined &&
  fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectExecution) {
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
