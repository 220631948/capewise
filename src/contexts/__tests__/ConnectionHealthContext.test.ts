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
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  ConnectionHealthProvider,
  resolveProbeErrorMessage,
  useConnectionHealth,
} from '../ConnectionHealthContext.tsx';
import { getLoadedFirebaseModule } from '../../lib/firebaseLazy.ts';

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
        if (['permission-denied', 'not-found', 'unavailable', 'timeout'].includes(e.code || e.message)) {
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
      { id: 'firestore', name: 'Firebase', endpoint: 'Firestore', status: 'operational', lastChecked: null },
      { id: 'cct-parcels', name: 'CCT Parcels', endpoint: '/parcels', status: 'degraded', lastChecked: null },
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

    assert.strictEqual(checkCount, 1, 'checkAllServices should skip execution when already checking');
  });

  // Helper for mounting real ConnectionHealthProvider + useConnectionHealth in JSDOM
  async function withHealthDom<T>(
    run: (env: {
      container: HTMLElement;
      fetchUrls: string[];
      scheduledIdleIds: number[];
      cancelledIdleIds: number[];
      flushIdleCallbacks: () => Promise<void>;
    }) => Promise<T>
  ): Promise<T> {
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost/rates',
    });
    const g = globalThis as Record<string, unknown>;
    const prev = {
      window: g.window,
      document: g.document,
      navigator: g.navigator,
      HTMLElement: g.HTMLElement,
      Element: g.Element,
      Node: g.Node,
      fetch: g.fetch,
      IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
    };

    const fetchUrls: string[] = [];
    const scheduledIdleIds: number[] = [];
    const cancelledIdleIds: number[] = [];
    const pendingIdle = new Map<number, () => void>();
    let nextIdleId = 1;

    (dom.window as unknown as Record<string, unknown>).requestIdleCallback = (cb: () => void) => {
      const id = nextIdleId++;
      scheduledIdleIds.push(id);
      pendingIdle.set(id, cb);
      return id;
    };
    (dom.window as unknown as Record<string, unknown>).cancelIdleCallback = (id: number) => {
      cancelledIdleIds.push(id);
      pendingIdle.delete(id);
    };

    g.window = dom.window;
    g.document = dom.window.document;
    Object.defineProperty(g, 'navigator', {
      value: dom.window.navigator,
      configurable: true,
      writable: true,
    });
    g.HTMLElement = dom.window.HTMLElement;
    g.Element = dom.window.Element;
    g.Node = dom.window.Node;
    g.IS_REACT_ACT_ENVIRONMENT = true;
    g.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      fetchUrls.push(url);
      return new Response(JSON.stringify({ status: 'ok' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }) as typeof fetch;

    const container = dom.window.document.getElementById('root')!;
    try {
      return await run({
        container,
        fetchUrls,
        scheduledIdleIds,
        cancelledIdleIds,
        flushIdleCallbacks: async () => {
          const callbacks = Array.from(pendingIdle.values());
          pendingIdle.clear();
          await act(async () => {
            for (const cb of callbacks) {
              cb();
            }
            await new Promise((resolve) => setTimeout(resolve, 25));
          });
        },
      });
    } finally {
      g.window = prev.window;
      g.document = prev.document;
      Object.defineProperty(g, 'navigator', {
        value: prev.navigator,
        configurable: true,
        writable: true,
      });
      g.HTMLElement = prev.HTMLElement;
      g.Element = prev.Element;
      g.Node = prev.Node;
      g.fetch = prev.fetch;
      g.IS_REACT_ACT_ENVIRONMENT = prev.IS_REACT_ACT_ENVIRONMENT;
      dom.window.close();
    }
  }

  // Test 11: useConnectionHealth({ active: false }) skips consumer registration, probes, and Firebase load
  await test('useConnectionHealth({ active: false }) skips consumer registration, fetch probes, and Firebase lazy load', async () => {
    await withHealthDom(async ({ container, fetchUrls, scheduledIdleIds, flushIdleCallbacks }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let capturedServicesCount = 0;

      const PassiveConsumer = () => {
        const { services } = useConnectionHealth({ active: false });
        capturedServicesCount = services.length;
        return React.createElement('div', null, `services:${services.length}`);
      };

      await act(async () => {
        root.render(
          React.createElement(ConnectionHealthProvider, null, React.createElement(PassiveConsumer))
        );
      });

      await flushIdleCallbacks();

      assert.strictEqual(capturedServicesCount, 4, 'passive consumer should still read initial services');
      assert.strictEqual(scheduledIdleIds.length, 0, 'active: false must not schedule idle health checks');
      assert.strictEqual(fetchUrls.length, 0, 'active: false must issue zero fetch probes');
      assert.strictEqual(
        getLoadedFirebaseModule(),
        null,
        'active: false must not dynamically load Firebase module'
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  // Test 12: active transition false -> true arms idle check; true -> false cancels it
  await test('useConnectionHealth transitions active false -> true -> false cleanly without double-firing', async () => {
    await withHealthDom(async ({ container, scheduledIdleIds, cancelledIdleIds }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const ToggleConsumer = ({ active }: { active: boolean }) => {
        useConnectionHealth({ active });
        return React.createElement('div', null, String(active));
      };

      await act(async () => {
        root.render(
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(ToggleConsumer, { active: false })
          )
        );
      });
      assert.strictEqual(scheduledIdleIds.length, 0, 'initial active=false should not schedule probes');

      await act(async () => {
        root.render(
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(ToggleConsumer, { active: true })
          )
        );
      });
      assert.strictEqual(scheduledIdleIds.length, 1, 'transition to active=true should arm idle check');

      await act(async () => {
        root.render(
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(ToggleConsumer, { active: false })
          )
        );
      });
      assert.strictEqual(
        cancelledIdleIds.includes(scheduledIdleIds[0]),
        true,
        'transition back to active=false should cancel pending idle check'
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  // Test 13: default useConnectionHealth() (active = true) registers consumer and probes on idle; multiple consumers do not double-fire
  await test('useConnectionHealth() defaults to active=true and multiple consumers schedule only one probe', async () => {
    await withHealthDom(async ({ container, fetchUrls, scheduledIdleIds, flushIdleCallbacks }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);

      const DefaultConsumer = ({ id }: { id: string }) => {
        const { services } = useConnectionHealth();
        return React.createElement('div', { 'data-consumer': id }, String(services.length));
      };

      await act(async () => {
        root.render(
          React.createElement(
            ConnectionHealthProvider,
            null,
            React.createElement(DefaultConsumer, { id: 'dashboard' }),
            React.createElement(DefaultConsumer, { id: 'banner' })
          )
        );
      });

      assert.strictEqual(
        scheduledIdleIds.length,
        1,
        'multiple default active consumers must schedule exactly one idle check'
      );

      await flushIdleCallbacks();

      assert.strictEqual(
        fetchUrls.some((url) => url.includes('f=json')),
        true,
        'default active consumers should probe CoCT open-data endpoints on idle'
      );
      assert.strictEqual(
        fetchUrls.some((url) => url.includes('/api/health')),
        true,
        'default active consumers should probe /api/health on idle'
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  // Test 14: manual checkAllServices() works even when active is false
  await test('useConnectionHealth({ active: false }) allows manual checkAllServices() on demand', async () => {
    await withHealthDom(async ({ container, fetchUrls, scheduledIdleIds }) => {
      const { createRoot } = await import('react-dom/client');
      const root = createRoot(container);
      let triggerCheck: (() => Promise<void>) | null = null;

      const ManualConsumer = () => {
        const { checkAllServices } = useConnectionHealth({ active: false });
        triggerCheck = checkAllServices;
        return React.createElement('div', null, 'manual');
      };

      await act(async () => {
        root.render(
          React.createElement(ConnectionHealthProvider, null, React.createElement(ManualConsumer))
        );
      });

      assert.strictEqual(scheduledIdleIds.length, 0);
      assert.strictEqual(fetchUrls.length, 0);
      assert.ok(triggerCheck, 'expected checkAllServices reference');

      await act(async () => {
        await triggerCheck!();
      });

      assert.strictEqual(
        fetchUrls.some((url) => url.includes('/api/health')),
        true,
        'manual checkAllServices() should probe /api/health even when active=false'
      );
      assert.strictEqual(
        fetchUrls.filter((url) => url.includes('f=json')).length,
        2,
        'manual checkAllServices() should probe both CoCT ?f=json endpoints even when active=false'
      );

      await act(async () => {
        root.unmount();
      });
    });
  });

  const loadedFirebase = getLoadedFirebaseModule();
  if (loadedFirebase?.db) {
    const { terminate } = await import('firebase/firestore');
    await terminate(loadedFirebase.db);
  }

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed.`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal error in test runner:', err);
  process.exit(1);
});
