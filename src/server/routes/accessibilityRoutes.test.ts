/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for POST /api/accessibility/scorecard
 *   error classification, production error redaction, Sentry exception capture,
 *   AccessibilityHealthMonitor probe caching and rolling timeout telemetry,
 *   and accessibilityServiceFactory startup logging and strict startup mode.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 200, 400, 502, and 500 responses on POST /api/accessibility/scorecard
 *   - Verify production error redaction and Sentry captureServerException invocation
 *   - Verify AccessibilityHealthMonitor cache TTL, concurrent probe deduplication,
 *     rolling timeout degradation, and throttled Sentry warning messages
 *   - Verify default 2500ms routing timeout, structured startup logs, default fail-closed
 *     behavior, and ACCESSIBILITY_STRICT_STARTUP=true fail-fast enforcement
 *
 * ARCHITECTURE ROLE:
 *   Node test runner suite validating reliability and observability contracts
 *   for the accessibility routing subsystem.
 *
 * KEY ELEMENTS:
 *   - Express router HTTP error-classification tests
 *   - AccessibilityHealthMonitor unit tests
 *   - createConfiguredAccessibilityScorecardService startup config tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:os, node:path, express
 *   - ./accessibilityRoutes.ts
 *   - ../accessibilityHealthMonitor.ts
 *   - ../accessibilityServiceFactory.ts
 *   - ../../services/urban/AccessibilityScorecardService.ts
 *   - ../../services/urban/LocalAmenityCatalog.ts
 *
 * DATA FLOW:
 *   Input: deterministic mock providers, temporary catalog files, and HTTP requests.
 *   Output: assertions on HTTP status codes, redacted payloads, telemetry, and readiness.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for accessibility readiness monitor, strict startup, and timeout tracking.
 *
 * AI AGENT NOTES:
 *   - Never make live network calls; bind local test servers to 127.0.0.1:0.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { createAccessibilityRouter } from './accessibilityRoutes.ts';
import { AccessibilityHealthMonitor } from '../accessibilityHealthMonitor.ts';
import { createConfiguredAccessibilityScorecardService } from '../accessibilityServiceFactory.ts';
import {
  AccessibilityScorecardService,
  DEFAULT_TIMEOUT_MS,
  UpstreamContourError,
} from '../../services/urban/AccessibilityScorecardService.ts';
import { LocalAmenityCatalog } from '../../services/urban/LocalAmenityCatalog.ts';
import type {
  AccessibilityNetworkProvider,
  NetworkContourSet,
} from '../../types/accessibilityScorecard.ts';

const RETREAT_ORIGIN: [number, number] = [18.4735, -34.0583];

function buildPolygon(halfSizeDeg: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
  const [lon, lat] = RETREAT_ORIGIN;
  return {
    type: 'Feature',
    properties: { minutes },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lon - halfSizeDeg, lat - halfSizeDeg],
        [lon + halfSizeDeg, lat - halfSizeDeg],
        [lon + halfSizeDeg, lat + halfSizeDeg],
        [lon - halfSizeDeg, lat + halfSizeDeg],
        [lon - halfSizeDeg, lat - halfSizeDeg],
      ]],
    },
  };
}

function validContours(): NetworkContourSet {
  return {
    minutes5: buildPolygon(0.002, 5),
    minutes10: buildPolygon(0.004, 10),
    minutes15: buildPolygon(0.006, 15),
    networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
  };
}

async function withRouterServer(
  router: express.Router,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  app.use(router);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
  }
}

describe('POST /api/accessibility/scorecard error classification and telemetry', () => {
  test('returns HTTP 200 on valid request and does not capture Sentry exceptions', async () => {
    const captured: unknown[] = [];
    const provider: AccessibilityNetworkProvider = {
      async getContours() {
        return { status: 'available', contours: validContours() };
      },
    };
    const service = new AccessibilityScorecardService({
      networkProvider: provider,
      amenityCatalog: new LocalAmenityCatalog({
        snapshot: {
          version: 'TEST_V1',
          refreshedAt: '2026-12-30T00:00:00.000Z',
          sourceAttribution: 'Test',
          amenities: [],
        },
      }),
    });

    await withRouterServer(
      createAccessibilityRouter(service, undefined, {
        captureException: (err) => captured.push(err),
      }),
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            origin: RETREAT_ORIGIN,
          }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.status, 'available');
        assert.equal(captured.length, 0);
      }
    );
  });

  test('returns HTTP 400 for client ValidationError without capturing Sentry exceptions', async () => {
    const captured: unknown[] = [];
    const service = new AccessibilityScorecardService();

    await withRouterServer(
      createAccessibilityRouter(service, undefined, {
        captureException: (err) => captured.push(err),
      }),
      async (baseUrl) => {
        // Null-Island origin
        const nullIslandRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-1', origin: [0, 0] }),
        });
        assert.equal(nullIslandRes.status, 400);
        const nullIslandBody = (await nullIslandRes.json()) as { code: string; message: string };
        assert.equal(nullIslandBody.code, 'invalid-accessibility-request');
        assert.match(nullIslandBody.message, /Null-Island/);

        // Missing parcelSg26
        const missingParcelRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ origin: RETREAT_ORIGIN }),
        });
        assert.equal(missingParcelRes.status, 400);
        const missingParcelBody = (await missingParcelRes.json()) as { code: string; message: string };
        assert.equal(missingParcelBody.code, 'invalid-accessibility-request');
        assert.match(missingParcelBody.message, /parcelSg26/);

        assert.equal(captured.length, 0, 'Client 400 errors must not be sent to Sentry');
      }
    );
  });

  test('returns HTTP 502 with Sentry capture and production redaction on upstream contour fault', async () => {
    const captured: unknown[] = [];
    const badContourProvider: AccessibilityNetworkProvider = {
      async getContours() {
        return {
          status: 'available',
          contours: {
            minutes5: {
              type: 'Feature',
              properties: {},
              geometry: { type: 'Point', coordinates: RETREAT_ORIGIN } as unknown as GeoJSON.Polygon,
            },
            minutes10: buildPolygon(0.004, 10),
            minutes15: buildPolygon(0.006, 15),
            networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          },
        };
      },
    };
    const service = new AccessibilityScorecardService({ networkProvider: badContourProvider });
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      await withRouterServer(
        createAccessibilityRouter(service, undefined, {
          captureException: (err) => captured.push(err),
        }),
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-1', origin: RETREAT_ORIGIN }),
          });
          assert.equal(res.status, 502);
          const body = (await res.json()) as { code: string; error: string };
          assert.equal(body.code, 'upstream-contour-error');
          assert.equal(body.error, 'Upstream routing provider returned invalid contour geometry.');
          assert.equal(captured.length, 1);
          assert.ok(captured[0] instanceof UpstreamContourError);
        }
      );
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  test('returns HTTP 500 with Sentry capture and production redaction when amenityCatalog.queryByContour throws', async () => {
    const captured: unknown[] = [];
    const provider: AccessibilityNetworkProvider = {
      async getContours() {
        return { status: 'available', contours: validContours() };
      },
    };
    const failingCatalog = {
      queryByContour: async () => {
        throw new Error('secret-internal-dataset-host:5432 connection refused');
      },
    } as unknown as LocalAmenityCatalog;

    const service = new AccessibilityScorecardService({
      networkProvider: provider,
      amenityCatalog: failingCatalog,
    });

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      await withRouterServer(
        createAccessibilityRouter(service, undefined, {
          captureException: (err) => captured.push(err),
        }),
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-1', origin: RETREAT_ORIGIN }),
          });
          assert.equal(res.status, 500);
          const body = (await res.json()) as { code: string; error: string };
          assert.equal(body.code, 'accessibility-scorecard-error');
          assert.equal(body.error, 'Unable to compute accessibility scorecard.');
          assert.ok(!body.error.includes('secret-internal-dataset-host'), 'Production 500 must redact raw detail');
          assert.equal(captured.length, 1);
          assert.match((captured[0] as Error).message, /secret-internal-dataset-host/);
        }
      );
    } finally {
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });
});

describe('AccessibilityHealthMonitor', () => {
  test('caches Valhalla checkHealth within TTL and deduplicates concurrent probes', async () => {
    let nowMs = 1_000_000;
    let probeCalls = 0;
    const provider = {
      getNetworkVersion: () => 'OSM_WESTERN_CAPE_2026_Q4',
      checkHealth: async () => {
        probeCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return {
          healthy: true,
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          engineVersion: '3.5.1',
          latencyMs: 15,
        };
      },
    };
    const catalog = {
      getVersion: () => 'COCT_AMENITIES_2026_Q4',
      getRefreshedAt: () => '2026-12-30T00:00:00.000Z',
      getSize: () => 42,
    };

    const monitor = new AccessibilityHealthMonitor({
      routingProvider: provider,
      amenityCatalog: catalog,
      cacheTtlMs: 15_000,
      now: () => nowMs,
      captureMessage: () => '',
      logger: { warn: () => {} },
    });

    // Concurrent calls should share a single probe
    const [first, second] = await Promise.all([
      monitor.getValhallaHealth(),
      monitor.getValhallaHealth(),
    ]);
    assert.equal(probeCalls, 1, 'Concurrent health probes must be deduplicated');
    assert.equal(first.healthy, true);
    assert.equal(second.healthy, true);

    // Within TTL -> cached response, no new probe
    nowMs += 5_000;
    const cached = await monitor.getValhallaHealth();
    assert.equal(probeCalls, 1);
    assert.equal(cached.cached, true);

    // Past TTL -> fresh probe
    nowMs += 11_000;
    const refreshed = await monitor.getValhallaHealth();
    assert.equal(probeCalls, 2);
    assert.equal(refreshed.cached, false);
  });

  test('tracks rolling timeouts, marks degraded at threshold, throttles Sentry messages, and recovers after window', async () => {
    let nowMs = 10_000;
    const warnings: unknown[][] = [];
    const sentryMessages: Array<{ message: string; context?: unknown }> = [];

    const monitor = new AccessibilityHealthMonitor({
      routingProvider: {
        getNetworkVersion: () => 'OSM_WESTERN_CAPE_2026_Q4',
        checkHealth: async () => ({
          healthy: true,
          networkVersion: 'OSM_WESTERN_CAPE_2026_Q4',
          engineVersion: '3.5.1',
          latencyMs: 5,
        }),
      },
      amenityCatalog: {
        getVersion: () => 'COCT_AMENITIES_2026_Q4',
        getRefreshedAt: () => '2026-12-30T00:00:00.000Z',
        getSize: () => 12,
      },
      timeoutWindowMs: 60_000,
      degradedTimeoutThreshold: 3,
      sentryThrottleMs: 60_000,
      now: () => nowMs,
      logger: { warn: (...args: unknown[]) => warnings.push(args) },
      captureMessage: ((message: string, context?: unknown) => {
        sentryMessages.push({ message, context });
        return 'event-id';
      }) as never,
    });

    monitor.recordTimeout({ timeoutMs: 2500, reason: 'timeout 1' });
    monitor.recordTimeout({ timeoutMs: 2500, reason: 'timeout 2' });
    assert.equal(monitor.isDegraded(), false);
    assert.equal(sentryMessages.length, 0);

    // 3rd timeout hits threshold -> degraded + Sentry alert
    monitor.recordTimeout({ timeoutMs: 2500, reason: 'timeout 3' });
    assert.equal(monitor.isDegraded(), true);
    assert.equal(warnings.length, 3);
    assert.equal(sentryMessages.length, 1);

    // 4th timeout within throttle window -> still degraded, Sentry throttled
    nowMs += 5_000;
    monitor.recordTimeout({ timeoutMs: 2500, reason: 'timeout 4' });
    assert.equal(sentryMessages.length, 1, 'Sentry alerts must be throttled');

    const degradedReadiness = await monitor.getReadiness();
    assert.equal(degradedReadiness.ready, true);
    assert.equal(degradedReadiness.degraded, true);
    assert.equal(degradedReadiness.status, 'degraded');
    assert.equal(degradedReadiness.timeouts.recentCount, 4);

    // Advance past rolling window -> recovers
    nowMs += 65_000;
    const recoveredReadiness = await monitor.getReadiness();
    assert.equal(recoveredReadiness.degraded, false);
    assert.equal(recoveredReadiness.status, 'ok');
    assert.equal(recoveredReadiness.timeouts.recentCount, 0);
  });
});

describe('createConfiguredAccessibilityScorecardService startup config & defaults', () => {
  test('uses 2500ms default timeout and wires timeout telemetry to healthMonitor', async () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 2500);
    const warnings: unknown[][] = [];
    const { service, healthMonitor } = createConfiguredAccessibilityScorecardService({
      env: {
        VALHALLA_ROUTING_URL: 'http://127.0.0.1:8002',
        ACCESSIBILITY_ROUTING_TIMEOUT_MS: '15',
      },
      fetchImpl: (async (_url, init) => {
        await new Promise((resolve) => setTimeout(resolve, 60));
        if (init?.signal?.aborted) {
          const err = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }
        return new Response('{}', { status: 200 });
      }) as typeof fetch,
      logger: { warn: (...args: unknown[]) => warnings.push(args), error: () => {} },
      healthMonitorOptions: {
        degradedTimeoutThreshold: 1,
        captureMessage: () => '',
      },
    });

    const scorecard = await service.computeScorecard('SG26-1', RETREAT_ORIGIN);
    assert.equal(scorecard.status, 'timeout');
    assert.equal(healthMonitor.getRecentTimeoutCount(), 1);
    assert.equal(healthMonitor.isDegraded(), true);
    assert.ok(warnings.length >= 1);
  });

  test('logs structured warnings and marks readiness unhealthy in default mode on invalid URL or missing catalog', async () => {
    const warnings: unknown[][] = [];
    const { routingProvider, healthMonitor } = createConfiguredAccessibilityScorecardService({
      env: {
        VALHALLA_ROUTING_URL: 'not-a-valid-url',
        ACCESSIBILITY_AMENITY_CATALOG_PATH: '/tmp/non-existent-capewise-catalog-12345.json',
      },
      logger: { warn: (...args: unknown[]) => warnings.push(args), error: () => {} },
    });

    assert.equal(routingProvider, null);
    assert.equal(warnings.length, 2, 'Should emit structured warnings for invalid URL and missing catalog');

    const readiness = await healthMonitor.getReadiness();
    assert.equal(readiness.ready, false);
    assert.equal(readiness.status, 'unhealthy');
    assert.equal(readiness.valhalla.configured, true);
    assert.equal(readiness.valhalla.healthy, false);
    assert.equal(readiness.amenityCatalog.healthy, false);
  });

  test('aborts startup with structured error log when ACCESSIBILITY_STRICT_STARTUP=true', () => {
    const errors: unknown[][] = [];

    assert.throws(
      () =>
        createConfiguredAccessibilityScorecardService({
          env: {
            VALHALLA_ROUTING_URL: 'ftp://invalid-scheme.local',
            ACCESSIBILITY_STRICT_STARTUP: 'true',
          },
          logger: { warn: () => {}, error: (...args: unknown[]) => errors.push(args) },
        }),
      /Accessibility strict startup failed/
    );
    assert.equal(errors.length, 1);

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-corrupt-catalog-'));
    const corruptCatalogPath = path.join(tmpDir, 'corrupt.json');
    fs.writeFileSync(corruptCatalogPath, '{ not valid json', 'utf8');
    try {
      assert.throws(
        () =>
          createConfiguredAccessibilityScorecardService({
            env: {
              ACCESSIBILITY_AMENITY_CATALOG_PATH: corruptCatalogPath,
              ACCESSIBILITY_STRICT_STARTUP: 'true',
            },
            logger: { warn: () => {}, error: (...args: unknown[]) => errors.push(args) },
          }),
        /Accessibility strict startup failed/
      );
      assert.equal(errors.length, 2);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });
});
