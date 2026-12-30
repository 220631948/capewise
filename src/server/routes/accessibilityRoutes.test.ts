/**
 * ============================================================
 * FILE: src/server/routes/accessibilityRoutes.test.ts
 * PURPOSE:
 *   Unit and integration tests for accessibility routing error classification,
 *   startup configuration diagnostics, timeout logging, and GET /api/accessibility/health.
 *
 * RESPONSIBILITIES:
 *   - Verify POST /api/accessibility/scorecard returns HTTP 200 (available, unavailable, timeout),
 *     HTTP 400 (client ValidationError), HTTP 502 (upstream malformed contour), and
 *     HTTP 500 (amenity catalog / unexpected runtime errors)
 *   - Verify production redaction and Sentry exception capture for 500 and 502 responses
 *   - Verify accessibilityServiceFactory startup warning/error logs, metadata, and 2500ms default timeout
 *   - Verify structured timeout warning logs exclude raw coordinates
 *   - Verify GET /api/accessibility/health reports Valhalla checkHealth() and LocalAmenityCatalog metadata
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered CI test suite (`npm run test:discover`) protecting the
 *   self-hosted pedestrian accessibility HTTP surface and startup wiring.
 *
 * KEY ELEMENTS:
 *   - createAccessibilityRouter HTTP integration tests
 *   - createConfiguredAccessibilityScorecardService startup & timeout tests
 *   - createAccessibilityHealthHandler readiness tests
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:os, node:path, express
 *   - ./accessibilityRoutes.ts
 *   - ./accessibilityHealthRoute.ts
 *   - ../accessibilityServiceFactory.ts
 *   - ../../services/urban/AccessibilityScorecardService.ts
 *   - ../../services/urban/LocalAmenityCatalog.ts
 *   - ../../services/urban/ValhallaNetworkProvider.ts
 *
 * DATA FLOW:
 *   Input: deterministic HTTP requests, mock providers, temporary snapshot files.
 *   Output: assertions on HTTP status codes, JSON envelopes, logs, and telemetry capture.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-30 for accessibility routing hardening.
 *
 * AI AGENT NOTES:
 *   - Keep all tests hermetic with no external network dependencies.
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
import { createConfiguredAccessibilityScorecardService } from '../accessibilityServiceFactory.ts';
import {
  AccessibilityScorecardService,
  DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS
} from '../../services/urban/AccessibilityScorecardService.ts';
import { LocalAmenityCatalog } from '../../services/urban/LocalAmenityCatalog.ts';
import { ValhallaNetworkProvider } from '../../services/urban/ValhallaNetworkProvider.ts';
import type {
  AccessibilityAmenity,
  AccessibilityNetworkProvider,
  NetworkContourSet
} from '../../types/accessibilityScorecard.ts';

const CAPE_TOWN_ORIGIN: [number, number] = [18.4735, -34.0583];
const NETWORK_VERSION = 'OSM_WESTERN_CAPE_2026_Q4';

function buildPolygon(radius: number, minutes: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: { minutes },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [CAPE_TOWN_ORIGIN[0] - radius, CAPE_TOWN_ORIGIN[1] - radius],
        [CAPE_TOWN_ORIGIN[0] + radius, CAPE_TOWN_ORIGIN[1] - radius],
        [CAPE_TOWN_ORIGIN[0] + radius, CAPE_TOWN_ORIGIN[1] + radius],
        [CAPE_TOWN_ORIGIN[0] - radius, CAPE_TOWN_ORIGIN[1] + radius],
        [CAPE_TOWN_ORIGIN[0] - radius, CAPE_TOWN_ORIGIN[1] - radius]
      ]]
    }
  };
}

function buildValidContours(): NetworkContourSet {
  return {
    minutes5: buildPolygon(0.002, 5),
    minutes10: buildPolygon(0.004, 10),
    minutes15: buildPolygon(0.006, 15),
    networkVersion: NETWORK_VERSION
  };
}

function buildSampleAmenity(): AccessibilityAmenity {
  return {
    id: 'school-1',
    category: 'schools',
    geometry: {
      type: 'Feature',
      properties: { name: 'Retreat Primary' },
      geometry: { type: 'Point', coordinates: [18.4738, -34.0581] }
    }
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

describe('POST /api/accessibility/scorecard error classification and contracts', () => {
  test('returns HTTP 200 for available, unavailable, and timeout domain responses', async () => {
    const validCatalog = new LocalAmenityCatalog({
      snapshot: {
        version: 'catalog-v1',
        refreshedAt: '2026-12-30T00:00:00.000Z',
        sourceAttribution: 'Test',
        amenities: [buildSampleAmenity()]
      }
    });
    const availableService = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          return { status: 'available', contours: buildValidContours() };
        }
      },
      amenityCatalog: validCatalog
    });
    const unavailableService = new AccessibilityScorecardService({
      amenityCatalog: validCatalog
    });
    const timeoutService = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          await new Promise((resolve) => setTimeout(resolve, 40));
          return { status: 'available', contours: buildValidContours() };
        }
      },
      timeoutMs: 10,
      amenityCatalog: validCatalog,
      networkVersion: NETWORK_VERSION
    });

    await withServer(
      (app) => {
        app.use('/ok', createAccessibilityRouter(availableService));
        app.use('/unavail', createAccessibilityRouter(unavailableService));
        app.use('/timeout', createAccessibilityRouter(timeoutService));
      },
      async (baseUrl) => {
        const okRes = await fetch(`${baseUrl}/ok/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-OK', origin: CAPE_TOWN_ORIGIN })
        });
        assert.equal(okRes.status, 200);
        const okBody = await okRes.json();
        assert.equal(okBody.status, 'available');
        assert.equal(okBody.amenitiesWithin15MinWalk.schools, 1);

        const unavailRes = await fetch(`${baseUrl}/unavail/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-UNAVAIL', origin: CAPE_TOWN_ORIGIN })
        });
        assert.equal(unavailRes.status, 200);
        const unavailBody = await unavailRes.json();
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
            body: JSON.stringify({ parcelSg26: 'SG26-TIMEOUT', origin: CAPE_TOWN_ORIGIN })
          });
          assert.equal(timeoutRes.status, 200);
          const timeoutBody = await timeoutRes.json();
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

  test('returns HTTP 400 for client ValidationError without calling Sentry capture', async () => {
    const captured: unknown[] = [];
    const service = new AccessibilityScorecardService();

    await withServer(
      (app) => {
        app.use(createAccessibilityRouter(service, undefined, {
          captureException: (err) => captured.push(err)
        }));
      },
      async (baseUrl) => {
        const nullIslandRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: 'SG26-1', origin: [0, 0] })
        });
        assert.equal(nullIslandRes.status, 400);
        const nullIslandBody = await nullIslandRes.json();
        assert.equal(nullIslandBody.code, 'null-island');
        assert.match(nullIslandBody.message, /Null-Island/);

        const missingParcelRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ parcelSg26: '', origin: CAPE_TOWN_ORIGIN })
        });
        assert.equal(missingParcelRes.status, 400);
        const missingParcelBody = await missingParcelRes.json();
        assert.equal(missingParcelBody.code, 'invalid-parcel');

        assert.equal(captured.length, 0, 'Client 400 errors must not report to Sentry');
      }
    );
  });

  test('returns HTTP 502 for upstream malformed contour errors with production redaction and Sentry capture', async () => {
    const captured: unknown[] = [];
    const malformedContourProvider: AccessibilityNetworkProvider = {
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
                  [18.47, -34.06]
                ]]
              }
            },
            minutes10: buildPolygon(0.004, 10),
            minutes15: buildPolygon(0.006, 15),
            networkVersion: NETWORK_VERSION
          }
        };
      }
    };
    const service = new AccessibilityScorecardService({
      networkProvider: malformedContourProvider
    });

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await withServer(
        (app) => {
          app.use(createAccessibilityRouter(service, undefined, {
            captureException: (err) => captured.push(err)
          }));
        },
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-502', origin: CAPE_TOWN_ORIGIN })
          });
          assert.equal(res.status, 502);
          const body = await res.json();
          assert.equal(body.code, 'invalid-upstream-contour');
          assert.equal(body.error, 'Pedestrian routing service returned invalid contour data.');
          assert.equal(captured.length, 1);
          assert.equal((captured[0] as Error).name, 'UpstreamRoutingError');
        }
      );
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  test('returns HTTP 500 for amenityCatalog.queryByContour failure with production redaction and Sentry capture', async () => {
    const captured: unknown[] = [];
    const failingCatalog = new LocalAmenityCatalog();
    failingCatalog.queryByContour = async () => {
      throw new Error('ECONNREFUSED 10.24.0.9:5432 dataset catalog refresh failed');
    };

    const service = new AccessibilityScorecardService({
      networkProvider: {
        async getContours() {
          return { status: 'available', contours: buildValidContours() };
        }
      },
      amenityCatalog: failingCatalog
    });

    const prevNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await withServer(
        (app) => {
          app.use(createAccessibilityRouter(service, undefined, {
            captureException: (err) => captured.push(err)
          }));
        },
        async (baseUrl) => {
          const res = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ parcelSg26: 'SG26-500', origin: CAPE_TOWN_ORIGIN })
          });
          assert.equal(res.status, 500);
          const body = await res.json();
          assert.equal(body.code, 'accessibility-scorecard-error');
          assert.equal(body.error, 'Failed to compute accessibility scorecard.');
          assert.doesNotMatch(body.error, /10\.24\.0\.9/);
          assert.equal(captured.length, 1);
          assert.match((captured[0] as Error).message, /ECONNREFUSED/);
        }
      );
    } finally {
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });
});

describe('accessibilityServiceFactory startup diagnostics and timeout calibration', () => {
  test('defaults routing timeout to 2500ms and respects ACCESSIBILITY_ROUTING_TIMEOUT_MS override', () => {
    const defaultConfigured = createConfiguredAccessibilityScorecardService({ env: {} });
    assert.equal(DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS, 2500);
    assert.equal(defaultConfigured.metadata.timeoutMs, 2500);
    assert.equal(defaultConfigured.metadata.routingConfigured, false);
    assert.equal(defaultConfigured.routingProvider, null);

    const customConfigured = createConfiguredAccessibilityScorecardService({
      env: { ACCESSIBILITY_ROUTING_TIMEOUT_MS: '1800' }
    });
    assert.equal(customConfigured.metadata.timeoutMs, 1800);
  });

  test('logs structured error on malformed VALHALLA_ROUTING_URL while staying fail-closed', () => {
    const errors: unknown[][] = [];
    const warnings: unknown[][] = [];
    const result = createConfiguredAccessibilityScorecardService({
      env: {
        VALHALLA_ROUTING_URL: 'ftp://secret-user:secret-pass@bad-host:8002'
      },
      logger: {
        warn: (...args) => warnings.push(args),
        error: (...args) => errors.push(args)
      }
    });

    assert.equal(result.routingProvider, null);
    assert.equal(result.metadata.routingConfigured, true);
    assert.ok(result.metadata.routingConfigError);
    assert.equal(errors.length, 1);
    const serialized = JSON.stringify(errors);
    assert.match(serialized, /VALHALLA_ROUTING_URL/);
    assert.doesNotMatch(serialized, /secret-pass/, 'Startup error log must not leak credentials');
  });

  test('logs structured warnings for missing, invalid JSON, and invalid schema catalog snapshot files', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-catalog-diag-'));
    try {
      const missingPath = path.join(tmpDir, 'does-not-exist.json');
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
          amenities: [buildSampleAmenity()]
        }),
        'utf8'
      );

      for (const badPath of [missingPath, corruptPath, badSchemaPath]) {
        const warnings: unknown[][] = [];
        const res = createConfiguredAccessibilityScorecardService({
          env: { ACCESSIBILITY_AMENITY_CATALOG_PATH: badPath },
          logger: {
            warn: (...args) => warnings.push(args),
            error: () => {}
          }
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
          error: () => {}
        }
      });
      assert.equal(validWarnings.length, 0);
      assert.equal(validRes.metadata.catalogSnapshotLoaded, true);
      assert.equal(validRes.metadata.catalogLoadError, null);
      assert.equal(validRes.amenityCatalog.getSize(), 1);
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
      }) as typeof fetch
    });

    const warns: unknown[][] = [];
    const originalWarn = console.warn;
    console.warn = (...args: unknown[]) => {
      warns.push(args);
    };
    try {
      const result = await provider.getContours({
        origin: CAPE_TOWN_ORIGIN,
        minutes: [5, 10, 15],
        mode: 'walking',
        timeoutMs: 15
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
        amenities: [buildSampleAmenity()]
      }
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
                latencyMs: 18
              })
            },
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: true,
              routingConfigError: null,
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: true
            }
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
            reason: null
          },
          catalog: {
            version: 'catalog-v2',
            refreshedAt: '2026-12-30T01:23:45.000Z',
            amenityCount: 1,
            snapshotLoaded: true
          }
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
                reason: 'Routing container unreachable.'
              })
            },
            amenityCatalog: catalog,
            startupMetadata: {
              routingConfigured: true,
              routingConfigError: null,
              networkVersion: NETWORK_VERSION,
              catalogSnapshotLoaded: false
            }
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
              catalogSnapshotLoaded: false
            }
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
              catalogSnapshotLoaded: false
            }
          })
        );
      },
      async (baseUrl) => {
        const unhealthyRes = await fetch(`${baseUrl}/unhealthy`);
        assert.equal(unhealthyRes.status, 503);
        const unhealthyBody = await unhealthyRes.json();
        assert.equal(unhealthyBody.healthy, false);
        assert.equal(unhealthyBody.routing.configured, true);
        assert.equal(unhealthyBody.routing.healthy, false);
        assert.equal(unhealthyBody.routing.reason, 'Routing container unreachable.');
        assert.equal(unhealthyBody.catalog.snapshotLoaded, false);

        const misconfiguredRes = await fetch(`${baseUrl}/misconfigured`);
        assert.equal(misconfiguredRes.status, 503);
        const misconfiguredBody = await misconfiguredRes.json();
        assert.equal(misconfiguredBody.healthy, false);
        assert.equal(misconfiguredBody.routing.configured, true);
        assert.match(misconfiguredBody.routing.reason, /http or https/);

        const unconfiguredRes = await fetch(`${baseUrl}/unconfigured`);
        assert.equal(unconfiguredRes.status, 200);
        const unconfiguredBody = await unconfiguredRes.json();
        assert.equal(unconfiguredBody.healthy, true);
        assert.equal(unconfiguredBody.routing.configured, false);
        assert.equal(unconfiguredBody.routing.healthy, false);
      }
    );
  });
});
