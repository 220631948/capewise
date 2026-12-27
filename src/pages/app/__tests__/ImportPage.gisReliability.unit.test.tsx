/**
 * ============================================================
 * FILE: src/pages/app/__tests__/ImportPage.gisReliability.unit.test.tsx
 * PURPOSE:
 *   Behavioral JSDOM unit tests for ImportPage GIS preview reliability:
 *   - Request cancellation (AbortController) and monotonic sequence guards
 *     when switching files or clicking Clear during pending GIS preview.
 *   - Mode-aware 10,000-feature server vs 500-feature browser fallback
 *     messaging on HTTP 404/501 and actionable >500-feature fallback errors.
 *   - Geometry-backed GIS retries routing through POST /api/import/gis/retry
 *     for Retry Selected, Retry Failed / Ambiguous, and per-row Retry (both
 *     active and history-reloaded jobs) while keeping CSV-only retries on
 *     POST /api/import/csv.
 *
 * RESPONSIBILITIES:
 *   - Exercise ImportPage DOM interactions with deterministic stubbed fetch.
 *   - Verify AbortSignal cancellation and stale-response suppression.
 *   - Verify fallback notice and >500-feature browser cap messaging.
 *   - Verify GIS vs CSV retry routing across all three retry controls.
 *
 * ARCHITECTURE ROLE:
 *   Regression test suite for /app/import GIS preview and retry reliability.
 *
 * KEY ELEMENTS:
 *   - JSDOM + React 19 createRoot + act harness
 *   - Deferred fetch promises to deterministically test race conditions
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - @/pages/app/ImportPage
 *   - @/contexts/ConnectionHealthContext
 *
 * DATA FLOW:
 *   Input: Simulated file selections, deferred fetch responses, button clicks
 *   Output: DOM assertions and captured fetch requests/signals
 *
 * CHANGE NOTES:
 *   - 2026-12-27: Initial GIS preview cancellation, fallback messaging, and
 *     geometry-backed retry behavioral test suite.
 *
 * AI AGENT NOTES:
 *   - Keep network-free; restore globalThis.fetch and JSDOM globals in afterEach.
 * ============================================================
 */

import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter } from 'react-router';
import { AuthProvider } from '@/contexts/AuthContext';
import { ConnectionHealthProvider } from '@/contexts/ConnectionHealthContext';

interface DomEnv {
  dom: JSDOM;
  container: HTMLElement;
  cleanup: () => void;
}

function setupDom(url = 'http://localhost/app/import'): DomEnv {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url });
  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    HTMLElement: g.HTMLElement,
    Element: g.Element,
    HTMLInputElement: g.HTMLInputElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLButtonElement: g.HTMLButtonElement,
    Node: g.Node,
    EventTarget: g.EventTarget,
    MutationObserver: g.MutationObserver,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    MouseEvent: g.MouseEvent,
    KeyboardEvent: g.KeyboardEvent,
    Blob: g.Blob,
    File: g.File,
    FileReader: g.FileReader,
    FormData: g.FormData,
    getComputedStyle: g.getComputedStyle,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
    ResizeObserver: g.ResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: g.IS_REACT_ACT_ENVIRONMENT,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLButtonElement = dom.window.HTMLButtonElement;
  g.Node = dom.window.Node;
  g.EventTarget = dom.window.EventTarget;
  g.MutationObserver = dom.window.MutationObserver;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.Blob = dom.window.Blob;
  g.File = dom.window.File;
  g.FileReader = dom.window.FileReader;
  g.FormData = dom.window.FormData;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.requestAnimationFrame =
    dom.window.requestAnimationFrame?.bind(dom.window) ?? ((cb: FrameRequestCallback) => setTimeout(cb, 0));
  g.cancelAnimationFrame =
    dom.window.cancelAnimationFrame?.bind(dom.window) ?? ((id: number) => clearTimeout(id));
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [k, v] of Object.entries(prev)) {
        g[k] = v;
      }
      dom.window.close();
    },
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function selectFileOnInput(env: DomEnv, input: HTMLInputElement, file: File) {
  Object.defineProperty(input, 'files', { value: [file], configurable: true });
  input.dispatchEvent(new env.dom.window.Event('change', { bubbles: true }));
}

describe('ImportPage GIS preview cancellation, fallback messaging, and geometry-backed retries', () => {
  let env: DomEnv | null = null;
  let unmountRoot: (() => Promise<void>) | null = null;
  let restoreFetch: (() => void) | null = null;

  afterEach(async () => {
    if (unmountRoot) {
      await unmountRoot();
      unmountRoot = null;
    }
    if (restoreFetch) {
      restoreFetch();
      restoreFetch = null;
    }
    if (env) {
      env.cleanup();
      env = null;
    }
  });

  it('aborts pending GIS preview and ignores late response/error when switching to a second file or clicking Clear', async () => {
    env = setupDom('http://localhost/app/import');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const previewDeferreds: Array<ReturnType<typeof createDeferred<Response>>> = [];
    const previewSignals: Array<AbortSignal | null | undefined> = [];

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/history')) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/import/gis/preview')) {
        const d = createDeferred<Response>();
        previewDeferreds.push(d);
        previewSignals.push(init?.signal);
        return d.promise;
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import']}>
          <AuthProvider>
            <ConnectionHealthProvider>
              <ImportPage />
            </ConnectionHealthProvider>
          </AuthProvider>
        </MemoryRouter>,
      );
    });

    const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
    assert.ok(fileInput);

    // 1. Select first GIS file (request stays pending)
    const firstGis = new env.dom.window.File(['{"type":"FeatureCollection","features":[]}'], 'first_slow.geojson', {
      type: 'application/geo+json',
    });
    await act(async () => {
      selectFileOnInput(env!, fileInput, firstGis);
      await new Promise((r) => setTimeout(r, 15));
    });

    assert.equal(previewDeferreds.length, 1, 'first GIS preview request should be in flight');
    assert.ok(previewSignals[0], 'first GIS preview request must pass an AbortSignal');
    assert.equal(previewSignals[0]?.aborted, false);
    assert.ok(
      env.container.textContent?.includes('Uploading to server'),
      'loading indicator should be visible while preview is pending',
    );

    // 2. Immediately switch to a second GIS file before first resolves
    const secondGis = new env.dom.window.File(['{"type":"FeatureCollection","features":[]}'], 'second_fast.geojson', {
      type: 'application/geo+json',
    });
    await act(async () => {
      selectFileOnInput(env!, fileInput, secondGis);
      await new Promise((r) => setTimeout(r, 15));
    });

    assert.equal(previewSignals[0]?.aborted, true, 'first GIS preview AbortSignal must abort when second file is selected');
    assert.equal(previewDeferreds.length, 2, 'second GIS preview request should be in flight');
    assert.equal(previewSignals[1]?.aborted, false);

    // Resolve the second (newer) preview first
    await act(async () => {
      previewDeferreds[1].resolve(
        new Response(
          JSON.stringify({
            uploadId: 'upload-second',
            fileName: 'second_fast.geojson',
            format: 'geojson',
            crs: { name: 'WGS 84 (EPSG:4326)', epsg: 'EPSG:4326', reprojected: false, southOriented: false },
            totalFeatureCount: 2,
            validFeatureCount: 2,
            invalidFeatures: [],
            headers: ['site_name'],
            previewRows: [{ __geometryType: 'Polygon', site_name: 'Newer Site' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(env.container.textContent?.includes('second_fast.geojson'));
    assert.ok(env.container.textContent?.includes('Newer Site'));

    // Now resolve the stale first request with different data (simulating late arrival)
    await act(async () => {
      previewDeferreds[0].resolve(
        new Response(
          JSON.stringify({
            uploadId: 'upload-first-stale',
            fileName: 'first_slow.geojson',
            format: 'geojson',
            crs: { name: 'WGS 84 (EPSG:4326)', epsg: 'EPSG:4326', reprojected: false, southOriented: false },
            totalFeatureCount: 99,
            validFeatureCount: 99,
            invalidFeatures: [],
            headers: ['stale_col'],
            previewRows: [{ __geometryType: 'Point', stale_col: 'STALE DATA' }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(env.container.textContent?.includes('second_fast.geojson'), 'newer preview filename must remain');
    assert.ok(env.container.textContent?.includes('Newer Site'), 'newer preview rows must remain');
    assert.ok(!env.container.textContent?.includes('first_slow.geojson'), 'stale preview filename must not overwrite');
    assert.ok(!env.container.textContent?.includes('STALE DATA'), 'stale preview rows must not overwrite');

    // 3. Start a third GIS preview, then click Clear while pending; late error must not touch cleared state
    const thirdGis = new env.dom.window.File(['{"type":"FeatureCollection","features":[]}'], 'third_clear.geojson', {
      type: 'application/geo+json',
    });
    await act(async () => {
      selectFileOnInput(env!, fileInput, thirdGis);
      await new Promise((r) => setTimeout(r, 15));
    });

    assert.equal(previewDeferreds.length, 3);
    assert.equal(previewSignals[2]?.aborted, false);

    const clearBtn = Array.from(env.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Clear',
    );
    assert.ok(clearBtn, 'expected Clear button');

    await act(async () => {
      clearBtn.click();
      await new Promise((r) => setTimeout(r, 15));
    });

    assert.equal(previewSignals[2]?.aborted, true, 'Clear must abort pending GIS preview request');
    assert.ok(!env.container.textContent?.includes('Uploading to server'));

    // Late failure on cleared request must NOT surface a parse error
    await act(async () => {
      previewDeferreds[2].resolve(
        new Response(JSON.stringify({ error: { message: 'Late server error' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await new Promise((r) => setTimeout(r, 20));
    });

    assert.ok(
      !env.container.textContent?.includes('Late server error'),
      'late error from cleared preview must not overwrite cleared UI state',
    );
  });

  it('shows 500-feature browser fallback notice on HTTP 404/501 and actionable mode-specific error for >500 features', async () => {
    env = setupDom('http://localhost/app/import');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/history')) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/import/gis/preview')) {
        return new Response(JSON.stringify({ error: { message: 'Not implemented' } }), {
          status: 501,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import']}>
          <AuthProvider>
            <ConnectionHealthProvider>
              <ImportPage />
            </ConnectionHealthProvider>
          </AuthProvider>
        </MemoryRouter>,
      );
    });

    // Schema guide advertises both 10,000-feature server mode and 500-feature browser fallback cap
    assert.ok(
      env.container.textContent?.includes('10,000') &&
        env.container.textContent?.includes('browser fallback mode supports up to 500 features'),
      'schema guide must clarify both 10,000-feature server GIS limit and 500-feature browser fallback cap',
    );

    const fileInput = env.container.querySelector('input[type="file"]') as HTMLInputElement;
    assert.ok(fileInput);

    // Upload a >500 feature GeoJSON while server preview returns 501
    const features = Array.from({ length: 505 }, (_, i) => ({
      type: 'Feature',
      properties: { name: `Site ${i + 1}` },
      geometry: { type: 'Point', coordinates: [18.41 + i * 0.0001, -33.91] },
    }));
    const largeGeoJson = JSON.stringify({ type: 'FeatureCollection', features });
    const largeFile = new env.dom.window.File([largeGeoJson], 'portfolio_505.geojson', {
      type: 'application/geo+json',
    });
    // Ensure File.prototype.arrayBuffer works cleanly in JSDOM
    Object.defineProperty(largeFile, 'arrayBuffer', {
      value: async () => new TextEncoder().encode(largeGeoJson).buffer,
    });

    await act(async () => {
      selectFileOnInput(env!, fileInput, largeFile);
      await new Promise((r) => setTimeout(r, 80));
    });

    const text = env.container.textContent ?? '';
    assert.ok(
      text.includes('Server GIS preview is unavailable') && text.includes('Browser fallback mode is active'),
      'must display inline browser fallback notice on HTTP 501',
    );
    assert.ok(
      text.includes('500 features') && text.includes('Split the archive into batches'),
      'must display actionable mode-specific error for >500 features in browser fallback mode',
    );
  });

  it('routes all three retry actions to POST /api/import/gis/retry for geometry-backed GIS rows and keeps CSV-only retries on POST /api/import/csv', async () => {
    env = setupDom('http://localhost/app/import?jobId=gis-history-job-1');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const retryRequests: Array<{
      url: string;
      body: { features?: Array<{ geometry?: GeoJSON.Geometry }>; rows?: Array<Record<string, string>> };
    }> = [];
    const sampleGeom = {
      type: 'Polygon',
      coordinates: [
        [
          [18.41, -33.908],
          [18.411, -33.908],
          [18.411, -33.907],
          [18.41, -33.907],
          [18.41, -33.908],
        ],
      ],
    };

    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/history')) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/import/gis-history-job-1/status')) {
        return new Response(
          JSON.stringify({
            jobId: 'gis-history-job-1',
            status: 'completed',
            rowCount: 2,
            processedRows: 2,
            matchedCount: 0,
            ambiguousCount: 1,
            failedCount: 1,
            fileName: 'parcels_geom_only.geojson',
            errorRows: [
              { row: 1, field: 'lookup', reason: 'Transient timeout', status: 'failed' },
              { row: 2, field: 'lookup', reason: 'Ambiguous match', status: 'ambiguous' },
            ],
            enrichedRows: [
              {
                row: 1,
                status: 'failed',
                field: 'lookup',
                reason: 'Transient timeout',
                originalRow: { site_label: 'Site A' },
                erfNumber: null,
                address: null,
                suburb: null,
                geometry: sampleGeom,
                provenance: 'Unmatched',
              },
              {
                row: 2,
                status: 'ambiguous',
                field: 'lookup',
                reason: 'Ambiguous match',
                originalRow: { site_label: 'Site B' },
                erfNumber: null,
                address: null,
                suburb: null,
                geometry: sampleGeom,
                provenance: 'Ambiguous',
              },
            ],
            resultLayerId: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/import/gis/retry') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}'));
        retryRequests.push({ url, body: parsed });
        return new Response(
          JSON.stringify({
            jobId: `gis-retry-${retryRequests.length}`,
            status: 'completed',
            rowCount: parsed.features.length,
            processedRows: parsed.features.length,
            matchedCount: 0,
            ambiguousCount: 1,
            failedCount: 1,
            fileName: parsed.fileName,
            errorRows: [],
            enrichedRows: [
              {
                row: 1,
                status: 'failed',
                field: 'lookup',
                reason: 'Transient timeout',
                originalRow: { site_label: 'Site A' },
                geometry: sampleGeom,
                provenance: 'Unmatched',
              },
              {
                row: 2,
                status: 'ambiguous',
                field: 'lookup',
                reason: 'Ambiguous match',
                originalRow: { site_label: 'Site B' },
                geometry: sampleGeom,
                provenance: 'Ambiguous',
              },
            ],
            resultLayerId: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/import/csv') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}'));
        retryRequests.push({ url, body: parsed });
        return new Response(
          JSON.stringify({
            jobId: 'csv-retry-1',
            status: 'completed',
            rowCount: parsed.rows.length,
            processedRows: parsed.rows.length,
            matchedCount: 1,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import?jobId=gis-history-job-1']}>
          <AuthProvider>
            <ConnectionHealthProvider>
              <ImportPage />
            </ConnectionHealthProvider>
          </AuthProvider>
        </MemoryRouter>,
      );
      await new Promise((r) => setTimeout(r, 40));
    });

    // Action 1: Retry Failed / Ambiguous (all 2 rows)
    const retryAllBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Failed / Ambiguous'),
    );
    assert.ok(retryAllBtn, 'expected Retry Failed / Ambiguous button');
    await act(async () => {
      retryAllBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.equal(retryRequests.length, 1);
    assert.ok(retryRequests[0].url.includes('/api/import/gis/retry'), 'Retry Failed / Ambiguous must call /api/import/gis/retry');
    assert.equal(retryRequests[0].body.features.length, 2);
    assert.deepEqual(retryRequests[0].body.features[0].geometry, sampleGeom);

    // Action 2: Retry Selected (select row 1 checkbox)
    const row1Checkbox = env.container.querySelector(
      '[role="checkbox"][aria-label="Select row 1 for retry"], input[aria-label="Select row 1 for retry"]',
    ) as HTMLElement | null;
    assert.ok(row1Checkbox, 'expected row 1 retry checkbox');
    await act(async () => {
      row1Checkbox.click();
      await new Promise((r) => setTimeout(r, 15));
    });
    const retrySelectedBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Selected'),
    );
    assert.ok(retrySelectedBtn, 'expected Retry Selected button');
    await act(async () => {
      retrySelectedBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.equal(retryRequests.length, 2);
    assert.ok(retryRequests[1].url.includes('/api/import/gis/retry'), 'Retry Selected must call /api/import/gis/retry');
    assert.equal(retryRequests[1].body.features.length, 1);
    assert.deepEqual(retryRequests[1].body.features[0].geometry, sampleGeom);

    // Action 3: Per-row Retry button
    const rowRetryBtn = Array.from(env.container.querySelectorAll('button')).find(
      (b) => b.textContent?.trim() === 'Retry',
    );
    assert.ok(rowRetryBtn, 'expected per-row Retry button');
    await act(async () => {
      rowRetryBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.equal(retryRequests.length, 3);
    assert.ok(retryRequests[2].url.includes('/api/import/gis/retry'), 'Per-row Retry must call /api/import/gis/retry');
    assert.equal(retryRequests[2].body.features.length, 1);
  });

  it('keeps CSV-only retries routing through POST /api/import/csv with no regression', async () => {
    env = setupDom('http://localhost/app/import?jobId=csv-history-job-1');
    const { ImportPage } = await import('../ImportPage');
    const { createRoot } = await import('react-dom/client');
    const root = createRoot(env.container);
    unmountRoot = async () => {
      await act(async () => {
        root.unmount();
      });
    };

    const requests: Array<{
      url: string;
      body: { rows?: Array<Record<string, string>> };
    }> = [];
    const prevFetch = globalThis.fetch;
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url.includes('/api/import/history')) {
        return new Response(JSON.stringify({ jobs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/api/import/csv-history-job-1/status')) {
        return new Response(
          JSON.stringify({
            jobId: 'csv-history-job-1',
            status: 'completed',
            rowCount: 1,
            processedRows: 1,
            matchedCount: 0,
            ambiguousCount: 0,
            failedCount: 1,
            fileName: 'addresses.csv',
            columnMapping: { streetAddress: 'street_address' },
            errorRows: [{ row: 1, field: 'street_address', reason: 'Geocode failed', status: 'failed' }],
            enrichedRows: [
              {
                row: 1,
                status: 'failed',
                field: 'street_address',
                reason: 'Geocode failed',
                originalRow: { street_address: '42 Somerset Rd, Green Point' },
                geometry: null,
                provenance: 'Unmatched',
              },
            ],
            resultLayerId: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if ((url.includes('/api/import/csv') || url.includes('/api/import/gis/retry')) && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}'));
        requests.push({ url, body: parsed });
        return new Response(
          JSON.stringify({
            jobId: 'csv-retry-done',
            status: 'completed',
            rowCount: 1,
            processedRows: 1,
            matchedCount: 1,
            ambiguousCount: 0,
            failedCount: 0,
            errorRows: [],
            enrichedRows: [],
            resultLayerId: null,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;
    restoreFetch = () => {
      globalThis.fetch = prevFetch;
    };

    await act(async () => {
      root.render(
        <MemoryRouter initialEntries={['/app/import?jobId=csv-history-job-1']}>
          <AuthProvider>
            <ConnectionHealthProvider>
              <ImportPage />
            </ConnectionHealthProvider>
          </AuthProvider>
        </MemoryRouter>,
      );
      await new Promise((r) => setTimeout(r, 40));
    });

    const retryAllBtn = Array.from(env.container.querySelectorAll('button')).find((b) =>
      b.textContent?.includes('Retry Failed / Ambiguous'),
    );
    assert.ok(retryAllBtn, 'expected Retry Failed / Ambiguous button');
    await act(async () => {
      retryAllBtn.click();
      await new Promise((r) => setTimeout(r, 30));
    });

    assert.equal(requests.length, 1);
    assert.ok(requests[0].url.includes('/api/import/csv'), 'CSV-only retry must still call /api/import/csv');
    assert.deepEqual(requests[0].body.rows, [{ street_address: '42 Somerset Rd, Green Point' }]);
  });
});
