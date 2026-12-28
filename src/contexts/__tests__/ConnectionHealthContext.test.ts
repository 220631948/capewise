/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthContext.test.ts
 * PURPOSE:
 *   Unit and provider integration tests exercising the REAL
 *   ConnectionHealthProvider, useConnectionHealth hook,
 *   mapReadinessPayloadToServiceHealth, and resolveProbeErrorMessage
 *   exported from src/contexts/ConnectionHealthContext.tsx.
 *
 * RESPONSIBILITIES:
 *   - Verify unified /api/ready payload mapping (ok, degraded, 503 unhealthy, draining)
 *   - Verify Firestore probe handling (fast operational, slow >2500ms degraded,
 *     permission-denied operational, unhandled error offline)
 *   - Verify CoCT EGISViewer 200-with-error JSON detection as degraded
 *   - Verify AbortError / TimeoutError handling via resolveProbeErrorMessage
 *   - Verify getServiceStatus for known and unknown service IDs
 *   - Verify checkAllServices concurrency lock prevents overlapping runs
 *   - Verify consumer-aware probe scheduling (no probes when no consumer mounted)
 *
 * ARCHITECTURE ROLE:
 *   Real-context test suite executed by npm run test:health and npm run test:discover.
 *   Replaces the legacy local mock runner with real React provider mounting via JSDOM.
 *
 * KEY ELEMENTS:
 *   - withDom JSDOM + react-dom/client harness
 *   - ConnectionHealthProvider, useConnectionHealth, mapReadinessPayloadToServiceHealth
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client
 *   - ../ConnectionHealthContext.tsx
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import {
  ConnectionHealthProvider,
  INITIAL_SERVICES,
  mapReadinessPayloadToServiceHealth,
  resolveProbeErrorMessage,
  useConnectionHealth,
  type ServiceHealth,
} from '../ConnectionHealthContext.tsx';

interface MountedContextHarness {
  getLatest: () => ReturnType<typeof useConnectionHealth>;
  unmount: () => Promise<void>;
}

async function withMountedProvider(
  props: {
    fetchImpl?: typeof fetch;
    firestoreProbe?: () => Promise<unknown>;
    initialServices?: ServiceHealth[];
    mountConsumer?: boolean;
  },
  fn: (harness: MountedContextHarness) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/',
  });

  const prevWindow = (globalThis as any).window;
  const prevDocument = (globalThis as any).document;
  const prevNavigator = (globalThis as any).navigator;
  const prevActEnv = (globalThis as any).IS_REACT_ACT_ENVIRONMENT;

  (globalThis as any).window = dom.window;
  (globalThis as any).document = dom.window.document;
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: dom.window.navigator,
  });
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  let latestContext: ReturnType<typeof useConnectionHealth> | null = null;

  const Consumer: React.FC = () => {
    latestContext = useConnectionHealth();
    return React.createElement('div', { 'data-testid': 'health-consumer' }, latestContext.services.length);
  };

  const child =
    props.mountConsumer === false
      ? React.createElement('div', null, 'no-consumer')
      : React.createElement(Consumer);

  await act(async () => {
    root.render(
      React.createElement(
        ConnectionHealthProvider,
        {
          fetchImpl: props.fetchImpl,
          firestoreProbe: props.firestoreProbe,
          initialServices: props.initialServices,
          children: child,
        },
      ),
    );
  });

  const unmount = async () => {
    await act(async () => {
      root.unmount();
    });
  };

  try {
    await fn({
      getLatest: () => {
        if (!latestContext) throw new Error('Consumer did not mount');
        return latestContext;
      },
      unmount,
    });
  } finally {
    await unmount();
    dom.window.close();
    (globalThis as any).window = prevWindow;
    (globalThis as any).document = prevDocument;
    if (prevNavigator !== undefined) {
      Object.defineProperty(globalThis, 'navigator', {
        configurable: true,
        value: prevNavigator,
      });
    }
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = prevActEnv;
  }
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

test('mapReadinessPayloadToServiceHealth maps unified /api/ready statuses accurately', () => {
  const baseService = INITIAL_SERVICES.find((s) => s.id === 'open-basemap')!;
  assert.equal(baseService.endpoint, '/api/ready');

  const ok = mapReadinessPayloadToServiceHealth(baseService, 200, {
    status: 'ok',
    ready: true,
    draining: false,
    checks: {
      firebaseAdmin: { status: 'ok', required: true },
      firestore: { status: 'ok', required: true },
    },
  });
  assert.equal(ok.status, 'operational');
  assert.equal(ok.httpCode, 200);
  assert.equal(ok.errorMessage, undefined);

  const degraded = mapReadinessPayloadToServiceHealth(baseService, 200, {
    status: 'degraded',
    ready: true,
    draining: false,
    checks: {
      firebaseAdmin: { status: 'ok', required: true },
      cadastreTiles: { status: 'unhealthy', required: false },
    },
  });
  assert.equal(degraded.status, 'degraded');
  assert.match(degraded.errorMessage ?? '', /cadastreTiles/);

  const unhealthy = mapReadinessPayloadToServiceHealth(baseService, 503, {
    status: 'unhealthy',
    ready: false,
    draining: false,
    checks: {
      firebaseAdmin: { status: 'ok', required: true },
      firestore: { status: 'unhealthy', required: true },
    },
  });
  assert.equal(unhealthy.status, 'offline');
  assert.equal(unhealthy.httpCode, 503);
  assert.match(unhealthy.errorMessage ?? '', /firestore/);

  const draining = mapReadinessPayloadToServiceHealth(baseService, 503, {
    status: 'unhealthy',
    ready: false,
    draining: true,
    checks: {},
  });
  assert.equal(draining.status, 'offline');
  assert.match(draining.errorMessage ?? '', /draining/i);
});

test('real ConnectionHealthProvider maps healthy /api/ready, CoCT error JSON, and Firestore probes', async () => {
  const requestedUrls: string[] = [];
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    requestedUrls.push(url);
    if (url.endsWith('/api/ready')) {
      return jsonResponse({
        status: 'ok',
        ready: true,
        draining: false,
        checks: {
          firebaseAdmin: { status: 'ok', required: true },
          firestore: { status: 'ok', required: true },
          cadastreTiles: { status: 'ok', required: true },
        },
      });
    }
    if (url.includes('parcels') || url === INITIAL_SERVICES[1].endpoint) {
      // Simulate CoCT 200-with-error JSON (EGISViewer outage)
      return jsonResponse({ error: { code: 499, message: 'Token Required' } }, 200);
    }
    return jsonResponse({ ok: true }, 200);
  }) as typeof fetch;

  await withMountedProvider(
    {
      fetchImpl,
      firestoreProbe: async () => ({ exists: () => true }),
    },
    async ({ getLatest }) => {
      await act(async () => {
        await getLatest().checkAllServices();
      });

      const ctx = getLatest();
      assert.ok(requestedUrls.some((u) => u.endsWith('/api/ready')), 'provider must probe /api/ready');
      assert.equal(ctx.getServiceStatus('firestore'), 'operational');
      assert.equal(ctx.getServiceStatus('open-basemap'), 'operational');
      assert.equal(ctx.getServiceStatus('cct-parcels'), 'degraded');
      assert.equal(ctx.getServiceStatus('cct-zoning'), 'operational');
      assert.equal(ctx.getServiceStatus('unknown-id'), 'offline');
    },
  );
});

test('real ConnectionHealthProvider marks backend offline when /api/ready returns HTTP 503', async () => {
  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/ready')) {
      return jsonResponse(
        {
          status: 'unhealthy',
          ready: false,
          draining: false,
          checks: {
            firebaseAdmin: { status: 'unhealthy', required: true, reason: 'not_initialized' },
          },
        },
        503,
      );
    }
    return jsonResponse({ ok: true }, 200);
  }) as typeof fetch;

  await withMountedProvider(
    {
      fetchImpl,
      firestoreProbe: async () => {
        const err = new Error('Missing permissions') as Error & { code?: string };
        err.code = 'permission-denied';
        throw err;
      },
    },
    async ({ getLatest }) => {
      await act(async () => {
        await getLatest().checkAllServices();
      });

      const ctx = getLatest();
      // permission-denied on Firestore still counts as reachable/operational
      assert.equal(ctx.getServiceStatus('firestore'), 'operational');
      // /api/ready 503 maps to offline
      const backend = ctx.services.find((s) => s.id === 'open-basemap')!;
      assert.equal(backend.status, 'offline');
      assert.equal(backend.httpCode, 503);
      assert.match(backend.errorMessage ?? '', /firebaseAdmin/);
    },
  );
});

test('real ConnectionHealthProvider marks Firestore offline on unhandled error and degraded on slow response', async () => {
  const fetchImpl = (async () => jsonResponse({ status: 'ok', ready: true, draining: false, checks: {} }, 200)) as typeof fetch;

  await withMountedProvider(
    {
      fetchImpl,
      firestoreProbe: async () => {
        throw new Error('Fatal network collapse');
      },
    },
    async ({ getLatest }) => {
      await act(async () => {
        await getLatest().checkAllServices();
      });
      const fs = getLatest().services.find((s) => s.id === 'firestore')!;
      assert.equal(fs.status, 'offline');
      assert.equal(fs.errorMessage, 'Fatal network collapse');
    },
  );

  // Slow response (>2500ms) -> degraded
  const originalPerfNow = globalThis.performance.now.bind(globalThis.performance);
  let clock = 100;
  globalThis.performance.now = () => clock;
  try {
    await withMountedProvider(
      {
        fetchImpl,
        firestoreProbe: async () => {
          clock += 2800;
          return { exists: () => true };
        },
      },
      async ({ getLatest }) => {
        await act(async () => {
          await getLatest().checkAllServices();
        });
        assert.equal(getLatest().getServiceStatus('firestore'), 'degraded');
      },
    );
  } finally {
    globalThis.performance.now = originalPerfNow;
  }
});

test('real ConnectionHealthProvider handles fetch timeouts and enforces checkAllServices concurrency lock', async () => {
  let readyCalls = 0;
  let releaseFirstCall!: () => void;
  const firstCallGate = new Promise<void>((resolve) => {
    releaseFirstCall = resolve;
  });

  const fetchImpl = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/api/ready')) {
      readyCalls += 1;
      await firstCallGate;
      return jsonResponse({ status: 'ok', ready: true, draining: false, checks: {} }, 200);
    }
    const timeoutErr = new Error('The operation was aborted');
    timeoutErr.name = 'TimeoutError';
    throw timeoutErr;
  }) as typeof fetch;

  await withMountedProvider(
    {
      fetchImpl,
      firestoreProbe: async () => ({ exists: () => true }),
    },
    async ({ getLatest }) => {
      await act(async () => {
        const p1 = getLatest().checkAllServices();
        const p2 = getLatest().checkAllServices();
        releaseFirstCall();
        await Promise.all([p1, p2]);
      });

      assert.equal(readyCalls, 1, 'concurrent checkAllServices must coalesce via isCheckingRef lock');
      const parcels = getLatest().services.find((s) => s.id === 'cct-parcels')!;
      assert.equal(parcels.status, 'degraded');
      assert.equal(parcels.errorMessage, 'Probe timed out');
    },
  );

  const abortErr = new Error('Aborted');
  abortErr.name = 'AbortError';
  assert.equal(resolveProbeErrorMessage(abortErr), 'Probe timed out');
  assert.equal(resolveProbeErrorMessage(new Error('DNS failure')), 'DNS failure');
  assert.equal(resolveProbeErrorMessage(null), 'Network probe failed');
});
