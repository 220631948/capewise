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
  buildNextTileRecomputeJobId,
  buildPendingTileRecomputeJobId,
  createAzureTenantOverlayBlobStore,
  enqueueTileRecomputeJob,
  ERFS_OVERLAY_FIELDS,
  extractTenantOverlayFeatures,
  processPendingTileRecomputeJobs,
  PROPERTY_DATA_OVERLAY_FIELDS,
  type AzureStorageBlobModuleLike,
  type FirestoreCollectionLike,
  type FirestoreDbLike,
  type FirestoreDocLike,
  type FirestoreQueryLike,
} from '../src/backend/tenantOverlayWorker';
import {
  createRecomputeTilesHandler,
  createTenantOverlayDescriptorHandler,
  createTenantOverlayRebuildHandler,
} from '../src/server/routes/tenantOverlayRoutes';
import {
  buildPropertiesTileCacheKey,
  invalidateTenantTileCache,
  setTileCacheEntry,
} from '../src/server/http/tileCache';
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
      docs.map((d) => ({ id: d.id, data: { ...d.data } })),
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
      limitCount?: number,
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
          }),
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
  assert.match(blobPath, /^tenants\/tenant-a\/overlays\/properties-v20261221T100000Z-[a-f0-9]{8}\.geojson$/);
  assert.equal(uploaded.contentType, 'application/geo+json');

  const parsedGeoJson = JSON.parse(uploaded.payload.toString('utf8')) as GeoJSON.FeatureCollection;
  assert.equal(parsedGeoJson.features.length, 2, 'only valid tenant-a features (excluding Null Island and tenant-b)');
  assert.deepEqual(
    parsedGeoJson.features.map((f) => f.properties?.id),
    ['erf-a-1', 'prop-a-valid'],
  );
  assert.equal(
    parsedGeoJson.features.every((f) => f.properties?.tenantId === 'tenant-a'),
    true,
  );

  // Verify Firestore queries included server-side tenantId filters (no full scans)
  const propQueries = queryLog.filter((q) => q.collection === 'property_data');
  const erfQueries = queryLog.filter((q) => q.collection === 'erfs');
  assert.equal(propQueries.length, 1);
  assert.equal(erfQueries.length, 1);
  assert.deepEqual(propQueries[0].filters, [['tenantId', '==', 'tenant-a']]);
  assert.deepEqual(erfQueries[0].filters, [['tenantId', '==', 'tenant-a']]);

  // Verify manifest stored in Firestore is credential-free and matches SHA-256
  const manifestSnap = await db.collection('tenants/tenant-a/tile_artifacts').doc('properties_overlay').get();
  const manifest = manifestSnap.data() as unknown as TenantOverlayManifest;
  assert.equal(manifest.tenantId, 'tenant-a');
  assert.equal(manifest.blobPath, blobPath);
  assert.equal(manifest.featureCount, 2);
  assert.equal(
    manifest.sha256,
    crypto.createHash('sha256').update(uploaded.payload).digest('hex'),
  );
  assert.equal(/sig=|AccountKey|sv=/i.test(JSON.stringify(manifest)), false);

  // Both deduplicated jobs marked completed
  const jobs = collections.get('_jobs') ?? [];
  assert.equal(jobs.every((j) => j.data.status === 'completed' && j.data.artifactPath === blobPath), true);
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
    'tenant-b',
  );

  const descriptorHandler = createTenantOverlayDescriptorHandler({
    getDb: () => db,
    getAzureStorageConfig: () => ({
      connectionString: 'DefaultEndpointsProtocol=https;AccountName=capewisefddev;AccountKey=secret-never-leak',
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
  await requireAuth(
    { headers: {} } as unknown as Request,
    unauthRes.res,
    () => {
      nextCalled = true;
    },
  );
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
    () => undefined,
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
    () => undefined,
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
    () => undefined,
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
  await db.collection('tenants/tenant-a/tile_artifacts').doc('properties_overlay').set({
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
    () => undefined,
  );
  assert.equal(tamperedRes.state.statusCode, 403);
  assert.equal((tamperedRes.state.body as { code: string }).code, 'TENANT_FORBIDDEN');

  // 3f. Path confinement helper rejects traversal and cross-tenant prefixes
  assert.throws(() => assertTenantOverlayBlobPath('tenant-a', '../tenant-b/overlays/properties-v1.geojson'));
  assert.throws(() => assertTenantOverlayBlobPath('tenant-a', 'tenants/tenant-b/overlays/properties-v1.geojson'));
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
        identity: { role: 'standard_user', uid: 'user-a', email: null, isSuperAdmin: false, tenantId: 'tenant-a' },
      },
    } as unknown as Request,
    res,
    () => undefined,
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
          () => undefined,
        ),
      ).then(() => state);
    }),
  );

  assert.equal(propertyQueryCount, 1, '20 concurrent requests must coalesce into 1 property_data query');
  assert.equal(erfsQueryCount, 1, '20 concurrent requests must coalesce into 1 erfs query');
  assert.equal(
    responses.every((r) => r.statusCode === 200 || r.statusCode === 204),
    true,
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

// ---------------------------------------------------------------------------
// Helpers for projected pagination + WriteBatch Firestore test double
// ---------------------------------------------------------------------------
function projectDocData(
  data: Record<string, unknown>,
  fields?: readonly string[],
): Record<string, unknown> {
  if (!fields || fields.length === 0) return { ...data };
  const projected: Record<string, unknown> = {};
  for (const fieldPath of fields) {
    const parts = fieldPath.split('.');
    let src: unknown = data;
    for (const part of parts) {
      if (src && typeof src === 'object' && part in (src as Record<string, unknown>)) {
        src = (src as Record<string, unknown>)[part];
      } else {
        src = undefined;
        break;
      }
    }
    if (src === undefined) continue;
    let dst = projected;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const part = parts[i];
      if (!dst[part] || typeof dst[part] !== 'object') {
        dst[part] = {};
      }
      dst = dst[part] as Record<string, unknown>;
    }
    dst[parts[parts.length - 1]] = src;
  }
  return projected;
}

interface PaginatedQueryLogEntry {
  collection: string;
  filters: Array<[string, string, unknown]>;
  selectedFields?: string[];
  orderByField?: string;
  startAfterId?: string;
  limitCount?: number;
  returnedCount: number;
}

function createPaginatedBatchFirestore(initial: Record<string, StoredDoc[]> = {}) {
  const collections = new Map<string, StoredDoc[]>();
  for (const [name, docs] of Object.entries(initial)) {
    collections.set(
      name,
      docs.map((d) => ({ id: d.id, data: { ...d.data } })),
    );
  }

  const queryLog: PaginatedQueryLogEntry[] = [];
  const batchCommits: Array<{ size: number }> = [];
  let directRefUpdates = 0;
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

    const makeQuery = (state: {
      filters: Array<[string, string, unknown]>;
      selectedFields?: string[];
      orderByField?: string;
      startAfterId?: string;
      limitCount?: number;
    }): FirestoreQueryLike => ({
      where(field, op, value) {
        return makeQuery({ ...state, filters: [...state.filters, [field, op, value]] });
      },
      select(...fields) {
        return makeQuery({ ...state, selectedFields: [...fields] });
      },
      orderBy(field) {
        return makeQuery({ ...state, orderByField: field });
      },
      startAfter(cursor) {
        const cursorId =
          typeof cursor === 'object' && cursor !== null && 'id' in cursor
            ? String((cursor as { id: unknown }).id)
            : String(cursor);
        return makeQuery({ ...state, startAfterId: cursorId });
      },
      limit(count) {
        return makeQuery({ ...state, limitCount: count });
      },
      async get() {
        let matched = getList().filter((entry) =>
          state.filters.every(([field, op, val]) => {
            if (op === '==') return entry.data[field] === val;
            return true;
          }),
        );
        if (state.orderByField === '__name__') {
          matched = [...matched].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
        }
        if (state.startAfterId !== undefined) {
          matched = matched.filter((entry) => entry.id > state.startAfterId!);
        }
        if (typeof state.limitCount === 'number') {
          matched = matched.slice(0, state.limitCount);
        }
        queryLog.push({
          collection: collectionName,
          filters: [...state.filters],
          selectedFields: state.selectedFields ? [...state.selectedFields] : undefined,
          orderByField: state.orderByField,
          startAfterId: state.startAfterId,
          limitCount: state.limitCount,
          returnedCount: matched.length,
        });
        const docs: FirestoreDocLike[] = matched.map((entry) => ({
          id: entry.id,
          exists: true,
          data: () => projectDocData(entry.data, state.selectedFields),
          ref: {
            async update(patch: Record<string, unknown>) {
              directRefUpdates += 1;
              Object.assign(entry.data, patch);
            },
            __entry: entry,
          } as unknown as NonNullable<FirestoreDocLike['ref']>,
        }));
        return {
          docs,
          forEach(cb) {
            docs.forEach(cb);
          },
        };
      },
    });

    const baseQuery = makeQuery({ filters: [] });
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
    batch() {
      const pending: Array<{ ref: NonNullable<FirestoreDocLike['ref']>; patch: Record<string, unknown> }> = [];
      return {
        update(ref, data) {
          pending.push({ ref, patch: { ...data } });
        },
        async commit() {
          batchCommits.push({ size: pending.length });
          for (const item of pending) {
            const entry = (item.ref as unknown as { __entry?: StoredDoc }).__entry;
            if (entry) {
              Object.assign(entry.data, item.patch);
            } else {
              await item.ref.update(item.patch);
            }
          }
        },
      };
    },
  };

  return {
    db,
    collections,
    queryLog,
    batchCommits,
    getDirectRefUpdates: () => directRefUpdates,
  };
}

// ---------------------------------------------------------------------------
// 7. Projected cursor pagination produces identical GeoJSON + SHA-256 digest
// ---------------------------------------------------------------------------
test('7. extractTenantOverlayFeatures paginates with field projection and matches full-snapshot SHA-256', async () => {
  const propertyDocs: StoredDoc[] = Array.from({ length: 5 }, (_, i) => ({
    id: `prop-${String(i + 1).padStart(2, '0')}`,
    data: {
      tenantId: 'tenant-paginated',
      erfNumber: `ERF-${100 + i}`,
      valuation: { estimatedValue: 1_000_000 + i * 250_000, modelBreakdown: 'x'.repeat(200) },
      risk: { totalScore: 10 + i, heavyMatrix: [1, 2, 3, 4] },
      forecast: { fiveYearSeries: Array.from({ length: 20 }, () => 123456) },
      rental: { yieldPct: 7.5 },
      segmentation: { cluster: 'prime' },
      propertyType: 'Residential',
      ...(i % 2 === 0
        ? { coordinates: CAPE_TOWN_POLYGON }
        : { location: { lat: -33.9249 - i * 0.001, lng: 18.4241 + i * 0.001 } }),
    },
  }));
  // Add a cross-tenant doc and a Null Island doc to verify isolation & filtering across pages
  propertyDocs.push(
    {
      id: 'prop-99-other',
      data: { tenantId: 'tenant-other', erfNumber: 'SECRET', coordinates: CAPE_TOWN_POLYGON },
    },
    {
      id: 'prop-00-null',
      data: { tenantId: 'tenant-paginated', erfNumber: 'NULL', location: { lat: 0, lng: 0 } },
    },
  );

  // Exact multiple of pageSize (4 docs, pageSize=2) to verify termination on empty trailing page
  const erfDocs: StoredDoc[] = Array.from({ length: 4 }, (_, i) => ({
    id: `erf-${String(i + 1).padStart(2, '0')}`,
    data: {
      tenantId: 'tenant-paginated',
      erfNumber: `C-ERF-${i + 1}`,
      valuationZar: 2_000_000 + i * 100_000,
      propertyType: 'Commercial',
      allotmentArea: 'Green Point',
      owner: 'Sensitive Owner Name',
      municipality: 'City of Cape Town',
      coordinates: CAPE_TOWN_POLYGON,
    },
  }));

  const paginated = createPaginatedBatchFirestore({
    property_data: propertyDocs,
    erfs: erfDocs,
  });
  const unpaginated = createInMemoryFirestore({
    property_data: propertyDocs,
    erfs: erfDocs,
  });

  const paginatedGeoJson = await extractTenantOverlayFeatures(paginated.db, 'tenant-paginated', {
    pageSize: 2,
  });
  const baselineGeoJson = await extractTenantOverlayFeatures(unpaginated.db, 'tenant-paginated');

  // Identical GeoJSON and SHA-256 digest
  assert.deepEqual(paginatedGeoJson, baselineGeoJson);
  const paginatedSha = crypto
    .createHash('sha256')
    .update(Buffer.from(JSON.stringify(paginatedGeoJson), 'utf8'))
    .digest('hex');
  const baselineSha = crypto
    .createHash('sha256')
    .update(Buffer.from(JSON.stringify(baselineGeoJson), 'utf8'))
    .digest('hex');
  assert.equal(paginatedSha, baselineSha);
  assert.equal(paginatedGeoJson.features.length, 9);

  // Verify pagination and field projection queries
  const propQueries = paginated.queryLog.filter((q) => q.collection === 'property_data');
  const erfQueries = paginated.queryLog.filter((q) => q.collection === 'erfs');

  // 6 tenant-paginated property_data docs (5 valid + 1 Null Island) with pageSize=2 -> 4 pages (2, 2, 2, 0)
  assert.equal(propQueries.length, 4);
  assert.deepEqual(
    propQueries.map((q) => q.returnedCount),
    [2, 2, 2, 0],
  );
  assert.equal(propQueries[0].startAfterId, undefined);
  assert.equal(propQueries[1].startAfterId, 'prop-01');
  assert.equal(propQueries[2].startAfterId, 'prop-03');
  assert.equal(propQueries[3].startAfterId, 'prop-05');
  for (const q of propQueries) {
    assert.deepEqual(q.filters, [['tenantId', '==', 'tenant-paginated']]);
    assert.deepEqual(q.selectedFields, [...PROPERTY_DATA_OVERLAY_FIELDS]);
    assert.equal(q.orderByField, '__name__');
    assert.equal(q.limitCount, 2);
  }

  // 4 tenant-paginated erfs docs with pageSize=2 -> 3 pages (2, 2, 0)
  assert.equal(erfQueries.length, 3);
  assert.deepEqual(
    erfQueries.map((q) => q.returnedCount),
    [2, 2, 0],
  );
  for (const q of erfQueries) {
    assert.deepEqual(q.filters, [['tenantId', '==', 'tenant-paginated']]);
    assert.deepEqual(q.selectedFields, [...ERFS_OVERLAY_FIELDS]);
    assert.equal(q.orderByField, '__name__');
    assert.equal(q.limitCount, 2);
  }
});

// ---------------------------------------------------------------------------
// 8. Bounded concurrency without head-of-line blocking + failure isolation
// ---------------------------------------------------------------------------
test('8. processPendingTileRecomputeJobs runs tenants with bounded concurrency, no head-of-line blocking, and failure isolation', async () => {
  const { db, collections, batchCommits, getDirectRefUpdates } = createPaginatedBatchFirestore({
    property_data: [
      { id: 'p-slow', data: { tenantId: 'tenant-slow', coordinates: CAPE_TOWN_POLYGON } },
      { id: 'p-fast-1', data: { tenantId: 'tenant-fast-1', coordinates: CAPE_TOWN_POLYGON } },
      { id: 'p-fail', data: { tenantId: 'tenant-fail', coordinates: CAPE_TOWN_POLYGON } },
      { id: 'p-fast-2', data: { tenantId: 'tenant-fast-2', coordinates: CAPE_TOWN_POLYGON } },
    ],
    _jobs: [
      { id: 'job-invalid-1', data: { type: 'tile_recompute', tenantId: '../bad', status: 'pending' } },
      { id: 'job-invalid-2', data: { type: 'tile_recompute', tenantId: '', status: 'pending' } },
      { id: 'job-slow', data: { type: 'tile_recompute', tenantId: 'tenant-slow', status: 'pending' } },
      { id: 'job-fast-1a', data: { type: 'tile_recompute', tenantId: 'tenant-fast-1', status: 'pending' } },
      { id: 'job-fast-1b', data: { type: 'tile_recompute', tenantId: 'tenant-fast-1', status: 'pending' } },
      { id: 'job-fail', data: { type: 'tile_recompute', tenantId: 'tenant-fail', status: 'pending' } },
      { id: 'job-fast-2', data: { type: 'tile_recompute', tenantId: 'tenant-fast-2', status: 'pending' } },
    ],
  });

  let activeUploads = 0;
  let maxObservedConcurrency = 0;
  const completionOrder: string[] = [];
  const errors: string[] = [];

  const result = await processPendingTileRecomputeJobs(
    {
      db,
      blobStore: {
        async upload(blobPath) {
          activeUploads += 1;
          maxObservedConcurrency = Math.max(maxObservedConcurrency, activeUploads);
          try {
            if (blobPath.includes('/tenant-slow/')) {
              await new Promise((r) => setTimeout(r, 80));
              completionOrder.push('tenant-slow');
            } else if (blobPath.includes('/tenant-fail/')) {
              await new Promise((r) => setTimeout(r, 15));
              throw new Error('simulated blob upload failure');
            } else if (blobPath.includes('/tenant-fast-1/')) {
              await new Promise((r) => setTimeout(r, 10));
              completionOrder.push('tenant-fast-1');
            } else if (blobPath.includes('/tenant-fast-2/')) {
              await new Promise((r) => setTimeout(r, 10));
              completionOrder.push('tenant-fast-2');
            }
          } finally {
            activeUploads -= 1;
          }
        },
      },
      logger: {
        info: () => undefined,
        warn: () => undefined,
        error: (_msg: unknown, detail?: unknown) => errors.push(String(detail ?? _msg)),
      },
    },
    { maxConcurrentTenants: 2 },
  );

  // Bounded concurrency cap respected (never exceeded 2, actually reached 2)
  assert.equal(maxObservedConcurrency, 2);

  // Fast tenants completed before slow tenant finished (no head-of-line blocking)
  assert.ok(
    completionOrder.indexOf('tenant-fast-1') < completionOrder.indexOf('tenant-slow'),
    `expected tenant-fast-1 to finish before tenant-slow, got order: ${completionOrder.join(', ')}`,
  );
  assert.ok(
    completionOrder.indexOf('tenant-fast-2') < completionOrder.indexOf('tenant-slow'),
    `expected tenant-fast-2 to finish before tenant-slow, got order: ${completionOrder.join(', ')}`,
  );

  // Failure isolated: 3 tenants succeeded (4 jobs), 1 tenant failed (1 job) + 2 invalid jobs = 3 failed jobs
  assert.equal(result.completedJobs, 4);
  assert.equal(result.failedJobs, 3);
  assert.deepEqual([...result.processedTenants].sort(), ['tenant-fast-1', 'tenant-fast-2', 'tenant-slow']);
  assert.equal(errors.length, 1);
  assert.match(errors[0], /simulated blob upload failure/);

  // All job updates committed via Firestore WriteBatch, zero sequential ref.update() calls
  assert.equal(getDirectRefUpdates(), 0, 'all job status updates should use db.batch() when available');
  // 1 batch for 2 invalid jobs + 2 batches per tenant (processing + completed/failed) = 9 batch commits
  assert.equal(batchCommits.length, 9);
  assert.equal(batchCommits[0].size, 2, 'invalid jobs must be marked failed in a single batch commit');

  const jobs = collections.get('_jobs') ?? [];
  const byId = new Map(jobs.map((j) => [j.id, j.data]));
  assert.equal(byId.get('job-invalid-1')?.status, 'failed');
  assert.equal(byId.get('job-invalid-2')?.status, 'failed');
  assert.equal(byId.get('job-fail')?.status, 'failed');
  assert.equal(byId.get('job-slow')?.status, 'completed');
  assert.equal(byId.get('job-fast-1a')?.status, 'completed');
  assert.equal(byId.get('job-fast-1b')?.status, 'completed');
  assert.equal(byId.get('job-fast-2')?.status, 'completed');
});

// ---------------------------------------------------------------------------
// 9. Azure Blob ContainerClient caching and reuse across concurrent & sequential uploads
// ---------------------------------------------------------------------------
test('9. createAzureTenantOverlayBlobStore imports SDK and creates ContainerClient once per store instance', async () => {
  let sdkImportCount = 0;
  let serviceCreateCount = 0;
  let containerCreateCount = 0;
  const uploadedPaths: string[] = [];

  const mockSdk: AzureStorageBlobModuleLike = {
    BlobServiceClient: {
      fromConnectionString(_connStr: string) {
        serviceCreateCount += 1;
        return {
          getContainerClient(_container: string) {
            containerCreateCount += 1;
            return {
              getBlockBlobClient(blobPath: string) {
                return {
                  async uploadData(_data: Buffer) {
                    uploadedPaths.push(blobPath);
                  },
                };
              },
            };
          },
        };
      },
    },
  };

  const store = createAzureTenantOverlayBlobStore({
    connectionString: 'UseDevelopmentStorage=true',
    container: 'app-uploads',
    loadSdk: async () => {
      sdkImportCount += 1;
      await new Promise((r) => setTimeout(r, 10));
      return mockSdk;
    },
  });

  // 3 concurrent cold-start uploads + 2 subsequent uploads
  await Promise.all([
    store.upload('tenants/t1/overlays/properties-v1.geojson', Buffer.from('{}'), 'application/geo+json'),
    store.upload('tenants/t2/overlays/properties-v1.geojson', Buffer.from('{}'), 'application/geo+json'),
    store.upload('tenants/t3/overlays/properties-v1.geojson', Buffer.from('{}'), 'application/geo+json'),
  ]);
  await store.upload('tenants/t1/overlays/properties-v2.geojson', Buffer.from('{}'), 'application/geo+json');
  await store.upload('tenants/t2/overlays/properties-v2.geojson', Buffer.from('{}'), 'application/geo+json');

  assert.equal(sdkImportCount, 1, 'SDK should be dynamically imported once per store instance');
  assert.equal(serviceCreateCount, 1, 'BlobServiceClient should be constructed once per store instance');
  assert.equal(containerCreateCount, 1, 'ContainerClient should be constructed once per store instance');
  assert.equal(uploadedPaths.length, 5);

  // Verify cache resets on init failure so subsequent uploads can recover
  let shouldFail = true;
  let retryImportCount = 0;
  const flakyStore = createAzureTenantOverlayBlobStore({
    connectionString: 'UseDevelopmentStorage=true',
    container: 'app-uploads',
    loadSdk: async () => {
      retryImportCount += 1;
      if (shouldFail) {
        shouldFail = false;
        throw new Error('transient import error');
      }
      return mockSdk;
    },
  });

  await assert.rejects(
    () => flakyStore.upload('tenants/t1/overlays/properties-v1.geojson', Buffer.from('{}'), 'application/geo+json'),
    /transient import error/,
  );
  await flakyStore.upload('tenants/t1/overlays/properties-v1.geojson', Buffer.from('{}'), 'application/geo+json');
  assert.equal(retryImportCount, 2, 'store should recover and retry SDK init after a failed init');
});

// ---------------------------------------------------------------------------
// 10. Coalesced enqueueTileRecomputeJob bounds _jobs writes under bursts
// ---------------------------------------------------------------------------
test('10. enqueueTileRecomputeJob coalesces rapid repeated writes per tenant into bounded _jobs entries', async () => {
  const { db, collections } = createInMemoryFirestore();

  const results = [];
  for (let i = 0; i < 100; i += 1) {
    results.push(
      await enqueueTileRecomputeJob(db, 'tenant-burst', { reason: `parcel_write_${i}` }),
    );
  }

  const jobs = collections.get('_jobs') ?? [];
  assert.equal(jobs.length, 1, '100 rapid enqueues for one tenant must coalesce into 1 _jobs doc');
  assert.equal(jobs[0].id, buildPendingTileRecomputeJobId('tenant-burst'));
  assert.equal(jobs[0].data.status, 'pending');
  assert.equal(results[0].coalesced, false);
  assert.equal(results.slice(1).every((r) => r.coalesced === true), true);

  // If primary is processing, a follow-up enqueue uses the secondary next slot without clobbering primary
  jobs[0].data.status = 'processing';
  const followUp = await enqueueTileRecomputeJob(db, 'tenant-burst', { reason: 'during_build' });
  assert.equal(followUp.jobId, buildNextTileRecomputeJobId('tenant-burst'));
  assert.equal(followUp.coalesced, false);
  assert.equal((collections.get('_jobs') ?? []).length, 2);
  assert.equal(jobs[0].data.status, 'processing');
});

// ---------------------------------------------------------------------------
// 11. Worker invokes onOverlayPublished cache-invalidation callback after publish
// ---------------------------------------------------------------------------
test('11. processPendingTileRecomputeJobs invokes onOverlayPublished callback to clear stale tile caches', async () => {
  const { db } = createInMemoryFirestore({
    property_data: [
      { id: 'p-1', data: { tenantId: 'tenant-fresh', erfNumber: '42', coordinates: CAPE_TOWN_POLYGON } },
    ],
    _jobs: [
      { id: 'job-fresh-1', data: { type: 'tile_recompute', tenantId: 'tenant-fresh', status: 'pending' } },
    ],
  });

  const tileCache: Record<string, unknown> = {};
  const tenantPropKey = buildPropertiesTileCacheKey(false, 'tenant-fresh');
  const otherTenantPropKey = buildPropertiesTileCacheKey(false, 'tenant-other');
  const superPropKey = buildPropertiesTileCacheKey(true, null);
  setTileCacheEntry(tileCache, tenantPropKey, { stale: true }, 60_000);
  setTileCacheEntry(tileCache, otherTenantPropKey, { keep: true }, 60_000);
  setTileCacheEntry(tileCache, superPropKey, { stale: true }, 60_000);

  let propertyTileServiceCleared = 0;
  const publishedEvents: Array<{ tenantId: string; version: string }> = [];

  const result = await processPendingTileRecomputeJobs({
    db,
    blobStore: { async upload() {} },
    now: () => new Date('2026-12-29T10:30:00.000Z'),
    onOverlayPublished: ({ tenantId, manifest }) => {
      publishedEvents.push({ tenantId, version: manifest.version });
      propertyTileServiceCleared += 1;
      invalidateTenantTileCache(tileCache, tenantId);
    },
  });

  assert.deepEqual(result.processedTenants, ['tenant-fresh']);
  assert.equal(result.completedJobs, 1);
  assert.equal(publishedEvents.length, 1);
  assert.equal(publishedEvents[0].tenantId, 'tenant-fresh');
  assert.equal(propertyTileServiceCleared, 1);
  assert.equal(tenantPropKey in tileCache, false, 'published tenant property tile cache must be cleared');
  assert.equal(superPropKey in tileCache, false, 'super_admin property tile cache must be cleared');
  assert.equal(otherTenantPropKey in tileCache, true, 'unrelated tenant property tile cache must remain');
});

// ---------------------------------------------------------------------------
// 12. POST /api/recompute-tiles enqueues real _jobs, invalidates local caches, & enforces 403
// ---------------------------------------------------------------------------
test('12. Integration: POST /api/recompute-tiles enqueues real tile_recompute job, invalidates local caches, and enforces cross-tenant 403', async () => {
  const { db, collections } = createInMemoryFirestore();
  const invalidatedTenants: string[] = [];
  const handler = createRecomputeTilesHandler({
    getDb: () => db,
    onRecomputeQueued: (tenantId) => {
      invalidatedTenants.push(tenantId);
    },
  });

  const tenantAIdentity: RequesterIdentity = {
    role: 'tenant_admin',
    uid: 'user-a',
    email: 'a@example.test',
    isSuperAdmin: false,
    tenantId: 'tenant-a',
  };

  // Cross-tenant attempt -> 403
  const crossRes = makeMockResponse();
  await handler(
    {
      body: { tenantId: 'tenant-b', dataCollection: 'wcgp_cadastre' },
      auth: { decodedToken: { uid: 'user-a' }, identity: tenantAIdentity },
    } as unknown as Request,
    crossRes.res,
    () => undefined,
  );
  assert.equal(crossRes.state.statusCode, 403);
  assert.equal((collections.get('_jobs') ?? []).length, 0);
  assert.equal(invalidatedTenants.length, 0);

  // Authorized tenant -> 202 + real _jobs document + local cache invalidation
  const okRes = makeMockResponse();
  await handler(
    {
      body: { tenantId: 'tenant-a', dataCollection: 'wcgp_cadastre' },
      auth: { decodedToken: { uid: 'user-a' }, identity: tenantAIdentity },
    } as unknown as Request,
    okRes.res,
    () => undefined,
  );
  assert.equal(okRes.state.statusCode, 202);
  const body = okRes.state.body as { success: boolean; jobId: string; tenantId: string; status: string };
  assert.equal(body.success, true);
  assert.equal(body.tenantId, 'tenant-a');
  assert.equal(body.status, 'pending');
  assert.deepEqual(invalidatedTenants, ['tenant-a']);

  // Verify server.ts wires /api/recompute-tiles without setTimeout and wires worker onOverlayPublished
  const serverSrc = readFileSync(new URL('../server.ts', import.meta.url), 'utf8');
  const routeIdx = serverSrc.indexOf("'/api/recompute-tiles'");
  assert.notEqual(routeIdx, -1, '/api/recompute-tiles must be mounted in server.ts');
  const routeSlice = serverSrc.slice(routeIdx, routeIdx + 350);
  assert.match(routeSlice, /requireAuth\(\)/);
  assert.match(routeSlice, /createRecomputeTilesHandler/);
  assert.equal(routeSlice.includes('setTimeout'), false, 'POST /api/recompute-tiles must not use detached setTimeout');
  assert.match(serverSrc, /onOverlayPublished:/);
});
