/**
 * ============================================================
 * FILE: src/server/routes/verifiedLocationsRoutes.test.ts
 * PURPOSE:
 *   Unit and HTTP authorization tests for GET and POST
 *   /api/osint/verified-locations (src/server/routes/verifiedLocationsRoutes.ts).
 *
 * RESPONSIBILITIES:
 *   - Verify unauthenticated callers are rejected with 401
 *   - Verify missing/cross-tenant callers are rejected with 403
 *   - Verify Zod validation rejects out-of-bounds coords, Null Island,
 *     unsafe layerId/featureId, and empty reasons with 400
 *   - Verify documents are keyed `${tenantId}_${layerId}_${featureId}` with
 *     explicit `tenantId`, `featureId`, and server-derived `verifiedBy`
 *   - Verify atomic update of `imported_geojson/{layerId}/features/{featureId}`
 *     only when the layer belongs to the same tenant
 *   - Verify fail-closed 500 when Firebase Admin / Firestore is unavailable
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { rateLimit } from 'express-rate-limit';
import { createRequireAuth, type RequesterIdentity } from '../authGuard.ts';
import {
  createListVerifiedLocationsHandler,
  createUpsertVerifiedLocationHandler,
  type VerifiedLocationsRouteDependencies,
} from './verifiedLocationsRoutes.ts';

type StoredDoc = Record<string, unknown>;

function makeInMemoryDb() {
  const verifiedLocations = new Map<string, StoredDoc>();
  const importedLayers = new Map<string, StoredDoc>();
  const importedFeatures = new Map<string, StoredDoc>();
  let batchCommits = 0;

  const featureKey = (layerId: string, featureId: string) => `${layerId}::${featureId}`;

  const makeVerifiedQuery = (filters: Array<{ field: string; value: unknown }>) => ({
    where(field: string, _op: string, value: unknown) {
      return makeVerifiedQuery([...filters, { field, value }]);
    },
    limit(_n: number) {
      return makeVerifiedQuery(filters);
    },
    async get() {
      const docs = Array.from(verifiedLocations.entries())
        .filter(([, data]) => filters.every((f) => data[f.field] === f.value))
        .map(([id, data]) => ({
          id,
          exists: true,
          data: () => ({ ...data }),
        }));
      return { docs };
    },
  });

  const db = {
    collection(name: string) {
      if (name === 'verified_locations') {
        return {
          where(field: string, _op: string, value: unknown) {
            return makeVerifiedQuery([{ field, value }]);
          },
          doc(docId: string) {
            return {
              __kind: 'verified',
              docId,
              async get() {
                const data = verifiedLocations.get(docId);
                return {
                  id: docId,
                  exists: Boolean(data),
                  data: () => (data ? { ...data } : undefined),
                };
              },
              async set(payload: StoredDoc) {
                verifiedLocations.set(docId, { ...payload });
              },
            };
          },
        };
      }

      if (name === 'imported_geojson') {
        return {
          doc(layerId: string) {
            return {
              async get() {
                const data = importedLayers.get(layerId);
                return {
                  id: layerId,
                  exists: Boolean(data),
                  data: () => (data ? { ...data } : undefined),
                };
              },
              collection(sub: string) {
                assert.equal(sub, 'features');
                return {
                  doc(featureId: string) {
                    const key = featureKey(layerId, featureId);
                    return {
                      __kind: 'imported_feature',
                      key,
                      async get() {
                        const data = importedFeatures.get(key);
                        return {
                          id: featureId,
                          exists: Boolean(data),
                          data: () => (data ? { ...data } : undefined),
                        };
                      },
                      async update(patch: StoredDoc) {
                        const existing = importedFeatures.get(key);
                        if (!existing) throw new Error('Feature does not exist');
                        importedFeatures.set(key, { ...existing, ...patch });
                      },
                    };
                  },
                };
              },
            };
          },
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    },
    batch() {
      const ops: Array<() => void> = [];
      return {
        set(ref: { __kind: string; docId?: string }, payload: StoredDoc) {
          ops.push(() => {
            if (ref.__kind === 'verified' && ref.docId) {
              verifiedLocations.set(ref.docId, { ...payload });
            }
          });
        },
        update(ref: { __kind: string; key?: string }, patch: StoredDoc) {
          ops.push(() => {
            if (ref.__kind === 'imported_feature' && ref.key) {
              const existing = importedFeatures.get(ref.key) ?? {};
              importedFeatures.set(ref.key, { ...existing, ...patch });
            }
          });
        },
        async commit() {
          batchCommits += 1;
          for (const op of ops) op();
        },
      };
    },
  };

  return {
    db,
    verifiedLocations,
    importedLayers,
    importedFeatures,
    featureKey,
    getBatchCommits: () => batchCommits,
  };
}

async function withVerifiedLocationsServer(
  options: {
    identities?: Record<string, RequesterIdentity>;
    db?: unknown;
    adminApp?: unknown;
    fixedNow?: Date;
  },
  fn: (baseUrl: string) => Promise<void>,
) {
  const app = express();
  app.use(express.json());

  const identities = options.identities ?? {};
  const requireAuth = createRequireAuth({
    verifyToken: async (token: string) => {
      const identity = identities[token];
      if (!identity) throw new Error('Invalid token');
      return {
        uid: identity.uid ?? 'uid-unknown',
        email: identity.email ?? undefined,
        role: identity.role ?? undefined,
        tenantId: identity.tenantId ?? undefined,
        isSuperAdmin: identity.isSuperAdmin,
      } as unknown as Parameters<typeof createRequireAuth>[0] extends {
        verifyToken: (t: string) => Promise<infer R>;
      }
        ? R
        : never;
    },
    resolveIdentity: async (decoded) => {
      const match = Object.values(identities).find((id) => id.uid === decoded.uid);
      if (!match) throw new Error('Identity not found');
      return match;
    },
  });

  const deps: VerifiedLocationsRouteDependencies = {
    getDb: () => (options.db === undefined ? makeInMemoryDb().db : options.db),
    getAdminApp: () => (options.adminApp === undefined ? { auth: {} } : options.adminApp),
    now: () => options.fixedNow ?? new Date('2026-12-28T10:00:00.000Z'),
  };

  const testVerifiedLocationsLimiter = rateLimit({
    windowMs: 60_000,
    max: 1000,
    standardHeaders: false,
    legacyHeaders: false,
    validate: { trustProxy: false, forwardedHeader: false },
  });

  app.get(
    '/api/osint/verified-locations',
    testVerifiedLocationsLimiter,
    requireAuth,
    createListVerifiedLocationsHandler(deps),
  );
  app.post(
    '/api/osint/verified-locations',
    testVerifiedLocationsLimiter,
    requireAuth,
    createUpsertVerifiedLocationHandler(deps),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const baseUrl = `http://127.0.0.1:${(srv.address() as { port: number }).port}`;
  try {
    await fn(baseUrl);
  } finally {
    srv.close();
  }
}

const TENANT_A_USER: RequesterIdentity = {
  uid: 'uid-analyst-a',
  email: 'analyst-a@example.com',
  role: 'standard_user',
  tenantId: 'tenant-alpha',
  isSuperAdmin: false,
};

const TENANT_B_USER: RequesterIdentity = {
  uid: 'uid-analyst-b',
  email: 'analyst-b@example.com',
  role: 'standard_user',
  tenantId: 'tenant-beta',
  isSuperAdmin: false,
};

const NO_TENANT_USER: RequesterIdentity = {
  uid: 'uid-no-tenant',
  email: 'orphan@example.com',
  role: 'standard_user',
  tenantId: null,
  isSuperAdmin: false,
};

test('GET and POST /api/osint/verified-locations reject unauthenticated callers with 401', async () => {
  const { db } = makeInMemoryDb();
  await withVerifiedLocationsServer({ db }, async (baseUrl) => {
    const getRes = await fetch(`${baseUrl}/api/osint/verified-locations`);
    assert.equal(getRes.status, 401);

    const postRes = await fetch(`${baseUrl}/api/osint/verified-locations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        layerId: 'schools',
        featureId: '42',
        originalCoords: [18.42, -33.92],
        newCoords: [18.43, -33.93],
        reason: 'Verified on site',
      }),
    });
    assert.equal(postRes.status, 401);
  });
});

test('POST /api/osint/verified-locations rejects cross-tenant and missing-tenant callers with 403', async () => {
  const { db } = makeInMemoryDb();
  await withVerifiedLocationsServer(
    {
      db,
      identities: {
        'bearer-a': TENANT_A_USER,
        'bearer-none': NO_TENANT_USER,
      },
    },
    async (baseUrl) => {
      const crossTenantRes = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a',
        },
        body: JSON.stringify({
          layerId: 'schools',
          featureId: '42',
          originalCoords: [18.42, -33.92],
          newCoords: [18.43, -33.93],
          reason: 'Attempted cross-tenant write',
          tenantId: 'tenant-beta',
        }),
      });
      assert.equal(crossTenantRes.status, 403);

      const noTenantRes = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-none',
        },
        body: JSON.stringify({
          layerId: 'schools',
          featureId: '42',
          originalCoords: [18.42, -33.92],
          newCoords: [18.43, -33.93],
          reason: 'No tenant claim',
        }),
      });
      assert.equal(noTenantRes.status, 403);
    },
  );
});

test('POST /api/osint/verified-locations validates coordinates, Null Island, IDs, and reason with Zod', async () => {
  const { db } = makeInMemoryDb();
  await withVerifiedLocationsServer(
    { db, identities: { 'bearer-a': TENANT_A_USER } },
    async (baseUrl) => {
      const invalidCases = [
        {
          label: 'out-of-bounds longitude',
          body: {
            layerId: 'schools',
            featureId: '1',
            originalCoords: [181, -33.9],
            newCoords: [18.4, -33.9],
            reason: 'bad lng',
          },
        },
        {
          label: 'Null Island newCoords',
          body: {
            layerId: 'schools',
            featureId: '1',
            originalCoords: [18.4, -33.9],
            newCoords: [0, 0],
            reason: 'null island',
          },
        },
        {
          label: 'path traversal layerId',
          body: {
            layerId: '../evil',
            featureId: '1',
            originalCoords: [18.4, -33.9],
            newCoords: [18.41, -33.91],
            reason: 'bad layer',
          },
        },
        {
          label: 'empty reason',
          body: {
            layerId: 'schools',
            featureId: '1',
            originalCoords: [18.4, -33.9],
            newCoords: [18.41, -33.91],
            reason: '   ',
          },
        },
      ];

      for (const tc of invalidCases) {
        const res = await fetch(`${baseUrl}/api/osint/verified-locations`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer bearer-a',
          },
          body: JSON.stringify(tc.body),
        });
        assert.equal(res.status, 400, `Expected 400 for ${tc.label}`);
      }
    },
  );
});

test('POST keys docs as ${tenantId}_${layerId}_${featureId}, atomically updates same-tenant imported_geojson feature, and GET isolates tenants', async () => {
  const { db, verifiedLocations, importedLayers, importedFeatures, featureKey, getBatchCommits } =
    makeInMemoryDb();

  importedLayers.set('layer-a', { tenantId: 'tenant-alpha', name: 'Alpha Layer' });
  importedFeatures.set(featureKey('layer-a', 'feat-7'), {
    tenantId: 'tenant-alpha',
    properties: { verification_status: 'unverified' },
  });

  importedLayers.set('layer-b', { tenantId: 'tenant-beta', name: 'Beta Layer' });
  importedFeatures.set(featureKey('layer-b', 'feat-9'), {
    tenantId: 'tenant-beta',
    properties: { verification_status: 'unverified' },
  });

  await withVerifiedLocationsServer(
    {
      db,
      identities: {
        'bearer-a': TENANT_A_USER,
        'bearer-b': TENANT_B_USER,
      },
    },
    async (baseUrl) => {
      // 1. Same-tenant imported layer triggers atomic batch update
      const resA = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a',
        },
        body: JSON.stringify({
          layerId: 'layer-a',
          featureId: 'feat-7',
          originalCoords: [18.42, -33.92],
          newCoords: [18.425, -33.925],
          reason: 'Surveyed entrance gate',
        }),
      });
      assert.equal(resA.status, 200);
      const bodyA = (await resA.json()) as {
        success: boolean;
        importedFeatureUpdated: boolean;
        location: Record<string, unknown>;
      };
      assert.equal(bodyA.success, true);
      assert.equal(bodyA.importedFeatureUpdated, true);
      assert.equal(bodyA.location.id, 'tenant-alpha_layer-a_feat-7');
      assert.equal(bodyA.location.tenantId, 'tenant-alpha');
      assert.equal(bodyA.location.featureId, 'feat-7');
      assert.equal(bodyA.location.verifiedBy, 'uid-analyst-a');
      assert.equal(getBatchCommits(), 1);

      const updatedFeature = importedFeatures.get(featureKey('layer-a', 'feat-7'));
      assert.equal(updatedFeature?.['properties.verification_status'], 'pending_review');

      // 2. Same-tenant caller referencing another tenant's imported_geojson layer does NOT mutate it
      const resCrossLayer = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-a',
        },
        body: JSON.stringify({
          layerId: 'layer-b',
          featureId: 'feat-9',
          originalCoords: [18.42, -33.92],
          newCoords: [18.43, -33.93],
          reason: 'Should not touch beta imported layer',
        }),
      });
      assert.equal(resCrossLayer.status, 200);
      const bodyCrossLayer = (await resCrossLayer.json()) as { importedFeatureUpdated: boolean };
      assert.equal(bodyCrossLayer.importedFeatureUpdated, false);
      assert.equal(
        importedFeatures.get(featureKey('layer-b', 'feat-9'))?.['properties.verification_status'],
        undefined,
      );

      // 3. Tenant B saves its own override for same layerId/featureId without collision
      const resB = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer bearer-b',
        },
        body: JSON.stringify({
          layerId: 'layer-a',
          featureId: 'feat-7',
          originalCoords: [18.42, -33.92],
          newCoords: [18.44, -33.94],
          reason: 'Beta tenant independent override',
        }),
      });
      assert.equal(resB.status, 200);
      assert.equal(verifiedLocations.has('tenant-alpha_layer-a_feat-7'), true);
      assert.equal(verifiedLocations.has('tenant-beta_layer-a_feat-7'), true);

      // 4. GET lists strictly caller's tenant
      const listA = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        headers: { Authorization: 'Bearer bearer-a' },
      });
      assert.equal(listA.status, 200);
      const listABody = (await listA.json()) as { locations: Array<Record<string, unknown>> };
      assert.equal(listABody.locations.length, 2);
      assert.ok(listABody.locations.every((l) => l.tenantId === 'tenant-alpha'));

      const listB = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        headers: { Authorization: 'Bearer bearer-b' },
      });
      assert.equal(listB.status, 200);
      const listBBody = (await listB.json()) as { locations: Array<Record<string, unknown>> };
      assert.equal(listBBody.locations.length, 1);
      assert.equal(listBBody.locations[0].id, 'tenant-beta_layer-a_feat-7');
    },
  );
});

test('verified locations routes fail closed with 500 when Firebase Admin is unavailable', async () => {
  await withVerifiedLocationsServer(
    {
      db: null,
      adminApp: null,
      identities: { 'bearer-a': TENANT_A_USER },
    },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/osint/verified-locations`, {
        headers: { Authorization: 'Bearer bearer-a' },
      });
      assert.equal(res.status, 500);
    },
  );
});
