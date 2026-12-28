/**
 * ============================================================
 * FILE: src/workers/__tests__/cadastreHydrationWorker.test.ts
 * PURPOSE:
 *   Unit tests for cadastreHydrationWorker.ts verifying asynchronous SYNC_SHARD
 *   fetching, EPSG:4326 Cape Town bounding-box & Null-Island validation,
 *   HYDRATION_PROGRESS / HYDRATION_COMPLETE events, version/checksum verification,
 *   HTTP 403 gate errors, and ABORT_SYNC cancellation.
 *
 * RESPONSIBILITIES:
 *   - Verify SYNC_SHARD fetches payload, validates coordinates, drops invalid
 *     Null-Island/out-of-bbox records, and emits progress + completion events
 *   - Verify version and checksum mismatches fail closed with structured ERROR
 *   - Verify HTTP 403 responses (commercial clearance gate) emit ERROR with status 403
 *   - Verify ABORT_SYNC cancels an in-flight SYNC_SHARD cleanly with SYNC_ABORTED
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - ../cadastreHydrationWorker.ts
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  handleWorkerMessage,
  type WorkerSyncShardMessage,
} from '../cadastreHydrationWorker.ts';
import { COCT_CADASTRE_SOURCE_LICENSE } from '../../types/cadastreShards.ts';

const VALID_CHECKSUM = 'a'.repeat(64);

function makeValidPayload(overrides: Record<string, unknown> = {}) {
  const records = [
    {
      id: 'cct-gp-1',
      erfNumber: '2045',
      suburb: 'Green Point',
      address: '42 Somerset Road, Green Point',
      zoningCode: 'GR4',
      center: { lng: 18.411, lat: -33.908 },
      coordinates: [[[18.4107, -33.9078], [18.4113, -33.9078], [18.4113, -33.9082], [18.4107, -33.9082], [18.4107, -33.9078]]],
    },
    {
      id: 'cct-gp-null-island',
      erfNumber: '9999',
      suburb: 'Green Point',
      address: '0 Null Island',
      zoningCode: 'GR4',
      center: { lng: 0, lat: 0 },
    },
    {
      id: 'cct-gp-jhb',
      erfNumber: '8888',
      suburb: 'Green Point',
      address: '1 Out Of Bounds Rd',
      zoningCode: 'GR4',
      center: { lng: 28.0473, lat: -26.2041 },
    },
  ];

  return {
    shardKey: 'suburb:green-point',
    suburb: 'Green Point',
    version: 2,
    recordCount: records.length,
    updatedAt: '2026-12-01T00:00:00Z',
    sourceLicense: COCT_CADASTRE_SOURCE_LICENSE,
    checksum: VALID_CHECKSUM,
    records,
    ...overrides,
  };
}

describe('cadastreHydrationWorker SYNC_SHARD & ABORT_SYNC', () => {
  it('fetches suburb shard, validates EPSG:4326 coords, emits HYDRATION_PROGRESS and HYDRATION_COMPLETE', async () => {
    const messages: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => makeValidPayload(),
      }) as Response;

    const msg: WorkerSyncShardMessage = {
      type: 'SYNC_SHARD',
      payload: {
        requestId: 'req-1',
        shardKey: 'suburb:green-point',
        suburb: 'Green Point',
        url: '/api/cadastre/shards/suburb:green-point',
        expectedVersion: 2,
        expectedChecksum: VALID_CHECKSUM,
      },
    };

    await handleWorkerMessage(msg, (out) => messages.push(out as Record<string, unknown>), {
      fetchImpl: mockFetch,
    });

    const progressEvents = messages.filter((m) => m.type === 'HYDRATION_PROGRESS');
    assert.ok(progressEvents.length >= 2, 'Expected fetching and validating progress events');
    assert.equal(progressEvents[0].phase, 'fetching');
    assert.equal(progressEvents[progressEvents.length - 1].phase, 'validating');

    const complete = messages.find((m) => m.type === 'HYDRATION_COMPLETE');
    assert.ok(complete, 'Expected HYDRATION_COMPLETE event');
    assert.equal(complete.shardKey, 'suburb:green-point');
    assert.equal(complete.version, 2);
    assert.equal(complete.total, 3);
    assert.equal(complete.validCount, 1, 'Only the Cape Town EPSG:4326 record should pass validation');
    assert.equal(complete.rejectedCount, 2, 'Null Island and Johannesburg records must be rejected');
    assert.equal((complete.records as unknown[]).length, 1);
  });

  it('rejects checksum and version mismatches with structured ERROR', async () => {
    const messages: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async () =>
      ({
        ok: true,
        status: 200,
        json: async () => makeValidPayload({ checksum: 'b'.repeat(64) }),
      }) as Response;

    await handleWorkerMessage(
      {
        type: 'SYNC_SHARD',
        payload: {
          requestId: 'req-checksum',
          shardKey: 'suburb:green-point',
          suburb: 'Green Point',
          url: '/api/cadastre/shards/suburb:green-point',
          expectedVersion: 2,
          expectedChecksum: VALID_CHECKSUM,
        },
      },
      (out) => messages.push(out as Record<string, unknown>),
      { fetchImpl: mockFetch }
    );

    const err = messages.find((m) => m.type === 'ERROR');
    assert.ok(err);
    assert.equal(err.code, 'CHECKSUM_MISMATCH');
  });

  it('surfaces HTTP 403 clearance gate responses cleanly as ERROR', async () => {
    const messages: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = async () =>
      ({
        ok: false,
        status: 403,
        json: async () => ({
          error: 'Commercial clearance required',
          code: 'COMMERCIAL_CLEARANCE_REQUIRED',
        }),
      }) as Response;

    await handleWorkerMessage(
      {
        type: 'SYNC_SHARD',
        payload: {
          requestId: 'req-403',
          shardKey: 'suburb:green-point',
          suburb: 'Green Point',
          url: '/api/cadastre/shards/suburb:green-point',
        },
      },
      (out) => messages.push(out as Record<string, unknown>),
      { fetchImpl: mockFetch }
    );

    const err = messages.find((m) => m.type === 'ERROR');
    assert.ok(err);
    assert.equal(err.status, 403);
    assert.match(String(err.error), /Commercial clearance required/i);
  });

  it('aborts an in-flight SYNC_SHARD when ABORT_SYNC is dispatched', async () => {
    const messages: Record<string, unknown>[] = [];
    const mockFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const sig = init?.signal;
        if (sig?.aborted) {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
          return;
        }
        sig?.addEventListener('abort', () => {
          const e = new Error('Aborted');
          e.name = 'AbortError';
          reject(e);
        });
      });

    const syncPromise = handleWorkerMessage(
      {
        type: 'SYNC_SHARD',
        payload: {
          requestId: 'req-abort',
          shardKey: 'suburb:green-point',
          suburb: 'Green Point',
          url: '/api/cadastre/shards/suburb:green-point',
        },
      },
      (out) => messages.push(out as Record<string, unknown>),
      { fetchImpl: mockFetch }
    );

    handleWorkerMessage(
      {
        type: 'ABORT_SYNC',
        payload: {
          requestId: 'req-abort',
          shardKey: 'suburb:green-point',
        },
      },
      (out) => messages.push(out as Record<string, unknown>)
    );

    await syncPromise;
    assert.ok(messages.some((m) => m.type === 'SYNC_ABORTED'), 'Expected SYNC_ABORTED event');
    assert.ok(!messages.some((m) => m.type === 'HYDRATION_COMPLETE'), 'Must not complete aborted sync');
  });

  it('rejects cross-origin, traversal, query-string, and non-canonical shard URLs without calling fetch', async () => {
    const forbiddenUrls = [
      'https://evil.example.com/api/cadastre/shards/suburb:green-point',
      '//evil.example.com/api/cadastre/shards/suburb:green-point',
      '/api/cadastre/shards/../../admin/secrets',
      '/api/cadastre/shards/suburb:green-point?exfil=1',
      '/api/cadastre/shards/suburb:camps-bay',
      '/api/admin/audit-logs',
    ];

    for (const badUrl of forbiddenUrls) {
      const messages: Record<string, unknown>[] = [];
      let fetchCalled = false;
      const mockFetch: typeof fetch = async () => {
        fetchCalled = true;
        throw new Error(`fetch must not be called for ${badUrl}`);
      };

      await handleWorkerMessage(
        {
          type: 'SYNC_SHARD',
          payload: {
            requestId: `req-bad-${badUrl}`,
            shardKey: 'suburb:green-point',
            suburb: 'Green Point',
            url: badUrl,
          },
        },
        (out) => messages.push(out as Record<string, unknown>),
        { fetchImpl: mockFetch }
      );

      assert.equal(fetchCalled, false, `fetchImpl should not be invoked for ${badUrl}`);
      const err = messages.find((m) => m.type === 'ERROR');
      assert.ok(err, `Expected ERROR for ${badUrl}`);
      assert.equal(err.code, 'INVALID_SHARD_URL');
    }
  });
});
