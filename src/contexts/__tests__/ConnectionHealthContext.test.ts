/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthContext.test.ts
 * PURPOSE:
 *   Unit tests for ConnectionHealthContext logic, exercising the real
 *   exported probe, status lookup, and concurrency lock functions from
 *   ConnectionHealthContext.tsx.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import {
  INITIAL_SERVICES,
  PROBE_TIMEOUT_MS,
  checkServiceHealth,
  createCheckAllServicesRunner,
  resolveProbeErrorMessage,
  resolveServiceStatus,
  type ServiceHealth,
} from '../ConnectionHealthContext.tsx';

function makeFirestoreDeps(getDocFromServer: () => Promise<unknown>) {
  return {
    loadFirebase: (async () => ({ db: { name: 'mock-db' } })) as never,
    loadFirestoreMod: (async () => ({
      doc: (_db: unknown, collection: string, id: string) => ({ collection, id }),
      getDocFromServer,
    })) as never,
  };
}

describe('ConnectionHealthContext exported probe and concurrency logic', () => {
  test('preserves optimistic initial service state and 3000ms probe timeout', () => {
    assert.strictEqual(PROBE_TIMEOUT_MS, 3000);
    assert.ok(INITIAL_SERVICES.length >= 4);
    for (const service of INITIAL_SERVICES) {
      assert.strictEqual(service.status, 'operational');
      assert.strictEqual(service.lastChecked, null);
    }
  });

  test('Firestore check - fast response returns operational', async () => {
    const currentTime = 100;
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await checkServiceHealth(firestoreService, {
      ...makeFirestoreDeps(async () => ({ exists: () => true })),
      now: () => currentTime,
    });

    assert.strictEqual(result.status, 'operational');
    assert.strictEqual(result.errorMessage, undefined);
    assert.ok(result.lastChecked instanceof Date);
  });

  test('Firestore check - latency > 2500ms returns degraded', async () => {
    let currentTime = 100;
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await checkServiceHealth(firestoreService, {
      ...makeFirestoreDeps(async () => {
        currentTime += 2600;
        return { exists: () => true };
      }),
      now: () => currentTime,
    });

    assert.strictEqual(result.status, 'degraded');
    assert.strictEqual(result.errorMessage, undefined);
  });

  test('Firestore check - handled error codes (permission-denied) return operational', async () => {
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await checkServiceHealth(firestoreService, {
      ...makeFirestoreDeps(async () => {
        const err = new Error('Permission denied') as Error & { code?: string };
        err.code = 'permission-denied';
        throw err;
      }),
      now: () => 100,
    });

    assert.strictEqual(result.status, 'operational');
  });

  test('Firestore check - unhandled error returns offline', async () => {
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await checkServiceHealth(firestoreService, {
      ...makeFirestoreDeps(async () => {
        const err = new Error('Internal error') as Error & { code?: string };
        err.code = 'internal';
        throw err;
      }),
      now: () => 100,
    });

    assert.strictEqual(result.status, 'offline');
    assert.strictEqual(result.errorMessage, 'Internal error');
  });

  test('REST probe - standard 200 OK returns operational', async () => {
    const service: ServiceHealth = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      clone: () => ({
        json: async () => ({ status: 'ok' }),
      }),
    })) as unknown as typeof fetch;

    const result = await checkServiceHealth(service, { fetchImpl: mockFetch });

    assert.strictEqual(result.status, 'operational');
    assert.strictEqual(result.httpCode, 200);
    assert.strictEqual(result.errorMessage, undefined);
  });

  test('REST probe - CoCT EGISViewer 200-with-error JSON returns degraded', async () => {
    const service: ServiceHealth = {
      id: 'cct-parcels',
      name: 'CCT Cadastral Parcels',
      endpoint: 'https://gis.capetown.gov.za/agserver/rest/services/parcels/MapServer?f=json',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => ({
      ok: true,
      status: 200,
      headers: new Headers({ 'content-type': 'application/json' }),
      clone: () => ({
        json: async () => ({
          error: {
            code: 499,
            message: 'Token Required',
          },
        }),
      }),
    })) as unknown as typeof fetch;

    const result = await checkServiceHealth(service, { fetchImpl: mockFetch });

    assert.strictEqual(result.status, 'degraded');
    assert.strictEqual(result.httpCode, 200);
    assert.ok(result.errorMessage?.includes('499'));
    assert.ok(result.errorMessage?.includes('Token Required'));
  });

  test('REST probe - HTTP 500 error returns offline', async () => {
    const service: ServiceHealth = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => ({
      ok: false,
      status: 500,
    })) as unknown as typeof fetch;

    const result = await checkServiceHealth(service, { fetchImpl: mockFetch });

    assert.strictEqual(result.status, 'offline');
    assert.strictEqual(result.httpCode, 500);
    assert.strictEqual(result.errorMessage, 'HTTP 500');
  });

  test('REST probe - AbortError and TimeoutError network timeouts return degraded', async () => {
    const service: ServiceHealth = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    };

    for (const errorName of ['AbortError', 'TimeoutError'] as const) {
      const mockFetch = (async () => {
        throw new DOMException(`Simulated ${errorName}`, errorName);
      }) as unknown as typeof fetch;

      const result = await checkServiceHealth(service, { fetchImpl: mockFetch });

      assert.strictEqual(result.status, 'degraded');
      assert.strictEqual(result.errorMessage, 'Probe timed out');
    }

    assert.strictEqual(
      resolveProbeErrorMessage(new DOMException('Timed out', 'TimeoutError')),
      'Probe timed out',
    );
    assert.strictEqual(
      resolveProbeErrorMessage(new DOMException('Aborted', 'AbortError')),
      'Probe timed out',
    );
    assert.strictEqual(resolveProbeErrorMessage(new Error('ECONNRESET')), 'ECONNRESET');
  });

  test('resolveServiceStatus - returns correct status for existing and unknown IDs', () => {
    const services: ServiceHealth[] = [
      { id: 'firestore', name: 'Firebase', endpoint: 'Firestore', status: 'operational', lastChecked: null },
      { id: 'cct-parcels', name: 'CCT Parcels', endpoint: '/parcels', status: 'degraded', lastChecked: null },
    ];

    assert.strictEqual(resolveServiceStatus(services, 'firestore'), 'operational');
    assert.strictEqual(resolveServiceStatus(services, 'cct-parcels'), 'degraded');
    assert.strictEqual(resolveServiceStatus(services, 'non-existent-service'), 'offline');
  });

  test('createCheckAllServicesRunner - enforces concurrency lock and releases on completion or error', async () => {
    const isCheckingRef = { current: false };
    let probeCalls = 0;
    const updates: ServiceHealth[][] = [];

    const services: ServiceHealth[] = [
      { id: 'open-basemap', name: 'Open MapGL Tile Services', endpoint: '/api/health', status: 'operational', lastChecked: null },
    ];

    const runner = createCheckAllServicesRunner({
      services,
      isCheckingRef,
      checkServiceFn: async (service) => {
        probeCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 40));
        return { ...service, status: 'operational', lastChecked: new Date() };
      },
      onUpdate: (updated) => {
        updates.push(updated);
      },
    });

    const [firstRan, secondRan] = await Promise.all([runner(), runner()]);
    assert.strictEqual(firstRan, true);
    assert.strictEqual(secondRan, false);
    assert.strictEqual(probeCalls, 1);
    assert.strictEqual(updates.length, 1);
    assert.strictEqual(isCheckingRef.current, false);

    // Verify lock is also released if a probe rejects unexpectedly
    const failingRunner = createCheckAllServicesRunner({
      services,
      isCheckingRef,
      checkServiceFn: async () => {
        throw new Error('Unexpected probe failure');
      },
      onUpdate: () => {},
    });

    await assert.rejects(() => failingRunner(), /Unexpected probe failure/);
    assert.strictEqual(isCheckingRef.current, false);
  });
});
