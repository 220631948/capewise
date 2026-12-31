/**
 * ============================================================
 * FILE: src/components/planning/__tests__/CadDxfExportCard.unit.test.ts
 * PURPOSE:
 *   Unit and integration tests for CadDxfExportCard and proposedHeightM
 *   propagation through ParcelPlanningTab, DepartureDeltaSimulator,
 *   Planning3DMassingView, and MassingSimulator:
 *   - 2D preview renders inline SVG schematic + metrics + active projection
 *     label without triggering a file download
 *   - Separate "Download 2D DXF" button downloads cached preview.dxf with
 *     the active projection slug in the filename (and no extra fetch)
 *   - 3D Massing DXF download includes the active projection slug
 *   - Switching coordinate projections, geometry, or proposedHeightM clears
 *     stale preview state and ignores late responses from prior requests
 *   - proposedHeightM flows from ParcelPlanningTab simulators to DXF payloads
 *     and resets on statutory reset or parcel switch
 *
 * HARNESS: jsdom + MemoryRouter + AuthContext.Provider + createRoot + act.
 * ============================================================
 */

import { describe, test } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import type { ErfRecord } from '@/types/spatial';

type AuthContextModule = typeof import('@/contexts/AuthContext');
type AuthContextValue = NonNullable<
  React.ComponentProps<AuthContextModule['AuthContext']['Provider']>['value']
>;

function makeAuthValue(): AuthContextValue {
  return {
    user: null,
    claims: null,
    loading: false,
    isAuthReady: true,
    googleAccessToken: null,
    signInWithGoogle: async () => {
      throw new Error('not implemented in test');
    },
    signUpWithEmail: async () => {},
    signInWithEmail: async () => {},
    logout: async () => {},
    isSuperAdmin: () => false,
    hasPermission: () => false,
    role: null,
    refreshCustomClaims: async () => {},
    logPermissionDeniedError: () => {},
  };
}

function makeParcel(overrides: Partial<ErfRecord> = {}): ErfRecord {
  return {
    id: 'C01600070000102900000',
    erfNumber: '1029',
    suburb: 'Claremont',
    allotmentArea: 'Claremont',
    zoning: 'SR1',
    areaSqm: 620,
    center: { lng: 18.465, lat: -33.985 },
    properties: {
      SG26_CODE: 'C01600070000102900000',
    },
    geometry: {
      type: 'Polygon',
      coordinates: [
        [
          [18.4648, -33.9852],
          [18.4652, -33.9852],
          [18.4652, -33.9848],
          [18.4648, -33.9848],
          [18.4648, -33.9852],
        ],
      ],
    },
    ...overrides,
  } as ErfRecord;
}

function makePreviewPayload(overrides?: {
  dxf?: string;
  maxHeightM?: number;
  parcelAreaM2?: number;
}) {
  return {
    dxf: overrides?.dxf ?? '0\nSECTION\n2\nHEADER\n0\nENDSEC\n0\nEOF\n',
    summary: {
      parcelAreaM2: overrides?.parcelAreaM2 ?? 620,
      buildableAreaM2: 390,
      maxHeightM: overrides?.maxHeightM ?? 11.0,
      streetSetbackM: 3.5,
      commonBoundarySetbackM: 3.0,
      setbackDegenerate: false,
      disclaimer: 'Advisory only',
      layers: ['01_ERF_BOUNDARY', '02_DMS_SETBACKS', '04_CONSTRAINTS_DISCLAIMER'],
    },
    previewSvgPaths: {
      boundary: 'M 10 10 L 90 10 L 90 90 L 10 90 Z',
      setback: 'M 20 20 L 80 20 L 80 80 L 20 80 Z',
      viewBox: '0 0 100 100',
    },
  };
}

interface DownloadCapture {
  filename: string;
  blob: Blob;
}

async function withDom(
  fn: (ctx: {
    dom: JSDOM;
    container: HTMLElement;
    downloads: DownloadCapture[];
    mount: (element: React.ReactElement) => Promise<void>;
    flush: (ms?: number) => Promise<void>;
    setRangeValue: (input: HTMLInputElement, value: number) => Promise<void>;
    CadDxfExportCard: typeof import('../CadDxfExportCard')['CadDxfExportCard'];
    ParcelPlanningTab: typeof import('../ParcelPlanningTab')['ParcelPlanningTab'];
    MemoryRouter: typeof import('react-router')['MemoryRouter'];
    AuthContext: AuthContextModule['AuthContext'];
    auth: typeof import('@/lib/firebase')['auth'];
  }) => Promise<void>,
): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url: 'http://localhost/app/map',
    pretendToBeVisual: true,
  });

  const g = globalThis as Record<string, unknown>;
  const globalsToPatch = [
    'window',
    'document',
    'localStorage',
    'HTMLElement',
    'Element',
    'Node',
    'Event',
    'CustomEvent',
    'EventTarget',
    'KeyboardEvent',
    'MouseEvent',
    'FocusEvent',
    'SVGElement',
    'DocumentFragment',
    'MutationObserver',
    'NodeFilter',
    'getComputedStyle',
    'requestAnimationFrame',
    'cancelAnimationFrame',
  ] as const;

  const savedGlobals: Record<string, unknown> = {};
  for (const key of globalsToPatch) {
    savedGlobals[key] = g[key];
    const winVal = (dom.window as unknown as Record<string, unknown>)[key];
    g[key] =
      key === 'getComputedStyle' || key === 'requestAnimationFrame' || key === 'cancelAnimationFrame'
        ? typeof winVal === 'function'
          ? (winVal as (...args: unknown[]) => unknown).bind(dom.window)
          : winVal
        : winVal;
  }
  const savedAct = g.IS_REACT_ACT_ENVIRONMENT;
  const savedResizeObserver = g.ResizeObserver;
  const savedFetch = globalThis.fetch;
  const savedCreateObjectURL = URL.createObjectURL;
  const savedRevokeObjectURL = URL.revokeObjectURL;
  const savedAnchorClick = dom.window.HTMLAnchorElement.prototype.click;

  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };

  const downloads: DownloadCapture[] = [];
  const blobByUrl = new Map<string, Blob>();
  let urlSeq = 0;

  URL.createObjectURL = ((blob: Blob) => {
    const objectUrl = `blob:test-${++urlSeq}`;
    blobByUrl.set(objectUrl, blob);
    return objectUrl;
  }) as typeof URL.createObjectURL;

  URL.revokeObjectURL = (() => {}) as typeof URL.revokeObjectURL;

  dom.window.HTMLAnchorElement.prototype.click = function clickSpy(this: HTMLAnchorElement) {
    const blob = blobByUrl.get(this.href);
    if (blob) {
      downloads.push({ filename: this.download, blob });
    }
  };

  const [
    { createRoot },
    { CadDxfExportCard },
    { ParcelPlanningTab },
    { MemoryRouter },
    { AuthContext },
    { auth },
  ] = await Promise.all([
    import('react-dom/client'),
    import('../CadDxfExportCard'),
    import('../ParcelPlanningTab'),
    import('react-router'),
    import('@/contexts/AuthContext'),
    import('@/lib/firebase'),
  ]);

  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const flush = async (ms = 20) => {
    await act(async () => {
      await new Promise((r) => setTimeout(r, ms));
    });
  };

  const mount = async (element: React.ReactElement) => {
    await act(async () => {
      root.render(element);
    });
    await flush();
  };

  const setRangeValue = async (input: HTMLInputElement, value: number) => {
    const setter = Object.getOwnPropertyDescriptor(
      dom.window.HTMLInputElement.prototype,
      'value',
    )?.set;
    await act(async () => {
      setter?.call(input, String(value));
      input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      input.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
    });
    await flush();
  };

  try {
    await fn({
      dom,
      container,
      downloads,
      mount,
      flush,
      setRangeValue,
      CadDxfExportCard,
      ParcelPlanningTab,
      MemoryRouter,
      AuthContext,
      auth,
    });
  } finally {
    await act(async () => {
      root.unmount();
    });
    dom.window.HTMLAnchorElement.prototype.click = savedAnchorClick;
    URL.createObjectURL = savedCreateObjectURL;
    URL.revokeObjectURL = savedRevokeObjectURL;
    globalThis.fetch = savedFetch;
    g.IS_REACT_ACT_ENVIRONMENT = savedAct;
    g.ResizeObserver = savedResizeObserver;
    for (const key of globalsToPatch) {
      g[key] = savedGlobals[key];
    }
    dom.window.close();
  }
}

function findButtonByText(container: HTMLElement, text: string): HTMLButtonElement {
  const buttons = Array.from(container.querySelectorAll('button'));
  const found = buttons.find((btn) => btn.textContent?.includes(text));
  assert.ok(found, `Expected button containing "${text}"`);
  return found;
}

async function waitFor<T>(
  predicate: () => T | null | undefined,
  flush: (ms?: number) => Promise<void>,
  timeoutMs = 3000,
): Promise<T> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const val = predicate();
    if (val) return val;
    await flush(30);
  }
  throw new Error('Timed out waiting for condition in test');
}

describe('CadDxfExportCard — decoupled 2D preview, CRS reset, and proposedHeightM wiring', () => {
  test('previewing 2D setbacks renders SVG + active projection label without triggering download, and Download 2D DXF uses cached payload with projection slug', async () => {
    await withDom(async ({ container, downloads, mount, flush, CadDxfExportCard }) => {
      let fetchCalls = 0;
      const previewPayload = makePreviewPayload({ dxf: '0\nSECTION\n2\nENTITIES\n0\nEOF\n' });

      globalThis.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes('/api/cad/dxf/preview')) {
          fetchCalls += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({ data: previewPayload }),
          } as Response;
        }
        return { ok: false, status: 404, json: async () => ({}) } as Response;
      }) as typeof fetch;

      await mount(React.createElement(CadDxfExportCard, { feature: makeParcel() }));

      // Switch to Lo19 before previewing
      const lo19Btn = findButtonByText(container, 'Lo19');
      await act(async () => {
        lo19Btn.click();
      });

      const previewBtn = findButtonByText(container, '2D DXF Preview');
      await act(async () => {
        previewBtn.click();
      });
      await flush();

      assert.equal(fetchCalls, 1, 'Preview should make 1 request to /api/cad/dxf/preview');
      assert.equal(
        downloads.length,
        0,
        'Clicking 2D DXF Preview must NOT trigger an unsolicited file download',
      );

      const projectionBadge = container.querySelector('[data-testid="cad-dxf-preview-projection"]');
      assert.ok(projectionBadge, 'Preview header should render active coordinate projection label');
      assert.equal(projectionBadge.textContent?.trim(), 'Lo19');
      assert.ok(
        container.querySelector('svg[aria-label="2D parcel boundary and setback schematic"]'),
        'Preview should render inline SVG schematic',
      );

      const downloadBtn = findButtonByText(container, 'Download 2D DXF');
      await act(async () => {
        downloadBtn.click();
      });

      assert.equal(fetchCalls, 1, 'Download 2D DXF should reuse cached preview.dxf without re-fetching');
      assert.equal(downloads.length, 1, 'Clicking Download 2D DXF should trigger 1 download');
      assert.equal(downloads[0].filename, 'capewise-erf-1029-lo19-2d-preview.dxf');
      assert.equal(await downloads[0].blob.text(), previewPayload.dxf);
    });
  });

  test('3D Massing DXF download includes the active coordinate projection slug in the filename', async () => {
    await withDom(async ({ container, downloads, mount, flush, CadDxfExportCard, auth }) => {
      const authMutable = auth as unknown as { currentUser: unknown };
      const prevUser = authMutable.currentUser;
      authMutable.currentUser = {
        getIdToken: async () => 'mock-session-bearer',
      };

      try {
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes('/api/cad/dxf/massing')) {
            return {
              ok: true,
              status: 200,
              text: async () => '0\nSECTION\n2\n3D_MASSING\n0\nEOF\n',
            } as Response;
          }
          return { ok: false, status: 404, json: async () => ({}) } as Response;
        }) as typeof fetch;

        await mount(React.createElement(CadDxfExportCard, { feature: makeParcel() }));

        const utmBtn = findButtonByText(container, 'UTM 34S');
        await act(async () => {
          utmBtn.click();
        });

        const export3dBtn = findButtonByText(container, '3D Massing DXF');
        await act(async () => {
          export3dBtn.click();
        });
        await flush();

        assert.equal(downloads.length, 1);
        assert.equal(downloads[0].filename, 'capewise-erf-1029-utm-34s-3d-massing.dxf');
      } finally {
        authMutable.currentUser = prevUser;
      }
    });
  });

  test('switching coordinate projections clears stale preview state and ignores late responses from prior requests', async () => {
    await withDom(async ({ container, mount, flush, CadDxfExportCard }) => {
      let resolveFirst!: (res: Response) => void;
      let firstSignalAborted = false;
      let callCount = 0;

      globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/cad/dxf/preview')) {
          callCount += 1;
          if (callCount === 1) {
            init?.signal?.addEventListener('abort', () => {
              firstSignalAborted = true;
            });
            return new Promise<Response>((resolve) => {
              resolveFirst = resolve;
            });
          }
          return Promise.resolve({
            ok: true,
            status: 200,
            json: async () => ({ data: makePreviewPayload({ parcelAreaM2: 777 }) }),
          } as Response);
        }
        return Promise.resolve({ ok: false, status: 404, json: async () => ({}) } as Response);
      }) as typeof fetch;

      await mount(React.createElement(CadDxfExportCard, { feature: makeParcel() }));

      // Start a 2D preview request under Local (m)
      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });

      // Switch projection to Lo19 while the first request is still in flight
      await act(async () => {
        findButtonByText(container, 'Lo19').click();
      });
      await flush();

      assert.equal(firstSignalAborted, true, 'Switching projection should abort in-flight preview request');

      // Now resolve the stale first request anyway (simulating a late response)
      await act(async () => {
        resolveFirst({
          ok: true,
          status: 200,
          json: async () => ({ data: makePreviewPayload({ parcelAreaM2: 111 }) }),
        } as Response);
      });
      await flush();

      assert.equal(
        container.querySelector('[data-testid="cad-dxf-preview-panel"]'),
        null,
        'Late response from previous projection must NOT populate preview state',
      );

      // Request preview under Lo19, then switch to UTM 34S and verify preview clears
      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();

      assert.ok(
        container.querySelector('[data-testid="cad-dxf-preview-panel"]'),
        'Fresh Lo19 preview should render',
      );
      assert.match(container.textContent ?? '', /777 m²/);

      await act(async () => {
        findButtonByText(container, 'UTM 34S').click();
      });
      await flush();

      assert.equal(
        container.querySelector('[data-testid="cad-dxf-preview-panel"]'),
        null,
        'Switching projection must clear stale preview panel immediately',
      );
    });
  });

  test('changing proposedHeightM or parcel geometry clears stale preview state', async () => {
    await withDom(async ({ container, mount, flush, CadDxfExportCard }) => {
      globalThis.fetch = (async () => ({
        ok: true,
        status: 200,
        json: async () => ({ data: makePreviewPayload() }),
      })) as unknown as typeof fetch;

      const parcelA = makeParcel();
      await mount(
        React.createElement(CadDxfExportCard, { feature: parcelA, proposedHeightM: 12 }),
      );

      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();
      assert.ok(container.querySelector('[data-testid="cad-dxf-preview-panel"]'));

      // Change proposedHeightM -> stale preview clears
      await mount(
        React.createElement(CadDxfExportCard, { feature: parcelA, proposedHeightM: 18 }),
      );
      assert.equal(
        container.querySelector('[data-testid="cad-dxf-preview-panel"]'),
        null,
        'Changing proposedHeightM must clear stale preview',
      );

      // Re-preview then change parcel geometry -> stale preview clears
      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();
      assert.ok(container.querySelector('[data-testid="cad-dxf-preview-panel"]'));

      const parcelB = makeParcel({
        geometry: {
          type: 'Polygon',
          coordinates: [
            [
              [18.47, -33.99],
              [18.471, -33.99],
              [18.471, -33.989],
              [18.47, -33.989],
              [18.47, -33.99],
            ],
          ],
        },
      } as Partial<ErfRecord>);

      await mount(
        React.createElement(CadDxfExportCard, { feature: parcelB, proposedHeightM: 18 }),
      );
      assert.equal(
        container.querySelector('[data-testid="cad-dxf-preview-panel"]'),
        null,
        'Changing parcel geometry must clear stale preview',
      );
    });
  });

  test('proposedHeightM flows from ParcelPlanningTab simulators to CadDxfExportCard and resets on reset-to-limits or parcel switch', async () => {
    await withDom(
      async ({
        dom,
        container,
        mount,
        flush,
        setRangeValue,
        ParcelPlanningTab,
        MemoryRouter,
        AuthContext,
      }) => {
      const capturedBodies: Array<Record<string, unknown>> = [];

      globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        if (url.includes('/api/cad/dxf/preview')) {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
          capturedBodies.push(parsed);
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: makePreviewPayload({
                maxHeightM:
                  typeof parsed.proposedHeightM === 'number' ? parsed.proposedHeightM : 11.0,
              }),
            }),
          } as Response;
        }
        return {
          ok: false,
          status: 401,
          json: async () => ({ error: 'unauthenticated' }),
        } as Response;
      }) as typeof fetch;

      const renderTab = (parcel: ErfRecord) =>
        React.createElement(
          MemoryRouter,
          null,
          React.createElement(
            AuthContext.Provider,
            { value: makeAuthValue() },
            React.createElement(ParcelPlanningTab, { feature: parcel }),
          ),
        );

      const parcel1 = makeParcel({ id: 'C01600070000102900000', erfNumber: '1029' });
      await mount(renderTab(parcel1));

      // Switch to Departures sub-tab (Radix TabsTrigger responds to mousedown)
      const departuresTab = findButtonByText(container, 'Departures');
      await act(async () => {
        departuresTab.dispatchEvent(
          new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: false }),
        );
        departuresTab.focus();
        departuresTab.click();
      });

      // Adjust height slider in DepartureDeltaSimulator to 19.5m
      const departureHeightSlider = await waitFor(
        () => container.querySelector('#input-height') as HTMLInputElement | null,
        flush,
      );
      await setRangeValue(departureHeightSlider, 19.5);

      // Switch to 3D Massing sub-tab
      const massingTab = findButtonByText(container, '3D Massing');
      await act(async () => {
        massingTab.dispatchEvent(
          new dom.window.MouseEvent('mousedown', { bubbles: true, button: 0, ctrlKey: false }),
        );
        massingTab.focus();
        massingTab.click();
      });

      const massingHeightSlider = await waitFor(
        () =>
          container.querySelector(
            'input[aria-label="Simulate building height in metres"]',
          ) as HTMLInputElement | null,
        flush,
      );
      assert.equal(
        Number(massingHeightSlider.value),
        19.5,
        'MassingSimulator height slider should reflect shared proposedHeightM from DepartureDeltaSimulator',
      );

      // Click 2D DXF Preview and confirm proposedHeightM=19.5 is sent
      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();

      assert.equal(capturedBodies.length, 1);
      assert.equal(
        capturedBodies[0].proposedHeightM,
        19.5,
        'Custom height from DepartureDeltaSimulator should flow to /api/cad/dxf/preview',
      );

      // Adjust height slider in MassingSimulator to 24m
      await setRangeValue(massingHeightSlider, 24);

      // Click 2D DXF Preview again and confirm proposedHeightM=24 is sent
      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();

      assert.equal(capturedBodies.length, 2);
      assert.equal(
        capturedBodies[1].proposedHeightM,
        24,
        'Custom height from MassingSimulator should flow to /api/cad/dxf/preview',
      );

      // Click "Reset to DMS 2015 Rights" in MassingSimulator and verify proposedHeightM resets to null
      await act(async () => {
        findButtonByText(container, 'Reset to DMS 2015 Rights').click();
      });
      await flush();

      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();

      assert.equal(capturedBodies.length, 3);
      assert.equal(
        capturedBodies[2].proposedHeightM,
        null,
        'Resetting MassingSimulator should clear proposedHeightM back to statutory default',
      );

      // Set height again to 26m, then switch parcel -> proposedHeightM must reset to null
      await setRangeValue(massingHeightSlider, 26);
      const parcel2 = makeParcel({ id: 'C01600070000205000000', erfNumber: '2050' });
      await mount(renderTab(parcel2));
      await flush(60);

      await act(async () => {
        findButtonByText(container, '2D DXF Preview').click();
      });
      await flush();

      assert.equal(capturedBodies.length, 4);
      assert.equal(
        capturedBodies[3].proposedHeightM,
        null,
        'Switching parcels in ParcelPlanningTab must reset proposedHeightM to statutory default',
      );
    });
  });
});
