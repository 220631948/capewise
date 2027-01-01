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
 *   - reportConnectorContractOutcomes: Evaluates Step 5 connector probes (fail-open or fail-closed)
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
 *   - 2026-12-30: Added fail-closed contract probe enforcement via `--require-contracts`
 *     and `REQUIRE_CONNECTOR_PROBES=true` in Step 5.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST and FIREBASE_SPA_HOST overrides if provided in env
 * ============================================================
 */

import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  isRequireConnectorProbesEnabled,
  runConnectorContractProbes,
  type SingleProbeOutcome,
} from './probe-connector-contracts.ts';

export interface RoutingHealthPayload {
  configured?: boolean;
  healthy?: boolean;
  networkVersion?: string | null;
  engineVersion?: string | null;
  latencyMs?: number | null;
  reason?: string;
}

export interface RoutingHealthEvaluation {
  ok: boolean;
  configured: boolean;
  healthy: boolean;
  networkVersion: string | null;
  detail: string;
}

export function evaluateRoutingHealthPayload(
  healthPayload: unknown
): RoutingHealthEvaluation {
  const routing = (healthPayload as { routing?: RoutingHealthPayload } | null)?.routing;
  if (!routing || typeof routing !== 'object') {
    return {
      ok: false,
      configured: false,
      healthy: false,
      networkVersion: null,
      detail: 'Health payload missing routing status object',
    };
  }
  const configured = routing.configured === true;
  const healthy = routing.healthy === true;
  const networkVersion =
    typeof routing.networkVersion === 'string' && routing.networkVersion.trim().length > 0
      ? routing.networkVersion.trim()
      : null;

  if (!configured) {
    return {
      ok: false,
      configured: false,
      healthy: false,
      networkVersion,
      detail: routing.reason || 'VALHALLA_ROUTING_URL is not configured on the API host',
    };
  }
  if (!healthy) {
    return {
      ok: false,
      configured: true,
      healthy: false,
      networkVersion,
      detail: routing.reason || 'Valhalla routing sidecar reported unhealthy',
    };
  }
  if (!networkVersion) {
    return {
      ok: false,
      configured: true,
      healthy: true,
      networkVersion: null,
      detail: 'Valhalla routing sidecar did not report an active networkVersion',
    };
  }
  return {
    ok: true,
    configured: true,
    healthy: true,
    networkVersion,
    detail: `Valhalla sidecar healthy (${networkVersion}, latency=${routing.latencyMs ?? 'n/a'}ms)`,
  };
}

interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  data?: any;
  error?: string;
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

      if (attempt === maxRetries) {
        return {
          ok: false,
          status: response.status,
          durationMs,
          data,
          error: `Server returned HTTP ${response.status} after ${maxRetries} attempts`,
        };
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

export function reportConnectorContractOutcomes(
  outcomes: readonly SingleProbeOutcome[],
  requireContracts: boolean,
  assertFn: (condition: boolean, testName: string, detail?: string) => void = assert,
  logFn: (message: string) => void = console.log,
): void {
  for (const outcome of outcomes) {
    if (outcome.status === 'skipped' && !requireContracts) {
      logFn(`  ○ [SKIP] ${outcome.name} — ${outcome.detail}`);
    } else if (outcome.status === 'skipped' && requireContracts) {
      assertFn(
        false,
        `Contract probe ${outcome.name} (required)`,
        `Skipped while fail-closed contract enforcement is active (--require-contracts / REQUIRE_CONNECTOR_PROBES=true): ${outcome.detail}`,
      );
    } else {
      assertFn(
        outcome.status === 'passed',
        `Contract probe ${outcome.name}`,
        outcome.detail,
      );
    }
  }
}

async function runSmokeTests() {
  const requireContracts = isRequireConnectorProbesEnabled();

  console.log('====================================================');
  console.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
  console.log(`Azure API Host:    ${AZURE_API_HOST}`);
  console.log(`Firebase SPA Host: ${FIREBASE_SPA_HOST}`);
  console.log(
    `Contract Probes:   ${requireContracts ? 'REQUIRED (fail-closed)' : 'optional (skip when credentials unset)'}`,
  );
  console.log('====================================================\n');

  // --- 1. Azure App Service API Health & Readiness Probes ---
  console.log('--- 1. Azure App Service Health & Readiness Probes ---');
  const healthUrl = `${AZURE_API_HOST}/api/health`;
  const healthRes = await probeWithRetry(healthUrl);
  assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
  assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
  assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
  console.log(`    API response time: ${healthRes.durationMs}ms`);

  const readyUrl = `${AZURE_API_HOST}/api/health/ready`;
  const readyRes = await probeWithRetry(readyUrl);
  assert(readyRes.ok, `GET ${readyUrl} returned HTTP 200`, `got HTTP ${readyRes.status}`);
  assert(readyRes.data?.ready === true, `Readiness flag is true`, `got ${JSON.stringify(readyRes.data)}`);
  assert(
    readyRes.data?.status === 'ok' || readyRes.data?.status === 'degraded',
    `Readiness status is 'ok' or 'degraded'`,
    `got ${JSON.stringify(readyRes.data?.status)}`
  );
  assert(typeof readyRes.data?.timestamp === 'string', `Readiness timestamp is valid ISO string`);
  console.log(`    Readiness response time: ${readyRes.durationMs}ms`);

  // --- 1b. Valhalla Routing Sidecar Readiness Gate ---
  console.log('\n--- 1b. Valhalla Routing Sidecar Readiness ---');
  let routingEval = evaluateRoutingHealthPayload(healthRes.data);
  if (!routingEval.ok && routingEval.configured) {
    // Allow brief sidecar warmup after a fresh container rollout
    const maxRoutingRetries = 6;
    let routingDelayMs = 3000;
    for (let attempt = 1; attempt <= maxRoutingRetries; attempt++) {
      console.warn(
        `    [ROUTING RETRY ${attempt}/${maxRoutingRetries}] Sidecar not ready (${routingEval.detail}). Retrying in ${routingDelayMs}ms...`
      );
      await new Promise((resolve) => setTimeout(resolve, routingDelayMs));
      const retryRes = await probeWithRetry(healthUrl, {}, 2, 1000);
      routingEval = evaluateRoutingHealthPayload(retryRes.data);
      if (routingEval.ok || !routingEval.configured) {
        break;
      }
      routingDelayMs = Math.min(routingDelayMs * 1.5, 10000);
    }
  }
  assert(
    routingEval.configured,
    `Valhalla routing sidecar is configured on ${AZURE_API_HOST}`,
    routingEval.detail
  );
  assert(
    routingEval.healthy,
    `Valhalla routing sidecar reports healthy via GET /api/health`,
    routingEval.detail
  );
  assert(
    routingEval.networkVersion !== null,
    `Valhalla routing sidecar reports active networkVersion (${routingEval.networkVersion ?? 'missing'})`,
    routingEval.detail
  );
  if (routingEval.ok) {
    console.log(`    ${routingEval.detail}`);
  }

  // --- 1c. Accessibility Routing & Amenity Catalog Readiness Probe ---
  console.log('\n--- 1c. Accessibility Routing & Catalog Readiness Probe ---');
  const accessibilityHealthUrl = `${AZURE_API_HOST}/api/accessibility/health`;
  const requireAccessibilityRouting = process.env.REQUIRE_ACCESSIBILITY_ROUTING === 'true';
  const accessibilityHealthRes = await probeWithRetry(accessibilityHealthUrl, {}, 2, 1500);
  const routingInfo = accessibilityHealthRes.data?.routing;
  const catalogInfo = accessibilityHealthRes.data?.catalog;
  console.log(
    `    Routing: configured=${Boolean(routingInfo?.configured)} healthy=${Boolean(routingInfo?.healthy)} version=${routingInfo?.networkVersion ?? 'unknown'} engine=${routingInfo?.engineVersion ?? 'none'} latencyMs=${routingInfo?.latencyMs ?? 'n/a'}${routingInfo?.reason ? ` reason=${routingInfo.reason}` : ''}`
  );
  console.log(
    `    Catalog: version=${catalogInfo?.version ?? 'unknown'} amenities=${catalogInfo?.amenityCount ?? 0} snapshotLoaded=${Boolean(catalogInfo?.snapshotLoaded)} refreshedAt=${catalogInfo?.refreshedAt ?? 'unknown'}`
  );
  assert(
    Boolean(routingInfo && catalogInfo),
    `GET ${accessibilityHealthUrl} returned structured routing and catalog readiness metadata`,
    `got HTTP ${accessibilityHealthRes.status} body=${JSON.stringify(accessibilityHealthRes.data)}`
  );
  if (routingInfo?.configured || requireAccessibilityRouting) {
    assert(
      accessibilityHealthRes.ok && routingInfo?.healthy === true,
      `Accessibility routing is healthy when configured/required`,
      `HTTP ${accessibilityHealthRes.status} reason=${routingInfo?.reason ?? accessibilityHealthRes.error ?? 'unhealthy'}`
    );
  } else {
    assert(
      accessibilityHealthRes.ok,
      `GET ${accessibilityHealthUrl} returned HTTP 200 (routing unconfigured fail-closed)`,
      `got HTTP ${accessibilityHealthRes.status}`
    );
  }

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

  // Deprecated batch watchlist monitor route must not return HTTP 503
  const deprecatedBatchUrl = `${AZURE_API_HOST}/api/watchlists/monitor/batch`;
  const deprecatedBatchRes = await probeWithRetry(
    deprecatedBatchUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    },
    2,
    1000,
  );
  assert(
    deprecatedBatchRes.status === 404,
    `Deprecated POST /api/watchlists/monitor/batch is removed (HTTP 404, not 503)`,
    `got HTTP ${deprecatedBatchRes.status}`
  );

  // --- 5. Upstream Connector Contract Probes (BigQuery dryRun & OpenAQ v3 Schema) ---
  console.log('\n--- 5. Upstream Connector Contract Probes ---');
  const contractSummary = await runConnectorContractProbes({ requireContracts });
  reportConnectorContractOutcomes(contractSummary.outcomes, requireContracts, assert);

  console.log('\n====================================================');
  console.log(`SMOKE TEST RESULTS: ${passedTests} / ${totalTests} assertions passed.`);
  console.log('====================================================\n');

  if (passedTests !== totalTests) {
    process.exit(1);
  }
}

function isDirectCliRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return import.meta.url === pathToFileURL(resolve(entry)).href;
}

if (isDirectCliRun()) {
  runSmokeTests().catch((err) => {
    console.error('Fatal error executing smoke tests:', err);
    process.exit(1);
  });
}
