/**
 * ============================================================
 * FILE: src/services/urban/__tests__/routedIsochroneAdapter.test.ts
 * PURPOSE:
 *   Unit and HTTP integration tests for RoutedIsochroneProviderAdapter,
 *   POST /api/spatial/isochrone, POST /api/spatial/route-metrics, and
 *   POST /api/accessibility/scorecard.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import { RoutedIsochroneProviderAdapter } from '../RoutedIsochroneProviderAdapter';
import { AccessibilityScorecardService } from '../AccessibilityScorecardService';
import { createIsochroneRouter } from '../../../server/routes/isochroneRoutes';
import { createAccessibilityRouter } from '../../../server/routes/accessibilityRoutes';
import type { AccessibilityAmenity } from '../../../types/accessibilityScorecard';

const SEA_POINT: [number, number] = [18.3885, -33.9182];

function makeContourCollection(
  origin: [number, number],
  propKey: 'contour' | 'value' | 'minutes'
): GeoJSON.FeatureCollection {
  const bands = [
    { min: 5, radius: 0.002 },
    { min: 10, radius: 0.004 },
    { min: 15, radius: 0.006 },
  ];
  return {
    type: 'FeatureCollection',
    features: bands.map((b) => ({
      type: 'Feature',
      properties: {
        [propKey]: propKey === 'value' ? b.min * 60 : b.min,
      },
      geometry: {
        type: 'Polygon',
        coordinates: [[
          [origin[0] - b.radius, origin[1] - b.radius],
          [origin[0] + b.radius, origin[1] - b.radius],
          [origin[0] + b.radius, origin[1] + b.radius],
          [origin[0] - b.radius, origin[1] + b.radius],
          [origin[0] - b.radius, origin[1] - b.radius],
        ]],
      },
    })),
  };
}

async function startTestServer(app: express.Express): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    baseUrl: `http://127.0.0.1:${address.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve()))),
  };
}

describe('RoutedIsochroneProviderAdapter & Spatial Isochrone Routes', () => {
  test('returns explicit unavailable status when no routing provider is configured', async () => {
    const adapter = new RoutedIsochroneProviderAdapter({});
    const result = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 500,
    });
    assert.equal(result.status, 'unavailable');
    assert.match(result.reason, /No routing backend is configured/);
  });

  test('rejects [0, 0] Null-Island and out-of-range coordinates', async () => {
    const adapter = new RoutedIsochroneProviderAdapter({
      provider: 'valhalla',
      valhallaBaseUrl: 'http://valhalla.local',
      fetchImpl: async () => new Response('{}', { status: 200 }),
    });
    await assert.rejects(
      () =>
        adapter.getContours({
          origin: [0, 0],
          minutes: [5, 10, 15],
          mode: 'walking',
          timeoutMs: 500,
        }),
      /Null-Island/
    );
    await assert.rejects(
      () =>
        adapter.getContours({
          origin: [200, -33.9],
          minutes: [5, 10, 15],
          mode: 'driving',
          timeoutMs: 500,
        }),
      /EPSG:4326/
    );
  });

  test('parses Valhalla contours for walk/drive/transit and caches by rounded origin, mode, and minutes', async () => {
    let calls = 0;
    const adapter = new RoutedIsochroneProviderAdapter({
      provider: 'valhalla',
      valhallaBaseUrl: 'http://valhalla.local',
      fetchImpl: async () => {
        calls += 1;
        return new Response(JSON.stringify(makeContourCollection(SEA_POINT, 'contour')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const first = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'transit',
      timeoutMs: 1000,
    });
    assert.equal(first.status, 'available');
    assert.equal(first.contours.minutes15.geometry.type, 'Polygon');
    assert.equal(first.contours.networkVersion, 'valhalla-osm-live');
    assert.equal(calls, 1);

    // Same rounded origin + mode + minutes hits cache
    const second = await adapter.getContours({
      origin: [18.38851, -33.91821],
      minutes: [15, 5, 10],
      mode: 'transit',
      timeoutMs: 1000,
    });
    assert.equal(second.status, 'available');
    assert.equal(calls, 1);

    // Different mode misses cache
    const drive = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'driving',
      timeoutMs: 1000,
    });
    assert.equal(drive.status, 'available');
    assert.equal(calls, 2);
  });

  test('parses OpenRouteService contours (seconds values) and returns unavailable for ORS transit mode', async () => {
    const adapter = new RoutedIsochroneProviderAdapter({
      provider: 'openrouteservice',
      orsBaseUrl: 'https://api.openrouteservice.org',
      orsApiKey: 'test-ors-placeholder',
      fetchImpl: async () =>
        new Response(JSON.stringify(makeContourCollection(SEA_POINT, 'value')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });

    const walk = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 1000,
    });
    assert.equal(walk.status, 'available');
    assert.equal(walk.contours.minutes5.properties?.minutes, 5);

    const transit = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'transit',
      timeoutMs: 1000,
    });
    assert.equal(transit.status, 'unavailable');
    assert.match(transit.reason, /transit/i);
  });

  test('enforces timeout budget and returns explicit timeout status', async () => {
    const adapter = new RoutedIsochroneProviderAdapter({
      provider: 'osrm',
      osrmBaseUrl: 'http://osrm.local',
      fetchImpl: async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('late')), 500);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            const err = new Error('aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    });

    const result = await adapter.getContours({
      origin: SEA_POINT,
      minutes: [5, 10, 15],
      mode: 'walking',
      timeoutMs: 60,
    });
    assert.equal(result.status, 'timeout');
    assert.match(result.reason, /timeout/i);
  });

  test('POST /api/spatial/isochrone and POST /api/accessibility/scorecard enforce auth, validate [0,0], and return routed contours + live counts', async () => {
    const adapter = new RoutedIsochroneProviderAdapter({
      provider: 'valhalla',
      valhallaBaseUrl: 'http://valhalla.local',
      fetchImpl: async (url) => {
        if (String(url).includes('/route')) {
          return new Response(
            JSON.stringify({ trip: { summary: { length: 0.62, time: 480 } } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        return new Response(JSON.stringify(makeContourCollection(SEA_POINT, 'contour')), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    const mockAuth = (
      req: express.Request,
      res: express.Response,
      next: express.NextFunction
    ) => {
      if (req.headers.authorization !== 'Bearer valid-test-user') {
        res.status(401).json({ error: 'Unauthorized' });
        return;
      }
      next();
    };

    const seaPointAmenities: AccessibilityAmenity[] = [
      {
        id: 'sp-school-1',
        category: 'schools',
        geometry: {
          type: 'Feature',
          properties: { name: 'Sea Point Primary' },
          geometry: { type: 'Point', coordinates: [18.389, -33.917] },
        },
      },
      {
        id: 'sp-bus-1',
        category: 'mycitiBusStops',
        geometry: {
          type: 'Feature',
          properties: { name: 'Main Road MyCiTi Stop' },
          geometry: { type: 'Point', coordinates: [18.388, -33.918] },
        },
      },
    ];

    const app = express();
    app.use(express.json());
    app.use(createIsochroneRouter(adapter, mockAuth));
    app.use(
      createAccessibilityRouter(
        new AccessibilityScorecardService({ networkProvider: adapter, timeoutMs: 2000 }),
        mockAuth,
        async () => seaPointAmenities
      )
    );

    const { baseUrl, close } = await startTestServer(app);
    try {
      // Unauthenticated request rejected with 401
      const unauth = await fetch(`${baseUrl}/api/spatial/isochrone`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ origin: SEA_POINT, mode: 'walking' }),
      });
      assert.equal(unauth.status, 401);

      // [0, 0] rejected with 400
      const nullIsland = await fetch(`${baseUrl}/api/spatial/isochrone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-test-user',
        },
        body: JSON.stringify({ origin: [0, 0], mode: 'walking' }),
      });
      assert.equal(nullIsland.status, 400);

      // Valid routed isochrone request returns 200 + Polygon contours
      const isoRes = await fetch(`${baseUrl}/api/spatial/isochrone`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-test-user',
        },
        body: JSON.stringify({ origin: SEA_POINT, mode: 'driving', minutes: [5, 10, 15] }),
      });
      assert.equal(isoRes.status, 200);
      const isoData = (await isoRes.json()) as { status: string; contours: { minutes15: { geometry: { type: string } } } };
      assert.equal(isoData.status, 'available');
      assert.equal(isoData.contours.minutes15.geometry.type, 'Polygon');

      // Accessibility scorecard hydrates with live Sea Point amenities
      const scRes = await fetch(`${baseUrl}/api/accessibility/scorecard`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-test-user',
        },
        body: JSON.stringify({ parcelSg26: 'C01600070000012300000', origin: SEA_POINT, mode: 'walking' }),
      });
      assert.equal(scRes.status, 200);
      const scData = (await scRes.json()) as {
        status: string;
        walkScore15Min: number;
        transitScore15Min: number;
        amenitiesWithin15MinWalk: { schools: number; mycitiBusStops: number };
      };
      assert.equal(scData.status, 'available');
      assert.equal(scData.amenitiesWithin15MinWalk.schools, 1);
      assert.equal(scData.amenitiesWithin15MinWalk.mycitiBusStops, 1);
      assert.equal(scData.walkScore15Min, 20);
      assert.equal(scData.transitScore15Min, 20);

      // Route metrics endpoint returns routed distance and duration
      const rmRes = await fetch(`${baseUrl}/api/spatial/route-metrics`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer valid-test-user',
        },
        body: JSON.stringify({
          origin: SEA_POINT,
          destinations: [{ id: 'place-1', coordinates: [18.391, -33.916] }],
          mode: 'walking',
        }),
      });
      assert.equal(rmRes.status, 200);
      const rmData = (await rmRes.json()) as {
        status: string;
        metrics: Record<string, { routeDistanceMeters: number; routeDurationMinutes: number }>;
      };
      assert.equal(rmData.status, 'available');
      assert.equal(rmData.metrics['place-1'].routeDistanceMeters, 620);
      assert.equal(rmData.metrics['place-1'].routeDurationMinutes, 8);
    } finally {
      await close();
    }
  });
});
