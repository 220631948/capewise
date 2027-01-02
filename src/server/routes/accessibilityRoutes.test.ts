/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for POST /api/accessibility/scorecard
 *   error classification, production error redaction, Sentry exception capture,
 *   AccessibilityHealthMonitor probe caching and rolling timeout telemetry,
 *   accessibilityServiceFactory startup diagnostics and strict startup mode,
 *   timeout logging, and GET /api/accessibility/health.
 *
 * RESPONSIBILITIES:
 *   - Verify HTTP 200 (available, unavailable, timeout), 400, 502, and 500 responses on
 *     POST /api/accessibility/scorecard
 *   - Verify production error redaction and Sentry captureServerException invocation
 *   - Verify AccessibilityHealthMonitor cache TTL, concurrent probe deduplication,
 *     rolling timeout degradation, and throttled Sentry warning messages
 *   - Verify default 2500ms routing timeout, structured startup logs, startup metadata,
 *     default fail-closed behavior, and ACCESSIBILITY_STRICT_STARTUP=true fail-fast enforcement
 *   - Verify structured timeout warning logs exclude raw coordinates
 *   - Verify GET /api/accessibility/health reports Valhalla checkHealth() and LocalAmenityCatalog metadata
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite (`npm run test:discover`) protecting the
 *   self-hosted pedestrian accessibility HTTP surface, readiness monitor, and startup wiring.
 *
 * KEY ELEMENTS:
 *   - Express router HTTP error-classification tests
 *   - AccessibilityHealthMonitor unit tests
 *   - createConfiguredAccessibilityScorecardService startup config, metadata & timeout tests
 *   - createAccessibilityHealthHandler readiness tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:os, node:path, express
 *   - ./accessibilityRoutes.ts
 *   - ./accessibilityHealthRoute.ts
 *   - ../accessibilityHealthMonitor.ts
 *   - ../accessibilityServiceFactory.ts
 *   - ../../services/urban/AccessibilityScorecardService.ts
 *   - ../../services/urban/LocalAmenityCatalog.ts
 *   - ../../services/urban/ValhallaNetworkProvider.ts
 *
 * DATA FLOW:
 *   Input: deterministic mock providers, temporary catalog files, and HTTP requests.
 *   Output: assertions on HTTP status codes, redacted payloads, logs, telemetry, and readiness.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for accessibility routing hardening, readiness monitor, strict startup, and timeout tracking.
 *
 * AI AGENT NOTES:
 *   - Keep all tests hermetic with no external network dependencies; bind local test servers to 127.0.0.1:0.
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
import { createAccessibilityHealthHandler } from './accessibilityHealthRoute.ts';
import { AccessibilityHealthMonitor } from '../accessibilityHealthMonitor.ts';
import { createConfiguredAccessibilityScorecardService } from '../accessibilityServiceFactory.ts';
import {
  AccessibilityScorecardService,
  DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS,
  DEFAULT_TIMEOUT_MS,
  UpstreamContourError,
} from '../../services/urban/AccessibilityScorecardService.ts';
import { LocalAmenityCatalog } from '../../services/urban/LocalAmenityCatalog.ts';
import { ValhallaNetworkProvider } from '../../services/urban/ValhallaNetworkProvider.ts';
import type {
  AccessibilityAmenity,
  AccessibilityNetworkProvider,
  NetworkContourSet,
} from '../../types/accessibilityScorecard.ts';

const RETREAT_ORIGIN: [number, number] = [18.4735, -34.0583];
const NETWORK_VERSION = 'OSM_WESTERN_CAPE_2026_Q4';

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
    networkVersion: NETWORK_VERSION,
  };
}

function buildSampleAmenity(): AccessibilityAmenity {
  return {
    id: 'school-1',
    category: 'schools',
    geometry: {
      type: 'Feature',
      properties: { name: 'Retreat Primary' },
      geometry: { type: 'Point', coordinates: [18.4738, -34.0581] },
    },
  };
}

async function withServer(
  configure: (app: express.Express) => void,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  configure(app);
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await run(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

async function withRouterServer(
  router: express.Router,
  run: (baseUrl: string) => Promise<void>
): Promise<void> {
  return withServer((app) => {
    app.use(router);
  }, run);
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
          amenities: [buildSampleAmenity()],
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
        const body = (await res.json()) as {
          status: string;
          amenitiesWithin15MinWalk: { schools: number };
        };
        assert.equal(body.status, 'available');
        assert.equal(body.amenitiesWithin15MinWalk.schools, 1);
        assert.equal(captured.length, 0);
      }
    );
  });

  test('returns HTTP 200 for unavailable and timeout domain responses and logs PII-free timeout warning', async () => {
    const validCatalog = new LocalAmenityCatalog({
      snapshot: {
        version: 'catalog-v1',
        refreshedAt: '2026-12-30T00:00:00.000Z',
        sourceAttribution: 'Test',
        amenities: [buildSampleAmenity()],
      },
    });
    const unavailableService = new AccessibilityScorecardService({
      amenityCatalog: validCatalog,
    });
    const timeoutService = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { status: 'available', contours: validContours() };
        },
      },
      timeoutMs: 10,
      amenityCatalog: validCatalog,
      networkVersion: NETWORK_VERSION,
    });

    await withServer(
      (app) => {
        app.use('/unavail', createAccessibilityRouter(unavailableService));
        app.use('/timeout', createAccessibilityRouter(timeoutService));
      },
      async (baseUrl) => {
        const unavailRes = await fetch(`${baseUrl}/unavail/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-UNAVAIL', origin: RETREAT_ORIGIN }),
        });
        assert.equal(unavailRes.status, 200);
        const unavailBody = (await unavailRes.json()) as {
          status: string;
          isochroneContours: unknown;
        };
        assert.equal(unavailBody.status, 'unavailable');
        assert.equal(unavailBody.isochroneContours, null);

        const warns: unknown[][] = [];
        const originalWarn = console.warn;
        console.warn = (...args: unknown[]) => {
          warns.push(args);
        };
        try {
          const timeoutRes = await fetch(`${baseUrl}/timeout/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-TIMEOUT', origin: RETREAT_ORIGIN }),
          });
          assert.equal(timeoutRes.status, 200);
          const timeoutBody = (await timeoutRes.json()) as {
            status: string;
            isochroneContours: unknown;
          };
          assert.equal(timeoutBody.status, 'timeout');
          assert.equal(timeoutBody.isochroneContours, null);
        } finally {
          console.warn = originalWarn;
        }

        assert.ok(warns.length >= 1, 'Expected structured warning log on timeout');
        const serializedWarn = JSON.stringify(warns);
        assert.match(serializedWarn, /ACCESSIBILITY_ROUTING/);
        assert.match(serializedWarn, /"timeoutMs":10/);
        assert.match(serializedWarn, new RegExp(NETWORK_VERSION));
        assert.doesNotMatch(serializedWarn, /18\.4735/, 'Timeout log must not include raw coordinates');
        assert.doesNotMatch(serializedWarn, /-34\.0583/, 'Timeout log must not include raw coordinates');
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
            networkVersion: NETWORK_VERSION,
          },
        };
      },
    };
    const bowtieContourProvider: AccessibilityNetworkProvider = {
      async getContours() {
        return {
          status: 'available',
          contours: {
            minutes5: {
              type: 'Feature',
              properties: { minutes: 5 },
              geometry: {
                // Self-intersecting bowtie polygon returned by upstream routing engine
                type: 'Polygon',
                coordinates: [[
                  [18.47, -34.06],
                  [18.48, -34.05],
                  [18.48, -34.06],
                  [18.47, -34.05],
                  [18.47, -34.06],
                ]],
              },
            },
            minutes10: buildPolygon(0.004, 10),
            minutes15: buildPolygon(0.006, 15),
            networkVersion: NETWORK_VERSION,
          },
        };
      },
    };
    const service = new AccessibilityScorecardService({ networkProvider: badContourProvider });
    const bowtieService = new AccessibilityScorecardService({ networkProvider: bowtieContourProvider });
    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';

    try {
      await withServer(
        (app) => {
          app.use(
            '/bad-type',
            createAccessibilityRouter(service, undefined, {
              captureException: (err) => captured.push(err),
            })
          );
          app.use(
            '/bowtie',
            createAccessibilityRouter(bowtieService, undefined, {
              captureException: (err) => captured.push(err),
            })
          );
        },
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/bad-type/api/accessibility/scorecard`, {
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

          const bowtieRes = await fetch(`${baseUrl}/bowtie/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-502', origin: RETREAT_ORIGIN }),
          });
          assert.equal(bowtieRes.status, 502);
          const bowtieBody = (await bowtieRes.json()) as { code: string; error: string };
          assert.equal(bowtieBody.code, 'upstream-contour-error');
          assert.equal(bowtieBody.error, 'Upstream routing provider returned invalid contour geometry.');
          assert.equal(captured.length, 2);
          assert.ok(captured[1] instanceof UpstreamContourError);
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
      getNetworkVersion: () => NETWORK_VERSION,
      checkHealth: async () => {
        probeCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 15));
        return {
          healthy: true,
          networkVersion: NETWORK_VERSION,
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
        getNetworkVersion: () => NETWORK_VERSION,
        checkHealth: async () => ({
          healthy: true,
          networkVersion: NETWORK_VERSION,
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

describe('createConfiguredAccessibilityScorecardService startup config, metadata & defaults', () => {
  test('defaults routing timeout to 2500ms, populates startup metadata, and respects override', () => {
    assert.equal(DEFAULT_TIMEOUT_MS, 2500);
    assert.equal(DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS, 2500);

    const defaultConfigured = createConfiguredAccessibilityScorecardService({ env: {} });
    assert.equal(defaultConfigured.metadata.timeoutMs, 2500);
    assert.equal(defaultConfigured.metadata.routingConfigured, false);
    assert.equal(defaultConfigured.routingProvider, null);

    const customConfigured = createConfiguredAccessibilityScorecardService({
      env: { ACCESSIBILITY_ROUTING_TIMEOUT_MS: '1800' },
    });
    assert.equal(customConfigured.metadata.timeoutMs, 1800);
  });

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

  test('logs structured warnings without leaking credentials and marks readiness unhealthy in default mode', async () => {
    const warnings: unknown[][] = [];
    const { routingProvider, healthMonitor, metadata } = createConfiguredAccessibilityScorecardService({
      env: {
        VALHALLA_ROUTING_URL: 'ftp://secret-user:secret-pass@bad-host:8002',
        ACCESSIBILITY_AMENITY_CATALOG_PATH: '/tmp/non-existent-capewise-catalog-12345.json',
      },
      logger: { warn: (...args: unknown[]) => warnings.push(args), error: () => {} },
    });

    assert.equal(routingProvider, null);
    assert.equal(metadata.routingConfigured, true);
    assert.ok(metadata.routingConfigError);
    assert.equal(metadata.catalogSnapshotConfigured, true);
    assert.equal(metadata.catalogSnapshotLoaded, false);
    assert.ok(metadata.catalogLoadError);
    assert.equal(warnings.length, 2, 'Should emit structured warnings for invalid URL and missing catalog');
    const serialized = JSON.stringify(warnings);
    assert.match(serialized, /VALHALLA_ROUTING_URL/);
    assert.doesNotMatch(serialized, /secret-pass/, 'Startup warning log must not leak credentials');

    const readiness = await healthMonitor.getReadiness();
    assert.equal(readiness.ready, false);
    assert.equal(readiness.status, 'unhealthy');
    assert.equal(readiness.valhalla.configured, true);
    assert.equal(readiness.valhalla.healthy, false);
    assert.equal(readiness.amenityCatalog.healthy, false);
  });

  test('loads valid catalog snapshot cleanly and flags corrupt or invalid-schema files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-catalog-diag-'));
    try {
      const corruptPath = path.join(tmpDir, 'corrupt.json');
      const badSchemaPath = path.join(tmpDir, 'bad-schema.json');
      const validPath = path.join(tmpDir, 'valid.json');

      fs.writeFileSync(corruptPath, '{ not valid json', 'utf8');
      fs.writeFileSync(badSchemaPath, JSON.stringify({ version: 'v1', amenities: 'not-an-array' }), 'utf8');
      fs.writeFileSync(
        validPath,
        JSON.stringify({
          version: 'catalog-2026-q4',
          refreshedAt: '2026-12-30T00:00:00.000Z',
          amenities: [buildSampleAmenity()],
        }),
        'utf8'
      );

      for (const badPath of [corruptPath, badSchemaPath]) {
        const warnings: unknown[][] = [];
        const res = createConfiguredAccessibilityScorecardService({
          env: { ACCESSIBILITY_AMENITY_CATALOG_PATH: badPath },
          logger: {
            warn: (...args) => warnings.push(args),
            error: () => {},
          },
        });
        assert.equal(res.metadata.catalogSnapshotConfigured, true);
        assert.equal(res.metadata.catalogSnapshotLoaded, false);
        assert.ok(res.metadata.catalogLoadError);
        assert.equal(warnings.length, 1);
        assert.match(JSON.stringify(warnings), /ACCESSIBILITY_AMENITY_CATALOG_PATH/);
      }

      const validWarnings: unknown[][] = [];
      const validRes = createConfiguredAccessibilityScorecardService({
        env: { ACCESSIBILITY_AMENITY_CATALOG_PATH: validPath },
        logger: {
          warn: (...args) => validWarnings.push(args),
          error: () => {},
        },
      });
      assert.equal(validWarnings.length, 0);
      assert.equal(validRes.metadata.catalogSnapshotLoaded, true);
      assert.equal(validRes.metadata.catalogLoadError, null);
      assert.equal(validRes.amenityCatalog.getSize(), 1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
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

  test('ValhallaNetworkProvider emits structured warning log on abort timeout without PII', async () => {
    const provider = new ValhallaNetworkProvider({
      baseUrl: 'http://127.0.0.1:8002',
      networkVersion: NETWORK_VERSION,
      fetchImpl: (async (_url, init) => {
        return await new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const err = new Error('The operation was aborted');
            err.name = 'AbortError';
            reject(err);
          });
        });
      }) as typeof fetch,
    });

    const warns: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args);
    };
    try {
      const result = await provider.getContours({
        origin: RETREAT_ORIGIN,
        minutes: [5, 10, 15],
        mode: 'walking',
        timeoutMs: 15,
      });
      assert.equal(result.status, 'timeout');
    } finally {
      console.warn = originalWarn;
    }

    assert.equal(warns.length, 1);
    const serialized = JSON.stringify(warns);
    assert.match(serialized, /"provider":"valhalla"/);
    assert.match(serialized, /"timeoutMs":15/);
    assert.match(serialized, new RegExp(NETWORK_VERSION));
    assert.doesNotMatch(serialized, /18\.4735/);
  });
});

describe('GET /api/accessibility/health readiness endpoint', () => {
  test('returns HTTP 200 with Valhalla health and LocalAmenityCatalog metadata when healthy', async () => {
    const catalog = new LocalAmenityCatalog({
      snapshot: {
        version: 'catalog-v2',
        refreshedAt: '2026-12-30T01:23:45.000Z',
        sourceAttribution: 'Test',
        amenities: [buildSampleAmenity()],
      },
    });

    await withServer(
      (app) => {
        app.get(
          '/api/accessibility/health',
          createAccessibilityHealthHandler({
            routingProvider: {
              checkHealth: async () => ({
                healthy: true,
                networkVersion: NETWORK_VERSION,
                engineVersion: '3.5.1',
                latencyMs: 18,
              }),
            },
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: true,
              routingConfigError: null,
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: true,
            },
          })
        );
      },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/accessibility/health`);
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.deepEqual(body, {
          healthy: true,
          routing: {
            configured: true,
            healthy: true,
            networkVersion: NETWORK_VERSION,
            engineVersion: '3.5.1',
            latencyMs: 18,
            reason: null,
          },
          catalog: {
            version: 'catalog-v2',
            refreshedAt: '2026-12-30T01:23:45.000Z',
            amenityCount: 1,
            snapshotLoaded: true,
          },
        });
      }
    );
  });

  test('returns HTTP 503 when configured Valhalla probe fails or routing URL failed startup config', async () => {
    const catalog = new LocalAmenityCatalog();

    await withServer(
      (app) => {
        app.get(
          '/unhealthy',
          createAccessibilityHealthHandler({
            routingProvider: {
              checkHealth: async () => ({
                healthy: false,
                networkVersion: NETWORK_VERSION,
                engineVersion: null,
                latencyMs: 1502,
                reason: 'Routing container unreachable.',
              }),
            },
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: true,
              routingConfigError: null,
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: false,
            },
          })
        );
        app.get(
          '/misconfigured',
          createAccessibilityHealthHandler({
            routingProvider: null,
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: true,
              routingConfigError: 'VALHALLA_ROUTING_URL must use http or https protocol.',
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: false,
            },
          })
        );
        app.get(
          '/unconfigured',
          createAccessibilityHealthHandler({
            routingProvider: null,
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: false,
              routingConfigError: null,
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: false,
            },
          })
        );
      },
      async (baseUrl) => {
        const unhealthyRes = await fetch(`${baseUrl}/unhealthy`);
        assert.equal(unhealthyRes.status, 503);
        const unhealthyBody = (await unhealthyRes.json()) as {
          healthy: boolean;
          routing: { configured: boolean; healthy: boolean; reason: string };
          catalog: { snapshotLoaded: boolean };
        };
        assert.equal(unhealthyBody.healthy, false);
        assert.equal(unhealthyBody.routing.configured, true);
        assert.equal(unhealthyBody.routing.healthy, false);
        assert.equal(unhealthyBody.routing.reason, 'Routing container unreachable.');
        assert.equal(unhealthyBody.catalog.snapshotLoaded, false);

        const misconfiguredRes = await fetch(`${baseUrl}/misconfigured`);
        assert.equal(misconfiguredRes.status, 503);
        const misconfiguredBody = (await misconfiguredRes.json()) as {
          healthy: boolean;
          routing: { configured: boolean; reason: string };
        };
        assert.equal(misconfiguredBody.healthy, false);
        assert.equal(misconfiguredBody.routing.configured, true);
        assert.match(misconfiguredBody.routing.reason, /http or https/);

        const unconfiguredRes = await fetch(`${baseUrl}/unconfigured`);
        assert.equal(unconfiguredRes.status, 200);
        const unconfiguredBody = (await unconfiguredRes.json()) as {
          healthy: boolean;
          routing: { configured: boolean; healthy: boolean };
        };
        assert.equal(unconfiguredBody.healthy, true);
        assert.equal(unconfiguredBody.routing.configured, false);
        assert.equal(unconfiguredBody.routing.healthy, false);
      }
    );
  });
});

describe('POST /api/accessibility/public-summary (Mode A redacted PBSA campus walk bands)', () => {
  const UCT_ORIGIN: [number, number] = [18.4612, -33.9577];

  function buildUctPolygon(halfSizeDeg: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
    const [lon, lat] = UCT_ORIGIN;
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

  test('returns redacted aggregate campus walk-band labels without isochroneContours or raw coordinates', async () => {
    const provider: AccessibilityNetworkProvider = {
      async getContours() {
        return {
          status: 'available',
          contours: {
            minutes5: buildUctPolygon(0.002, 5),
            minutes10: buildUctPolygon(0.004, 10),
            minutes15: buildUctPolygon(0.006, 15),
            networkVersion: NETWORK_VERSION,
          },
        };
      },
    };
    const service = new AccessibilityScorecardService({
      networkProvider: provider,
      amenityCatalog: new LocalAmenityCatalog({
        snapshot: {
          version: 'TEST_V1',
          refreshedAt: '2026-12-30T00:00:00.000Z',
          sourceAttribution: 'Test',
          amenities: [
            {
              id: 'myciti-uct-1',
              category: 'mycitiBusStops',
              geometry: {
                type: 'Feature',
                properties: { name: 'UCT Upper Stop' },
                geometry: { type: 'Point', coordinates: [18.4614, -33.9576] },
              },
            },
          ],
        },
      }),
    });

    await withRouterServer(createAccessibilityRouter(service), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/accessibility/public-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000000045600000',
          origin: UCT_ORIGIN,
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown> & {
        status: string;
        amenitiesWithin15MinWalk: { mycitiBusStops: number };
        campusesWithin15Min?: Array<Record<string, unknown>>;
        nearestWalkableCampus?: Record<string, unknown> | null;
      };

      assert.equal(body.status, 'available');
      assert.equal(body.amenitiesWithin15MinWalk.mycitiBusStops, 1);
      assert.equal('isochroneContours' in body, false, 'Public summary must redact raw isochroneContours');
      assert.ok(Array.isArray(body.campusesWithin15Min));
      assert.ok(body.campusesWithin15Min.length >= 1, 'Expected at least UCT Upper Campus in 15-min walk band');

      const uctMatch = body.campusesWithin15Min.find((c) => c.id === 'campus_uct_upper');
      assert.ok(uctMatch, 'Expected UCT Upper Campus match');
      assert.equal(uctMatch.walkBandMinutes, 5);
      assert.equal('coordinates' in uctMatch, false, 'Public campus walk band must redact raw coordinates');

      assert.ok(body.nearestWalkableCampus);
      assert.equal(body.nearestWalkableCampus.id, 'campus_uct_upper');
      assert.equal('coordinates' in body.nearestWalkableCampus, false);

      const serialized = JSON.stringify(body);
      assert.doesNotMatch(serialized, /isochroneContours/);
      assert.doesNotMatch(serialized, /UCT Upper Stop/, 'Public summary must not expose raw municipal facility names');
      assert.doesNotMatch(serialized, /18\.4612/, 'Public summary must not echo raw coordinates');
    });
  });

  test('returns fail-closed empty campus arrays when routing is unavailable', async () => {
    const service = new AccessibilityScorecardService({
      amenityCatalog: new LocalAmenityCatalog({
        snapshot: {
          version: 'TEST_V1',
          refreshedAt: '2026-12-30T00:00:00.000Z',
          sourceAttribution: 'Test',
          amenities: [],
        },
      }),
    });

    await withRouterServer(createAccessibilityRouter(service), async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/accessibility/public-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000000045600000',
          origin: UCT_ORIGIN,
        }),
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown> & {
        status: string;
        campusesWithin15Min?: unknown[];
        nearestWalkableCampus?: unknown;
      };
      assert.equal(body.status, 'unavailable');
      assert.equal('isochroneContours' in body, false);
      assert.deepEqual(body.campusesWithin15Min, []);
      assert.equal(body.nearestWalkableCampus, null);
    });
  });
});
