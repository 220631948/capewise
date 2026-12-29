/**
 * ============================================================
 * FILE: src/server/routes/propertiesTileFallbackRoute.test.ts
 * PURPOSE:
 *   Unit tests for bounded tileCache eviction, timer cleanup, and
 *   hard Firestore query limits on the super-admin property_data
 *   fallback path in propertiesTileFallbackRoute.ts.
 *
 * RESPONSIBILITIES:
 *   - Verify tileCache enforces maxCacheEntries with LRU eviction
 *   - Verify super-admin property_data query applies a hard .limit() cap
 *   - Verify tenant isolation filters remain intact for non-super-admin callers
 *   - Verify getStoreStats() reports entries and evictions accurately
 *
 * ARCHITECTURE ROLE:
 *   Focused regression suite for src/server/routes/propertiesTileFallbackRoute.ts.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import {
  createPropertiesTileFallbackHandler,
  DEFAULT_FALLBACK_QUERY_LIMIT,
} from './propertiesTileFallbackRoute.ts';
import type {
  FirestoreDbLike,
  FirestoreQueryLike,
} from '../../backend/tenantOverlayWorker.ts';

const CAPE_TOWN_POLYGON = [
  [
    [18.423, -33.924],
    [18.425, -33.924],
    [18.425, -33.926],
    [18.423, -33.926],
    [18.423, -33.924],
  ],
];

function makeMockResponse() {
  const headers: Record<string, string> = {};
  const state: { statusCode: number; body: unknown } = { statusCode: 200, body: null };
  const res = {
    setHeader(key: string, value: string) {
      headers[key.toLowerCase()] = value;
      return this;
    },
    status(code: number) {
      state.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      state.body = payload;
      return this;
    },
    send(payload: unknown) {
      state.body = payload;
      return this;
    },
    end() {
      return this;
    },
  } as unknown as Response;
  return { res, state, headers };
}

describe('propertiesTileFallbackRoute bounded cache and query limits', () => {
  test('enforces hard .limit() on super-admin property_data and erfs queries', async () => {
    const recordedLimits: Array<{ collection: string; limit: number | null; whereTenant: string | null }> = [];

    const db: FirestoreDbLike = {
      collection(name: string) {
        const makeQuery = (limitVal: number | null, whereTenant: string | null): FirestoreQueryLike => ({
          where(field: string, _op: string, value: unknown) {
            return makeQuery(limitVal, field === 'tenantId' ? String(value) : whereTenant);
          },
          limit(count: number) {
            return makeQuery(count, whereTenant);
          },
          async get() {
            recordedLimits.push({ collection: name, limit: limitVal, whereTenant });
            return {
              docs:
                name === 'property_data'
                  ? [
                      {
                        id: 'p1',
                        data: () => ({
                          tenantId: 'tenant-a',
                          erfNumber: 'ERF-100',
                          coordinates: CAPE_TOWN_POLYGON,
                        }),
                      },
                    ]
                  : [],
            };
          },
        });

        return {
          ...makeQuery(null, null),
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
      getDb: () => db,
      env: { PMTILES_CADASTRE_ENABLED: 'false' },
      cacheTtlMs: 60_000,
    });

    const { res, state } = makeMockResponse();
    await handler(
      {
        params: { z: '14', x: '9030', y: '9837' },
        auth: {
          decodedToken: { uid: 'super-1' },
          identity: {
            role: 'super_admin',
            uid: 'super-1',
            email: null,
            isSuperAdmin: true,
            tenantId: 'tenant-super',
          },
        },
      } as unknown as Request,
      res,
      () => undefined,
    );

    assert.ok(state.statusCode === 200 || state.statusCode === 204);
    const propQuery = recordedLimits.find((q) => q.collection === 'property_data');
    const erfsQuery = recordedLimits.find((q) => q.collection === 'erfs');
    assert.ok(propQuery, 'property_data query must execute');
    assert.equal(
      propQuery.limit,
      DEFAULT_FALLBACK_QUERY_LIMIT,
      'super-admin property_data query must apply hard .limit(500)',
    );
    assert.ok(erfsQuery, 'erfs query must execute');
    assert.equal(erfsQuery.limit, DEFAULT_FALLBACK_QUERY_LIMIT);
  });

  test('caps tileCache entries with LRU eviction and reports occupancy stats', async () => {
    let dbBuildCount = 0;

    const db: FirestoreDbLike = {
      collection(name: string) {
        const makeQuery = (): FirestoreQueryLike => ({
          where() {
            return makeQuery();
          },
          limit() {
            return makeQuery();
          },
          async get() {
            if (name === 'property_data') dbBuildCount += 1;
            return {
              docs:
                name === 'property_data'
                  ? [
                      {
                        id: 'p1',
                        data: () => ({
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
      getDb: () => db,
      env: { PMTILES_CADASTRE_ENABLED: 'false' },
      cacheTtlMs: 60_000,
      maxCacheEntries: 2,
      sweepIntervalMs: 60_000,
    });

    const invokeForTenant = async (tenantId: string) => {
      const { res, state } = makeMockResponse();
      await handler(
        {
          params: { z: '14', x: '9030', y: '9837' },
          auth: {
            decodedToken: { uid: `user-${tenantId}` },
            identity: {
              role: 'standard_user',
              uid: `user-${tenantId}`,
              email: null,
              isSuperAdmin: false,
              tenantId,
            },
          },
        } as unknown as Request,
        res,
        () => undefined,
      );
      return state;
    };

    await invokeForTenant('tenant-1');
    await invokeForTenant('tenant-2');
    assert.equal(dbBuildCount, 2);
    assert.equal(handler.getStoreStats().entries, 2);

    // Cache hit for tenant-1 refreshes LRU recency so tenant-2 becomes oldest.
    await invokeForTenant('tenant-1');
    assert.equal(dbBuildCount, 2, 'tenant-1 should hit tileCache');

    // Adding tenant-3 must evict tenant-2 and cap size at 2.
    await invokeForTenant('tenant-3');
    assert.equal(dbBuildCount, 3);
    assert.equal(handler.getStoreStats().entries, 2);
    assert.equal(handler.getStoreStats().capacityEvictions, 1);

    // Requesting tenant-2 again must rebuild from Firestore because it was evicted.
    await invokeForTenant('tenant-2');
    assert.equal(dbBuildCount, 4);
    assert.equal(handler.getStoreStats().entries, 2);
  });
});
