/**
 * ============================================================
 * FILE: scripts/accessibility.routing.test.ts
 * PURPOSE:
 *   End-to-end and unit verification for the self-hosted Cape Town
 *   pedestrian routing engine, local indexed amenity catalog,
 *   AccessibilityScorecardService server-side lookup, and migrations.
 *
 * RESPONSIBILITIES:
 *   - Verify ValhallaNetworkProvider against a mock internal Valhalla HTTP server
 *   - Verify health check (/status), 5/10/15-min contours, <250ms latency, and networkVersion tagging
 *   - Verify unreachable Valhalla container yields status: 'unavailable' with no synthetic fallback
 *   - Verify EPSG:4326 and Null Island rejection before any request reaches Valhalla
 *   - Verify LocalAmenityCatalog and POST /api/accessibility/scorecard server-side amenity resolution
 *   - Verify FifteenMinuteCityService has no wavy distortion and no minimum score floors
 *   - Verify ParcelPotentialService and scorecardToIsochronesGeoJSON migrations
 *
 * ARCHITECTURE ROLE:
 *   Node test runner verification suite for self-hosted pedestrian routing.
 *
 * KEY ELEMENTS:
 *   - Mock Valhalla HTTP server
 *   - Express router integration tests for POST /api/accessibility/scorecard
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, node:fs, node:os, node:path, express
 *   - ValhallaNetworkProvider, LocalAmenityCatalog, AccessibilityScorecardService,
 *     createConfiguredAccessibilityScorecardService, createAccessibilityRouter,
 *     FifteenMinuteCityService, ParcelPotentialService, scorecardToIsochronesGeoJSON
 *
 * DATA FLOW:
 *   Input: deterministic Cape Town parcel coordinates and mock Valhalla responses.
 *   Output: assertions over HTTP status, contours, amenity counts, latency, and provenance.
 *
 * CHANGE NOTES:
 *   - Created 2026-12-29 for self-hosted Cape Town pedestrian routing engine.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import { ValhallaNetworkProvider } from '../src/services/urban/ValhallaNetworkProvider.ts';
import { LocalAmenityCatalog } from '../src/services/urban/LocalAmenityCatalog.ts';
import { AccessibilityScorecardService } from '../src/services/urban/AccessibilityScorecardService.ts';
import { scorecardToIsochronesGeoJSON } from '../src/services/urban/scorecardGeoJson.ts';
import { createAccessibilityRouter } from '../src/server/routes/accessibilityRoutes.ts';
import {
  createConfiguredAccessibilityScorecardService,
  DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS
} from '../src/server/accessibilityServiceFactory.ts';
import { evaluateRoutingHealthPayload } from './smoke-test-deployment.ts';
import { FifteenMinuteCityService } from '../src/services/planning/FifteenMinuteCityService.ts';
import { ParcelPotentialService } from '../src/services/planning/ParcelPotentialService.ts';
import { buildAmenityCatalogSnapshot, writeAmenityCatalogSnapshot } from './data/refresh-amenity-catalog.ts';
import { haversineMeters } from '../src/utils/haversine.ts';

const RETREAT_ORIGIN: [number, number] = [18.4735, -34.0583];
const ACTIVE_EXTRACT_VERSION = 'OSM_WESTERN_CAPE_2026_Q4';

function buildSquarePolygon(
  center: [number, number],
  halfSizeDeg: number,
  contour: number
): GeoJSON.Feature<GeoJSON.Polygon> {
  const [lon, lat] = center;
  return {
    type: 'Feature',
    properties: { contour },
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lon - halfSizeDeg, lat - halfSizeDeg],
        [lon + halfSizeDeg, lat - halfSizeDeg],
        [lon + halfSizeDeg, lat + halfSizeDeg],
        [lon - halfSizeDeg, lat + halfSizeDeg],
        [lon - halfSizeDeg, lat - halfSizeDeg]
      ]]
    }
  };
}

interface MockValhallaServer {
  url: string;
  getRequestCount: () => number;
  close: () => Promise<void>;
}

async function startMockValhallaServer(options?: {
  delayMs?: number;
  statusCode?: number;
  networkVersionHeader?: string;
}): Promise<MockValhallaServer> {
  let requestCount = 0;
  const server = http.createServer((req, res) => {
    requestCount += 1;
    if (req.method === 'GET' && req.url === '/status') {
      res.writeHead(options?.statusCode ?? 200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ version: '3.5.1', tileset_last_modified: 1735430400 }));
      return;
    }

    if (req.method === 'POST' && req.url === '/isochrone') {
      let body = '';
      req.on('data', (chunk) => {
        body += chunk;
      });
      req.on('end', () => {
        const respond = () => {
          if (options?.statusCode && options.statusCode >= 400) {
            res.writeHead(options.statusCode, { 'Content-Type': 'application/json' });
            res.end(JSON.stringify({ error: 'routing error' }));
            return;
          }
          const parsed = JSON.parse(body || '{}') as {
            locations?: Array<{ lon: number; lat: number }>;
          };
          const loc = parsed.locations?.[0] ?? { lon: RETREAT_ORIGIN[0], lat: RETREAT_ORIGIN[1] };
          const center: [number, number] = [loc.lon, loc.lat];
          const fc: GeoJSON.FeatureCollection = {
            type: 'FeatureCollection',
            features: [
              buildSquarePolygon(center, 0.004, 5),
              buildSquarePolygon(center, 0.008, 10),
              buildSquarePolygon(center, 0.012, 15)
            ]
          };
          const headers: Record<string, string> = { 'Content-Type': 'application/json' };
          if (options?.networkVersionHeader) {
            headers['x-network-version'] = options.networkVersionHeader;
          }
          res.writeHead(200, headers);
          res.end(JSON.stringify(fc));
        };

        if (options?.delayMs && options.delayMs > 0) {
          setTimeout(respond, options.delayMs);
        } else {
          respond();
        }
      });
      return;
    }

    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    url: `http://127.0.0.1:${address.port}`,
    getRequestCount: () => requestCount,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())))
  };
}

describe('Self-hosted Cape Town pedestrian routing engine', () => {
  test('ValhallaNetworkProvider health check and 5/10/15-min contours stay under 250ms with extract provenance', async () => {
    const valhalla = await startMockValhallaServer({
      networkVersionHeader: ACTIVE_EXTRACT_VERSION
    });
    try {
      const provider = new ValhallaNetworkProvider({
        baseUrl: valhalla.url,
        networkVersion: ACTIVE_EXTRACT_VERSION
      });

      const health = await provider.checkHealth();
      assert.equal(health.healthy, true);
      assert.equal(health.engineVersion, '3.5.1');
      assert.equal(health.networkVersion, ACTIVE_EXTRACT_VERSION);

      const start = performance.now();
      const result = await provider.getContours({
        origin: RETREAT_ORIGIN,
        minutes: [5, 10, 15],
        mode: 'walking',
        timeoutMs: 250
      });
      const elapsedMs = performance.now() - start;

      assert.equal(result.status, 'available');
      assert.equal(result.contours.networkVersion, ACTIVE_EXTRACT_VERSION);
      assert.equal(result.contours.minutes5.geometry.type, 'Polygon');
      assert.equal(result.contours.minutes10.geometry.type, 'Polygon');
      assert.equal(result.contours.minutes15.geometry.type, 'Polygon');
      assert.ok(elapsedMs < 250, `Expected isochrone latency < 250ms, got ${elapsedMs.toFixed(1)}ms`);
    } finally {
      await valhalla.close();
    }
  });

  test('validates EPSG:4326 and Null Island before contacting routing container', async () => {
    const valhalla = await startMockValhallaServer();
    try {
      const provider = new ValhallaNetworkProvider({
        baseUrl: valhalla.url,
        networkVersion: ACTIVE_EXTRACT_VERSION
      });

      await assert.rejects(
        () =>
          provider.getContours({
            origin: [0, 0],
            minutes: [5, 10, 15],
            mode: 'walking',
            timeoutMs: 250
          }),
        /Null-Island/
      );
      await assert.rejects(
        () =>
          provider.getContours({
            origin: [181, -34],
            minutes: [5, 10, 15],
            mode: 'walking',
            timeoutMs: 250
          }),
        /EPSG:4326/
      );
      assert.equal(valhalla.getRequestCount(), 0, 'Invalid coordinates must never reach Valhalla');
    } finally {
      await valhalla.close();
    }
  });

  test('unreachable internal routing container yields status unavailable with no synthetic fallback', async () => {
    // Bind and immediately close a port so the target is guaranteed unreachable
    const closedServer = http.createServer();
    await new Promise<void>((resolve) => closedServer.listen(0, '127.0.0.1', () => resolve()));
    const address = closedServer.address();
    assert.ok(address && typeof address === 'object');
    const unreachableUrl = `http://127.0.0.1:${address.port}`;
    await new Promise<void>((resolve) => closedServer.close(() => resolve()));

    const { service } = createConfiguredAccessibilityScorecardService({
      env: {
        VALHALLA_ROUTING_URL: unreachableUrl,
        VALHALLA_NETWORK_VERSION: ACTIVE_EXTRACT_VERSION,
        ACCESSIBILITY_ROUTING_TIMEOUT_MS: '250'
      }
    });

    const scorecard = await service.computeScorecard('SG26-RETREAT-1029', RETREAT_ORIGIN);
    assert.equal(scorecard.status, 'unavailable');
    assert.equal(scorecard.isochroneContours, null);
    assert.equal(scorecard.walkScore15Min, null);
    assert.equal(scorecard.transitScore15Min, null);
    assert.equal(scorecard.provenance.evidenceTier, 'unavailable');
    assert.equal(scorecard.provenance.networkVersion, ACTIVE_EXTRACT_VERSION);
    assert.equal(scorecardToIsochronesGeoJSON(scorecard), null);

    const profile = FifteenMinuteCityService.profileFromScorecard(scorecard, RETREAT_ORIGIN, 'cct-1029');
    assert.equal(profile.status, 'unavailable');
    assert.deepEqual(profile.isochroneBands, []);
    assert.equal(profile.overallScore, 0);
  });

  test('POST /api/accessibility/scorecard resolves local amenity catalog when amenities omitted', async () => {
    const valhalla = await startMockValhallaServer({
      networkVersionHeader: ACTIVE_EXTRACT_VERSION
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-amenities-'));
    const catalogPath = path.join(tmpDir, 'amenity-catalog.json');

    try {
      const snapshot = await buildAmenityCatalogSnapshot({
        version: ACTIVE_EXTRACT_VERSION,
        osmElements: [
          {
            id: 9001,
            lon: 18.4738,
            lat: -34.0581,
            tags: { highway: 'bus_stop', name: 'Retreat MyCiTi Stop' }
          },
          {
            id: 9002,
            lon: 18.4742,
            lat: -34.0578,
            tags: { shop: 'supermarket', name: 'Retreat Fresh Grocer' }
          },
          {
            id: 9003,
            lon: 0,
            lat: 0,
            tags: { highway: 'bus_stop', name: 'Invalid Null Island Stop' }
          }
        ]
      });
      writeAmenityCatalogSnapshot(catalogPath, snapshot);

      const { service } = createConfiguredAccessibilityScorecardService({
        env: {
          VALHALLA_ROUTING_URL: valhalla.url,
          VALHALLA_NETWORK_VERSION: ACTIVE_EXTRACT_VERSION,
          ACCESSIBILITY_AMENITY_CATALOG_PATH: catalogPath
        }
      });

      const app = express();
      app.use(express.json());
      app.use(createAccessibilityRouter(service));
      const httpServer = http.createServer(app);
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address();
      assert.ok(addr && typeof addr === 'object');

      try {
        const res = await fetch(`http://127.0.0.1:${addr.port}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            origin: RETREAT_ORIGIN
          })
        });
        assert.equal(res.status, 200);
        const body = await res.json();
        assert.equal(body.status, 'available');
        assert.equal(body.provenance.networkVersion, ACTIVE_EXTRACT_VERSION);
        assert.ok(body.amenitiesWithin15MinWalk.schools >= 1, 'Should resolve CoCT schools from local catalog');
        assert.ok(body.amenitiesWithin15MinWalk.healthcare >= 1, 'Should resolve CoCT clinics from local catalog');
        assert.ok(body.amenitiesWithin15MinWalk.mycitiBusStops >= 2, 'Should resolve CoCT + OSM bus stops');
        assert.ok(body.amenitiesWithin15MinWalk.railStations >= 1, 'Should resolve CoCT rail station');
        assert.ok(body.amenitiesWithin15MinWalk.groceryRetail >= 1, 'Should resolve OSM supermarket');
        assert.ok(body.walkScore15Min > 0);
        assert.ok(body.transitScore15Min > 0);

        const overlayGeoJson = scorecardToIsochronesGeoJSON(body);
        assert.ok(overlayGeoJson);
        assert.equal(overlayGeoJson.features.length, 3);
        for (const f of overlayGeoJson.features) {
          assert.equal(f.properties?.geometryKind, 'routed-network');
          assert.equal(f.properties?.networkVersion, ACTIVE_EXTRACT_VERSION);
        }
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      await valhalla.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('FifteenMinuteCityService removes wavy radial distortion and minimum score floors', async () => {
    const geojson = FifteenMinuteCityService.getIsochronesGeoJSON(RETREAT_ORIGIN);
    assert.equal(geojson.features.length, 3);
    // Verify vertices of the 15-min circle have uniform distance (no Math.sin wavy distortion)
    const ring = (geojson.features[0].geometry as GeoJSON.Polygon).coordinates[0];
    const radii = ring.map(([lon, lat]) =>
      haversineMeters(RETREAT_ORIGIN[1], RETREAT_ORIGIN[0], lat, lon)
    );
    const minR = Math.min(...radii);
    const maxR = Math.max(...radii);
    assert.ok(
      maxR - minR < 20,
      `Expected undistorted radial ring (spread < 20m), got spread ${(maxR - minR).toFixed(1)}m`
    );

    // Remote coordinate far from Retreat fixtures must yield 0 scores (no +20 or 65 floors)
    const remoteProfile = await FifteenMinuteCityService.computeAccessibilityProfile(
      [18.85, -33.60],
      'remote-parcel'
    );
    assert.equal(remoteProfile.walkingScore, 0);
    assert.equal(remoteProfile.cyclingScore, 0);
    assert.equal(remoteProfile.transitScore, 0);
    assert.equal(remoteProfile.overallScore, 0);
  });

  test('ParcelPotentialService uses network-backed AccessibilityScorecardService', async () => {
    const valhalla = await startMockValhallaServer({
      networkVersionHeader: ACTIVE_EXTRACT_VERSION
    });
    try {
      const catalog = new LocalAmenityCatalog();
      const scorecardService = new AccessibilityScorecardService({
        networkProvider: new ValhallaNetworkProvider({
          baseUrl: valhalla.url,
          networkVersion: ACTIVE_EXTRACT_VERSION
        }),
        amenityCatalog: catalog,
        networkVersion: ACTIVE_EXTRACT_VERSION
      });

      const parcel = {
        id: 'cct-1029',
        erfNumber: '1029',
        suburb: 'Retreat',
        zoning: 'SR1',
        areaSqm: 500,
        center: { lng: RETREAT_ORIGIN[0], lat: RETREAT_ORIGIN[1] }
      } as any;

      const availableProfile = await ParcelPotentialService.evaluateParcelPotential(
        parcel,
        'tenant-1',
        { scorecardService }
      );
      assert.ok(availableProfile.scoreBreakdown.accessibilityScore > 0);
      assert.ok(availableProfile.fifteenMinuteAccessSummary.includes(ACTIVE_EXTRACT_VERSION));

      const unavailableProfile = await ParcelPotentialService.evaluateParcelPotential(
        parcel,
        'tenant-1',
        { scorecardService: new AccessibilityScorecardService({ networkVersion: ACTIVE_EXTRACT_VERSION }) }
      );
      assert.equal(unavailableProfile.scoreBreakdown.accessibilityScore, 0);
      assert.match(unavailableProfile.fifteenMinuteAccessSummary, /unavailable/i);
    } finally {
      await valhalla.close();
    }
  });

  test('default ACCESSIBILITY_ROUTING_TIMEOUT_MS exceeds 250ms so cold 15-minute isochrones succeed', async () => {
    assert.ok(
      DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS >= 2000,
      `Expected default timeout >= 2000ms, got ${DEFAULT_ACCESSIBILITY_ROUTING_TIMEOUT_MS}ms`
    );
    const valhalla = await startMockValhallaServer({
      delayMs: 320,
      networkVersionHeader: ACTIVE_EXTRACT_VERSION
    });
    try {
      const { service, routingProvider } = createConfiguredAccessibilityScorecardService({
        env: {
          VALHALLA_ROUTING_URL: valhalla.url,
          VALHALLA_NETWORK_VERSION: ACTIVE_EXTRACT_VERSION
        }
      });
      assert.ok(routingProvider, 'routingProvider should be retained when VALHALLA_ROUTING_URL is set');
      const scorecard = await service.computeScorecard('SG26-RETREAT-COLD', RETREAT_ORIGIN);
      assert.equal(scorecard.status, 'available');
      assert.equal(scorecard.provenance.networkVersion, ACTIVE_EXTRACT_VERSION);
    } finally {
      await valhalla.close();
    }
  });

  test('smoke-test evaluateRoutingHealthPayload gates deployment on sidecar readiness', () => {
    const healthy = evaluateRoutingHealthPayload({
      status: 'ok',
      routing: {
        configured: true,
        healthy: true,
        networkVersion: ACTIVE_EXTRACT_VERSION,
        engineVersion: '3.5.1',
        latencyMs: 12
      }
    });
    assert.equal(healthy.ok, true);
    assert.equal(healthy.configured, true);
    assert.equal(healthy.healthy, true);
    assert.equal(healthy.networkVersion, ACTIVE_EXTRACT_VERSION);

    const unhealthy = evaluateRoutingHealthPayload({
      status: 'ok',
      routing: {
        configured: true,
        healthy: false,
        networkVersion: ACTIVE_EXTRACT_VERSION,
        engineVersion: null,
        latencyMs: 500,
        reason: 'Routing container unreachable.'
      }
    });
    assert.equal(unhealthy.ok, false);
    assert.equal(unhealthy.configured, true);
    assert.equal(unhealthy.healthy, false);

    const unconfigured = evaluateRoutingHealthPayload({
      status: 'ok',
      routing: {
        configured: false,
        healthy: false,
        networkVersion: null,
        engineVersion: null,
        latencyMs: null
      }
    });
    assert.equal(unconfigured.ok, false);
    assert.equal(unconfigured.configured, false);
    assert.equal(unconfigured.healthy, false);
  });

  test('POST /api/accessibility/public-summary returns redacted aggregate summary without auth while /scorecard stays 401', async () => {
    const valhalla = await startMockValhallaServer({
      networkVersionHeader: ACTIVE_EXTRACT_VERSION
    });
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'capewise-public-summary-'));
    const catalogPath = path.join(tmpDir, 'amenity-catalog.json');

    try {
      const snapshot = await buildAmenityCatalogSnapshot({
        version: ACTIVE_EXTRACT_VERSION,
        osmElements: [
          {
            id: 9101,
            lon: 18.4738,
            lat: -34.0581,
            tags: { highway: 'bus_stop', name: 'Retreat MyCiTi Stop' }
          },
          {
            id: 9102,
            lon: 18.4742,
            lat: -34.0578,
            tags: { shop: 'supermarket', name: 'Retreat Grocer' }
          }
        ]
      });
      writeAmenityCatalogSnapshot(catalogPath, snapshot);

      const { service } = createConfiguredAccessibilityScorecardService({
        env: {
          VALHALLA_ROUTING_URL: valhalla.url,
          VALHALLA_NETWORK_VERSION: ACTIVE_EXTRACT_VERSION,
          ACCESSIBILITY_AMENITY_CATALOG_PATH: catalogPath
        }
      });

      const mockRequireAuth = (_req: express.Request, res: express.Response) => {
        res.status(401).json({ error: 'Authentication required' });
      };

      const app = express();
      app.use(express.json());
      app.use(createAccessibilityRouter(service, mockRequireAuth));
      const httpServer = http.createServer(app);
      await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
      const addr = httpServer.address();
      assert.ok(addr && typeof addr === 'object');
      const baseUrl = `http://127.0.0.1:${addr.port}`;

      try {
        // 1. Authenticated scorecard route still rejects anonymous guests with 401
        const unauthScorecardRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            origin: RETREAT_ORIGIN
          })
        });
        assert.equal(unauthScorecardRes.status, 401);

        // 2. Public summary succeeds without auth and strips contours & raw facility rows
        const publicRes = await fetch(`${baseUrl}/api/accessibility/public-summary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            origin: RETREAT_ORIGIN
          })
        });
        assert.equal(publicRes.status, 200);
        const summary = (await publicRes.json()) as Record<string, unknown>;
        assert.equal(summary.parcelSg26, 'C01600000000102900000');
        assert.equal(summary.status, 'available');
        assert.equal('isochroneContours' in summary, false, 'Public summary must never expose isochroneContours');
        assert.equal('amenities' in summary, false, 'Public summary must never expose raw facility rows');
        assert.deepEqual(summary.provenance, { networkVersion: ACTIVE_EXTRACT_VERSION });
        assert.equal(typeof summary.walkScore15Min, 'number');
        assert.equal(typeof summary.transitScore15Min, 'number');

        const counts = summary.amenitiesWithin15MinWalk as Record<string, number>;
        assert.deepEqual(
          Object.keys(counts).sort(),
          ['groceryRetail', 'healthcare', 'mycitiBusStops', 'publicParks', 'railStations', 'schools']
        );
        assert.ok(counts.schools >= 1);
        assert.ok(counts.healthcare >= 1);
        assert.ok(counts.groceryRetail >= 1);
        assert.ok(counts.mycitiBusStops >= 2);
        assert.ok(counts.railStations >= 1);

        // 3. Invalid or [0, 0] origin returns HTTP 400 with structured validation error
        const nullIslandRes = await fetch(`${baseUrl}/api/accessibility/public-summary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            parcelSg26: 'C01600000000102900000',
            origin: [0, 0]
          })
        });
        assert.equal(nullIslandRes.status, 400);
        const nullIslandBody = (await nullIslandRes.json()) as { code?: string; message?: string };
        assert.equal(nullIslandBody.code, 'invalid-accessibility-request');
        assert.ok(typeof nullIslandBody.message === 'string' && nullIslandBody.message.length > 0);

        const outOfRangeRes = await fetch(`${baseUrl}/api/accessibility/public-summary`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            origin: [181, -34]
          })
        });
        assert.equal(outOfRangeRes.status, 400);
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    } finally {
      await valhalla.close();
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test('POST /api/accessibility/public-summary fails closed with HTTP 200 status unavailable when Valhalla is unreachable', async () => {
    const unavailableService = new AccessibilityScorecardService({
      networkVersion: ACTIVE_EXTRACT_VERSION
    });
    const app = express();
    app.use(express.json());
    app.use(createAccessibilityRouter(unavailableService));
    const httpServer = http.createServer(app);
    await new Promise<void>((resolve) => httpServer.listen(0, '127.0.0.1', () => resolve()));
    const addr = httpServer.address();
    assert.ok(addr && typeof addr === 'object');

    try {
      const res = await fetch(`http://127.0.0.1:${addr.port}/api/accessibility/public-summary`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          parcelSg26: 'C01600000000102900000',
          origin: RETREAT_ORIGIN
        })
      });
      assert.equal(res.status, 200);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.status, 'unavailable');
      assert.equal(body.walkScore15Min, null);
      assert.equal(body.transitScore15Min, null);
      assert.equal('isochroneContours' in body, false);
      assert.deepEqual(body.amenitiesWithin15MinWalk, {
        schools: 0,
        healthcare: 0,
        groceryRetail: 0,
        publicParks: 0,
        mycitiBusStops: 0,
        railStations: 0
      });
      assert.deepEqual(body.provenance, { networkVersion: ACTIVE_EXTRACT_VERSION });
      assert.ok(typeof body.unavailableReason === 'string' && body.unavailableReason.length > 0);
    } finally {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
    }
  });
});
