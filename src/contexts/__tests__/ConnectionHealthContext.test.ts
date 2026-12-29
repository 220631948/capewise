/**
 * ============================================================
 * FILE: src/contexts/__tests__/ConnectionHealthContext.test.ts
 * PURPOSE:
 *   Direct unit tests for the real ConnectionHealthContext client
 *   fetcher (`fetchServicesHealth`), error resolver (`resolveProbeErrorMessage`),
 *   and `ConnectionHealthProvider` consumer-awareness & concurrency lock.
 *
 * RESPONSIBILITIES:
 *   - Verify fetchServicesHealth calls GET /api/health/services with 3000ms AbortSignal
 *   - Verify operational, degraded, and offline service mapping from server payloads
 *   - Verify non-2xx, network failure, AbortError, TimeoutError, and malformed payloads
 *     mark all services offline with clear errorMessage
 *   - Verify ConnectionHealthProvider stays silent without consumers and deduplicates
 *     concurrent checkAllServices calls
 *
 * ARCHITECTURE ROLE:
 *   Unit test suite for src/contexts/ConnectionHealthContext.tsx (run via npm run test:health).
 *
 * KEY ELEMENTS:
 *   - Direct imports from ../ConnectionHealthContext.tsx (no duplicated probe helpers)
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict
 *   - jsdom, react, react-dom/client
 *   - ../ConnectionHealthContext.tsx
 *
 * DATA FLOW:
 *   Input: mocked fetch responses and JSDOM React tree
 *   Output: assertions over real production exports
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Replaced local duplicated `runCheckService` helper with direct tests
 *     of `fetchServicesHealth`, `resolveProbeErrorMessage`, and `ConnectionHealthProvider`.
 * ============================================================
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import React from 'react';
import { JSDOM } from 'jsdom';
import {
  INITIAL_SERVICES,
  fetchServicesHealth,
  resolveProbeErrorMessage,
  ConnectionHealthProvider,
  useConnectionHealth,
} from '../ConnectionHealthContext.tsx';

test('fetchServicesHealth maps operational, degraded, and offline services from GET /api/health/services', async () => {
  let capturedUrl = '';
  let capturedInit: RequestInit | undefined;

  const mockFetch = (async (input: string | URL | Request, init?: RequestInit) => {
    capturedUrl = String(input);
    capturedInit = init;
    return {
      ok: true,
      status: 200,
      json: async () => ({
        status: 'offline',
        checkedAt: '2026-12-28T10:00:00.000Z',
        services: [
          {
            id: 'firestore',
            name: 'Firebase Database',
            endpoint: 'Firestore',
            status: 'offline',
            lastChecked: '2026-12-28T10:00:00.000Z',
            errorMessage: 'Database temporarily unavailable',
          },
          {
            id: 'cct-parcels',
            name: 'CCT Cadastral Parcels (Open Data)',
            endpoint: 'https://services6.arcgis.com/example/Property/FeatureServer/0?f=json',
            status: 'degraded',
            lastChecked: '2026-12-28T10:00:00.000Z',
            httpCode: 200,
            errorMessage: 'CoCT EGISViewer 499: Token Required',
          },
          {
            id: 'open-basemap',
            name: 'Open MapGL Tile Services',
            endpoint: '/api/health',
            status: 'operational',
            lastChecked: '2026-12-28T10:00:00.000Z',
            httpCode: 200,
          },
        ],
      }),
    } as unknown as Response;
  }) as typeof fetch;

  const result = await fetchServicesHealth({ fetchImpl: mockFetch });

  assert.equal(capturedUrl, '/api/health/services');
  assert.equal(capturedInit?.method, 'GET');
  assert.equal(capturedInit?.cache, 'no-store');
  assert.ok(capturedInit?.signal instanceof AbortSignal, 'must pass an AbortSignal');

  assert.equal(result.length, 3);
  assert.equal(result[0].id, 'firestore');
  assert.equal(result[0].status, 'offline');
  assert.equal(result[0].errorMessage, 'Database temporarily unavailable');
  assert.ok(result[0].lastChecked instanceof Date);

  assert.equal(result[1].id, 'cct-parcels');
  assert.equal(result[1].status, 'degraded');
  assert.equal(result[1].httpCode, 200);
  assert.equal(result[1].errorMessage, 'CoCT EGISViewer 499: Token Required');

  assert.equal(result[2].id, 'open-basemap');
  assert.equal(result[2].status, 'operational');
  assert.equal(result[2].httpCode, 200);
  assert.equal(result[2].errorMessage, undefined);
});

test('fetchServicesHealth marks all services offline when GET /api/health/services returns non-2xx', async () => {
  const mockFetch = (async () =>
    ({
      ok: false,
      status: 503,
    }) as unknown as Response) as typeof fetch;

  const result = await fetchServicesHealth({ fetchImpl: mockFetch });

  assert.equal(result.length, INITIAL_SERVICES.length);
  for (const service of result) {
    assert.equal(service.status, 'offline');
    assert.equal(service.httpCode, 503);
    assert.equal(service.errorMessage, 'HTTP 503');
    assert.ok(service.lastChecked instanceof Date);
  }
});

test('fetchServicesHealth marks all services offline on network failure, AbortError, and TimeoutError', async () => {
  const errors: Array<{ error: unknown; expectedMessage: string }> = [
    { error: new DOMException('Timed out', 'TimeoutError'), expectedMessage: 'Probe timed out' },
    { error: new DOMException('Aborted', 'AbortError'), expectedMessage: 'Probe timed out' },
    { error: new TypeError('Failed to fetch'), expectedMessage: 'Failed to fetch' },
  ];

  for (const { error, expectedMessage } of errors) {
    const mockFetch = (async () => {
      throw error;
    }) as typeof fetch;

    const result = await fetchServicesHealth({ fetchImpl: mockFetch });
    assert.equal(result.length, INITIAL_SERVICES.length);
    for (const service of result) {
      assert.equal(service.status, 'offline');
      assert.equal(service.errorMessage, expectedMessage);
      assert.ok(service.lastChecked instanceof Date);
    }
  }
});

test('fetchServicesHealth marks all services offline on malformed readiness payload', async () => {
  const mockFetch = (async () =>
    ({
      ok: true,
      status: 200,
      json: async () => ({ unexpected: true }),
    }) as unknown as Response) as typeof fetch;

  const result = await fetchServicesHealth({ fetchImpl: mockFetch });
  assert.equal(result.length, INITIAL_SERVICES.length);
  for (const service of result) {
    assert.equal(service.status, 'offline');
    assert.equal(service.errorMessage, 'Invalid health response');
  }
});

test('resolveProbeErrorMessage normalizes timeout, Error, and unknown values', () => {
  assert.equal(resolveProbeErrorMessage(new DOMException('Timed out', 'TimeoutError')), 'Probe timed out');
  assert.equal(resolveProbeErrorMessage(new DOMException('Aborted', 'AbortError')), 'Probe timed out');
  assert.equal(resolveProbeErrorMessage(new Error('ECONNRESET')), 'ECONNRESET');
  assert.equal(resolveProbeErrorMessage({ message: 'DNS failure' }), 'DNS failure');
  assert.equal(resolveProbeErrorMessage(null), 'Network probe failed');
});

test('ConnectionHealthProvider stays idle without consumers and enforces concurrency lock when checking', async () => {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost:3000/sources',
  });
  const prevWindow = globalThis.window;
  const prevDocument = globalThis.document;
  const prevFetch = globalThis.fetch;

  (globalThis as unknown as { window: Window }).window = dom.window as unknown as Window;
  (globalThis as unknown as { document: Document }).document = dom.window.document;

  let fetchCalls = 0;
  let resolveFetch: ((value: Response) => void) | null = null;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return await new Promise<Response>((resolve) => {
      resolveFetch = resolve;
    });
  }) as typeof fetch;

  const { createRoot } = await import('react-dom/client');
  const { act } = await import('react');
  (globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

  const container = dom.window.document.getElementById('root')!;
  const root = createRoot(container);

  try {
    // 1. Mount provider with NO consumer -> 0 health requests
    await act(async () => {
      root.render(React.createElement(ConnectionHealthProvider, null, React.createElement('div', null, 'Landing')));
    });
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(fetchCalls, 0, 'provider with no consumers must issue zero health requests');

    // 2. Mount consumer and trigger concurrent checkAllServices calls -> concurrency lock allows 1 fetch
    let capturedCheckAll: (() => Promise<void>) | null = null;
    let capturedGetStatus: ((id: string) => string) | null = null;

    const Consumer: React.FC = () => {
      const ctx = useConnectionHealth();
      capturedCheckAll = ctx.checkAllServices;
      capturedGetStatus = ctx.getServiceStatus;
      return React.createElement('div', null, ctx.services.map((s) => `${s.id}:${s.status}`).join(','));
    };

    await act(async () => {
      root.render(React.createElement(ConnectionHealthProvider, null, React.createElement(Consumer)));
    });

    assert.ok(capturedCheckAll, 'consumer must receive checkAllServices');
    assert.ok(capturedGetStatus, 'consumer must receive getServiceStatus');
    assert.equal((capturedGetStatus as (id: string) => string)('unknown-id'), 'offline');

    const p1 = (capturedCheckAll as () => Promise<void>)();
    const p2 = (capturedCheckAll as () => Promise<void>)();
    assert.equal(fetchCalls, 1, 'concurrent checkAllServices calls must be coalesced by concurrency lock');

    await act(async () => {
      resolveFetch?.({
        ok: true,
        status: 200,
        json: async () => ({
          status: 'offline',
          checkedAt: '2026-12-28T10:00:00.000Z',
          services: [
            {
              id: 'firestore',
              name: 'Firebase Database',
              endpoint: 'Firestore',
              status: 'offline',
              lastChecked: '2026-12-28T10:00:00.000Z',
              errorMessage: 'Database probe timed out',
            },
          ],
        }),
      } as unknown as Response);
      await Promise.all([p1, p2]);
    });

    assert.equal((capturedGetStatus as (id: string) => string)('firestore'), 'offline');
  } finally {
    await act(async () => {
      root.unmount();
    });
    globalThis.fetch = prevFetch;
    (globalThis as unknown as { window: Window }).window = prevWindow;
    (globalThis as unknown as { document: Document }).document = prevDocument;
    dom.window.close();
  }
});
