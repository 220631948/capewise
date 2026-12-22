/**
 * ============================================================
 * FILE: scripts/tenant-overlay-pmtiles.test.ts
 * PURPOSE:
 *   Unit and integration tests for pre-built PMTiles overzooming,
 *   asynchronous event-driven tenant overlays, strict cross-tenant
 *   isolation, and the kill-switch-gated coalesced tile fallback.
 *
 * RESPONSIBILITIES:
 *   - Verify ActiveVectorLayer keeps authenticated sessions on PMTiles
 *     across zooms 13–22 when the descriptor is enabled
 *   - Verify background worker queries Firestore with tenantId filters,
 *     rejects Null Island [0, 0], uploads to tenants/{tenantId}/overlays/,
 *     and deduplicates burst tile_recompute jobs
 *   - Verify cross-tenant isolation on GET /api/tiles/tenant-overlay/descriptor
 *     and POST /api/tiles/tenant-overlay/rebuild (401/403 enforcement)
 *   - Verify zero Firestore reads on GET /api/tiles/properties/:z/:x/:y.pbf
 *     when PMTILES_CADASTRE_ENABLED === 'true'
 *   - Verify 20 concurrent fallback requests coalesce into 1 Firestore load
 *     when PMTiles is explicitly disabled by the kill switch
 * ============================================================
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import type { Request, Response } from 'express';

import { resolveCadastreTileStrategy } from '../src/components/map/ActiveVectorLayer';
import {
  assertTenantOverlayBlobPath,
  buildTenantOverlayBlobPath,
  parseTenantOverlayDescriptor,
  type TenantOverlayManifest,
} from '../src/types/tenantOverlay';
import {
  buildAndPublishTenantOverlay,
  extractTenantOverlayFeatures,
  processPendingTileRecomputeJobs,
  type FirestoreCollectionLike,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreQueryLike,
} from '../src/backend/tenantOverlayWorker';
import {
  createTenantOverlayDescriptorHandler,
  createTenantOverlayRebuildHandler,
} from '../src/server/routes/tenantOverlayRoutes';
import { createPropertiesTileFallbackHandler } from '../src/server/routes/propertiesTileFallbackRoute';
import { createRequireAuth, type RequesterIdentity } from '../src/server/authGuard';
import { buildTenantOverlaySourceSpec } from '../src/hooks/useTenantOverlaySource';

const CAPE_TOWN_POLYGON = [
  [
    [18.4241, -33.9249],
    [18.4251, -33.9249],
    [18.4251, -33.9259],
    [18.4241, -33.9259],
    [18.4241, -33.9249],
  ],
];

interface MockResState {
  statusCode: number;
  body: unknown;
  headers: Record<string, string>;
  ended: boolean;
}

function makeMockResponse(): { res: Response; state: MockResState } {
  const state: MockResState = {
    statusCode: 200,
    body: undefined,
    headers: {},
    ended: false,
  };
  const res = {
    headersSent: false,
    setHeader(name: string, value: string) {
      state.headers[name] = value;
    },
    status(code: number) {
      state.statusCode = code;
      return res;
    },
    json(body: unknown) {
      state.body = body;
      this.headersSent = true;
      return res;
    },
    send(body: unknown) {
      state.body = body;
      this.headersSent = true;
      return res;
    },
    end() {
      state.ended = true;
      this.headersSent = true;
      return res;
    },
  };
  return { res: res as unknown as Response, state };
}

interface StoredDoc {
  id: string;
  data: Record<string, unknown>;
}

function createInMemoryFirestore(initial: Record<string, StoredDoc[]> = {}) {
  const collections = new Map<string, StoredDoc[]>();
  for (const [name, docs] of Object.entries(initial)) {
    collections.set(
      name,
      docs.map((d) => ({ id: d.id, data: { ...d.data } }))
    );
  }
  const queryLog: Array<{ collection: string; filters: Array<[string, string, unknown]> }> = [];
  let seq = 1;

  const makeCollection = (collectionName: string): FirestoreCollectionLike => {
    const getList = () => {
      let list = collections.get(collectionName);
      if (!list) {
        list = [];
        collections.set(collectionName, list);
      }
      return list;
    };

    const makeQuery = (
      filters: Array<[string, string, unknown]> = [],
      limitCount?: number
    ): FirestoreQueryLike => ({
      where(field, op, value) {
        return makeQuery([...filters, [field, op, value]], limitCount);
      },
      limit(count) {
        return makeQuery(filters, count);
      },
      async get() {
        queryLog.push({ collection: collectionName, filters: [...filters] });
        let matched = getList().filter((entry) =>
          filters.every(([field, op, val]) => {
            if (op === '==') return entry.data[field] === val;
            return true;
          })
        );
        if (typeof limitCount === 'number') {
          matched = matched.slice(0, limitCount);
        }
        const docs: FirestoreDocLike[] = matched.map((entry) => ({
          id: entry.id,
          exists: true,
          data: () => ({ ...entry.data }),
          ref: {
            async update(patch: Record<string, unknown>) {
              Object.assign(entry.data, patch);
            },
          },
        }));
        return {
          docs,
          forEach(cb) {
            docs.forEach(cb);
          },
        };
      },
    });

    const baseQuery = makeQuery();
    return {
      ...baseQuery,
      doc(id: string) {
        return {
          async get() {
            const found = getList().find((d) => d.id === id);
            return {
              id,
              exists: Boolean(found),
              data: () => (found ? { ...found.data } : undefined),
            };
          },
          async set(data: Record<string, unknown>) {
            const list = getList();
            const idx = list.findIndex((d) => d.id === id);
            if (idx >= 0) list[idx] = { id, data: { ...data } };
            else list.push({ id, data: { ...data } });
          },
          async update(patch: Record<string, unknown>) {
            const found = getList().find((d) => d.id === id);
            if (found) Object.assign(found.data, patch);
          },
        };
      },
      async add(data: Record<string, unknown>) {
        const id = `doc-${seq++}`;
        getList().push({ id, data: { ...data } });
        return { id };
      },
    };
  };

  const db: FirestoreDbLike = {
    collection: (name: string) => makeCollection(name),
  };

  return { db, collections, queryLog };
}

// ---------------------------------------------------------------------------
// 1. Authenticated PMTiles Overzooming across zooms 13–22
// ---------------------------------------------------------------------------
test('1. ActiveVectorLayer keeps authenticated users on PMTiles across zooms 13–22 when enabled', () => {
  // When PMTiles descriptor is enabled, both authenticated and guest sessions
  // stay on PMTiles (MapLibre natively overzooms above descriptor.maxzoom)
  // and NEVER hit legacy /api/tiles/properties.
  const authed = resolveCadastreTileStrategy({
    isCadastreLayer: true,
    isGuestSession: false,
    effectiveUseVectorTiles: true,
    pmtilesAvailable: true,
  });
  assert.deepEqual(authed, {
    usePmtilesSource: true,
    useLegacyTileSource: false,
    useTenantOverlay: true,
  });

  const guest = resolveCadastreTileStrategy({
    isCadastreLayer: true,
    isGuestSession: true,
    effectiveUseVectorTiles: true,
    pmtilesAvailable: true,
  });
  assert.deepEqual(guest, {
    usePmtilesSource: true,
    useLegacyTileSource: false,
    useTenantOverlay: false,
  });

  // When PMTiles kill switch is off (pmtilesAvailable=false), authenticated
  // sessions fall back to /api/tiles/properties while guests avoid 401 loops.
  const authedFallback = resolveCadastreTileStrategy({
    isCadastreLayer: true,
    isGuestSession: false,
    effectiveUseVectorTiles: true,
    pmtilesAvailable: false,
  });
  assert.deepEqual(authedFallback, {
    usePmtilesSource: false,
    useLegacyTileSource: true,
    useTenantOverlay: false,
  });

  const guestFallback = resolveCadastreTileStrategy({
    isCadastreLayer: true,
    isGuestSession: true,
    effectiveUseVectorTiles: true,
    pmtilesAvailable: false,
  });
  assert.deepEqual(guestFallback, {
    usePmtilesSource: false,
    useLegacyTileSource: false,
    useTenantOverlay: false,
  });
});

// ---------------------------------------------------------------------------
// 2. Background worker: tenant-scoped extraction, Null Island rejection,
//    Azure Blob upload to tenant-isolated key, and job deduplication
// ---------------------------------------------------------------------------
test('2. Background worker builds tenant-isolated overlay artifact, rejects Null Island, and deduplicates _jobs', async () => {
  const { db, collections, queryLog } = createInMemoryFirestore({
    property_data: [
      {
        id: 'prop-a-valid',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-100',
          valuation: { estimatedValue: 2_500_000 },
          risk: { totalScore: 18 },
          propertyType: 'Residential',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'prop-a-null-island',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-NULL',
          location: { lat: 0, lng: 0 },
        },
      },
      {
        id: 'prop-b-secret',
        data: {
          tenantId: 'tenant-b',
          erfNumber: 'ERF-999',
          valuation: { estimatedValue: 9_900_000 },
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
    ],
    erfs: [
      {
        id: 'erf-a-1',
        data: {
          tenantId: 'tenant-a',
          erfNumber: 'ERF-101',
          valuationZar: 3_100_000,
          allotmentArea: 'Sea Point',
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
      {
        id: 'erf-b-1',
        data: {
          tenantId: 'tenant-b',
          erfNumber: 'ERF-998',
          valuationZar: 5_000_000,
          coordinates: CAPE_TOWN_POLYGON,
        },
      },
    ],
    _jobs: [
      { id: 'job-1', data: { type: 'tile_recompute', tenantId: 'tenant-a', status: 'pending' } },
      { id: 'job-2', data: { type: 'tile_recompute', tenantId: 'tenant-a', status: 'pending' } },
    ],
  });

  const uploadedBlobs = new Map<string, { payload: Buffer; contentType: string }>();
  const fixedNow = () => new Date('2026-12-21T10:00:00.000Z');

  const result = await processPendingTileRecomputeJobs({
    db,
    blobStore: {
      async upload(blobPath, payload, contentType) {
        uploadedBlobs.set(blobPath, { payload, contentType });
      },
    },
    now: fixedNow,
  });

  // Burst of 2 jobs for tenant-a must be deduplicated into 1 build & 1 upload
  assert.deepEqual(result, {
    processedTenants: ['tenant-a'],
    completedJobs: 2,
    failedJobs: 0,
  });
  assert.equal(uploadedBlobs.size, 1);

  const [blobPath, uploaded] = [...uploadedBlobs.entries()][0];
  assert.match(
    blobPath,
    /^tenants\/tenant-a\/overlays\/properties-v20261221T100000Z-[a-f0-9]{8}\.geojson$/
  );
  assert.equal(uploaded.contentType, 'application/geo+json');

  const parsedGeoJson = JSON.parse(uploaded.payload.toString('utf8')) as GeoJSON.FeatureCollection;
  assert.equal(
    parsedGeoJson.features.length,
    2,
    'only valid tenant-a features (excluding Null Island and tenant-b)'
  );
  assert.deepEqual(
    parsedGeoJson.features.map((f) => f.properties?.id),
    ['erf-a-1', 'prop-a-valid']
  );
  assert.equal(
    parsedGeoJson.features.every((f) => f.properties?.tenantId === 'tenant-a'),
    true
  );

  // Verify Firestore queries included server-side tenantId filters (no full scans)
  const propQueries = queryLog.filter((q) => q.collection === 'property_data');
  const erfQueries = queryLog.filter((q) => q.collection === 'erfs');
  assert.equal(propQueries.length, 1);
  assert.equal(erfQueries.length, 1);
  assert.deepEqual(propQueries[0].filters, [['tenantId', '==', 'tenant-a']]);
  assert.deepEqual(erfQueries[0].filters, [['tenantId', '==', 'tenant-a']]);

  // Verify manifest stored in Firestore is credential-free and matches SHA-256
  const manifestSnap = await db
    .collection('tenants/tenant-a/tile_artifacts')
    .doc('properties_overlay')
    .get();
  const manifest = manifestSnap.data() as unknown as TenantOverlayManifest;
  assert.equal(manifest.tenantId, 'tenant-a');
  assert.equal(manifest.blobPath, blobPath);
  assert.equal(manifest.featureCount, 2);
  assert.equal(manifest.sha256, crypto.createHash('sha256').update(uploaded.payload).digest('hex'));
  assert.equal(/sig=|AccountKey|sv=/i.test(JSON.stringify(manifest)), false);

  // Both deduplicated jobs marked completed
  const jobs = collections.get('_jobs') ?? [];
  assert.equal(
    jobs.every((j) => j.data.status === 'completed' && j.data.artifactPath === blobPath),
    true
  );
});

// ---------------------------------------------------------------------------
// 3. Cross-tenant isolation integration test (descriptor + rebuild + path guard)
// ---------------------------------------------------------------------------
test('3. Integration: one tenant cannot access another tenant overlay descriptor, blob path, or rebuild', async () => {
  const { db } = createInMemoryFirestore({
    property_data: [
      {
        id: 'p-b1',
        data: { tenantId: 'tenant-b', erfNumber: 'B-1', coordinates: CAPE_TOWN_POLYGON },
      },
    ],
  });

  const blobs = new Map<string, Buffer>();
  await buildAndPublishTenantOverlay(
    {
      db,
      blobStore: {
        async upload(blobPath, payload) {
          blobs.set(blobPath, payload);
        },
      },
      now: () => new Date('2026-12-21T10:15:00.000Z'),
    },
    'tenant-b'
  );

  const descriptorHandler = createTenantOverlayDescriptorHandler({
    getDb: () => db,
    getAzureStorageConfig: () => ({
      connectionString:
        'DefaultEndpointsProtocol=https;AccountName=capewisefddev;AccountKey=secret-never-leak',
      account: 'capewisefddev',
      container: 'app-uploads',
    }),
    mintReadSas: async (cfg, blobPath, now) => ({
      artifactUrl: `https://${cfg.account}.blob.core.windows.net/${cfg.container}/${blobPath}?sv=2024-01-01&sp=r&sig=mock`,
      expiresOn: new Date(now.getTime() + 15 * 60 * 1000).toISOString(),
    }),
    now: () => new Date('2026-12-21T10:20:00.000Z'),
  });

  const rebuildHandler = createTenantOverlayRebuildHandler({ getDb: () => db });

  // 3a. Unauthenticated caller is blocked by requireAuth (401)
  const requireAuth = createRequireAuth({
    verifyToken: async () => {
      throw new Error('invalid token');
    },
    resolveIdentity: async () => ({
      role: null,
      uid: null,
      email: null,
      isSuperAdmin: false,
      tenantId: null,
    }),
  });
  const unauthRes = makeMockResponse();
  let nextCalled = false;
  await requireAuth({ headers: {} } as unknown as Request, unauthRes.res, () => {
    nextCalled = true;
  });
  assert.equal(unauthRes.state.statusCode, 401);
  assert.equal(nextCalled, false);

  // 3b. Tenant A requesting Tenant B's overlay descriptor -> 403 TENANT_FORBIDDEN
  const tenantAIdentity: RequesterIdentity = {
    role: 'standard_user',
    uid: 'user-a',
    email: 'a@example.test',
    isSuperAdmin: false,
    tenantId: 'tenant-a',
  };
  const crossTenantRes = makeMockResponse();
  await descriptorHandler(
    {
      query: { tenantId: 'tenant-b' },
      auth: { decodedToken: { uid: 'user-a' }, identity: tenantAIdentity },
    } as unknown as Request,
    crossTenantRes.res,
    () => undefined
  );
  assert.equal(crossTenantRes.state.statusCode, 403);
  assert.equal((crossTenantRes.state.body as { code: string }).code, 'TENANT_FORBIDDEN');
  assert.equal(crossTenantRes.state.headers['Cache-Control'], 'private, no-store');

  // 3c. Tenant A trying to queue rebuild for Tenant B -> 403 TENANT_FORBIDDEN
  const crossRebuildRes = makeMockResponse();
  await rebuildHandler(
    {
      body: { tenantId: 'tenant-b' },
      auth: { decodedToken: { uid: 'user-a' }, identity: tenantAIdentity },
    } as unknown as Request,
    crossRebuildRes.res,
    () => undefined
  );
  assert.equal(crossRebuildRes.state.statusCode, 403);
  assert.equal((crossRebuildRes.state.body as { code: string }).code, 'TENANT_FORBIDDEN');

  // 3d. Tenant B accessing its OWN overlay descriptor -> 200 with short-lived SAS
  const tenantBIdentity: RequesterIdentity = {
    role: 'tenant_admin',
    uid: 'user-b',
    email: 'b@example.test',
    isSuperAdmin: false,
    tenantId: 'tenant-b',
  };
  const ownRes = makeMockResponse();
  await descriptorHandler(
    {
      query: {},
      auth: { decodedToken: { uid: 'user-b' }, identity: tenantBIdentity },
    } as unknown as Request,
    ownRes.res,
    () => undefined
  );
  assert.equal(ownRes.state.statusCode, 200);
  assert.equal(ownRes.state.headers['Cache-Control'], 'private, no-store');
  const parsed = parseTenantOverlayDescriptor(ownRes.state.body);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.value.tenantId, 'tenant-b');
    assert.match(parsed.value.artifactUrl, /\/tenants\/tenant-b\/overlays\/properties-/);
    assert.equal(parsed.value.consistencyModel, 'eventual');
  }
  assert.equal(/AccountKey|secret-never-leak/.test(JSON.stringify(ownRes.state.body)), false);
  assert.notEqual(buildTenantOverlaySourceSpec(ownRes.state.body), null);

  // 3e. Tampered manifest pointing Tenant A to Tenant B's blob path -> 403
  await db
    .collection('tenants/tenant-a/tile_artifacts')
    .doc('properties_overlay')
    .set({
      schemaVersion: '1.0.0',
      tenantId: 'tenant-a',
      version: 'v1',
      blobPath: 'tenants/tenant-b/overlays/properties-v1.geojson',
      sha256: 'a'.repeat(64),
      bytes: 100,
      featureCount: 1,
      builtAt: '2026-12-21T10:00:00.000Z',
      crs: 'EPSG:4326',
    });
  const tamperedRes = makeMockResponse();
  await descriptorHandler(
    {
      query: {},
      auth: { decodedToken: { uid: 'user-a' }, identity: tenantAIdentity },
    } as unknown as Request,
    tamperedRes.res,
    () => undefined
  );
  assert.equal(tamperedRes.state.statusCode, 403);
  assert.equal((tamperedRes.state.body as { code: string }).code, 'TENANT_FORBIDDEN');

  // 3f. Path confinement helper rejects traversal and cross-tenant prefixes
  assert.throws(() =>
    assertTenantOverlayBlobPath('tenant-a', '../tenant-b/overlays/properties-v1.geojson')
  );
  assert.throws(() =>
    assertTenantOverlayBlobPath('tenant-a', 'tenants/tenant-b/overlays/properties-v1.geojson')
  );
  assert.throws(() => buildTenantOverlayBlobPath('../evil', 'v1'));
});

// ---------------------------------------------------------------------------
// 4. Zero Firestore reads when PMTiles is active; coalesced fallback when disabled
// ---------------------------------------------------------------------------
test('4. GET /api/tiles/properties/:z/:x/:y.pbf executes zero Firestore reads when PMTiles is enabled', async () => {
  const { db, queryLog } = createInMemoryFirestore({
    property_data: [{ id: 'p1', data: { tenantId: 'tenant-a', coordinates: CAPE_TOWN_POLYGON } }],
  });

  const handler = createPropertiesTileFallbackHandler({
    getDb: () => db,
    env: { PMTILES_CADASTRE_ENABLED: 'true' },
  });

  const { res, state } = makeMockResponse();
  await handler(
    {
      params: { z: '18', x: '144490', y: '157400' },
      auth: {
        decodedToken: { uid: 'user-a' },
        identity: {
          role: 'standard_user',
          uid: 'user-a',
          email: null,
          isSuperAdmin: false,
          tenantId: 'tenant-a',
        },
      },
    } as unknown as Request,
    res,
    () => undefined
  );

  assert.equal(state.statusCode, 410);
  assert.equal((state.body as { code: string }).code, 'PMTILES_ACTIVE_USE_STATIC_TILES');
  assert.equal(queryLog.length, 0, 'zero Firestore reads when PMTiles is active');
});

test('5. Coalesced fallback deduplicates 20 concurrent tile requests into 1 Firestore load when PMTiles is disabled', async () => {
  let propertyQueryCount = 0;
  let erfsQueryCount = 0;

  const slowDb: FirestoreDbLike = {
    collection(name: string) {
      const makeQuery = (): FirestoreQueryLike => ({
        where() {
          return makeQuery();
        },
        limit() {
          return makeQuery();
        },
        async get() {
          if (name === 'property_data') propertyQueryCount += 1;
          if (name === 'erfs') erfsQueryCount += 1;
          await new Promise((r) => setTimeout(r, 25));
          return {
            docs:
              name === 'property_data'
                ? [
                    {
                      id: 'p1',
                      data: () => ({
                        tenantId: 'tenant-a',
                        erfNumber: 'ERF-1',
                        coordinates: CAPE_TOWN_POLYGON,
                      }),
                    },
                  ]
                : [],
          };
        },
      });
      return {
        ...makeQuery(),
        doc() {
          throw new Error('not used');
        },
        async add() {
          throw new Error('not used');
        },
      };
    },
  };

  const handler = createPropertiesTileFallbackHandler({
    getDb: () => slowDb,
    env: { PMTILES_CADASTRE_ENABLED: 'false' },
    cacheTtlMs: 60_000,
  });

  const identity: RequesterIdentity = {
    role: 'standard_user',
    uid: 'user-a',
    email: null,
    isSuperAdmin: false,
    tenantId: 'tenant-a',
  };

  const responses = await Promise.all(
    Array.from({ length: 20 }, (_, i) => {
      const { res, state } = makeMockResponse();
      return Promise.resolve(
        handler(
          {
            params: { z: '14', x: String(9030 + (i % 2)), y: '9837' },
            auth: { decodedToken: { uid: 'user-a' }, identity },
          } as unknown as Request,
          res,
          () => undefined
        )
      ).then(() => state);
    })
  );

  assert.equal(
    propertyQueryCount,
    1,
    '20 concurrent requests must coalesce into 1 property_data query'
  );
  assert.equal(erfsQueryCount, 1, '20 concurrent requests must coalesce into 1 erfs query');
  assert.equal(
    responses.every((r) => r.statusCode === 200 || r.statusCode === 204),
    true
  );
});

// ---------------------------------------------------------------------------
// 6. Server route mounting contract: all tenant overlay & fallback routes guarded by requireAuth()
// ---------------------------------------------------------------------------
test('6. server.ts mounts tenant overlay and properties fallback routes behind requireAuth()', () => {
  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');

  for (const route of [
    '/api/tiles/properties/:z/:x/:y.pbf',
    '/api/tiles/tenant-overlay/descriptor',
    '/api/tiles/tenant-overlay/rebuild',
  ]) {
    const idx = serverSrc.indexOf(`'${route}'`);
    assert.notEqual(idx, -1, `${route} must be mounted in server.ts`);
    const slice = serverSrc.slice(idx, idx + 220);
    assert.match(slice, /requireAuth\(\)/, `${route} must be guarded by requireAuth()`);
  }

  // Ensure extractTenantOverlayFeatures rejects invalid tenantId
  assert.rejects(() => extractTenantOverlayFeatures(createInMemoryFirestore().db, '../bad'));
});
