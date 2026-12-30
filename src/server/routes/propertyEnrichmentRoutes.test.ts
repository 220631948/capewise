/**
 * ============================================================
 * FILE: src/server/routes/propertyEnrichmentRoutes.test.ts
 * PURPOSE:
 *   Behavioral security regression tests for `POST /api/property/context/enrich`
 *   and shared enrichment tenant-access/validation helpers.
 *
 * RESPONSIBILITIES:
 *   - Verify cross-tenant reads of fresh documents return HTTP 403 and leave
 *     Firestore untouched.
 *   - Verify cross-tenant requests targeting expired documents return HTTP 403
 *     and do NOT overwrite Firestore.
 *   - Verify legacy untagged documents (missing `tenantId`) fail closed with
 *     HTTP 403 for non-super-admin callers.
 *   - Verify callers missing `tenantId` receive HTTP 403 `NO_TENANT_CONTEXT`
 *     unless `isSuperAdmin` is true.
 *   - Verify invalid `propertyId` values (empty, `/`, `\`, `..`, non-string)
 *     return HTTP 400.
 *   - Verify authorized writes stamp/preserve `tenantId` and omitted
 *     `propertyId` coordinate caches are isolated per tenant.
 *   - Verify `super_admin` access preserves the existing document's `tenantId`.
 *
 * ARCHITECTURE ROLE:
 *   Behavioral test suite complementing static contract assertions in
 *   `scripts/test-p0-security-fixes.ts` and `scripts/route-auth-parity.test.ts`.
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - express, node:http
 *   - ./propertyEnrichmentRoutes.ts
 *
 * DATA FLOW:
 *   Input: HTTP requests with injected `req.auth` identity against an in-memory
 *   fake Firestore `propertyEnrichment` collection.
 *   Output: Assertions on HTTP status codes, JSON payloads, and Firestore state.
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Added coordinate bounds / Null-Island rejection tests, live
 *     places + accessibility integration tests with provenance metadata,
 *     provider outage no-cache tests, and legacy staleness tests.
 *   - 2026-12-21: Created for tenant isolation fix on property enrichment.
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import http from 'node:http';
import {
  ENRICHMENT_SCHEMA_VERSION,
  createEnrichPropertyContextHandler,
  evaluateEnrichmentTenantAccess,
  formatEnrichmentReadResponse,
  hasVerifiedEnrichmentProvenance,
  validatePropertyEnrichmentId,
  type PropertyEnrichmentRouteDependencies,
} from './propertyEnrichmentRoutes.ts';
import { AccessibilityScorecardService } from '../../services/urban/AccessibilityScorecardService.ts';
import type { AccessibilityNetworkProvider } from '../../types/accessibilityScorecard.ts';
import type { NearbyPlacesEnrichmentResult } from './placesRoutes.ts';

interface FakeIdentity {
  uid?: string | null;
  role?: string | null;
  email?: string | null;
  tenantId?: string | null;
  isSuperAdmin?: boolean;
}

function createFakeFirestore(initialDocs: Record<string, Record<string, unknown>> = {}) {
  const store = new Map<string, Record<string, unknown>>();
  const placeCacheStore = new Map<string, Record<string, unknown>>();
  for (const [id, doc] of Object.entries(initialDocs)) {
    store.set(id, { ...doc });
  }
  const setCalls: Array<{ id: string; data: Record<string, unknown> }> = [];

  const db = {
    collection(name: string) {
      if (name === 'placeCache') {
        return {
          doc(id: string) {
            return {
              async get() {
                const found = placeCacheStore.get(id);
                return {
                  exists: found !== undefined,
                  data: () => (found ? { ...found } : undefined),
                };
              },
              async set(data: Record<string, unknown>) {
                placeCacheStore.set(id, { ...data });
              },
            };
          },
        };
      }
      assert.equal(name, 'propertyEnrichment', 'unexpected Firestore collection');
      return {
        doc(id: string) {
          return {
            async get() {
              const found = store.get(id);
              return {
                exists: found !== undefined,
                data: () => (found ? { ...found } : undefined),
              };
            },
            async set(data: Record<string, unknown>) {
              setCalls.push({ id, data: { ...data } });
              store.set(id, { ...data });
            },
          };
        },
      };
    },
  };

  return { db, store, setCalls };
}

function makeContourPolygon(lng: number, lat: number, delta: number): GeoJSON.Feature<GeoJSON.Polygon> {
  return {
    type: 'Feature',
    properties: {},
    geometry: {
      type: 'Polygon',
      coordinates: [[
        [lng - delta, lat - delta],
        [lng + delta, lat - delta],
        [lng + delta, lat + delta],
        [lng - delta, lat + delta],
        [lng - delta, lat - delta],
      ]],
    },
  };
}

function createDeterministicLiveProviders(): Pick<
  PropertyEnrichmentRouteDependencies,
  'lookupNearbyPlaces' | 'accessibilityService'
> {
  const networkProvider: AccessibilityNetworkProvider = {
    async getContours(request) {
      const [lng, lat] = request.origin;
      return {
        status: 'available',
        contours: {
          minutes5: makeContourPolygon(lng, lat, 0.005),
          minutes10: makeContourPolygon(lng, lat, 0.01),
          minutes15: makeContourPolygon(lng, lat, 0.02),
          networkVersion: 'OSM_COCT_2026_Q4',
        },
      };
    },
  };
  const accessibilityService = new AccessibilityScorecardService({ networkProvider });
  const lookupNearbyPlaces = async ({ lat, lng }: { lat: number; lng: number }): Promise<NearbyPlacesEnrichmentResult> => {
    const fetchedAt = new Date().toISOString();
    return {
      status: 'available',
      nearbyPoiCount: 3,
      provider: 'google-places',
      cached: false,
      fetchedAt,
      places: [
        {
          id: 'poi-school-1',
          name: 'Cape Town Primary',
          category: 'education',
          primaryType: 'school',
          types: ['school'],
          location: [lng + 0.002, lat + 0.002],
          straightLineDistanceMeters: 250,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          source: 'google-places',
          tier: 'provider',
          fetchedAt,
        },
        {
          id: 'poi-clinic-1',
          name: 'City Clinic',
          category: 'healthcare',
          primaryType: 'hospital',
          types: ['hospital'],
          location: [lng - 0.003, lat + 0.001],
          straightLineDistanceMeters: 320,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          source: 'google-places',
          tier: 'provider',
          fetchedAt,
        },
        {
          id: 'poi-bus-1',
          name: 'Civic Centre MyCiTi',
          category: 'public_transport',
          primaryType: 'bus_station',
          types: ['bus_station'],
          location: [lng + 0.001, lat - 0.002],
          straightLineDistanceMeters: 210,
          routeDistanceMeters: null,
          routeDurationMinutes: null,
          source: 'google-places',
          tier: 'provider',
          fetchedAt,
        },
      ],
    };
  };
  return { lookupNearbyPlaces, accessibilityService };
}

async function withServer(
  db: any,
  identity: FakeIdentity,
  fn: (baseUrl: string) => Promise<void>,
  extraDeps: Partial<Omit<PropertyEnrichmentRouteDependencies, 'getDb'>> = createDeterministicLiveProviders(),
) {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = {
      decodedToken: { uid: identity.uid ?? 'user-1' },
      identity: {
        uid: identity.uid ?? 'user-1',
        role: identity.role ?? 'standard_user',
        email: identity.email ?? 'user@example.com',
        tenantId: identity.tenantId ?? null,
        isSuperAdmin: Boolean(identity.isSuperAdmin),
      },
    };
    next();
  });
  app.post(
    '/api/property/context/enrich',
    createEnrichPropertyContextHandler({ getDb: () => db, ...extraDeps }),
  );
  app.get('/api/property/enrichment/:propertyId', async (req, res) => {
    const authIdentity = (req as any).auth.identity;
    const callerTenant = authIdentity.tenantId;
    const isSuper = Boolean(authIdentity.isSuperAdmin);
    if (!callerTenant && !isSuper) {
      return res.status(403).json({ error: 'Forbidden: No tenant context for caller', code: 'NO_TENANT_CONTEXT' });
    }
    const validation = validatePropertyEnrichmentId(String(req.params.propertyId));
    if (!validation.ok || !validation.value) {
      return res.status(400).json({ error: validation.error, code: 'INVALID_PROPERTY_ID' });
    }
    const snap = await db.collection('propertyEnrichment').doc(validation.value).get();
    if (!snap.exists) {
      return res.status(404).json({ error: 'Not enriched yet' });
    }
    const docData = snap.data() as Record<string, unknown>;
    const access = evaluateEnrichmentTenantAccess(docData, {
      tenantId: callerTenant ?? null,
      isSuperAdmin: isSuper,
    });
    if (!access.allowed) {
      return res.status(access.status ?? 403).json({ error: access.error, code: access.code });
    }
    return res.json(formatEnrichmentReadResponse(docData));
  });

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const port = (srv.address() as { port: number }).port;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
}

test('POST /api/property/context/enrich: tenant-a receives 403 on fresh tenant-b doc and Firestore is unchanged', async () => {
  const originalDoc = {
    propertyId: 'verify-prop-1',
    tenantId: 'tenant-b',
    timestamp: Date.now(),
    nearbyPoiCount: 4,
    accessibilityScore: 92,
  };
  const { db, store, setCalls } = createFakeFirestore({ 'verify-prop-1': originalDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'verify-prop-1' }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'TENANT_MISMATCH');
  });

  assert.equal(setCalls.length, 0, 'must not write to Firestore on cross-tenant read');
  assert.deepEqual(store.get('verify-prop-1'), originalDoc);
});

test('POST /api/property/context/enrich: tenant-a receives 403 on expired tenant-b doc and does not overwrite it', async () => {
  const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
  const expiredDoc = {
    propertyId: 'verify-prop-expired',
    tenantId: 'tenant-b',
    timestamp: eightDaysAgo,
    nearbyPoiCount: 2,
    accessibilityScore: 70,
  };
  const { db, store, setCalls } = createFakeFirestore({ 'verify-prop-expired': expiredDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'verify-prop-expired', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'TENANT_MISMATCH');
  });

  assert.equal(setCalls.length, 0, 'must not overwrite expired cross-tenant doc');
  assert.deepEqual(store.get('verify-prop-expired'), expiredDoc);
});

test('POST /api/property/context/enrich: fails closed (403) on legacy untagged doc for non-super-admin', async () => {
  const untaggedDoc = {
    propertyId: 'legacy-prop-1',
    timestamp: Date.now(),
    nearbyPoiCount: 1,
    accessibilityScore: 80,
  };
  const { db, setCalls } = createFakeFirestore({ 'legacy-prop-1': untaggedDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'legacy-prop-1' }),
    });
    assert.equal(res.status, 403);
  });

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: rejects caller without tenantId with 403 NO_TENANT_CONTEXT', async () => {
  const { db, setCalls } = createFakeFirestore();

  await withServer(db, { uid: 'user-no-tenant', tenantId: null, isSuperAdmin: false }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-1', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 403);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.code, 'NO_TENANT_CONTEXT');
  });

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: returns 400 on invalid propertyId values', async () => {
  const { db, setCalls } = createFakeFirestore();
  const invalidIds: unknown[] = ['', '   ', 'a/b', '../escape', 'prop..1', 'a\\b', '.', 12345, { id: 'x' }];

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    for (const badId of invalidIds) {
      const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ propertyId: badId, lat: -33.92, lng: 18.42 }),
      });
      assert.equal(res.status, 400, `expected 400 for propertyId=${JSON.stringify(badId)}`);
      const body = (await res.json()) as Record<string, unknown>;
      assert.equal(body.code, 'INVALID_PROPERTY_ID');
    }
  });

  assert.equal(setCalls.length, 0);
});

test('POST /api/property/context/enrich: persists tenantId on authorized writes and returns cached same-tenant doc', async () => {
  const { db, store, setCalls } = createFakeFirestore();

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res1 = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-a-1', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res1.status, 200);
    const body1 = (await res1.json()) as Record<string, unknown>;
    assert.equal(body1.tenantId, 'tenant-a');
    assert.equal(body1.propertyId, 'prop-a-1');
    assert.equal(setCalls.length, 1);
    assert.equal(store.get('prop-a-1')?.tenantId, 'tenant-a');

    // Second call hits cache without rewriting
    const res2 = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-a-1', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res2.status, 200);
    const body2 = (await res2.json()) as Record<string, unknown>;
    assert.equal(body2.tenantId, 'tenant-a');
    assert.equal(setCalls.length, 1, 'fresh cache hit must not rewrite Firestore');
  });
});

test('POST /api/property/context/enrich: coordinate fallback keys are scoped per tenant', async () => {
  const { db, store } = createFakeFirestore();

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant-a');
  });

  await withServer(db, { uid: 'user-b', tenantId: 'tenant-b' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant-b');
  });

  assert.equal(store.get('tenant-a_-33.92_18.42')?.tenantId, 'tenant-a');
  assert.equal(store.get('tenant-b_-33.92_18.42')?.tenantId, 'tenant-b');
  assert.equal(store.has('-33.92_18.42'), false, 'unscoped coordinate key must not be written');
});

test('POST /api/property/context/enrich: super_admin without tenantId can refresh tenant-b doc and preserves tenantId', async () => {
  const eightDaysAgo = Date.now() - 8 * 24 * 60 * 60 * 1000;
  const { db, store } = createFakeFirestore({
    'prop-b-expired': {
      propertyId: 'prop-b-expired',
      tenantId: 'tenant-b',
      timestamp: eightDaysAgo,
    },
  });

  await withServer(db, { uid: 'super-1', tenantId: null, isSuperAdmin: true, role: 'super_admin' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'prop-b-expired', lat: -33.92, lng: 18.42 }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.tenantId, 'tenant-b', 'super_admin refresh must preserve existing tenantId');
  });

  assert.equal(store.get('prop-b-expired')?.tenantId, 'tenant-b');
});

test('evaluateEnrichmentTenantAccess: enforces fail-closed tenant isolation for GET and POST', () => {
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: 'tenant-a' }, { tenantId: 'tenant-a', isSuperAdmin: false }).allowed,
    true,
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: 'tenant-b' }, { tenantId: 'tenant-a', isSuperAdmin: false }).allowed,
    false,
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({}, { tenantId: 'tenant-a', isSuperAdmin: false }).allowed,
    false,
    'missing tenantId must be denied for non-super-admin',
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: '' }, { tenantId: 'tenant-a', isSuperAdmin: false }).allowed,
    false,
    'empty tenantId must be denied for non-super-admin',
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({}, { tenantId: null, isSuperAdmin: true }).allowed,
    true,
    'super_admin may access untagged legacy doc',
  );
  assert.equal(
    evaluateEnrichmentTenantAccess({ tenantId: 'tenant-b' }, { tenantId: null, isSuperAdmin: true }).allowed,
    true,
    'super_admin may access any tenant doc',
  );
});

test('validatePropertyEnrichmentId: accepts valid IDs and rejects traversal or empty inputs', () => {
  assert.deepEqual(validatePropertyEnrichmentId('erf-12345'), { ok: true, value: 'erf-12345' });
  assert.deepEqual(validatePropertyEnrichmentId('  prop_1  '), { ok: true, value: 'prop_1' });
  assert.equal(validatePropertyEnrichmentId('').ok, false);
  assert.equal(validatePropertyEnrichmentId('a/b').ok, false);
  assert.equal(validatePropertyEnrichmentId('..').ok, false);
  assert.equal(validatePropertyEnrichmentId('a..b').ok, false);
  assert.equal(validatePropertyEnrichmentId(null).ok, false);
});

test('POST /api/property/context/enrich: rejects out-of-range coordinates and Null Island [0, 0] with HTTP 400 before touching Firestore', async () => {
  const { db, setCalls } = createFakeFirestore();
  let lookupCalls = 0;
  const invalidPayloads = [
    { lat: 0, lng: 0 },
    { lat: 0.00001, lng: 0.00001 },
    { lat: 91, lng: 18.42 },
    { lat: -91, lng: 18.42 },
    { lat: -33.92, lng: 181 },
    { lat: -33.92, lng: -181 },
    { propertyId: 'prop-null-island', lat: 0, lng: 0 },
    { propertyId: 'prop-bad-lat', lat: 95, lng: 18.42 },
    { lat: -33.92 },
  ];

  await withServer(
    db,
    { uid: 'user-a', tenantId: 'tenant-a' },
    async (baseUrl) => {
      for (const payload of invalidPayloads) {
        const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        assert.equal(res.status, 400, `expected 400 for payload=${JSON.stringify(payload)}`);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.code, 'INVALID_COORDINATES');
      }
    },
    {
      lookupNearbyPlaces: async () => {
        lookupCalls += 1;
        throw new Error('must not be called for invalid coordinates');
      },
    },
  );

  assert.equal(setCalls.length, 0);
  assert.equal(lookupCalls, 0);
});

test('POST /api/property/context/enrich: wires live places + accessibility lookups and caches verified provenance in Firestore', async () => {
  const { db, store, setCalls } = createFakeFirestore();
  const originalKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  const originalFetch = globalThis.fetch;
  const realFetch = globalThis.fetch.bind(globalThis);
  process.env.GOOGLE_MAPS_PLATFORM_KEY = 'test-google-places-key-valid';

  let placesFetchCount = 0;
  (globalThis as any).fetch = async (url: unknown, init?: RequestInit) => {
    const u = String(url);
    if (u.startsWith('http://127.0.0.1:') || u.startsWith('http://localhost:')) {
      return realFetch(u, init);
    }
    if (u.includes('places.googleapis.com/v1/places:searchNearby')) {
      placesFetchCount += 1;
      const body = JSON.parse(String(init?.body ?? '{}'));
      const types: string[] = body.includedTypes ?? [];
      if (types.includes('school')) {
        return new Response(
          JSON.stringify({
            places: [
              {
                id: 'gp-school-1',
                displayName: { text: 'Green Point Primary' },
                primaryType: 'school',
                types: ['school'],
                location: { latitude: -33.919, longitude: 18.421 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      if (types.includes('bus_station')) {
        return new Response(
          JSON.stringify({
            places: [
              {
                id: 'gp-bus-1',
                displayName: { text: 'Green Point MyCiTi' },
                primaryType: 'bus_station',
                types: ['bus_station'],
                location: { latitude: -33.921, longitude: 18.419 },
              },
            ],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify({ places: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected external fetch URL: ${u}`);
  };

  const liveAccessibilityService = new AccessibilityScorecardService({
    networkProvider: {
      async getContours(request) {
        const [lng, lat] = request.origin;
        return {
          status: 'available',
          contours: {
            minutes5: makeContourPolygon(lng, lat, 0.005),
            minutes10: makeContourPolygon(lng, lat, 0.01),
            minutes15: makeContourPolygon(lng, lat, 0.02),
            networkVersion: 'OSM_COCT_2026_Q4',
          },
        };
      },
    },
  });

  try {
    await withServer(
      db,
      { uid: 'user-a', tenantId: 'tenant-a' },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId: 'erf-live-1', lat: -33.92, lng: 18.42 }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as Record<string, any>;
        assert.equal(body.nearbyPoiCount, 2);
        assert.equal(body.accessibilityScore, 20);
        assert.equal(body.transitScore15Min, 20);
        assert.equal(body.schemaVersion, ENRICHMENT_SCHEMA_VERSION);
        assert.equal(body.stale, false);
        assert.equal(body.provenance?.source, 'live');
        assert.equal(body.provenance?.places?.provider, 'google-places');
        assert.equal(body.provenance?.accessibility?.provider, 'accessibility-scorecard');
        assert.equal(setCalls.length, 1);
        assert.equal(hasVerifiedEnrichmentProvenance(store.get('erf-live-1')), true);

        // Second request serves from Firestore cache without hitting upstream again
        const countAfterFirst = placesFetchCount;
        const res2 = await fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId: 'erf-live-1', lat: -33.92, lng: 18.42 }),
        });
        assert.equal(res2.status, 200);
        assert.equal(placesFetchCount, countAfterFirst);
        assert.equal(setCalls.length, 1);
      },
      { accessibilityService: liveAccessibilityService },
    );
  } finally {
    if (originalKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    else process.env.GOOGLE_MAPS_PLATFORM_KEY = originalKey;
    (globalThis as any).fetch = originalFetch;
  }
});

test('POST /api/property/context/enrich: provider outages do NOT persist fabricated scores to Firestore', async () => {
  const { db, store, setCalls } = createFakeFirestore();
  const originalKey = process.env.GOOGLE_MAPS_PLATFORM_KEY;
  delete process.env.GOOGLE_MAPS_PLATFORM_KEY;

  try {
    // Both providers unavailable (no Google Places key + default unavailable accessibility provider)
    await withServer(
      db,
      { uid: 'user-a', tenantId: 'tenant-a' },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId: 'erf-outage-1', lat: -33.92, lng: 18.42 }),
        });
        assert.equal(res.status, 503);
        const body = (await res.json()) as Record<string, any>;
        assert.equal(body.code, 'ENRICHMENT_PROVIDERS_UNAVAILABLE');
        assert.equal(body.nearbyPoiCount, null);
        assert.equal(body.accessibilityScore, null);
        assert.equal(body.cached, false);
        assert.equal(body.provenance?.source, 'unavailable');
      },
      {},
    );

    assert.equal(setCalls.length, 0, 'must not cache unavailable outage response in Firestore');
    assert.equal(store.has('erf-outage-1'), false);

    // Partial outage (places succeeds, accessibility unavailable) must also NOT cache for 7 days
    await withServer(
      db,
      { uid: 'user-a', tenantId: 'tenant-a' },
      async (baseUrl) => {
        const res = await fetch(`${baseUrl}/api/property/context/enrich`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ propertyId: 'erf-partial-1', lat: -33.92, lng: 18.42 }),
        });
        assert.equal(res.status, 200);
        const body = (await res.json()) as Record<string, any>;
        assert.equal(body.nearbyPoiCount, 3);
        assert.equal(body.accessibilityScore, null);
        assert.equal(body.cached, false);
        assert.equal(body.provenance?.source, 'partial');
      },
      {
        lookupNearbyPlaces: createDeterministicLiveProviders().lookupNearbyPlaces,
        accessibilityService: new AccessibilityScorecardService(),
      },
    );

    assert.equal(setCalls.length, 0, 'must not cache partial enrichment response in Firestore');
    assert.equal(store.has('erf-partial-1'), false);
  } finally {
    if (originalKey === undefined) delete process.env.GOOGLE_MAPS_PLATFORM_KEY;
    else process.env.GOOGLE_MAPS_PLATFORM_KEY = originalKey;
  }
});

test('Legacy Firestore enrichment docs without provenance are flagged stale on GET and refreshed on POST', async () => {
  const legacyMockDoc = {
    propertyId: 'erf-legacy-mock',
    tenantId: 'tenant-a',
    lat: -33.92,
    lng: 18.42,
    timestamp: Date.now(),
    nearbyPoiCount: 0,
    accessibilityScore: 85,
  };
  const { db, store, setCalls } = createFakeFirestore({ 'erf-legacy-mock': legacyMockDoc });

  await withServer(db, { uid: 'user-a', tenantId: 'tenant-a' }, async (baseUrl) => {
    // GET flags legacy doc lacking provenance as stale
    const getRes = await fetch(`${baseUrl}/api/property/enrichment/erf-legacy-mock`);
    assert.equal(getRes.status, 200);
    const getBody = (await getRes.json()) as Record<string, unknown>;
    assert.equal(getBody.stale, true);
    assert.equal(getBody.staleReason, 'LEGACY_UNVERIFIED_PROVENANCE');

    // POST treats legacy doc as stale and refreshes it with real live metrics + provenance
    const postRes = await fetch(`${baseUrl}/api/property/context/enrich`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ propertyId: 'erf-legacy-mock' }),
    });
    assert.equal(postRes.status, 200);
    const postBody = (await postRes.json()) as Record<string, any>;
    assert.equal(postBody.nearbyPoiCount, 3);
    assert.equal(postBody.accessibilityScore, 30);
    assert.equal(postBody.schemaVersion, ENRICHMENT_SCHEMA_VERSION);
    assert.equal(postBody.provenance?.source, 'live');
    assert.equal(setCalls.length, 1);

    // Subsequent GET sees verified fresh document with stale: false
    const getResAfter = await fetch(`${baseUrl}/api/property/enrichment/erf-legacy-mock`);
    assert.equal(getResAfter.status, 200);
    const getBodyAfter = (await getResAfter.json()) as Record<string, unknown>;
    assert.equal(getBodyAfter.stale, false);
    assert.equal(store.get('erf-legacy-mock')?.schemaVersion, ENRICHMENT_SCHEMA_VERSION);
  });
});
