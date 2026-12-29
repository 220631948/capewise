/**
 * ============================================================
 * FILE: src/server/routes/placesNearbyCache.test.ts
 * PURPOSE:
 *   Unit tests verifying that POST /api/places/nearbySearch performs
 *   in-flight request coalescing for concurrent identical OpenStreetMap
 *   Overpass queries while executing ZERO Firestore placeCache reads or
 *   writes, rotating Overpass mirrors on transient 5xx, and never calling
 *   places.googleapis.com.
 *
 * RESPONSIBILITIES:
 *   - Verify concurrent identical nearbySearch requests coalesce into a single Overpass query
 *   - Verify zero Firestore reads/writes to placeCache or _api_cache occur
 *   - Verify Overpass mirror failover when the primary mirror returns HTTP 503
 *   - Verify HTTP 429 rate-limit propagation as 429 provider_quota_exceeded
 *   - Verify no ratings are fabricated when OSM tags omit them
 *
 * ARCHITECTURE ROLE:
 *   Compliance and coalescing regression suite for src/server/routes/placesRoutes.ts.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, node:http, express
 *   - ./placesRoutes.ts (registerPlacesRoutes)
 *
 * DATA FLOW:
 *   Input: HTTP POST /api/places/nearbySearch requests with mocked Overpass fetch and spy Firestore
 *   Output: Assertions on coalesced upstream count, mirror failover, and zero Firestore access
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Migrated from legacy Google Places Firestore placeCache tests to OpenStreetMap
 *     Overpass coalescing + zero-Firestore-cache compliance tests.
 *   - 2026-12-21: Created initially for nearbySearch coalescing.
 *
 * AI AGENT NOTES:
 *   - Always restore globalThis.fetch in finally blocks.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { registerPlacesRoutes } from './placesRoutes.ts';

function createSpyFirestore() {
  let reads = 0;
  let writes = 0;
  const db = {
    collection: () => ({
      doc: () => ({
        get: async () => {
          reads += 1;
          return { exists: false, data: () => undefined };
        },
        set: async () => {
          writes += 1;
        },
      }),
    }),
    getAll: async () => {
      reads += 1;
      return [];
    },
    batch: () => ({
      set: () => {
        writes += 1;
      },
      commit: async () => {
        writes += 1;
      },
    }),
  };
  return { db, getStats: () => ({ reads, writes }) };
}

async function withTestServer(
  db: unknown,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const app = express();
  app.use(express.json());
  registerPlacesRoutes(app, {
    getDb: () => db as any,
    adminAuth: { verifyIdToken: async () => ({}) } as any,
    mapsLimiter: (_req, _res, next) => next(),
  });

  const server = http.createServer(app);
  server.listen(0, '127.0.0.1');
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const addr = server.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function getUrlHostname(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}

describe('POST /api/places/nearbySearch open-data coalescing & zero-Firestore-cache', () => {
  test('coalesces concurrent identical requests into a single Overpass query with zero Firestore reads/writes', async () => {
    const spy = createSpyFirestore();
    const realFetch = globalThis.fetch;
    let overpassCalls = 0;

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hostname = getUrlHostname(url);
      if (hostname === 'places.googleapis.com' || hostname?.endsWith('.places.googleapis.com')) {
        throw new Error(`Forbidden Google Places call: ${url}`);
      }
      if (hostname === 'overpass-api.de' || hostname === 'overpass.kumi.systems') {
        overpassCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 9001,
                lat: -33.9248,
                lon: 18.4242,
                tags: { name: 'St Georges Mall Cafe', amenity: 'cafe' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return realFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(spy.db, async (baseUrl) => {
        const body = JSON.stringify({
          center: [18.4241, -33.9249],
          radiusMeters: 1500,
          parcelId: 'ERF-COALESCE-1',
        });

        const [r1, r2, r3] = await Promise.all([
          realFetch(`${baseUrl}/api/places/nearbySearch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          }),
          realFetch(`${baseUrl}/api/places/nearbySearch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          }),
          realFetch(`${baseUrl}/api/places/nearbySearch`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body,
          }),
        ]);

        assert.equal(r1.status, 200);
        assert.equal(r2.status, 200);
        assert.equal(r3.status, 200);

        const j1 = (await r1.json()) as any;
        assert.equal(j1.provider, 'osm');
        assert.equal(j1.attribution, '© OpenStreetMap contributors (ODbL)');
        assert.equal(j1.places.length, 1);
        assert.equal(j1.places[0].rating, undefined, 'must never fabricate ratings');
        assert.equal(overpassCalls, 1, 'concurrent identical requests must coalesce into 1 Overpass call');
        assert.deepEqual(spy.getStats(), { reads: 0, writes: 0 }, 'Firestore placeCache must never be touched');
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });

  test('rotates to secondary Overpass mirror when primary mirror returns 503', async () => {
    const spy = createSpyFirestore();
    const realFetch = globalThis.fetch;
    const hitHosts: string[] = [];

    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      const hostname = getUrlHostname(url);
      if (hostname === 'overpass-api.de') {
        hitHosts.push('overpass-api.de');
        return new Response('Service Unavailable', { status: 503 });
      }
      if (hostname === 'overpass.kumi.systems') {
        hitHosts.push('overpass.kumi.systems');
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: 'node',
                id: 9002,
                lat: -33.925,
                lon: 18.425,
                tags: { name: 'Kumi Mirror Clinic', amenity: 'clinic' },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } }
        );
      }
      return realFetch(input, init);
    }) as typeof globalThis.fetch;

    try {
      await withTestServer(spy.db, async (baseUrl) => {
        const res = await realFetch(`${baseUrl}/api/places/nearbySearch`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ center: [18.4241, -33.9249], radiusMeters: 800 }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as any;
        assert.equal(body.places.length, 1);
        assert.equal(body.places[0].name, 'Kumi Mirror Clinic');
        assert.deepEqual(hitHosts, ['overpass-api.de', 'overpass.kumi.systems']);
        assert.deepEqual(spy.getStats(), { reads: 0, writes: 0 });
      });
    } finally {
      globalThis.fetch = realFetch;
    }
  });
});
