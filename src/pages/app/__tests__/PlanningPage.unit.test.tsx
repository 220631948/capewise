/**
 * ============================================================
 * FILE: src/pages/app/__tests__/PlanningPage.unit.test.tsx
 * PURPOSE:
 *   Unit and DOM interaction tests for src/pages/app/PlanningPage.tsx verifying:
 *   - Dynamic partitioning of gated and empty-only studios into the secondary
 *     Clearance-Gated Modules menu with automatic promotion when live data is present
 *   - URL ?tab= hydration and fallback to Observatory on unknown tabs
 *   - Keyboard navigation (ArrowLeft/ArrowRight) strictly across visible primary tabs
 *   - Auto-opening Automated Reports when clicking Generate Advisory Planning Brief
 *     from Observatory, surfacing progress, compiled dossier, and retryable errors
 *
 * RESPONSIBILITIES:
 *   - Test partitionPlanningStudios across default gated, BigQuery OSM active,
 *     commercial clearance active, and live hotspots cluster payloads
 *   - Render PlanningPage in JSDOM + MemoryRouter with stubbed fetch endpoints
 *   - Verify ARIA tablist count, secondary menu provenance notes, keyboard nav,
 *     and Observatory -> Automated Reports report compilation + retry flows
 *
 * ARCHITECTURE ROLE:
 *   Client page regression suite auto-discovered by npm run test:discover.
 *
 * KEY ELEMENTS:
 *   - partitionPlanningStudios unit tests
 *   - JSDOM + React 19 + MemoryRouter PlanningPage harness
 *
 * DEPENDENCIES:
 *   - node:test, node:assert/strict, jsdom, react, react-dom/client, react-router
 *   - ../PlanningPage
 *   - @/types/planning
 *
 * DATA FLOW:
 *   Input: workspace fixtures, initial router entries, DOM click/keyboard events
 *   Output: TAP assertions on tab partitioning, URL params, focus, and report panel state
 *
 * CHANGE NOTES:
 *   - 2026-12-28: Initial creation for gated studio menu, ?tab= sync, and report auto-open.
 * ============================================================
 */

import assert from 'node:assert/strict';
import test, { after } from 'node:test';
import React, { act } from 'react';
import type { Root } from 'react-dom/client';
import { JSDOM } from 'jsdom';
import { MemoryRouter, useLocation } from 'react-router';
import type { AutomatedPlanningReport, PlanningWorkspaceResponse } from '@/types/planning';
import { partitionPlanningStudios } from '../PlanningPage';

after(async () => {
  try {
    const [{ terminate }, { db }] = await Promise.all([
      import('firebase/firestore'),
      import('@/lib/firebase'),
    ]);
    if (db) await terminate(db);
  } catch {
    // Firestore was not initialized or already terminated
  }
});

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeWorkspaceFixture(options?: {
  suburb?: string;
  commercialClearanceApproved?: boolean;
  osmAvailable?: boolean;
  withHotspotClusters?: boolean;
}): PlanningWorkspaceResponse {
  const suburb = options?.suburb ?? 'Retreat';
  const cleared = options?.commercialClearanceApproved ?? false;
  const osmAvailable = options?.osmAvailable ?? false;
  const withHotspotClusters = options?.withHotspotClusters ?? false;

  const baseProv = {
    source: 'City of Cape Town GV2025',
    custodian: 'City of Cape Town',
    lastUpdated: '2026-12-28',
    version: '1.0',
    availability: 'live' as const,
  };

  return {
    success: true,
    suburb,
    suburbStats: null,
    center: [18.46, -34.06],
    activeParcel: null,
    commercialClearanceApproved: cleared,
    generatedAt: '2026-12-28T10:00:00.000Z',
    tenantId: 'tenant-alpha',
    studios: {
      observatory: {
        metrics: [
          {
            id: 'm-1',
            indicatorKey: 'median_valuation',
            title: 'Median Residential Valuation',
            category: 'housing',
            currentValue: 1850000,
            unit: 'ZAR',
            historicalTrendPct: 4.2,
            geographyLevel: 'suburb',
            geographyName: suburb,
            lastUpdated: '2026-12-28',
            confidenceRating: 'Authoritative',
            sourceCustodian: 'City of Cape Town',
          },
        ],
        provenance: baseProv,
      },
      housing: { scores: [], provenance: { ...baseProv, availability: 'empty' } },
      infrastructure: {
        result: {
          id: 'sc-1',
          input: {
            scenarioName: 'Baseline',
            targetSuburbOrDistrict: suburb,
            projectedNewUnits: 120,
            projectedNewPopulation: 372,
            targetDensityUnitsPerHa: 45,
            implementationYear: 2028,
          },
          baseline: {
            existingPopulation: 12000,
            existingUnits: 4000,
            existingWaterKlDay: 1800,
            existingPowerMva: 14,
          },
          projected: {
            waterDailyDemandKilolitres: 56,
            waterBaselineComparisonDeltaPct: 3.1,
            sanitationDailyEffluentKilolitres: 45,
            sanitationBaselineDeltaPct: 3.1,
            peakElectricityDemandMva: 0.42,
            solidWasteWeeklyTonnes: 1.8,
            requiredSchoolClassrooms: 2,
            requiredPrimaryHealthCareHoursWeekly: 18,
            bottlenecksIdentified: [],
          },
          differenceSummary: 'Baseline scenario.',
          confidenceScore: 78,
          generatedAt: '2026-12-28T10:00:00.000Z',
          tenantId: 'tenant-alpha',
        },
        provenance: { ...baseProv, availability: 'derived' },
      },
      accessibility: {
        profile: osmAvailable || cleared
          ? {
              id: 'acc-1',
              originCoordinates: [18.46, -34.06],
              overallScore: 72,
              walkingScore: 72,
              cyclingScore: 80,
              transitScore: 67,
              isochroneBands: [],
              missingDestinations: [],
              keyRecommendations: ['Straight-line radial catchment estimate.'],
              evaluatedAt: '2026-12-28T10:00:00.000Z',
              networkDatasetVersion: 'OSM-BQ-2025',
            }
          : null,
        provenance: osmAvailable || cleared
          ? {
              ...baseProv,
              source: 'OpenStreetMap Amenities (BigQuery)',
              availability: 'derived',
              note: 'Radial straight-line distance estimate.',
            }
          : {
              ...baseProv,
              source: 'CoCT Social Facilities & Transit Layers',
              availability: 'gated',
              note: 'Municipal social facility and transit layers require commercial redistribution clearance before activation.',
            },
      },
      change: { observations: [], provenance: { ...baseProv, availability: 'empty' } },
      hotspots: {
        clusters: withHotspotClusters
          ? [
              {
                id: 'hs-1',
                suburb,
                gridCellId: 'cell-1',
                centroidCoordinates: [18.46, -34.06],
                category: 'water_leak_pipe_burst',
                requestCount30Days: 14,
                requestCount90Days: 32,
                trendVelocityPct: 18,
                recurrenceScore: 76,
                maintenancePriority: 'Urgent',
                anonymisedDescription: 'Recurring reticulation pipe leaks along main feeder.',
                evidenceRef: 'c3-grid-1',
              },
            ]
          : [],
        provenance: cleared
          ? {
              ...baseProv,
              source: 'CoCT C3 Service Notification Grid',
              availability: withHotspotClusters ? 'live' : 'empty',
              note: `No anonymised C3 hotspot clusters recorded for ${suburb} in the active 30-day window.`,
            }
          : {
              ...baseProv,
              source: 'CoCT C3 Service Notifications (Uncleared Municipal Layer)',
              availability: 'gated',
              note: 'Municipal C3 service hotspot layers are gated pending commercial redistribution clearance.',
            },
      },
      climate: {
        profile: cleared
          ? {
              id: 'cl-1',
              parcelId: 'parcel-1',
              erfNumber: '1234',
              suburb,
              coordinates: [18.46, -34.06],
              compositeClimateRiskScore: 42,
              resilienceRating: 'Moderate Risk',
              hazards: [],
              emergencyEvacuationRouteAccess: 'Optimal',
              evaluatedAt: '2026-12-28T10:00:00.000Z',
              sourceDatasetVersions: {},
            }
          : null,
        provenance: cleared
          ? {
              ...baseProv,
              source: 'CoCT Floodplain, Coastal & Wildfire Interface Layers',
              availability: 'derived',
            }
          : {
              ...baseProv,
              source: 'CoCT Floodplain, Coastal & Wildfire Interface Layers',
              availability: 'gated',
              note: 'Municipal catchment floodline and wildfire overlays are gated pending commercial clearance.',
            },
      },
      community: { submissions: [], provenance: { ...baseProv, availability: 'empty' } },
      screening: { assessment: null, provenance: { ...baseProv, availability: 'empty' } },
      reports: { provenance: { ...baseProv, availability: 'derived' } },
      taxUdz: { provenance: { ...baseProv, availability: 'derived' } },
    },
    agentActivities: [],
  };
}

function makeReportFixture(suburb: string): AutomatedPlanningReport {
  return {
    id: 'rep-1',
    reportType: 'suburb_resilience_audit',
    title: `${suburb} Advisory Planning Briefing`,
    targetGeography: suburb,
    generatedByUserId: 'user-1',
    tenantId: 'tenant-alpha',
    createdAt: '2026-12-28T10:05:00.000Z',
    executiveSummary: `Compiled advisory summary for ${suburb}.`,
    keyIndicators: [],
    spatialFindings: ['Live municipal valuation indicators verified.'],
    statutoryRuleSummary: 'Advisory pre-screening only.',
    mitigationMatrix: [],
    evidenceCitations: [
      {
        sourceName: 'CoCT GV2025 Roll',
        custodian: 'City of Cape Town',
        date: '2026-12-28',
        license: 'Municipal Open Data',
      },
    ],
    status: 'ready',
  };
}

function setupDom() {
  const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
    url: 'http://localhost/app/planning',
  });

  const globals = [
    'window',
    'document',
    'EventTarget',
    'Event',
    'MouseEvent',
    'KeyboardEvent',
    'HTMLElement',
    'Element',
    'Node',
    'MutationObserver',
    'IS_REACT_ACT_ENVIRONMENT',
    'fetch',
  ] as const;

  const saved = new Map<string, unknown>();
  for (const key of globals) {
    saved.set(key, (globalThis as Record<string, unknown>)[key]);
  }

  const g = globalThis as Record<string, unknown>;
  g.window = dom.window;
  g.document = dom.window.document;
  g.EventTarget = dom.window.EventTarget;
  g.Event = dom.window.Event;
  g.MouseEvent = dom.window.MouseEvent;
  g.KeyboardEvent = dom.window.KeyboardEvent;
  g.HTMLElement = dom.window.HTMLElement;
  g.Element = dom.window.Element;
  g.Node = dom.window.Node;
  g.MutationObserver = dom.window.MutationObserver;
  g.IS_REACT_ACT_ENVIRONMENT = true;

  return {
    dom,
    container: dom.window.document.getElementById('root')!,
    cleanup: () => {
      for (const [key, val] of saved.entries()) {
        (globalThis as Record<string, unknown>)[key] = val;
      }
      dom.window.close();
    },
  };
}

async function mountPlanningPage(
  container: HTMLElement,
  initialEntry: string,
  fetchImpl: typeof fetch,
) {
  (globalThis as Record<string, unknown>).fetch = fetchImpl;

  const [{ createRoot }, { PlanningPage }, { AuthContext }] = await Promise.all([
    import('react-dom/client'),
    import('../PlanningPage'),
    import('@/contexts/AuthContext'),
  ]);

  const authStub = {
    user: { uid: 'test-planner', email: 'planner@capewise.test', getIdToken: async () => 'test-token' },
    loading: false,
    tenantId: 'tenant-alpha',
    role: 'tenant_admin',
    getIdToken: async () => 'test-token',
  } as unknown as React.ContextType<typeof AuthContext>;

  let currentSearch = '';
  function LocationTracker() {
    const loc = useLocation();
    currentSearch = loc.search;
    return null;
  }

  let root!: Root;
  await act(async () => {
    root = createRoot(container);
    root.render(
      React.createElement(
        AuthContext.Provider,
        { value: authStub },
        React.createElement(
          MemoryRouter,
          { initialEntries: [initialEntry] },
          React.createElement(LocationTracker),
          React.createElement(PlanningPage),
        ),
      ),
    );
  });

  // Flush microtasks for initial fetch resolution
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
  });

  return {
    get search() {
      return currentSearch;
    },
    unmount: async () => {
      await act(async () => {
        root.unmount();
      });
    },
  };
}

test('partitionPlanningStudios: default uncleared workspace places 8 active studios in primary bar and 3 in Clearance-Gated Modules', () => {
  const workspace = makeWorkspaceFixture({
    commercialClearanceApproved: false,
    osmAvailable: false,
  });
  const { primaryStudios, gatedStudios } = partitionPlanningStudios(workspace);

  assert.deepEqual(
    primaryStudios.map((s) => s.id),
    [
      'observatory',
      'housing',
      'infrastructure',
      'change',
      'community',
      'screening',
      'reports',
      'tax_udz',
    ],
  );
  assert.deepEqual(
    gatedStudios.map((s) => s.id),
    ['accessibility', 'hotspots', 'climate'],
  );
  assert.equal(gatedStudios[0].provenance?.availability, 'gated');
});

test('partitionPlanningStudios: promotes 15-Min City automatically when BigQuery OSM is available, and promotes Climate/Hotspots when live', () => {
  const withOsm = makeWorkspaceFixture({
    commercialClearanceApproved: false,
    osmAvailable: true,
  });
  const osmPartition = partitionPlanningStudios(withOsm);
  assert.equal(osmPartition.primaryStudios.length, 9);
  assert(osmPartition.primaryStudios.some((s) => s.id === 'accessibility'));
  assert.deepEqual(
    osmPartition.gatedStudios.map((s) => s.id),
    ['hotspots', 'climate'],
  );

  // Commercial clearance approved, but Service Hotspots still empty (clusters: [])
  const clearedEmptyHotspots = makeWorkspaceFixture({
    commercialClearanceApproved: true,
    osmAvailable: true,
    withHotspotClusters: false,
  });
  const clearedPartition = partitionPlanningStudios(clearedEmptyHotspots);
  assert.equal(clearedPartition.primaryStudios.length, 10);
  assert(clearedPartition.primaryStudios.some((s) => s.id === 'climate'));
  assert.deepEqual(
    clearedPartition.gatedStudios.map((s) => s.id),
    ['hotspots'],
  );

  // Commercial clearance approved AND live hotspot clusters returned
  const fullyLive = makeWorkspaceFixture({
    commercialClearanceApproved: true,
    osmAvailable: true,
    withHotspotClusters: true,
  });
  const livePartition = partitionPlanningStudios(fullyLive);
  assert.equal(livePartition.primaryStudios.length, 11);
  assert.equal(livePartition.gatedStudios.length, 0);
});

test('PlanningPage renders 8 primary tabs, Clearance-Gated Modules menu with provenance notes, and restricts arrow navigation to primary tabs', async () => {
  const dom = setupDom();
  try {
    const workspace = makeWorkspaceFixture({
      suburb: 'Retreat',
      commercialClearanceApproved: false,
      osmAvailable: false,
    });

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('/api/planning/workspace')) {
        return new Response(JSON.stringify(workspace), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/suburbs')) {
        return new Response(JSON.stringify({ items: [{ suburb: 'Retreat' }], total: 1 }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({}), { status: 200 });
    };

    const page = await mountPlanningPage(dom.container, '/app/planning?suburb=Retreat', fetchImpl);

    const primaryTabs = Array.from(
      dom.container.querySelectorAll('[role="tablist"] [role="tab"]'),
    ) as HTMLButtonElement[];
    assert.equal(primaryTabs.length, 8);
    assert.deepEqual(
      primaryTabs.map((el) => el.id),
      [
        'studio-tab-observatory',
        'studio-tab-housing',
        'studio-tab-infrastructure',
        'studio-tab-change',
        'studio-tab-community',
        'studio-tab-screening',
        'studio-tab-reports',
        'studio-tab-tax_udz',
      ],
    );

    // ArrowRight on Infrastructure skips gated 15-Min City and moves directly to Urban Change
    const infraTab = dom.container.querySelector('#studio-tab-infrastructure') as HTMLButtonElement;
    await act(async () => {
      infraTab.click();
    });
    assert(page.search.includes('tab=infrastructure'));

    await act(async () => {
      infraTab.dispatchEvent(
        new dom.dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }),
      );
    });
    assert(page.search.includes('tab=change'), 'ArrowRight must skip gated tabs and select Urban Change');

    // Open Clearance-Gated Modules menu and verify 3 gated studios with provenance notes
    const gatedTrigger = dom.container.querySelector(
      '#planning-gated-modules-trigger',
    ) as HTMLButtonElement;
    assert(gatedTrigger, 'Clearance-Gated Modules trigger must be rendered');
    assert.equal(gatedTrigger.getAttribute('aria-expanded'), 'false');

    await act(async () => {
      gatedTrigger.click();
    });
    assert.equal(gatedTrigger.getAttribute('aria-expanded'), 'true');

    const menuItems = Array.from(
      dom.container.querySelectorAll('#planning-gated-modules-menu [role="menuitem"]'),
    ) as HTMLButtonElement[];
    assert.equal(menuItems.length, 3);
    assert(menuItems[0].textContent?.includes('15-Min City'));
    assert(menuItems[1].textContent?.includes('Service Hotspots'));
    assert(menuItems[2].textContent?.includes('Climate Resilience'));
    assert(
      menuItems[2].textContent?.includes('gated pending commercial clearance'),
      'Gated menu item must display provenance note',
    );

    // Selecting Climate Resilience opens its status panel and updates ?tab=climate
    await act(async () => {
      menuItems[2].click();
    });
    assert(page.search.includes('tab=climate'));
    assert(dom.container.querySelector('#studio-panel-climate'), 'Climate panel should render');
    assert.equal(gatedTrigger.getAttribute('aria-expanded'), 'false');

    await page.unmount();
  } finally {
    dom.cleanup();
  }
});

test('PlanningPage hydrates /app/planning?suburb=Retreat&tab=screening directly and falls back to observatory for invalid ?tab=', async () => {
  const dom = setupDom();
  try {
    const workspace = makeWorkspaceFixture({ suburb: 'Retreat' });
    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url.startsWith('/api/planning/workspace')) {
        return new Response(JSON.stringify(workspace), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [{ suburb: 'Retreat' }], total: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const screeningPage = await mountPlanningPage(
      dom.container,
      '/app/planning?suburb=Retreat&tab=screening',
      fetchImpl,
    );
    assert(
      dom.container.querySelector('#studio-panel-screening'),
      'Pre-Screening panel should open directly from ?tab=screening',
    );
    await screeningPage.unmount();

    const invalidPage = await mountPlanningPage(
      dom.container,
      '/app/planning?suburb=Retreat&tab=unknown_studio',
      fetchImpl,
    );
    assert(
      dom.container.querySelector('#studio-panel-observatory'),
      'Unknown ?tab= value must fall back to Observatory',
    );
    await invalidPage.unmount();
  } finally {
    dom.cleanup();
  }
});

test('PlanningPage Generate Advisory Planning Brief auto-opens Automated Reports, shows progress/dossier, and supports Retry on error', async () => {
  const dom = setupDom();
  try {
    const workspace = makeWorkspaceFixture({ suburb: 'Retreat' });
    let reportAttempt = 0;
    const firstReportDeferred = createDeferred<Response>();

    const fetchImpl: typeof fetch = async (input) => {
      const url = String(input);
      if (url === '/api/planning/workspace/report') {
        reportAttempt += 1;
        if (reportAttempt === 1) {
          return firstReportDeferred.promise;
        }
        return new Response(JSON.stringify({ report: makeReportFixture('Retreat') }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.startsWith('/api/planning/workspace')) {
        return new Response(JSON.stringify(workspace), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(JSON.stringify({ items: [{ suburb: 'Retreat' }], total: 1 }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const page = await mountPlanningPage(dom.container, '/app/planning?suburb=Retreat', fetchImpl);

    const generateBtn = (
      Array.from(dom.container.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => btn.textContent?.includes('Generate Advisory Planning Brief'));
    assert(generateBtn, 'Generate Advisory Planning Brief button must exist on Observatory');

    // Click Generate Advisory Planning Brief -> immediately switches to Automated Reports and shows progress
    await act(async () => {
      generateBtn.click();
    });

    assert(page.search.includes('tab=reports'), 'URL must update to ?tab=reports immediately');
    assert(
      dom.container.querySelector('#studio-panel-reports'),
      'Automated Reports panel must open immediately',
    );
    assert(
      dom.container.textContent?.includes('Compiling advisory briefing'),
      'Compilation progress indicator must be visible while report is compiling',
    );

    // Fail the first attempt -> reportError alert with Retry compilation button appears
    await act(async () => {
      firstReportDeferred.resolve(
        new Response(JSON.stringify({ error: 'Report engine timeout' }), {
          status: 503,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
      await firstReportDeferred.promise;
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    assert(dom.container.textContent?.includes('Briefing failed: Report engine timeout'));
    const retryBtn = (
      Array.from(dom.container.querySelectorAll('button')) as HTMLButtonElement[]
    ).find((btn) => btn.textContent?.includes('Retry compilation'));
    assert(retryBtn, 'Retry compilation button must be rendered on reportError');

    // Click Retry compilation -> succeeds and renders compiled dossier
    await act(async () => {
      retryBtn.click();
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    assert.equal(reportAttempt, 2);
    assert(
      dom.container.textContent?.includes('Retreat Advisory Planning Briefing'),
      'Compiled dossier title must render after successful retry',
    );
    assert(
      dom.container.textContent?.includes('Print / Export PDF'),
      'PDF export button must be visible on compiled dossier',
    );

    await page.unmount();
  } finally {
    dom.cleanup();
  }
});
