/**
 * ============================================================
 * FILE: src/components/ui/__tests__/LabelInNameFixes.unit.test.tsx
 * PURPOSE:
 *   Targeted WCAG 2.2 Level A SC 2.5.3 (Label in Name) unit tests covering
 *   all 9 remediated controls across 7 workspace components:
 *   MapCameraPad, ComparePage, WatchlistsPage, StreetViewCard, ValuationTab,
 *   DrawerTabBar, and ProjectsPage (idle + loading states).
 *
 * RESPONSIBILITIES:
 *   - Verify every updated control's accessible name contains its visible
 *     label text in order (preventing WCAG Failure F96)
 *   - Verify ComparePage buttons wire supplemental context via aria-describedby
 *     (WCAG G211 + ARIA1) without overriding visible labels
 *   - Verify WatchlistsPage and ProjectsPage reuse Button itemContext/loading
 *     primitives so accessible names stay synced across idle and loading states
 *   - Verify DrawerTabBar renders Value & Rates with visible short text Value
 *
 * ARCHITECTURE ROLE:
 *   Auto-discovered unit test suite protecting WCAG 2.2 SC 2.5.3 Label in Name
 *   compliance for voice-control and screen-reader users.
 *
 * KEY ELEMENTS:
 *   - computeAccessibleName() and getVisibleText() DOM helpers
 *   - withDom() jsdom + React 19 createRoot harness
 *   - 7 component test cases covering all 9 remediated controls
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - MapCameraPad, ComparePage, WatchlistsPage, StreetViewCard, ValuationTab,
 *     DrawerTabBar, ProjectsPage, Tabs
 *
 * DATA FLOW:
 *   Input: Rendered component trees with mocked hooks/data in jsdom
 *   Output: Verified accessible names, aria-describedby, aria-busy, and sr-only spans
 *
 * CHANGE NOTES:
 *   - 2026-12-29: Initial test suite covering all 9 WCAG 2.2 SC 2.5.3 fixes.
 * ============================================================
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import React, { act } from 'react';
import { JSDOM } from 'jsdom';
import { MemoryRouter, Route, Routes } from 'react-router';
import {
  clearOfflineCadastre,
  forceInMemoryFallback,
  hydrateCadastreRecords,
} from '@/services/offlineCadastreService';

function normalizeWhitespace(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function collectText(node: Node, includeSrOnly: boolean): string {
  if (node.nodeType === 3) {
    return node.textContent ?? '';
  }
  if (node.nodeType !== 1) {
    return '';
  }
  const el = node as Element;
  if (el.getAttribute('aria-hidden') === 'true') {
    return '';
  }
  if (!includeSrOnly && el.classList.contains('sr-only')) {
    return '';
  }
  let out = '';
  for (const child of Array.from(el.childNodes)) {
    out += collectText(child, includeSrOnly);
  }
  return out;
}

function getVisibleText(el: Element): string {
  return normalizeWhitespace(collectText(el, false));
}

function computeAccessibleName(el: Element): string {
  const ariaLabel = el.getAttribute('aria-label');
  if (ariaLabel && ariaLabel.trim().length > 0) {
    return normalizeWhitespace(ariaLabel);
  }
  return normalizeWhitespace(collectText(el, true));
}

function assertLabelInName(el: Element, expectedVisibleLabel: string): void {
  const visible = getVisibleText(el);
  const accName = computeAccessibleName(el);
  assert.ok(
    visible.toLowerCase().includes(expectedVisibleLabel.toLowerCase()),
    `Expected visible label "${expectedVisibleLabel}" in visible text "${visible}"`
  );
  assert.ok(
    accName.toLowerCase().includes(expectedVisibleLabel.toLowerCase()),
    `Expected accessible name "${accName}" to contain visible label "${expectedVisibleLabel}" (WCAG SC 2.5.3)`
  );
}

interface DomHarness {
  dom: JSDOM;
  container: HTMLElement;
  mount: (element: React.ReactElement) => Promise<void>;
  unmount: () => Promise<void>;
}

async function withDom(url: string, fn: (h: DomHarness) => Promise<void>): Promise<void> {
  const dom = new JSDOM('<!doctype html><html><body><div id="app"></div></body></html>', {
    url,
  });

  const g = globalThis as Record<string, unknown>;
  const prev = {
    window: g.window,
    document: g.document,
    localStorage: g.localStorage,
    actEnv: g.IS_REACT_ACT_ENVIRONMENT,
    getComputedStyle: g.getComputedStyle,
    HTMLElement: g.HTMLElement,
    HTMLFormElement: g.HTMLFormElement,
    HTMLInputElement: g.HTMLInputElement,
    Element: g.Element,
    SVGElement: g.SVGElement,
    Node: g.Node,
    NodeFilter: g.NodeFilter,
    EventTarget: g.EventTarget,
    Event: g.Event,
    CustomEvent: g.CustomEvent,
    KeyboardEvent: g.KeyboardEvent,
    MouseEvent: g.MouseEvent,
    MutationObserver: g.MutationObserver,
    ResizeObserver: g.ResizeObserver,
    requestAnimationFrame: g.requestAnimationFrame,
    cancelAnimationFrame: g.cancelAnimationFrame,
  };

  g.window = dom.window;
  g.document = dom.window.document;
  g.localStorage = dom.window.localStorage;
  g.IS_REACT_ACT_ENVIRONMENT = true;
  g.getComputedStyle = dom.window.getComputedStyle.bind(dom.window);
  g.HTMLElement = dom.window.HTMLElement;
  g.HTMLFormElement = dom.window.HTMLFormElement;
  g.HTMLInputElement = dom.window.HTMLInputElement;
  g.Element = dom.window.Element;
  g.SVGElement = dom.window.SVGElement;
  g.Node = dom.window.Node;
  g.NodeFilter = dom.window.NodeFilter;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.CustomEvent = dom.window.CustomEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.MouseEvent = dom.window.MouseEvent;
  g.MutationObserver = dom.window.MutationObserver;
  g.ResizeObserver = class ResizeObserver {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  g.requestAnimationFrame = (cb: FrameRequestCallback) => setTimeout(() => cb(Date.now()), 0);
  g.cancelAnimationFrame = (id: number) => clearTimeout(id);

  const { createRoot } = await import('react-dom/client');
  const container = dom.window.document.getElementById('app')!;
  const root = createRoot(container);

  const h: DomHarness = {
    dom,
    container,
    mount: async (element) => {
      await act(async () => {
        root.render(element);
      });
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };

  try {
    await fn(h);
  } finally {
    await h.unmount().catch(() => {});
    g.window = prev.window;
    g.document = prev.document;
    g.localStorage = prev.localStorage;
    g.IS_REACT_ACT_ENVIRONMENT = prev.actEnv;
    g.getComputedStyle = prev.getComputedStyle;
    g.HTMLElement = prev.HTMLElement;
    g.HTMLFormElement = prev.HTMLFormElement;
    g.HTMLInputElement = prev.HTMLInputElement;
    g.Element = prev.Element;
    g.SVGElement = prev.SVGElement;
    g.Node = prev.Node;
    g.NodeFilter = prev.NodeFilter;
    g.EventTarget = prev.EventTarget;
    g.Event = prev.Event;
    g.CustomEvent = prev.CustomEvent;
    g.KeyboardEvent = prev.KeyboardEvent;
    g.MouseEvent = prev.MouseEvent;
    g.MutationObserver = prev.MutationObserver;
    g.ResizeObserver = prev.ResizeObserver;
    g.requestAnimationFrame = prev.requestAnimationFrame;
    g.cancelAnimationFrame = prev.cancelAnimationFrame;
    dom.window.close();
  }
}

describe('WCAG 2.2 SC 2.5.3 Label in Name fixes across 7 components', () => {
  it('1. MapCameraPad Left and Right buttons prefix aria-label with visible text (G208)', async () => {
    await withDom('http://localhost/app/map', async ({ container, mount }) => {
      const { MapCameraPad } = await import('@/components/map/controls/MapCameraPad');
      await mount(
        <MapCameraPad
          bearing={0}
          pitch={0}
          onPanBy={() => {}}
          onRotateBy={() => {}}
          onPitchBy={() => {}}
          onResetNorth={() => {}}
        />
      );

      const trigger = container.querySelector('button[aria-label="Camera navigation"]') as HTMLButtonElement;
      assert.ok(trigger, 'Camera navigation trigger must render');
      await act(async () => {
        trigger.click();
      });

      const leftBtn = container.querySelector('button[aria-label="Left: Rotate counterclockwise"]');
      const rightBtn = container.querySelector('button[aria-label="Right: Rotate clockwise"]');
      assert.ok(leftBtn, 'Left rotate button must expose aria-label="Left: Rotate counterclockwise"');
      assert.ok(rightBtn, 'Right rotate button must expose aria-label="Right: Rotate clockwise"');

      assertLabelInName(leftBtn, 'Left');
      assertLabelInName(rightBtn, 'Right');
      assert.ok(computeAccessibleName(leftBtn).startsWith('Left'));
      assert.ok(computeAccessibleName(rightBtn).startsWith('Right'));
    });
  });

  it('2. ComparePage Export Dossier and Copy Link buttons preserve visible labels and wire accessibleDescription (G211 + ARIA1)', async () => {
    await withDom('http://localhost/app/compare?erfs=cct-101,cct-202', async ({ dom, container, mount }) => {
      const [{ ComparePage }, { AuthProvider }, { CompareProvider, COMPARE_STORAGE_KEY }, { ConnectionHealthProvider }] =
        await Promise.all([
          import('@/pages/app/ComparePage'),
          import('@/contexts/AuthContext'),
          import('@/contexts/CompareContext'),
          import('@/contexts/ConnectionHealthContext'),
        ]);

      dom.window.localStorage.removeItem(COMPARE_STORAGE_KEY);
      const mockFetcher = async (id: string) => ({
        id: `wcgp-${id}`,
        erfNumber: id,
        suburb: 'Sea Point',
        municipality: 'City of Cape Town',
        center: { lng: 18.385, lat: -33.918 },
        geometry: { type: 'Point' as const, coordinates: [18.385, -33.918] as [number, number] },
        zoning: 'SR1',
        zoningCategory: 'Single Residential',
        marketValuation: 3_000_000,
        extentM2: 600,
        provenance: {
          sourceId: 'cct-cadastre',
          sourceName: 'City of Cape Town Open Data',
          retrievalTimestamp: '2026-12-26T10:00:00.000Z',
          verificationStatus: 'verified-source-record' as const,
        },
      });

      await mount(
        <AuthProvider>
          <ConnectionHealthProvider>
            <CompareProvider fetcher={mockFetcher} autoHydrate={true}>
              <MemoryRouter initialEntries={['/app/compare?erfs=cct-101,cct-202']}>
                <Routes>
                  <Route path="/app/compare" element={<ComparePage />} />
                </Routes>
              </MemoryRouter>
            </CompareProvider>
          </ConnectionHealthProvider>
        </AuthProvider>
      );

      await act(async () => {
        await new Promise((r) => setTimeout(r, 20));
      });

      const buttons = Array.from(container.querySelectorAll('button'));
      const exportBtn = buttons.find((b) => getVisibleText(b) === 'Export Dossier');
      const copyBtn = buttons.find((b) => getVisibleText(b) === 'Copy Link');

      assert.ok(exportBtn, 'Export Dossier button must render');
      assert.ok(copyBtn, 'Copy Link button must render');

      assert.strictEqual(exportBtn.getAttribute('aria-label'), null);
      assert.strictEqual(copyBtn.getAttribute('aria-label'), null);
      assertLabelInName(exportBtn, 'Export Dossier');
      assertLabelInName(copyBtn, 'Copy Link');

      const exportDescId = exportBtn.getAttribute('aria-describedby');
      const copyDescId = copyBtn.getAttribute('aria-describedby');
      assert.ok(exportDescId, 'Export Dossier must wire aria-describedby');
      assert.ok(copyDescId, 'Copy Link must wire aria-describedby');
      assert.strictEqual(
        dom.window.document.getElementById(exportDescId!)?.textContent,
        'Export underwriting dossier'
      );
      assert.strictEqual(
        dom.window.document.getElementById(copyDescId!)?.textContent,
        'Copy comparison link'
      );
    });
  });

  it('3. WatchlistsPage View on Map button uses Button itemContext without splitting visible text (G208)', async () => {
    await withDom('http://localhost/app/watchlists', async ({ container, mount }) => {
      const { WatchlistsPage } = await import('@/pages/app/WatchlistsPage');
      const mockHook = (() => ({
        watchlists: [
          {
            id: 'wl-1',
            ownerUid: 'user-1',
            name: 'Sea Point Portfolio',
            filters: { allotmentArea: 'SEA POINT', zoning: 'GR4' },
            alertsEnabled: true,
          },
        ],
        matchLogs: [],
        isLoading: false,
        error: null,
        fetchWatchlists: async () => {},
        createWatchlist: async () => 'wl-new',
        updateWatchlist: async () => {},
        deleteWatchlist: async () => {},
        markMatchRead: async () => {},
      })) as unknown as typeof import('@/hooks/useWatchlists').useWatchlists;

      await mount(
        <MemoryRouter initialEntries={['/app/watchlists']}>
          <WatchlistsPage
            watchlistsHook={mockHook}
            suburbFetcher={async () => ['SEA POINT']}
          />
        </MemoryRouter>
      );

      const viewMapBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => getVisibleText(b) === 'View on Map'
      );
      assert.ok(viewMapBtn, 'View on Map button must render');
      assert.strictEqual(viewMapBtn.getAttribute('aria-label'), null);
      assertLabelInName(viewMapBtn, 'View on Map');
      const accName = computeAccessibleName(viewMapBtn);
      assert.strictEqual(accName, 'View on Map: Sea Point Portfolio');
    });
  });

  it('4. StreetViewCard overlay button preserves Property POV (Click to Expand) at start of accessible name (G208)', async () => {
    await withDom('http://localhost/app/map', async ({ container, mount }) => {
      const { StreetViewCard } = await import('@/components/map/StreetViewCard');
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          json: async () => ({
            available: true,
            token: 'test-media-token',
            expiresAt: Date.now() + 60_000,
          }),
        }) as unknown as Response) as typeof fetch;

      try {
        await mount(<StreetViewCard lat={-33.9249} lng={18.4241} propertyId="erf-101" />);
        await act(async () => {
          await new Promise((r) => setTimeout(r, 15));
        });

        const expandBtn = container.querySelector('button');
        assert.ok(expandBtn, 'StreetViewCard expand button must render');
        assertLabelInName(expandBtn, 'Property POV (Click to Expand)');
        assert.ok(
          computeAccessibleName(expandBtn).startsWith('Property POV (Click to Expand)'),
          'Accessible name must start with Property POV (Click to Expand)'
        );
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  it('5. ValuationTab comparable parcel card button exposes visible ERF details and Fly to without overriding aria-label (G211)', async () => {
    await withDom('http://localhost/app/map', async ({ container, mount }) => {
      const origFetch = globalThis.fetch;
      globalThis.fetch = (async () =>
        ({
          ok: true,
          status: 200,
          statusText: 'OK',
          json: async () => ({ type: 'FeatureCollection', features: [] }),
        }) as Response) as typeof fetch;

      forceInMemoryFallback(true);
      await clearOfflineCadastre();
      await hydrateCadastreRecords([
        {
          id: 'wcgp-gp-1',
          objectId: 9101,
          erfNumber: '9101',
          suburb: 'Green Point',
          allotmentArea: 'Green Point',
          municipality: 'City of Cape Town',
          address: '10 Main Road, Green Point',
          zoningCode: 'GR4',
          zoningDescription: 'General Residential 4 (GR4)',
          valuationZar: 5_100_000,
          extentM2: 680,
          center: { lng: 18.4112, lat: -33.9082 },
        },
        {
          id: 'wcgp-gp-2',
          objectId: 9102,
          erfNumber: '9102',
          suburb: 'Green Point',
          allotmentArea: 'Green Point',
          municipality: 'City of Cape Town',
          address: '22 High Level Road, Green Point',
          zoningCode: 'GR4',
          zoningDescription: 'General Residential 4 (GR4)',
          valuationZar: 5_600_000,
          extentM2: 720,
          center: { lng: 18.4126, lat: -33.9074 },
        },
      ]);

      try {
        const { ValuationTab } = await import('@/components/map/drawer/ValuationTab');
        await mount(
          <MemoryRouter>
            <ValuationTab
              feature={{
                id: 'wcgp-gp-1',
                erfNumber: '9101',
                allotmentArea: 'Green Point',
                lastValuation: 5_100_000,
                areaSqm: 680,
                zoning: 'GR4',
                coordinates: [18.4112, -33.9082],
              } as unknown as Parameters<typeof ValuationTab>[0]['feature']}
              valuationResult={{
                estimatedValue: 5_100_000,
                confidenceCategory: 'High',
                confidenceScore: 90,
              }}
              coctRatesResult={null}
              udzEligibility={null}
              rentalEstimate={null}
              anomalyResult={null}
              marketSegment={null}
              priceForecast={null}
              memoizedValuationTrends={[]}
              memoizedTransactionHistory={[]}
              compRadiusKm={2.0}
              setCompRadiusKm={() => {}}
              compZoningMatchOnly={false}
              setCompZoningMatchOnly={() => {}}
              compDateWindowMonths={24}
              setCompDateWindowMonths={() => {}}
              activeTab="valuation"
              setActiveTab={() => {}}
              elevation={20}
              isElevationLoading={false}
              featureAnnotations={[]}
              isEditingNote={false}
              setIsEditingNote={() => {}}
              editingNote={null}
              setEditingNote={() => {}}
              handleSaveNote={async () => {}}
              startEditNote={() => {}}
              deleteAnnotation={async () => {}}
              getProjectName={() => null}
              handleCompareClick={() => {}}
              isComparing={() => false}
              compareItems={[]}
              isAddDealOpen={false}
              setIsAddDealOpen={() => {}}
              heritageStatus={null}
              isLowLyingCatchment={false}
              zoningEnvelope={{} as unknown as Parameters<typeof ValuationTab>[0]['zoningEnvelope']}
              propertyRisk={null}
              bufferResults={[]}
              isAnalyzingBuffer={false}
              bufferFeature={null}
              isSavingBuffer={false}
              assembledParcels={[]}
              is3dEnvelopeActive={false}
            />
          </MemoryRouter>
        );

        await act(async () => {
          await new Promise((r) => setTimeout(r, 30));
        });

        const compList = container.querySelector('[role="list"][aria-label="Ranked comparable parcels"]');
        assert.ok(compList, 'Ranked comparable parcels list must render');
        const compBtn = compList.querySelector('button');
        assert.ok(compBtn, 'Comparable parcel card button must render');
        assert.strictEqual(compBtn.getAttribute('aria-label'), null);
        assertLabelInName(compBtn, 'ERF 9102');
        assertLabelInName(compBtn, 'Fly to');
      } finally {
        globalThis.fetch = origFetch;
      }
    });
  });

  it('6. DrawerTabBar valuation tab pairs visible short label Value with aria-label Value & Rates (G208)', async () => {
    await withDom('http://localhost/app/map', async ({ container, mount }) => {
      const [{ DrawerTabBar, CANONICAL_DRAWER_TABS }, { Tabs }] = await Promise.all([
        import('@/components/map/drawer/DrawerTabBar'),
        import('@/components/ui/Tabs'),
      ]);

      await mount(
        <Tabs value="valuation" onValueChange={() => {}}>
          <DrawerTabBar activeTab="valuation" onTabChange={() => {}} />
        </Tabs>
      );

      for (const tab of CANONICAL_DRAWER_TABS) {
        const trigger = container.querySelector(`#tab-${tab.id}`);
        assert.ok(trigger, `Drawer tab #tab-${tab.id} must render`);
        const expectedShort = tab.short ?? tab.label;
        assertLabelInName(trigger, expectedShort);
        assert.ok(
          computeAccessibleName(trigger).toLowerCase().startsWith(expectedShort.toLowerCase()),
          `Drawer tab ${tab.id} accessible name must start with "${expectedShort}"`
        );
      }

      const valuationTab = container.querySelector('#tab-valuation');
      assert.strictEqual(valuationTab?.getAttribute('aria-label'), 'Value & Rates');
      assert.strictEqual(getVisibleText(valuationTab!), 'Value');
    });
  });

  it('7. ProjectsPage Create button stays synced across idle (Create: Project) and loading (Creating...: Project + aria-busy) states (G208)', async () => {
    await withDom('http://localhost/app/projects', async ({ dom, container, mount }) => {
      const { ProjectsPage } = await import('@/pages/app/ProjectsPage');

      let resolveCreate!: (id: string) => void;
      const mockProjectsHook = (() => ({
        projects: [],
        isLoading: false,
        error: null,
        fetchProjects: async () => {},
        createProject: async () => 'proj-1',
      })) as unknown as typeof import('@/hooks/useProjects').useProjects;

      await mount(
        <MemoryRouter initialEntries={['/app/projects']}>
          <ProjectsPage
            projectsHook={mockProjectsHook}
            createProjectOverride={() =>
              new Promise<string>((resolve) => {
                resolveCreate = resolve;
              })
            }
          />
        </MemoryRouter>
      );

      const input = container.querySelector('#new-project-name-input') as HTMLInputElement;
      assert.ok(input, 'New project name input must render');

      const nativeSetter = Object.getOwnPropertyDescriptor(
        dom.window.HTMLInputElement.prototype,
        'value'
      )?.set;
      await act(async () => {
        nativeSetter?.call(input, 'Waterfront Feasibility');
        input.dispatchEvent(new dom.window.Event('input', { bubbles: true }));
      });

      const createBtn = Array.from(container.querySelectorAll('button')).find(
        (b) => getVisibleText(b) === 'Create'
      ) as HTMLButtonElement | undefined;
      assert.ok(createBtn, 'Create button must render');
      assert.strictEqual(createBtn.getAttribute('aria-label'), null);
      assert.strictEqual(createBtn.getAttribute('aria-busy'), null);
      assertLabelInName(createBtn, 'Create');
      assert.strictEqual(computeAccessibleName(createBtn), 'Create: Project');

      await act(async () => {
        createBtn.click();
      });

      assert.strictEqual(createBtn.disabled, true);
      assert.strictEqual(createBtn.getAttribute('aria-busy'), 'true');
      assert.strictEqual(createBtn.getAttribute('aria-label'), null);
      assertLabelInName(createBtn, 'Creating...');
      assert.strictEqual(computeAccessibleName(createBtn), 'Creating...: Project');

      await act(async () => {
        resolveCreate('proj-new');
      });
    });
  });
});
