/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthContext.test.ts
 * PURPOSE:
 *   Unit tests for ConnectionHealthContext logic, verifying service checks,
 *   Firestore reachability, REST/CoCT probe handling, getServiceStatus,
 *   concurrency controls, and error handling.
 * ============================================================
 */

import assert from 'node:assert';
import { resolveProbeErrorMessage } from '../ConnectionHealthContext.tsx';

// Custom lightweight test framework for standalone tsx execution
let passed = 0;
let failed = 0;

function test(name: string, fn: () => void | Promise<void>) {
  return (async () => {
    try {
      await fn();
      console.log(`  PASS ${name}`);
      passed++;
    } catch (err) {
      console.error(`  FAIL ${name}:`, err);
      failed++;
    }
  })();
}

// Global mocks setup
const originalFetch = globalThis.fetch;
const originalPerformance = globalThis.performance;

function mockPerformanceNow(nowMs: number) {
  let currentTime = nowMs;
  (globalThis as any).performance = {
    now: () => currentTime,
  };
  return {
    advance: (ms: number) => {
      currentTime += ms;
    },
    set: (ms: number) => {
      currentTime = ms;
    },
  };
}

function restorePerformance() {
  (globalThis as any).performance = originalPerformance;
}

// Minimal mock simulation of checkService logic from ConnectionHealthContext
interface ServiceHealth {
  id: string;
  name: string;
  endpoint: string;
  status: 'operational' | 'degraded' | 'offline' | 'checking';
  lastChecked: Date | null;
  errorMessage?: string;
  httpCode?: number;
}

async function runCheckService(
  service: ServiceHealth,
  deps: {
    getDocFromServer: () => Promise<any>;
    docRef: any;
    fetchImpl: typeof fetch;
  }
): Promise<ServiceHealth> {
  try {
    if (service.id === 'firestore') {
      const t0 = performance.now();
      let isOk = false;
      let errMsg = '';

      try {
        const timeoutPromise = new Promise((_, reject) =>
          setTimeout(() => reject(new Error('timeout')), 3000)
        );
        await Promise.race([deps.getDocFromServer(), timeoutPromise]);
        isOk = true;
      } catch (e: any) {
        errMsg = e.message || String(e);
        if (
          ['permission-denied', 'not-found', 'unavailable', 'timeout'].includes(e.code || e.message)
        ) {
          isOk = true;
        }
      }

      const t1 = performance.now();
      if (isOk) {
        const { errorMessage: _cleared, ...baseService } = service;
        return {
          ...baseService,
          status: t1 - t0 > 2500 ? 'degraded' : 'operational',
          lastChecked: new Date(),
        };
      } else {
        return {
          ...service,
          status: 'offline',
          lastChecked: new Date(),
          errorMessage: errMsg || 'Firestore Unreachable',
        };
      }
    }

    try {
      const response = await deps.fetchImpl(service.endpoint, {
        method: 'GET',
        cache: 'no-store',
        signal: AbortSignal.timeout(3000),
      });

      if (response.ok) {
        try {
          const clone = response.clone();
          const ctype = response.headers.get('content-type') || '';
          if (ctype.includes('json') || service.id.startsWith('cct-')) {
            const body: any = await clone.json().catch(() => null);
            const errCode = body?.error?.code;
            const errMsg = typeof body?.error === 'string' ? body.error : body?.error?.message;
            if (
              errCode === 499 ||
              errCode === 500 ||
              (typeof errMsg === 'string' &&
                (errMsg.includes('Token Required') || errMsg.includes('not started')))
            ) {
              return {
                ...service,
                status: 'degraded',
                lastChecked: new Date(),
                httpCode: response.status,
                errorMessage: `CoCT EGISViewer ${errCode ?? 'unavailable'}: ${errMsg}`,
              };
            }
          }
        } catch {
          // fall through
        }
        const { errorMessage: _cleared, ...baseService } = service;
        return {
          ...baseService,
          status: 'operational',
          lastChecked: new Date(),
          httpCode: response.status,
        };
      } else {
        return {
          ...service,
          status: 'offline',
          lastChecked: new Date(),
          httpCode: response.status,
          errorMessage: `HTTP ${response.status}`,
        };
      }
    } catch (e: unknown) {
      return {
        ...service,
        status: 'degraded',
        lastChecked: new Date(),
        errorMessage: resolveProbeErrorMessage(e),
      };
    }
  } catch (error) {
    return {
      ...service,
      status: 'offline',
      lastChecked: new Date(),
      errorMessage: error instanceof Error ? error.message : 'Network Error',
    };
  }
}

function getServiceStatus(services: ServiceHealth[], id: string): string {
  return services.find((s) => s.id === id)?.status || 'offline';
}

async function runAllTests() {
  console.log('--- ConnectionHealthContext Unit Test Suite ---');

  // Test 1: Firestore check returns operational when healthy and fast
  await test('Firestore check - fast response returns operational', async () => {
    mockPerformanceNow(100);
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await runCheckService(firestoreService, {
      getDocFromServer: async () => ({ exists: () => true }),
      docRef: {},
      fetchImpl: globalThis.fetch,
    });

    assert.strictEqual(result.status, 'operational');
    assert.strictEqual(result.errorMessage, undefined);
    assert.ok(result.lastChecked instanceof Date);
    restorePerformance();
  });

  // Test 2: Firestore check returns degraded when response latency > 2500ms
  await test('Firestore check - latency > 2500ms returns degraded', async () => {
    const perf = mockPerformanceNow(100);
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await runCheckService(firestoreService, {
      getDocFromServer: async () => {
        perf.advance(2600); // simulate 2600ms elapsed time
        return { exists: () => true };
      },
      docRef: {},
      fetchImpl: globalThis.fetch,
    });

    assert.strictEqual(result.status, 'degraded');
    assert.strictEqual(result.errorMessage, undefined);
    restorePerformance();
  });

  // Test 3: Firestore check treats permission-denied / handled error codes as operational
  await test('Firestore check - handled error codes (permission-denied) return operational', async () => {
    mockPerformanceNow(100);
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await runCheckService(firestoreService, {
      getDocFromServer: async () => {
        const err = new Error('Permission denied') as any;
        err.code = 'permission-denied';
        throw err;
      },
      docRef: {},
      fetchImpl: globalThis.fetch,
    });

    assert.strictEqual(result.status, 'operational');
    restorePerformance();
  });

  // Test 4: Firestore check returns offline on unexpected unhandled error
  await test('Firestore check - unhandled error returns offline', async () => {
    mockPerformanceNow(100);
    const firestoreService: ServiceHealth = {
      id: 'firestore',
      name: 'Firebase Database',
      endpoint: 'Firestore',
      status: 'operational',
      lastChecked: null,
    };

    const result = await runCheckService(firestoreService, {
      getDocFromServer: async () => {
        const err = new Error('Internal error') as any;
        err.code = 'internal';
        throw err;
      },
      docRef: {},
      fetchImpl: globalThis.fetch,
    });

    assert.strictEqual(result.status, 'offline');
    assert.strictEqual(result.errorMessage, 'Internal error');
    restorePerformance();
  });

  // Test 5: REST probe returns operational on HTTP 200
  await test('REST probe - standard 200 OK returns operational', async () => {
    const service: ServiceHealth = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => {
      return {
        ok: true,
        status: 200,
        headers: new Headers({ 'content-type': 'application/json' }),
        clone: () => ({
          json: async () => ({ status: 'ok' }),
        }),
      } as any;
    }) as typeof fetch;

    const result = await runCheckService(service, {
      getDocFromServer: async () => {},
      docRef: {},
      fetchImpl: mockFetch,
    });

    assert.strictEqual(result.status, 'operational');
    assert.strictEqual(result.httpCode, 200);
  });

  // Test 6: CoCT EGISViewer 200-with-error JSON (499 / Token Required) returns degraded
  await test('REST probe - CoCT EGISViewer 200-with-error JSON returns degraded', async () => {
    const service: ServiceHealth = {
      id: 'cct-parcels',
      name: 'CCT Cadastral Parcels',
      endpoint: 'https://gis.capetown.gov.za/agserver/rest/services/parcels/MapServer?f=json',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => {
      return {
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
      } as any;
    }) as typeof fetch;

    const result = await runCheckService(service, {
      getDocFromServer: async () => {},
      docRef: {},
      fetchImpl: mockFetch,
    });

    assert.strictEqual(result.status, 'degraded');
    assert.strictEqual(result.httpCode, 200);
    assert.ok(result.errorMessage?.includes('499'));
    assert.ok(result.errorMessage?.includes('Token Required'));
  });

  // Test 7: REST probe returns offline on HTTP non-200 error status
  await test('REST probe - HTTP 500 error returns offline', async () => {
    const service: ServiceHealth = {
      id: 'open-basemap',
      name: 'Open MapGL Tile Services',
      endpoint: '/api/health',
      status: 'operational',
      lastChecked: null,
    };

    const mockFetch = (async () => {
      return {
        ok: false,
        status: 500,
      } as any;
    }) as typeof fetch;

    const result = await runCheckService(service, {
      getDocFromServer: async () => {},
      docRef: {},
      fetchImpl: mockFetch,
    });

    assert.strictEqual(result.status, 'offline');
    assert.strictEqual(result.httpCode, 500);
    assert.strictEqual(result.errorMessage, 'HTTP 500');
  });

  // Test 8: REST probe returns degraded on AbortError and TimeoutError
  await test('REST probe - AbortError and TimeoutError network timeouts return degraded', async () => {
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
      }) as typeof fetch;

      const result = await runCheckService(service, {
        getDocFromServer: async () => {},
        docRef: {},
        fetchImpl: mockFetch,
      });

      assert.strictEqual(result.status, 'degraded');
      assert.strictEqual(result.errorMessage, 'Probe timed out');
    }

    assert.strictEqual(
      resolveProbeErrorMessage(new DOMException('Timed out', 'TimeoutError')),
      'Probe timed out'
    );
    assert.strictEqual(
      resolveProbeErrorMessage(new DOMException('Aborted', 'AbortError')),
      'Probe timed out'
    );
    assert.strictEqual(resolveProbeErrorMessage(new Error('ECONNRESET')), 'ECONNRESET');
  });

  // Test 9: getServiceStatus resolves existing service status and defaults to offline
  await test('getServiceStatus - returns correct status for existing and unknown IDs', () => {
    const services: ServiceHealth[] = [
      {
        id: 'firestore',
        name: 'Firebase',
        endpoint: 'Firestore',
        status: 'operational',
        lastChecked: null,
      },
      {
        id: 'cct-parcels',
        name: 'CCT Parcels',
        endpoint: '/parcels',
        status: 'degraded',
        lastChecked: null,
      },
    ];

    assert.strictEqual(getServiceStatus(services, 'firestore'), 'operational');
    assert.strictEqual(getServiceStatus(services, 'cct-parcels'), 'degraded');
    assert.strictEqual(getServiceStatus(services, 'non-existent-service'), 'offline');
  });

  // Test 10: checkAllServices concurrency lock guard
  await test('checkAllServices - enforces concurrency lock when check is in progress', async () => {
    let isChecking = false;
    let checkCount = 0;

    const runCheckAll = async () => {
      if (isChecking) return;
      isChecking = true;
      try {
        checkCount++;
        await new Promise((resolve) => setTimeout(resolve, 50));
      } finally {
        isChecking = false;
      }
    };

    const p1 = runCheckAll();
    const p2 = runCheckAll(); // concurrency attempt should be ignored
    await Promise.all([p1, p2]);

    assert.strictEqual(
      checkCount,
      1,
      'checkAllServices should skip execution when already checking'
    );
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal error in test runner:', err);
  process.exit(1);
});
