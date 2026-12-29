/**
 * ============================================================
 * FILE: src/server/routes/processGeojsonRoute.test.ts
 * PURPOSE:
 *   Integration tests for `POST /api/process-geojson`
 *   (`src/server/routes/processGeojsonRoute.ts`):
 *   - Verifies `invalidateLayerTileCache` runs for the written `layerId`
 *     after Firestore persistence completes
 *   - Verifies coalesced `tile_recompute` enqueueing when tenant parcel
 *     collections (`erfs`, `property_data`) are modified
 *   - Verifies strict cross-tenant 403 isolation
 *
 * RESPONSIBILITIES:
 *   - Mount `createProcessGeojsonHandler` on an Express test app
 *   - Assert cache invalidation order (after persistence) and scope
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Created to verify POST /api/process-geojson cache
 *     invalidation and tenant overlay rebuild wiring.
 * ============================================================
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import { createProcessGeojsonHandler } from './processGeojsonRoute.ts';
import {
  buildLayerTileCacheKey,
  setTileCacheEntry,
} from '../http/tileCache.ts';
import {
  buildPendingTileRecomputeJobId,
  type FirestoreDbLike,
} from '../../backend/tenantOverlayWorker.ts';

function createMockDb(initialLayers: Record<string, Record<string, unknown>> = {}) {
  const collections = new Map<string, Map<string, Record<string, unknown>>>();
  collections.set('imported_geojson', new Map(Object.entries(initialLayers)));
  collections.set('_jobs', new Map());
  const eventLog: string[] = [];

  const getCol = (name: string) => {
    let col = collections.get(name);
    if (!col) {
      col = new Map();
      collections.set(name, col);
    }
    return col;
  };

  const db: FirestoreDbLike = {
    collection(name: string) {
      const col = getCol(name);
      return {
        where() {
          return this;
        },
        limit() {
          return this;
        },
        async get() {
          return { docs: [] };
        },
        doc(id: string) {
          return {
            async get() {
              const found = col.get(id);
              return {
                id,
                exists: Boolean(found),
                data: () => (found ? { ...found } : undefined),
              };
            },
            async set(data: Record<string, unknown>) {
              eventLog.push(`set:${name}/${id}`);
              col.set(id, { ...data });
            },
            async update(patch: Record<string, unknown>) {
              eventLog.push(`update:${name}/${id}`);
              const existing = col.get(id) ?? {};
              col.set(id, { ...existing, ...patch });
            },
          };
        },
        async add(data: Record<string, unknown>) {
          const id = `doc-${col.size + 1}`;
          col.set(id, { ...data });
          return { id };
        },
      };
    },
  };

  return { db, collections, eventLog };
}

test('POST /api/process-geojson invalidates tileCache for written layerId after persistence and enqueues tile_recompute for parcel collections', async () => {
  const { db, collections, eventLog } = createMockDb({
    'layer-123': { tenantId: 'tenant-a', status: 'pending' },
    'layer-other-tenant': { tenantId: 'tenant-b', status: 'pending' },
  });

  const tileCache: Record<string, unknown> = {};
  const tenantKey = buildLayerTileCacheKey('layer-123', false, 'tenant-a');
  const superKey = buildLayerTileCacheKey('layer-123', true, null);
  const unrelatedKey = buildLayerTileCacheKey('layer-keep', false, 'tenant-a');
  setTileCacheEntry(tileCache, tenantKey, { stale: true }, 60_000);
  setTileCacheEntry(tileCache, superKey, { stale: true }, 60_000);
  setTileCacheEntry(tileCache, unrelatedKey, { keep: true }, 60_000);

  const invalidatedCalls: string[][] = [];
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).auth = {
      identity: {
        uid: 'user-a',
        role: 'tenant_admin',
        isSuperAdmin: false,
        tenantId: 'tenant-a',
      },
    };
    next();
  });
  app.post(
    '/api/process-geojson',
    createProcessGeojsonHandler({
      getDb: () => db,
      getAdminApp: () => ({ name: 'test' }),
      tileCache,
      serverTimestamp: () => 'SERVER_TS',
      invalidateLayerCache: (cache, layerIds) => {
        eventLog.push(`invalidate:${layerIds.join(',')}`);
        invalidatedCalls.push([...layerIds]);
        // Delegate to real invalidation behavior
        let removed = 0;
        for (const key of Object.keys(cache)) {
          if (layerIds.some((id) => key.startsWith(`layer_${id}_`) || key === id)) {
            delete cache[key];
            removed += 1;
          }
        }
        return removed;
      },
      logger: { log: () => undefined, warn: () => undefined, error: () => undefined },
    }),
  );

  const srv = http.createServer(app);
  srv.listen(0);
  await new Promise<void>((resolve) => srv.once('listening', resolve));
  const { port } = srv.address() as { port: number };
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Authorized write with targetCollection: 'property_data'
    const res = await fetch(`${baseUrl}/api/process-geojson`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        layerId: 'layer-123',
        tenantId: 'tenant-a',
        targetCollection: 'property_data',
        geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: null, properties: {} }] },
      }),
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as { success: boolean; overlayRecomputeQueued: boolean };
    assert.equal(body.success, true);
    assert.equal(body.overlayRecomputeQueued, true);

    // Persistence happened BEFORE invalidation
    const updateIdx = eventLog.indexOf('update:imported_geojson/layer-123');
    const invalidateIdx = eventLog.indexOf('invalidate:layer-123');
    assert.ok(updateIdx >= 0, 'layer update must occur');
    assert.ok(invalidateIdx > updateIdx, 'invalidateLayerTileCache must run after persistence completes');

    assert.deepEqual(invalidatedCalls, [['layer-123']]);
    assert.equal(tenantKey in tileCache, false, 'tenant tile cache entry must be invalidated');
    assert.equal(superKey in tileCache, false, 'super_admin tile cache entry must be invalidated');
    assert.equal(unrelatedKey in tileCache, true, 'unrelated layer cache entry must remain intact');

    // Coalesced tile_recompute job enqueued for tenant-a
    const queuedJob = collections.get('_jobs')?.get(buildPendingTileRecomputeJobId('tenant-a'));
    assert.ok(queuedJob);
    assert.equal(queuedJob.type, 'tile_recompute');
    assert.equal(queuedJob.tenantId, 'tenant-a');
    assert.equal(queuedJob.status, 'pending');

    // 2. Cross-tenant rejection (403) must not invalidate or enqueue
    const crossRes = await fetch(`${baseUrl}/api/process-geojson`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        layerId: 'layer-other-tenant',
        tenantId: 'tenant-b',
        geojson: { type: 'FeatureCollection', features: [] },
      }),
    });
    assert.equal(crossRes.status, 403);
    assert.equal(invalidatedCalls.length, 1);
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
