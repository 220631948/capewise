/**
 * ============================================================
 * FILE: scripts/smoke-test-deployment.ts
 * PURPOSE:
 *   Production deployment smoke test and synthetic health verification suite
 *   for CapeWise. Validates live Firebase Hosting and Azure App Service
 *   endpoints following CI/CD release or on a scheduled Sentry Crons cadence.
 *
 * RESPONSIBILITIES:
 *   - Probe Azure App Service /api/health with retry & backoff and verify
 *     telemetryEnabled, release, and x-request-id correlation header echo
 *   - Probe Firebase Hosting production URL for valid SPA document delivery,
 *     live Sentry DSN presence in the main JS bundle, and non-public .map files
 *   - Probe live Places API proxy on Azure with fixture mode to test full pipeline
 *   - Verify spatial safety guards (Null-Island and invalid radius rejection)
 *   - Report Sentry Crons check-ins (in_progress -> ok/error) when configured
 *   - Output structured pass/fail metrics and exit with non-zero code on failure
 *
 * ARCHITECTURE ROLE:
 *   Post-deployment verification gate, scheduled synthetic monitor, and operator
 *   CLI tool. Run via `npx tsx scripts/smoke-test-deployment.ts`.
 *
 * KEY ELEMENTS:
 *   - extractMainBundlePath / bundleContainsSentryDsn / isExposedSourceMap
 *   - probeWithRetry: Handles HTTP requests with exponential backoff
 *   - runSmokeTests: Main orchestrator executing all probes + Sentry Crons check-in
 *
 * DEPENDENCIES:
 *   - Global fetch (Node 18+), node:url, @sentry/node
 *   - ../src/server/sentry (serverBeforeSendScrubber)
 *
 * DATA FLOW:
 *   Input: Target URLs + optional Sentry Crons env vars
 *   Output: Terminal assertion logs, Sentry Crons check-ins, exit code 0 or 1
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Added /api/health telemetryEnabled & release assertions,
 *     live SPA bundle Sentry DSN + .map non-exposure checks, x-request-id
 *     correlation assertion, and Sentry Crons check-in upsert reporting.
 *   - 2026-09-13: Initial implementation for production deployment pipeline.
 *
 * AI AGENT NOTES:
 *   - Default API host is https://capewise-fd-dev-api.azurewebsites.net
 *   - Default SPA host is https://capewise-fd-dev.web.app
 *   - Honors AZURE_API_HOST and FIREBASE_SPA_HOST overrides if provided in env
 * ============================================================
 */

import { pathToFileURL } from 'node:url';
import * as Sentry from '@sentry/node';
import { serverBeforeSendScrubber } from '../src/server/sentry';

export interface ProbeResult {
  ok: boolean;
  status: number;
  durationMs: number;
  headers?: Headers;
  data?: any;
  error?: string;
}

const AZURE_API_HOST = process.env.AZURE_API_HOST || 'https://capewise-fd-dev-api.azurewebsites.net';
const FIREBASE_SPA_HOST = process.env.FIREBASE_SPA_HOST || 'https://capewise-fd-dev.web.app';
const ALLOW_TELEMETRY_DISABLED = process.env.ALLOW_TELEMETRY_DISABLED === 'true';

const MODULE_SCRIPT_RE = /<script[^>]+type=["']module["'][^>]+src=["'](\/assets\/[^"']+\.js)["']/i;
const ALT_MODULE_SCRIPT_RE = /<script[^>]+src=["'](\/assets\/[^"']+\.js)["'][^>]+type=["']module["']/i;
const SENTRY_DSN_IN_BUNDLE_RE = /https:\/\/[a-f0-9]+@[a-z0-9.-]*ingest[a-z0-9.-]*\.sentry\.io\/\d+/i;

export function extractMainBundlePath(html: string): string | null {
  const match = MODULE_SCRIPT_RE.exec(html) ?? ALT_MODULE_SCRIPT_RE.exec(html);
  return match ? match[1] : null;
}

export function bundleContainsSentryDsn(jsSource: string): boolean {
  return SENTRY_DSN_IN_BUNDLE_RE.test(jsSource);
}

export function isExposedSourceMap(status: number, contentType: string | null, body: unknown): boolean {
  if (status < 200 || status >= 300) return false;
  const ct = (contentType || '').toLowerCase();
  if (ct.includes('text/html')) return false;
  if (typeof body === 'object' && body !== null && 'mappings' in body && 'version' in body) {
    return true;
  }
  if (typeof body === 'string') {
    const trimmed = body.trim();
    return trimmed.startsWith('{') && trimmed.includes('"mappings"') && trimmed.includes('"sources"');
  }
  return false;
}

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
        return { ok: true, status: response.status, durationMs, headers: response.headers, data };
      }

      // If client error (4xx), return immediately without retrying unless 429
      if (response.status >= 400 && response.status < 500 && response.status !== 429) {
        return { ok: false, status: response.status, durationMs, headers: response.headers, data };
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

function startSentryCronCheckIn(): {
  enabled: boolean;
  monitorSlug: string;
  checkInId?: string;
  startedAt: number;
} {
  const dsn = (process.env.SENTRY_DSN || process.env.VITE_SENTRY_DSN || '').trim();
  const monitorSlug = (process.env.SENTRY_CRON_MONITOR_SLUG || '').trim();
  const schedule = (process.env.SENTRY_CRON_SCHEDULE || '*/15 * * * *').trim();
  const environment = (process.env.SENTRY_ENVIRONMENT || 'production').trim();

  if (!dsn || !monitorSlug) {
    return { enabled: false, monitorSlug: '', startedAt: Date.now() };
  }

  Sentry.init({
    dsn,
    environment,
    beforeSend: serverBeforeSendScrubber,
  });

  const checkInId = Sentry.captureCheckIn(
    {
      monitorSlug,
      status: 'in_progress',
    },
    {
      schedule: {
        type: 'crontab',
        value: schedule,
      },
      checkinMargin: 5,
      maxRuntime: 10,
      timezone: 'UTC',
    }
  );

  return { enabled: true, monitorSlug, checkInId, startedAt: Date.now() };
}

async function finishSentryCronCheckIn(
  checkIn: { enabled: boolean; monitorSlug: string; checkInId?: string; startedAt: number },
  ok: boolean
): Promise<void> {
  if (!checkIn.enabled) return;
  const durationSeconds = Math.max(0.001, (Date.now() - checkIn.startedAt) / 1000);
  Sentry.captureCheckIn({
    checkInId: checkIn.checkInId,
    monitorSlug: checkIn.monitorSlug,
    status: ok ? 'ok' : 'error',
    duration: durationSeconds,
  });
  await Sentry.flush(5000);
}

export async function runSmokeTests() {
  totalTests = 0;
  passedTests = 0;
  const cronCheckIn = startSentryCronCheckIn();

  try {
    console.log('====================================================');
    console.log('CAPEWISE PRODUCTION DEPLOYMENT SMOKE TEST');
    console.log(`Azure API Host:    ${AZURE_API_HOST}`);
    console.log(`Firebase SPA Host: ${FIREBASE_SPA_HOST}`);
    if (cronCheckIn.enabled) {
      console.log(`Sentry Crons Slug: ${cronCheckIn.monitorSlug}`);
    }
    console.log('====================================================\n');

    // --- 1. Azure App Service API Health & Telemetry Probe ---
    console.log('--- 1. Azure App Service Health & Telemetry Probe ---');
    const probeRequestId = `smoke-${Date.now().toString(36)}`;
    const healthUrl = `${AZURE_API_HOST}/api/health`;
    const healthRes = await probeWithRetry(healthUrl, {
      headers: { 'x-request-id': probeRequestId },
    });
    assert(healthRes.ok, `GET ${healthUrl} returned HTTP 200`, `got HTTP ${healthRes.status}`);
    assert(healthRes.data?.status === 'ok', `Health status is 'ok'`, `got ${JSON.stringify(healthRes.data)}`);
    assert(typeof healthRes.data?.timestamp === 'string', `Health timestamp is valid ISO string`);
    assert(
      healthRes.headers?.get('x-request-id') === probeRequestId,
      `Health endpoint echoes x-request-id correlation header`,
      `expected '${probeRequestId}', got '${healthRes.headers?.get('x-request-id')}'`
    );
    assert(
      typeof healthRes.data?.telemetryEnabled === 'boolean',
      `Health payload exposes boolean telemetryEnabled`,
      `got ${typeof healthRes.data?.telemetryEnabled}`
    );
    if (!ALLOW_TELEMETRY_DISABLED) {
      assert(
        healthRes.data?.telemetryEnabled === true,
        `Server telemetry is enabled (telemetryEnabled === true)`,
        `got telemetryEnabled=${String(healthRes.data?.telemetryEnabled)}`
      );
    }
    assert(
      typeof healthRes.data?.release === 'string' && healthRes.data.release.trim().length > 0,
      `Health payload exposes non-empty release string (${healthRes.data?.release})`,
      `got ${JSON.stringify(healthRes.data?.release)}`
    );
    console.log(`    API response time: ${healthRes.durationMs}ms`);

    // --- 2. Firebase Hosting SPA & Live DSN Probe ---
    console.log('\n--- 2. Firebase Hosting SPA & Sentry DSN Probe ---');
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

    const bundlePath = typeof spaRes.data === 'string' ? extractMainBundlePath(spaRes.data) : null;
    assert(Boolean(bundlePath), `SPA HTML references main module bundle under /assets/`, 'no /assets/*.js module script found');
    if (bundlePath) {
      const bundleUrl = `${FIREBASE_SPA_HOST}${bundlePath}`;
      const bundleRes = await probeWithRetry(bundleUrl);
      assert(bundleRes.ok, `GET ${bundleUrl} returned HTTP 200`, `got HTTP ${bundleRes.status}`);
      if (!ALLOW_TELEMETRY_DISABLED) {
        assert(
          typeof bundleRes.data === 'string' && bundleContainsSentryDsn(bundleRes.data),
          `Live SPA bundle contains Sentry ingest DSN`,
          `${bundlePath} omitted sentry.io DSN`
        );
      }

      const mapUrl = `${bundleUrl}.map`;
      const mapRes = await probeWithRetry(mapUrl, {}, 1, 500);
      assert(
        !isExposedSourceMap(mapRes.status, mapRes.headers?.get('content-type') ?? null, mapRes.data),
        `SPA source map ${bundlePath}.map is not publicly exposed`,
        `received exposed source map at ${mapUrl} (HTTP ${mapRes.status})`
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

    const allPassed = passedTests === totalTests;
    await finishSentryCronCheckIn(cronCheckIn, allPassed);

    if (!allPassed) {
      process.exit(1);
    }
  } catch (err) {
    await finishSentryCronCheckIn(cronCheckIn, false);
    throw err;
  }
}

const isMainModule =
  typeof process.argv[1] === 'string' &&
  import.meta.url === pathToFileURL(process.argv[1]).href;

if (isMainModule) {
  runSmokeTests().catch((err) => {
    console.error('Fatal error executing smoke tests:', err);
    process.exit(1);
  });
}
